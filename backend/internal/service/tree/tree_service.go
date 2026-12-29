package serviceTree

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceCatalog "github.com/dbo-studio/dbo/internal/service/catalog"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
)

type ITreeService interface {
	ServerCapabilities(ctx context.Context, id int32) (database.ServerCapabilities, error)
	ServerPanel(ctx context.Context, id int32, panel string) (*database.ServerPanel, error)
	EndServerActivity(ctx context.Context, id int32, idTarget, token string, confirmed bool) error
	Tree(ctx context.Context, req *dto.TreeListRequest) (*contract.TreeNode, error)
	Search(ctx context.Context, req *dto.TreeSearchRequest) (*TreeSearchResponse, error)
	Index(ctx context.Context, req *dto.TreeIndexRequest) error
	Catalog(ctx context.Context, id int32, since int64) (*serviceCatalog.Export, error)
	Tabs(ctx context.Context, req *dto.ObjectTabsRequest) ([]contract.FormTab, error)
	ObjectDetail(ctx context.Context, req *dto.ObjectDetailRequest) (*contract.FormResponse, error)
	GetDynamicFieldOptions(ctx context.Context, req *dto.DynamicFieldOptionsRequest) ([]contract.FormFieldOption, error)
	ObjectExecute(ctx context.Context, req *dto.ObjectExecuteRequest) (*contract.ExecuteResult, error)
	ObjectPreviewExecute(ctx context.Context, req *dto.ObjectExecuteRequest) ([]string, error)
}

var _ ITreeService = (*ITreeServiceImpl)(nil)

type ITreeServiceImpl struct {
	connectionRepo repository.IConnectionRepo
	cm             *databaseConnection.ConnectionManager
	cache          cache.Cache
	unlockStore    *serviceSafemode.UnlockStore
	catalog        serviceCatalog.ICatalogService
}

func NewTreeService(cr repository.IConnectionRepo, cm *databaseConnection.ConnectionManager, appCache cache.Cache, catalog serviceCatalog.ICatalogService) *ITreeServiceImpl {
	c := appCache

	return &ITreeServiceImpl{
		connectionRepo: cr,
		cm:             cm,
		cache:          c,
		unlockStore:    serviceSafemode.NewUnlockStore(c),
		catalog:        catalog,
	}
}

func (i ITreeServiceImpl) Tree(ctx context.Context, req *dto.TreeListRequest) (*contract.TreeNode, error) {
	tree, err := i.level(ctx, req)
	// The root is what a client loads right after it connects.
	if err == nil && req.ParentID == "" {
		i.catalog.Ensure(ctx, uint(req.ConnectionID))
	}

	return tree, err
}

func (i ITreeServiceImpl) level(ctx context.Context, req *dto.TreeListRequest) (*contract.TreeNode, error) {
	// The web server reuses the memory of request strings, while the catalog keeps the ids built from this one.
	req.ParentID = strings.Clone(req.ParentID)
	ownerID := helper.CtxOwnerID(ctx)
	key := cache.TreeKey(ownerID, uint(req.ConnectionID), req.ParentID)

	if lo.FromPtr(req.FromCache) {
		var tree *contract.TreeNode

		err := i.cache.Get(ctx, key, &tree)
		if err == nil && tree != nil {
			return tree, nil
		}
	}

	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	// Opening a node must not throw away its siblings. A refresh drops the drivers' own metadata cache, or it
	// would get the old names back; only a refresh of the root drops the other levels too.
	if !lo.FromPtr(req.FromCache) {
		stale := []string{cache.ConnectionPrefix(connection.ID), cache.AutoCompleteCachePrefix(ownerID, connection.ID)}
		if req.ParentID == "" {
			stale = append(stale, cache.OwnerConnectionPrefix(ownerID, connection.ID))
		}

		for _, prefix := range stale {
			if err := i.cache.DeleteByPrefix(ctx, prefix); err != nil {
				return nil, apperror.InternalServerError(err)
			}
		}
	}

	repo, err := database.NewTreeRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	tree, err := repo.Tree(ctx, req.ParentID)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	err = i.cache.Set(ctx, key, tree, lo.ToPtr(treeLevelCacheTTL))
	if err != nil {
		return nil, err
	}

	// The tree itself is right even when the search index could not be brought up to date.
	if err := i.catalog.Put(ctx, connection, contract.TreeLevel{ParentID: req.ParentID, Node: tree}); err != nil {
		i.cm.Logger().Error(err)
	}

	return tree, nil
}

// Index reads the names of the whole connection again in the background, for the tree search.
func (i ITreeServiceImpl) Index(ctx context.Context, req *dto.TreeIndexRequest) error {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	i.catalog.Refresh(ctx, connection.ID, req.OptIn)

	return nil
}

// Catalog returns the stored object names of a connection. It never connects, so another connection can be searched.
func (i ITreeServiceImpl) Catalog(ctx context.Context, id int32, since int64) (*serviceCatalog.Export, error) {
	connection, err := i.connectionRepo.Find(ctx, id)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	export, err := i.catalog.Export(ctx, connection.ID, since)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return export, nil
}

// objectForms returns the driver behind the object-form routes: SQL drivers, or a NoSQL driver that offers forms.
func (i ITreeServiceImpl) objectForms(ctx context.Context, connection *model.Connection) (contract.ObjectFormProvider, error) {
	if contract.IsNoSQL(connection.ConnectionType) {
		repo, err := database.NewNoSQLRepository(ctx, connection, i.cm)
		if err != nil {
			return nil, err
		}

		forms, ok := repo.(contract.ObjectFormProvider)
		if !ok {
			return nil, apperror.BadRequest(errors.New("this connection has no object forms"))
		}

		return forms, nil
	}

	return database.NewDatabaseRepository(ctx, connection, i.cm)
}

func (i ITreeServiceImpl) Tabs(ctx context.Context, req *dto.ObjectTabsRequest) ([]contract.FormTab, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	repo, err := i.objectForms(ctx, connection)
	if err != nil {
		return nil, err
	}

	return repo.GetFormTabs(ctx, contract.TreeNodeActionName(req.Action)), nil
}

func (i ITreeServiceImpl) ObjectDetail(ctx context.Context, req *dto.ObjectDetailRequest) (*contract.FormResponse, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	repo, err := i.objectForms(ctx, connection)
	if err != nil {
		return nil, err
	}

	data, err := repo.Objects(ctx, req.NodeID, contract.TreeTab(req.TabID), contract.TreeNodeActionName(req.Action))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return data, nil
}

func (i ITreeServiceImpl) ObjectExecute(ctx context.Context, req *dto.ObjectExecuteRequest) (*contract.ExecuteResult, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	policy := serviceSafemode.FromConnection(connection)
	policy = i.unlockStore.WithUnlock(ctx, helper.CtxOwnerID(ctx), connection.ID, policy)

	class := sqlguard.ClassifyAction(req.Action)
	if err := serviceSafemode.Enforce(policy, class, req.Confirmed); err != nil {
		return nil, err
	}

	i.unlockStore.ConsumeGate(ctx, helper.CtxOwnerID(ctx), connection.ID, policy.Unlocked)

	repo, err := i.objectForms(ctx, connection)
	if err != nil {
		return nil, err
	}

	// A database cannot be renamed while an index is connected to it.
	if action := contract.TreeNodeActionName(req.Action); action == contract.EditDatabaseAction || action == contract.DropDatabaseAction {
		i.catalog.Cancel(ctx, connection.ID)
	}

	// Also after a failure: some of the statements may have run.
	defer i.catalog.Touch(ctx, connection.ID, req.NodeID)

	result, err := repo.Execute(ctx, req.NodeID, contract.TreeNodeActionName(req.Action), req.Params)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if err := i.cache.DeleteByPrefix(ctx, cache.ConnectionPrefix(uint(req.ConnectionID))); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if result == nil {
		result = &contract.ExecuteResult{}
	}

	return result, nil
}

func (i ITreeServiceImpl) ObjectPreviewExecute(ctx context.Context, req *dto.ObjectExecuteRequest) ([]string, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	repo, err := i.objectForms(ctx, connection)
	if err != nil {
		return nil, err
	}

	queries, err := repo.PreviewExecute(ctx, req.NodeID, contract.TreeNodeActionName(req.Action), req.Params)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return queries, nil
}

func (i ITreeServiceImpl) GetDynamicFieldOptions(ctx context.Context, req *dto.DynamicFieldOptionsRequest) ([]contract.FormFieldOption, error) {
	connection, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	field := req.Parameters["field"]
	if field == "" {
		return nil, apperror.BadRequest(errors.New("field is required in parameters"))
	}

	if field != "columns" && field != "fk_values" {
		return nil, apperror.BadRequest(fmt.Errorf("unsupported dynamic field %q", field))
	}

	if field == "fk_values" {
		if strings.TrimSpace(req.Parameters["table"]) == "" {
			return nil, apperror.BadRequest(errors.New("table is required in parameters"))
		}

		if len(databaseCore.ParseFkKeyColumns(req.Parameters)) == 0 {
			return nil, apperror.BadRequest(errors.New("keyColumn is required in parameters"))
		}

		req.Parameters["limit"] = strconv.Itoa(databaseCore.ParseFkLookupLimit(req.Parameters["limit"]))
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, i.cm)
	if err != nil {
		return nil, err
	}

	dynamicReq := &contract.DynamicFieldRequest{
		NodeID:     req.NodeID,
		Parameters: req.Parameters,
	}

	options, err := repo.GetDynamicFieldOptions(ctx, dynamicReq)
	if err != nil {
		if isFkLookupBadRequest(err) {
			return nil, apperror.BadRequest(err)
		}

		return nil, apperror.InternalServerError(err)
	}

	return options, nil
}

func isFkLookupBadRequest(err error) bool {
	if err == nil {
		return false
	}

	msg := err.Error()

	return strings.Contains(msg, "required") ||
		strings.Contains(msg, "not found") ||
		strings.Contains(msg, "unsupported dynamic field")
}
