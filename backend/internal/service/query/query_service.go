package serviceQuery

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceCatalog "github.com/dbo-studio/dbo/internal/service/catalog"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/dbo-studio/dbo/pkg/txsession"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

type IQueryService interface {
	Explain(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error)
	Run(ctx context.Context, req *dto.RunQueryRequest) (*dto.RunQueryResponse, error)
	Raw(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error)
	// RunOrBackground and RawOrBackground are Run and Raw for the HTTP request: a query that outlasts the
	// request's wait moves to the background, and then jobID is set and the result is nil.
	RunOrBackground(ctx context.Context, req *dto.RunQueryRequest) (result *dto.RunQueryResponse, jobID uint, err error)
	RawOrBackground(ctx context.Context, req *dto.RawQueryRequest) (result *dto.RawQueryResponse, jobID uint, err error)
	Update(ctx context.Context, req *dto.UpdateQueryRequest) (*dto.UpdateQueryResponse, error)
	AutoComplete(ctx context.Context, req *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error)
	// TransactionBegin opens a transaction that the tab's raw queries run in until TransactionEnd.
	TransactionBegin(ctx context.Context, req *dto.TransactionRequest) error
	TransactionEnd(ctx context.Context, req *dto.TransactionRequest, commit bool) error
	TransactionActive(ctx context.Context, req *dto.TransactionRequest) bool
}

var _ IQueryService = (*IQueryServiceImpl)(nil)

type IQueryServiceImpl struct {
	historyRepo    repository.IHistoryRepo
	connectionRepo repository.IConnectionRepo
	cm             *databaseConnection.ConnectionManager
	cache          cache.Cache
	unlockStore    *serviceSafemode.UnlockStore
	jobs           serviceJob.IJobManager
	transactions   *txsession.Store
	catalog        serviceCatalog.ICatalogService
	// uncommittedDDL holds what to read again once a tab's transaction commits: others do not see it before.
	uncommittedDDL *sync.Map
}

func NewQueryService(connectionRepo repository.IConnectionRepo, historyRepo repository.IHistoryRepo, cm *databaseConnection.ConnectionManager, appCache cache.Cache, jobs serviceJob.IJobManager, catalog serviceCatalog.ICatalogService) IQueryService {
	c := appCache

	return &IQueryServiceImpl{
		historyRepo:    historyRepo,
		connectionRepo: connectionRepo,
		cm:             cm,
		cache:          c,
		unlockStore:    serviceSafemode.NewUnlockStore(c),
		jobs:           jobs,
		transactions:   txsession.NewStore(),
		catalog:        catalog,
		uncommittedDDL: &sync.Map{},
	}
}

// defaultBackgroundAfter is how long a query holds its request before it moves to the background.
const defaultBackgroundAfter = 10 * time.Second

func backgroundWait(seconds *int) time.Duration {
	if seconds == nil {
		return defaultBackgroundAfter
	}

	return time.Duration(*seconds) * time.Second
}

// handover runs fn in the request, or in the background past the wait. kind and req are stored on the job so a
// notification can rebuild the tab the query came from.
func handover[T any](ctx context.Context, jobs serviceJob.IJobManager, wait time.Duration, kind string, req any, fn func(ctx context.Context) (*T, error)) (*T, uint, error) {
	if wait == 0 {
		result, err := fn(ctx)

		return result, 0, err
	}

	data, err := json.Marshal(map[string]any{"kind": kind, "request": req})
	if err != nil {
		return nil, 0, apperror.InternalServerError(err)
	}

	value, jobID, err := jobs.RunWithHandover(ctx, serviceJob.HandoverOptions{Type: model.JobTypeQuery, Data: string(data), Wait: wait},
		func(runCtx context.Context) (any, error) { return fn(runCtx) })
	if err != nil || jobID != 0 {
		return nil, jobID, err
	}

	result, _ := value.(*T)

	return result, 0, nil
}

func (i IQueryServiceImpl) RunOrBackground(ctx context.Context, req *dto.RunQueryRequest) (*dto.RunQueryResponse, uint, error) {
	return handover(ctx, i.jobs, backgroundWait(req.BackgroundAfterSeconds), "run", req, func(runCtx context.Context) (*dto.RunQueryResponse, error) {
		return i.Run(runCtx, req)
	})
}

func (i IQueryServiceImpl) RawOrBackground(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, uint, error) {
	// A background job could not share the tab's pinned connection.
	if req.TransactionTab != "" {
		result, err := i.Raw(ctx, req)

		return result, 0, err
	}

	return handover(ctx, i.jobs, backgroundWait(req.BackgroundAfterSeconds), "raw", req, func(runCtx context.Context) (*dto.RawQueryResponse, error) {
		return i.Raw(runCtx, req)
	})
}

func (i IQueryServiceImpl) Run(ctx context.Context, req *dto.RunQueryRequest) (*dto.RunQueryResponse, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	inline := strings.TrimSpace(lo.FromPtr(req.InlineQuery))
	if inline != "" {
		filter, err := databaseContract.ParseInlineQueryPredicate(inline)
		if err != nil {
			// Injection stays a hard rejection. A bad predicate is a result row, same as a raw query error.
			if strings.Contains(err.Error(), "not allowed") {
				return nil, apperror.BadRequest(apperror.ErrInvalidInlineQuery)
			}

			return queryFailure(inline, err), nil
		}

		if err := filter.Validate(); err != nil {
			return nil, apperror.Validation(err)
		}

		req.Filters = append([]dto.FilterDto{filter}, req.Filters...)
		req.InlineQuery = nil
	}

	policy := serviceSafemode.FromConnection(connection)
	policy = i.unlockStore.WithUnlock(ctx, helper.CtxOwnerID(ctx), connection.ID, policy)

	if err := serviceSafemode.Enforce(policy, sqlguard.ClassRead, req.Confirmed); err != nil {
		return nil, err
	}

	i.unlockStore.ConsumeGate(ctx, helper.CtxOwnerID(ctx), connection.ID, policy.Unlocked)

	repo, err := database.NewDatabaseRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	result, err := repo.RunQuery(ctx, req)
	if err != nil && apperror.Resolve(err) == nil && !apperror.IsCanceled(err) {
		return queryFailure(inline, err), nil
	}

	return result, err
}

// queryFailure is the raw-query error shape: the database message is a result row, not an HTTP error toast.
func queryFailure(query string, err error) *dto.RunQueryResponse {
	return &dto.RunQueryResponse{
		Query: query,
		Columns: []databaseContract.Column{
			{Name: "Query", Type: "Varchar", MappedType: "string", IsActive: true},
			{Name: "Message", Type: "Varchar", MappedType: "string", IsActive: true},
			{Name: "Duration", Type: "Varchar", MappedType: "string", IsActive: true},
		},
		Data: []map[string]any{{
			"dbo_index": 0,
			"Query":     query,
			"Message":   err.Error(),
			"Duration":  "0",
		}},
	}
}

func (i IQueryServiceImpl) Raw(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	policy := serviceSafemode.FromConnection(connection)
	policy = i.unlockStore.WithUnlock(ctx, helper.CtxOwnerID(ctx), connection.ID, policy)

	classification := sqlguard.ClassifySQL(req.Query)
	if err := serviceSafemode.Enforce(policy, classification.Class, req.Confirmed); err != nil {
		return nil, err
	}

	i.unlockStore.ConsumeGate(ctx, helper.CtxOwnerID(ctx), connection.ID, policy.Unlocked)

	repo, err := database.NewDatabaseRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	originalQuery := req.Query

	err = i.historyRepo.Create(ctx, connection.ID, originalQuery, false)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	limit, page := sqlguard.ResolveLimitPage(req.Limit, req.Page)
	// T-SQL has no LIMIT: the runner stops reading at `limit` rows instead, so SQL Server has no later pages.
	applied := sqlguard.LimitApplyResult{Query: originalQuery}
	if connection.ConnectionType != databaseContract.SQLServer {
		applied = sqlguard.ApplyLimitOffset(originalQuery, limit, page)
	}

	execReq := *req
	execReq.Query = applied.Query
	execReq.Limit = &limit
	execReq.Page = &page

	if mayChangeSchema(classification) {
		// Also after a failure: some of the statements may have run.
		defer i.touchCatalog(ctx, connection, req)
	}

	var resp *dto.RawQueryResponse

	if req.TransactionTab == "" {
		resp, err = repo.RunRawQuery(ctx, &execReq)
	} else {
		err = i.transactions.Use(txKey(ctx, req.ConnectionID, req.TransactionTab), func(tx *gorm.DB) error {
			var runErr error

			resp, runErr = repo.RunRawQuery(txsession.WithTx(ctx, tx), &execReq)

			return runErr
		})
		if errors.Is(err, txsession.ErrMissing) {
			return nil, apperror.Conflict(err)
		}
	}

	if err != nil {
		return nil, err
	}

	if resp == nil {
		return nil, nil
	}

	resp.Query = originalQuery
	resp.Paginated = applied.Paginated
	resp.Limit = limit
	resp.Page = page

	return resp, nil
}

// mayChangeSchema looks at each statement: the class of a batch is its riskiest one, which can hide a CREATE behind
// a DELETE. An unknown statement, such as a procedure call, may do anything.
func mayChangeSchema(batch sqlguard.Classification) bool {
	return batch.Class.Rank() >= sqlguard.ClassDDL.Rank() && lo.SomeBy(batch.Statements, func(statement string) bool {
		class := sqlguard.ClassifySQL(statement).Class

		return class == sqlguard.ClassDDL || class == sqlguard.ClassCatastrophicDDL || class == sqlguard.ClassUnknown
	})
}

// touchCatalog has the object names read again after a schema change. PostgreSQL statements cannot leave their
// database; elsewhere a statement can name any of them.
func (i IQueryServiceImpl) touchCatalog(ctx context.Context, connection *model.Connection, req *dto.RawQueryRequest) {
	var nodeIDs []string
	if databaseContract.IsPostgresFamily(connection.ConnectionType) {
		nodeIDs = []string{lo.CoalesceOrEmpty(lo.FromPtr(req.Database), databaseConnection.DefaultPostgresqlDatabase(connection))}
	}

	if req.TransactionTab != "" {
		i.uncommittedDDL.Store(txKey(ctx, req.ConnectionID, req.TransactionTab), nodeIDs)

		return
	}

	i.catalog.Touch(ctx, connection.ID, nodeIDs...)
}

func (i IQueryServiceImpl) Update(ctx context.Context, req *dto.UpdateQueryRequest) (*dto.UpdateQueryResponse, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	class := sqlguard.ClassWriteDML
	if len(req.DeletedItems) > 0 {
		class = sqlguard.ClassWriteDML
	}

	policy := serviceSafemode.FromConnection(connection)

	policy = i.unlockStore.WithUnlock(ctx, helper.CtxOwnerID(ctx), connection.ID, policy)
	if err := serviceSafemode.Enforce(policy, class, req.Confirmed); err != nil {
		return nil, err
	}

	i.unlockStore.ConsumeGate(ctx, helper.CtxOwnerID(ctx), connection.ID, policy.Unlocked)

	repo, err := database.NewDatabaseRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	result, err := repo.UpdateQuery(ctx, req)
	if err != nil {
		if apperror.Resolve(err) != nil || apperror.IsCanceled(err) {
			return nil, err
		}

		return nil, apperror.DriverError(err)
	}

	return result, nil
}

func (i IQueryServiceImpl) AutoComplete(ctx context.Context, req *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	if databaseContract.IsNoSQL(connection.ConnectionType) {
		return i.noSQLAutoComplete(ctx, connection), nil
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	resultFromCache, err := i.findResultFromCache(ctx, req)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if resultFromCache != nil {
		return resultFromCache, nil
	}

	autocomplete, err := repo.AutoComplete(ctx, req)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	ttl := 60 * time.Minute

	err = i.cache.Set(ctx, cache.AutoCompleteKey(helper.CtxOwnerID(ctx), uint(req.ConnectionID), lo.FromPtr(req.Database), lo.FromPtr(req.Schema)), autocomplete, &ttl)
	if err != nil {
		return nil, err
	}

	return autocomplete, nil
}

// noSQLAutoComplete lists the connection's containers as tables: MongoDB collections (database/collection) with their
// databases, Redis databases (db0). There is no SQL schema to complete from, so a driver that cannot answer gives an
// empty list instead of failing the editor.
func (i IQueryServiceImpl) noSQLAutoComplete(ctx context.Context, connection *model.Connection) *dto.AutoCompleteResponse {
	res := &dto.AutoCompleteResponse{Databases: []string{}, Schemas: []string{}, Tables: []string{}, Views: []string{}, Columns: map[string][]string{}}

	repo, err := database.NewNoSQLRepository(ctx, connection, i.cm)
	if err != nil {
		return res
	}

	names, err := serviceDbtools.ContainerNames(ctx, repo, serviceDbtools.MaxPickerContainers)
	if err != nil {
		return res
	}

	res.Tables = names

	if databaseContract.IsMongo(connection.ConnectionType) {
		res.Databases = databasesOf(names)
	}

	return res
}

// databasesOf is the distinct databases of MongoDB containers named database/collection, in listed order.
func databasesOf(containers []string) []string {
	return lo.Uniq(lo.FilterMap(containers, func(name string, _ int) (string, bool) {
		db, _, found := strings.Cut(name, "/")

		return db, found
	}))
}

func (i IQueryServiceImpl) findResultFromCache(ctx context.Context, req *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	var result *dto.AutoCompleteResponse

	err := i.cache.ConditionalGet(
		ctx,
		cache.AutoCompleteKey(helper.CtxOwnerID(ctx), uint(req.ConnectionID), lo.FromPtr(req.Database), lo.FromPtr(req.Schema)),
		&result,
		true,
	)
	if err != nil {
		return nil, err
	}

	return result, nil
}

func txKey(ctx context.Context, connectionID int32, tab string) txsession.Key {
	return txsession.Key{Owner: helper.CtxOwnerID(ctx), ConnectionID: connectionID, Tab: tab}
}

func (i IQueryServiceImpl) TransactionBegin(ctx context.Context, req *dto.TransactionRequest) error {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	if databaseContract.IsNoSQL(connection.ConnectionType) {
		return apperror.BadRequest(errors.New("transactions are not supported for this connection"))
	}

	db, err := i.cm.GetConnection(ctx, connection, true)
	if databaseContract.IsPostgresFamily(connection.ConnectionType) && req.Database != "" {
		db, err = i.cm.GetConnectionForDatabase(ctx, connection, req.Database, true)
	}

	if err != nil {
		return apperror.InternalServerError(err)
	}

	if err := i.transactions.Begin(ctx, txKey(ctx, req.ConnectionID, req.Tab), db); err != nil {
		if errors.Is(err, txsession.ErrActive) {
			return apperror.Conflict(err)
		}

		return apperror.InternalServerError(err)
	}

	return nil
}

func (i IQueryServiceImpl) TransactionEnd(ctx context.Context, req *dto.TransactionRequest, commit bool) error {
	key := txKey(ctx, req.ConnectionID, req.Tab)
	err := i.transactions.End(key, commit)

	if nodeIDs, ok := i.uncommittedDDL.LoadAndDelete(key); ok && commit && err == nil {
		i.catalog.Touch(ctx, uint(req.ConnectionID), nodeIDs.([]string)...) //nolint:errcheck,forcetypeassert // only touchCatalog stores here
	}

	if errors.Is(err, txsession.ErrMissing) {
		return apperror.Conflict(err)
	}

	if err != nil {
		return apperror.InternalServerError(err)
	}

	return nil
}

func (i IQueryServiceImpl) TransactionActive(ctx context.Context, req *dto.TransactionRequest) bool {
	return i.transactions.Active(txKey(ctx, req.ConnectionID, req.Tab))
}
