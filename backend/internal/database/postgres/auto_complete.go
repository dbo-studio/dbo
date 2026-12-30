package databasePostgres

import (
	"context"
	"maps"
	"slices"
	"sync"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/samber/lo"
	"golang.org/x/sync/errgroup"
)

const autocompleteConcurrency = 6

func (r *PostgresRepository) AutoComplete(ctx context.Context, data *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	g, gctx := errgroup.WithContext(ctx)

	var (
		databases []Database
		views     []View
		schemas   []Schema
		tables    []Table
		batched   map[string][]string
	)

	// The same databases the tree shows, so the editor and the AI chat can switch between them.
	g.Go(func() error {
		result, err := r.databases(gctx, true)
		if err != nil {
			return err
		}

		databases, err = keepDatabases(gctx, r, result)

		return err
	})

	g.Go(func() error {
		var err error
		if data.Database != nil && data.Schema != nil {
			views, err = r.viewsLite(gctx, data.Database, data.Schema, true)
		} else {
			views, err = r.viewsLite(gctx, nil, nil, true)
		}

		return err
	})

	g.Go(func() error {
		result, err := r.schemas(gctx, data.Database, true)
		if err != nil {
			return err
		}

		schemas = result

		return nil
	})

	g.Go(func() error {
		var err error
		if data.Schema != nil {
			tables, err = r.tables(gctx, data.Database, data.Schema, true)
		} else {
			tables, err = r.tables(gctx, data.Database, nil, true)
		}

		return err
	})

	// Alongside the tables, so a remote server costs one round trip less. A failure falls back to one query per table.
	g.Go(func() error {
		batched, _ = r.columnsLiteBatch(gctx, data.Database, data.Schema)

		return nil
	})

	if err := g.Wait(); err != nil {
		return nil, err
	}

	columns, err := r.autoCompleteColumns(ctx, data, tables, batched)
	if err != nil {
		return nil, err
	}

	for _, view := range views {
		if cols, ok := batched[view.Name]; ok {
			columns[view.Name] = cols
		}
	}

	viewNames := lo.Map(views, func(x View, _ int) string { return x.Name })

	// Materialized views, partitioned and foreign tables can be queried too, though the lists above leave them out.
	for _, name := range slices.Sorted(maps.Keys(batched)) {
		if _, listed := columns[name]; !listed {
			columns[name] = batched[name]
			viewNames = append(viewNames, name)
		}
	}

	return &dto.AutoCompleteResponse{
		Databases: lo.Map(databases, func(x Database, _ int) string { return x.Name }),
		Views:     viewNames,
		Schemas:   lo.Map(schemas, func(x Schema, _ int) string { return x.Name }),
		Tables:    lo.Map(tables, func(x Table, _ int) string { return x.Name }),
		Columns:   columns,
	}, nil
}

func keepDatabases(ctx context.Context, r *PostgresRepository, databases []Database) ([]Database, error) {
	names := make([]string, len(databases))
	for i, db := range databases {
		names[i] = db.Name
	}

	visible, err := databaseCore.VisibleDatabaseNames(ctx, r.base.Cache(), r.base.Connection().ID, databaseConnection.DefaultPostgresqlDatabase(r.base.Connection()), names)
	if err != nil {
		return nil, err
	}

	allow := make(map[string]struct{}, len(visible))
	for _, name := range visible {
		allow[name] = struct{}{}
	}

	filtered := make([]Database, 0, len(visible))

	for _, db := range databases {
		if _, ok := allow[db.Name]; ok {
			filtered = append(filtered, db)
		}
	}

	return filtered, nil
}

func (r *PostgresRepository) autoCompleteColumns(ctx context.Context, data *dto.AutoCompleteRequest, tables []Table, batched map[string][]string) (map[string][]string, error) {
	if len(tables) == 0 {
		return map[string][]string{}, nil
	}

	if len(batched) > 0 {
		out := make(map[string][]string, len(tables))
		for _, table := range tables {
			if cols, ok := batched[table.Name]; ok {
				out[table.Name] = cols
			} else {
				out[table.Name] = []string{}
			}
		}

		return out, nil
	}

	gColumns, gColumnsCtx := errgroup.WithContext(ctx)
	gColumns.SetLimit(autocompleteConcurrency)

	var columnMap sync.Map

	for _, table := range tables {
		tableName := table.Name

		gColumns.Go(func() error {
			columnResult, err := r.columnsLite(gColumnsCtx, data.Database, &tableName, data.Schema, true)
			if err != nil {
				return err
			}

			columnMap.Store(tableName, columnResult)

			return nil
		})
	}

	if err := gColumns.Wait(); err != nil {
		return nil, err
	}

	columns := make(map[string][]string)

	columnMap.Range(func(key, value any) bool {
		tableName, ok := key.(string)
		if !ok {
			return true
		}

		if columnList, ok := value.([]string); ok {
			columns[tableName] = columnList
		}

		return true
	})

	return columns, nil
}
