package databaseGeneric

import (
	"context"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
)

func (r *Repository) AutoComplete(ctx context.Context, req *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	tables, err := r.ListTableNames(ctx, req.Database, req.Schema)
	if err != nil {
		return nil, err
	}

	views, err := r.ListViewNames(ctx, req.Database, req.Schema)
	if err != nil {
		return nil, err
	}

	ns, err := r.resolveNamespace(ctx, req.Database, req.Schema)
	if err != nil {
		return nil, err
	}

	namespaces, err := r.d.Namespaces(ctx, r.base.DB().WithContext(ctx))
	if err != nil {
		return nil, err
	}

	if !r.d.NamespaceIsSchema() {
		namespaces, err = databaseCore.VisibleDatabaseNames(ctx, r.base.Cache(), r.base.Connection().ID, databaseConnection.DefaultMysqlDatabase(r.base.Connection()), namespaces)
		if err != nil {
			return nil, err
		}
	}

	names, err := r.d.ColumnNames(ctx, r.base.DB().WithContext(ctx), ns)
	if err != nil {
		return nil, err
	}

	columns := make(map[string][]string, len(tables)+len(views))
	for _, c := range names {
		columns[c.TableName] = append(columns[c.TableName], c.ColumnName)
	}

	// A namespace is a schema (SQL Server) or a database (ClickHouse); the editor shows the matching picker.
	// An empty namespace lists as nil, which the editor would receive as null.
	resp := &dto.AutoCompleteResponse{Databases: []string{}, Schemas: []string{}, Views: append([]string{}, views...), Tables: append([]string{}, tables...), Columns: columns}
	if r.d.NamespaceIsSchema() {
		resp.Schemas = namespaces
	} else {
		resp.Databases = namespaces
	}

	return resp, nil
}
