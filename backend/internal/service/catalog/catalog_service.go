// Package serviceCatalog keeps the names of every object of a connection: in the app database, so they survive a
// restart, and in memory, so a search needs no round trip to the user's server. Names and kinds only, never data,
// column details or credentials.
package serviceCatalog

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceEvents "github.com/dbo-studio/dbo/internal/service/events"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
)

type ICatalogService interface {
	// Ensure indexes a connection in the background, unless it was done within the last day.
	Ensure(ctx context.Context, connectionID uint)
	// Refresh indexes it again now. optIn also allows it for a production connection from here on.
	Refresh(ctx context.Context, connectionID uint, optIn bool)
	// Touch reads again what a schema change on nodeIDs may have altered. No ids means anything may have.
	Touch(ctx context.Context, connectionID uint, nodeIDs ...string)
	// Put stores levels that were just read from the server.
	Put(ctx context.Context, connection *model.Connection, levels ...contract.TreeLevel) error
	// Export lists the stored objects for a client's own index. since is the version it already has.
	Export(ctx context.Context, connectionID uint, since int64) (*Export, error)
	Search(ctx context.Context, connectionID uint, query, kind string, limit int) (result *SearchResult, ok bool, err error)
	// Cancel stops a running index of the caller's connection and waits for it.
	Cancel(ctx context.Context, connectionID uint)
	// Forget drops every owner's catalog of a connection.
	Forget(ctx context.Context, connectionID uint) error
}

var _ ICatalogService = (*Service)(nil)

type key struct {
	ownerID      string
	connectionID uint
}

type Service struct {
	repo           repository.ICatalogRepo
	connectionRepo repository.IConnectionRepo
	cm             *databaseConnection.ConnectionManager
	cache          cache.Cache
	hub            serviceEvents.IHub
	logger         logger.Logger

	mu      sync.Mutex
	entries map[key]*entry
	runs    map[key]*run
}

func NewCatalogService(
	repo repository.ICatalogRepo,
	connectionRepo repository.IConnectionRepo,
	cm *databaseConnection.ConnectionManager,
	appCache cache.Cache,
	hub serviceEvents.IHub,
	appLogger logger.Logger,
) *Service {
	s := &Service{
		repo: repo, connectionRepo: connectionRepo, cm: cm, cache: appCache, hub: hub, logger: appLogger,
		entries: map[key]*entry{}, runs: map[key]*run{},
	}

	// Closing a connection ends its index and frees the copy in memory; the stored one stays.
	cm.OnClose(func(ownerID string, connectionID uint) {
		k := key{ownerID, connectionID}

		s.mu.Lock()
		defer s.mu.Unlock()

		if r := s.runs[k]; r != nil {
			r.stop()
		}

		if e := s.entries[k]; e != nil {
			e.snap.Store(nil)
		}
	})

	return s
}

func supported(connection *model.Connection) bool {
	// A Redis keyspace is data, not structure; its tree is one level that is always read live.
	return !contract.IsRedisFamily(connection.ConnectionType)
}

// entry is the catalog of one owner and connection. mu orders the writers; readers only follow the pointer.
type entry struct {
	repo repository.ICatalogRepo
	key  key
	mu   sync.Mutex
	snap atomic.Pointer[snapshot]
}

func (s *Service) entry(ctx context.Context, connectionID uint) *entry {
	return s.entryFor(key{strings.Clone(helper.CtxOwnerID(ctx)), connectionID})
}

func (s *Service) entryFor(k key) *entry {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.entries[k]
	if e == nil {
		e = &entry{repo: s.repo, key: k}
		s.entries[k] = e
	}

	return e
}

func (e *entry) load(ctx context.Context) (*snapshot, error) {
	if snap := e.snap.Load(); snap != nil {
		return snap, nil
	}

	e.mu.Lock()
	defer e.mu.Unlock()

	return e.loadLocked(ctx)
}

func (e *entry) loadLocked(ctx context.Context) (*snapshot, error) {
	if snap := e.snap.Load(); snap != nil {
		return snap, nil
	}

	state, rows, err := e.repo.Load(ctx, e.key.ownerID, e.key.connectionID)
	if err != nil {
		return nil, err
	}

	levels := make(map[string]*level, len(rows))

	for _, row := range rows {
		l, err := decode(row)
		if err != nil {
			// A damaged level reads as missing. The next index writes it again.
			state.CompletedAt = nil
			delete(state.Units, unitOf(slices.Collect(maps.Keys(state.Units)), row.ParentID))

			continue
		}

		levels[row.ParentID] = l
	}

	snap := newSnapshot(*state, levels)
	e.snap.Store(snap)

	return snap, nil
}

// maxObjects caps one catalog. Past it, search falls back to the server for what is missing.
const maxObjects = 200_000

var errTooLarge = errors.New("the connection has too many objects to index")

// update replaces the given levels and changes the state in one transaction, then swaps the copy in memory.
func (e *entry) update(ctx context.Context, upserts []*level, change func(state *model.CatalogState)) (*snapshot, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	snap, err := e.loadLocked(ctx)
	if err != nil {
		return nil, err
	}

	state := snap.state
	state.Version++
	state.Units = maps.Clone(state.Units)

	if state.Units == nil {
		state.Units = map[string]time.Time{}
	}

	if change != nil {
		change(&state)
	}

	levels := maps.Clone(snap.levels)
	for _, l := range upserts {
		levels[l.ParentID] = l
	}

	next := newSnapshot(state, levels)

	var deletes []string

	for _, id := range next.orphans() {
		delete(levels, id)

		if snap.levels[id] != nil {
			deletes = append(deletes, id)
		}
	}

	next = newSnapshot(state, levels)
	if next.objects > maxObjects && next.objects > snap.objects {
		return nil, errTooLarge
	}

	state.Failed = append([]string{}, state.Failed...) // the column takes [], not null

	if levels[""] != nil {
		units := next.units()
		gone := func(id string) bool { return !slices.Contains(units, id) }
		maps.DeleteFunc(state.Units, func(id string, _ time.Time) bool { return gone(id) })
		state.Failed = slices.DeleteFunc(state.Failed, gone)
	}

	next.state = state

	rows := make([]model.CatalogLevel, 0, len(upserts))

	for _, l := range upserts {
		if levels[l.ParentID] == nil {
			continue
		}

		payload, err := encode(l)
		if err != nil {
			return nil, err
		}

		rows = append(rows, model.CatalogLevel{
			OwnerID: e.key.ownerID, ConnectionID: e.key.connectionID, ParentID: l.ParentID, Payload: payload, ReadAt: l.ReadAt,
		})
	}

	if err := e.repo.Save(ctx, &state, rows, deletes); err != nil {
		return nil, err
	}

	e.snap.Store(next)

	return next, nil
}

func (s *Service) Put(ctx context.Context, connection *model.Connection, levels ...contract.TreeLevel) error {
	if !supported(connection) || len(levels) == 0 {
		return nil
	}

	_, err := s.put(ctx, s.entry(ctx, connection.ID), levels, nil)
	if errors.Is(err, errTooLarge) {
		_, err = s.entry(ctx, connection.ID).update(ctx, nil, func(state *model.CatalogState) { state.TooLarge = true })
	}

	return err
}

func (s *Service) put(ctx context.Context, e *entry, levels []contract.TreeLevel, change func(state *model.CatalogState)) (*snapshot, error) {
	var upserts []*level

	now := time.Now().UTC()

	for _, src := range levels {
		built, err := newLevels(src, now)
		if err != nil {
			return nil, err
		}

		upserts = append(upserts, built...)
	}

	return e.update(ctx, upserts, change)
}

func (s *Service) Forget(ctx context.Context, connectionID uint) error {
	s.stop(func(k key) bool { return k.connectionID == connectionID })

	s.mu.Lock()
	maps.DeleteFunc(s.entries, func(k key, _ *entry) bool { return k.connectionID == connectionID })
	s.mu.Unlock()

	return s.repo.DeleteByConnection(ctx, connectionID)
}
