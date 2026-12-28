package serviceCatalog

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dbo-studio/dbo/internal/database"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	serviceEvents "github.com/dbo-studio/dbo/internal/service/events"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"golang.org/x/sync/errgroup"
)

const (
	// maxAge is how long an index is trusted before the next connect reads the names again.
	maxAge = 24 * time.Hour
	// unitConcurrency keeps the load on the user's server low.
	unitConcurrency = 2
	unitTimeout     = 2 * time.Minute
	// touchDelay lets a burst of schema changes end in one read.
	touchDelay = 300 * time.Millisecond
)

type request struct {
	refresh bool
	optIn   bool
	touch   bool
	nodeIDs []string
}

// run is the background index of one owner and connection. Requests that arrive meanwhile wait in its queue.
type run struct {
	ctx   context.Context //nolint:containedctx // the run outlives the request that starts it
	stop  context.CancelFunc
	done  chan struct{}
	queue []request
}

func (s *Service) Ensure(ctx context.Context, connectionID uint) {
	if snap := s.entry(ctx, connectionID).snap.Load(); snap != nil && snap.fresh() {
		return
	}

	s.schedule(ctx, connectionID, request{})
}

func (s *Service) Refresh(ctx context.Context, connectionID uint, optIn bool) {
	s.schedule(ctx, connectionID, request{refresh: true, optIn: optIn})
}

func (s *Service) Touch(ctx context.Context, connectionID uint, nodeIDs ...string) {
	ids := make([]string, len(nodeIDs))
	for i, id := range nodeIDs {
		ids[i] = strings.Clone(id) // request strings are reused by the web server once the request ends
	}

	s.schedule(ctx, connectionID, request{touch: true, nodeIDs: ids})
}

func (s *Service) Cancel(ctx context.Context, connectionID uint) {
	own := key{helper.CtxOwnerID(ctx), connectionID}

	s.stop(func(k key) bool { return k == own })
}

func (s *Service) stop(match func(k key) bool) {
	s.mu.Lock()

	var stopped []*run

	for k, r := range s.runs {
		if match(k) {
			r.stop()

			stopped = append(stopped, r)
		}
	}
	s.mu.Unlock()

	for _, r := range stopped {
		<-r.done
	}
}

func (snap *snapshot) fresh() bool {
	return snap.state.CompletedAt != nil && time.Since(*snap.state.CompletedAt) < maxAge
}

func (s *Service) schedule(ctx context.Context, connectionID uint, req request) {
	k := key{strings.Clone(helper.CtxOwnerID(ctx)), connectionID}

	s.mu.Lock()
	defer s.mu.Unlock()

	previous := s.runs[k]
	if previous != nil && previous.ctx.Err() == nil {
		previous.queue = append(previous.queue, req)

		return
	}

	runCtx, stop := context.WithCancel(helper.CtxDetached(context.Background(), ctx))
	r := &run{ctx: runCtx, stop: stop, done: make(chan struct{}), queue: []request{req}}
	s.runs[k] = r

	go s.loop(k, r, previous)
}

func (s *Service) loop(k key, r *run, previous *run) {
	defer close(r.done)
	defer r.stop()

	if previous != nil {
		<-previous.done
	}

	for {
		s.mu.Lock()

		if len(r.queue) == 0 || r.ctx.Err() != nil {
			if s.runs[k] == r {
				delete(s.runs, k)
			}

			s.mu.Unlock()

			return
		}

		queue := r.queue
		r.queue = nil
		s.mu.Unlock()

		if err := s.execute(r.ctx, k, queue); err != nil && r.ctx.Err() == nil {
			s.logger.Error(fmt.Errorf("index the objects of connection %d: %w", k.connectionID, err))
		}
	}
}

// progress is what the client shows next to the tree search while an index runs.
type progress struct {
	ConnectionID uint   `json:"connectionId"`
	Status       string `json:"status"` // running | done | canceled
	Done         int    `json:"done"`
	Total        int    `json:"total"`
}

func (s *Service) publish(k key, status string, done, total int) {
	s.hub.Publish(k.ownerID, serviceEvents.Event{
		Type: "catalog.progress",
		Data: progress{ConnectionID: k.connectionID, Status: status, Done: done, Total: total},
	})
}

func (s *Service) execute(ctx context.Context, k key, queue []request) error {
	merged := request{}
	touchAll := false

	for _, req := range queue {
		merged.refresh = merged.refresh || req.refresh
		merged.optIn = merged.optIn || req.optIn
		merged.touch = merged.touch || req.touch
		merged.nodeIDs = append(merged.nodeIDs, req.nodeIDs...)
		touchAll = touchAll || (req.touch && len(req.nodeIDs) == 0)
	}

	connection, err := s.connectionRepo.Find(ctx, int32(k.connectionID)) //nolint:gosec // ids come from this database
	if err != nil || !supported(connection) {
		return err
	}

	e := s.entryFor(k)

	snap, err := e.load(ctx)
	if err != nil {
		return err
	}

	if merged.optIn && !snap.state.OptedIn {
		if snap, err = e.update(ctx, nil, func(state *model.CatalogState) { state.OptedIn = true }); err != nil {
			return err
		}
	}

	// Reading every name is extra load, so a production server gets it only once the user asked.
	if connection.Env == serviceSafemode.EnvProd && !snap.state.OptedIn {
		return nil
	}

	full := merged.refresh || !snap.fresh()
	if !full && !merged.touch {
		return nil
	}

	if merged.touch {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(touchDelay):
		}
	}

	known := snap.units()

	repo, snap, err := s.readRoot(ctx, e, connection)
	if err != nil {
		return err
	}

	touched := map[string]bool{}
	rootID := snap.levels[""].Self.ID

	for _, id := range merged.nodeIDs {
		unit := unitOf(slices.Concat(known, snap.units()), id)
		touched[unit] = true
		// SQLite tables, for one, do not say which unit they are in.
		touchAll = touchAll || (unit == "" && id != rootID)
	}

	units := slices.DeleteFunc(snap.units(), func(id string) bool {
		readAt, read := snap.state.Units[id]

		return !merged.refresh && !touchAll && !touched[id] && read && (!full || time.Since(readAt) < maxAge)
	})

	return s.readUnits(ctx, e, repo, units, full)
}

// unitOf finds the unit a node belongs to by its id: "db", "db.schema.table" or "db/collection".
func unitOf(units []string, nodeID string) string {
	best := ""

	for _, unit := range units {
		rest, ok := strings.CutPrefix(nodeID, unit)
		if ok && (rest == "" || rest[0] == '.' || rest[0] == '/') && len(unit) > len(best) {
			best = unit
		}
	}

	return best
}

func (s *Service) readRoot(ctx context.Context, e *entry, connection *model.Connection) (contract.TreeRepository, *snapshot, error) {
	// Units are read side by side. With the password in place first, none of them has to write to the connection.
	if err := s.cm.HydratePassword(ctx, connection); err != nil {
		return nil, nil, err
	}

	repo, err := database.NewTreeRepository(ctx, connection, s.cm)
	if err != nil {
		return nil, nil, err
	}

	// The drivers cache their own metadata queries; an index has to see the server as it is now.
	if err := s.cache.DeleteByPrefix(ctx, cache.ConnectionPrefix(connection.ID)); err != nil {
		return nil, nil, err
	}

	root, err := repo.Tree(ctx, "")
	if err != nil {
		return nil, nil, err
	}

	snap, err := s.put(ctx, e, []contract.TreeLevel{{ParentID: "", Node: root}}, nil)

	return repo, snap, err
}

func (s *Service) readUnits(ctx context.Context, e *entry, repo contract.TreeRepository, units []string, full bool) error {
	if full {
		s.publish(e.key, "running", 0, len(units))
	}

	var (
		mu       sync.Mutex
		done     int
		failed   []string
		tooLarge bool
	)

	group, groupCtx := errgroup.WithContext(ctx)
	group.SetLimit(unitConcurrency)

	for _, unit := range units {
		group.Go(func() error {
			if groupCtx.Err() != nil {
				return groupCtx.Err()
			}

			err := s.readUnit(groupCtx, e, repo, unit)
			if groupCtx.Err() != nil {
				return groupCtx.Err()
			}

			mu.Lock()
			defer mu.Unlock()

			done++

			if errors.Is(err, errTooLarge) {
				tooLarge = true

				return err // no room for the rest either
			}

			// One database the user may not open must not hide the others.
			if err != nil {
				failed = append(failed, unit)
				s.logger.Error(fmt.Errorf("index %q of connection %d: %w", unit, e.key.connectionID, err))
			}

			if full {
				s.publish(e.key, "running", done, len(units))
			}

			return nil
		})
	}

	if err := group.Wait(); err != nil && !tooLarge {
		if full {
			s.publish(e.key, "canceled", done, len(units))
		}

		return err
	}

	_, err := e.update(ctx, nil, func(state *model.CatalogState) {
		state.Failed = append(slices.DeleteFunc(slices.Clone(state.Failed), func(id string) bool { return slices.Contains(units, id) }), failed...)
		state.TooLarge = tooLarge || (state.TooLarge && !full)

		if full {
			now := time.Now().UTC()
			state.CompletedAt = &now
		}
	})

	s.publish(e.key, "done", done, len(units))

	return err
}

func (s *Service) readUnit(ctx context.Context, e *entry, repo contract.TreeRepository, unit string) error {
	ctx, cancel := context.WithTimeout(ctx, unitTimeout)
	defer cancel()

	var (
		levels []contract.TreeLevel
		err    error
	)

	if provider, ok := repo.(contract.CatalogProvider); ok {
		levels, err = provider.Catalog(ctx, unit)
	} else {
		levels, err = walk(ctx, repo, unit)
	}

	if err != nil {
		return err
	}

	_, err = s.put(ctx, e, levels, func(state *model.CatalogState) { state.Units[unit] = time.Now().UTC() })

	return err
}

// walk reads a unit level by level, for drivers without bulk queries.
func walk(ctx context.Context, repo contract.TreeRepository, unit string) ([]contract.TreeLevel, error) {
	var levels []contract.TreeLevel

	for queue := []string{unit}; len(queue) > 0; queue = queue[1:] {
		node, err := repo.Tree(ctx, queue[0])
		if err != nil {
			return nil, err
		}

		levels = append(levels, contract.TreeLevel{ParentID: queue[0], Node: node})

		for _, child := range node.Children {
			if child.HasChildren && len(child.Children) == 0 {
				queue = append(queue, child.ID)
			}
		}
	}

	return levels, nil
}
