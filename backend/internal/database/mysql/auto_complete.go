package databaseMysql

import (
	"context"
	"sync"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/samber/lo"
	"golang.org/x/sync/errgroup"
)

const autocompleteConcurrency = 6

func (r *MySQLRepository) AutoComplete(ctx context.Context, data *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	g, gctx := errgroup.WithContext(ctx)

	var (
		databases []Database
		views     []View
		tables    []Table
		batched   map[string][]string
	)

	g.Go(func() error {
		result, err := r.databases(gctx, true)
		if err != nil {
			return err
		}

		names := make([]string, 0, len(result))
		for _, db := range result {
			if isMySQLSystemSchema(db.Name) {
				continue
			}

			names = append(names, db.Name)
		}

		visible, err := databaseCore.VisibleDatabaseNames(gctx, r.base.Cache(), r.base.Connection().ID, databaseConnection.DefaultMysqlDatabase(r.base.Connection()), names)
		if err != nil {
			return err
		}

		allow := make(map[string]struct{}, len(visible))
		for _, name := range visible {
			allow[name] = struct{}{}
		}

		filtered := make([]Database, 0, len(visible))

		for _, db := range result {
			if _, ok := allow[db.Name]; ok {
				filtered = append(filtered, db)
			}
		}

		databases = filtered

		return nil
	})

	g.Go(func() error {
		var err error
		if data.Database != nil {
			views, err = r.views(gctx, data.Database, true)
		} else {
			views, err = r.views(gctx, nil, true)
		}

		return err
	})

	g.Go(func() error {
		var err error
		if data.Database != nil {
			tables, err = r.tables(gctx, data.Database, true)
		} else {
			tables, err = r.tables(gctx, nil, true)
		}

		return err
	})

	// Alongside the tables, so a remote server costs one round trip less. A failure falls back to one query per table.
	if data.Database != nil {
		g.Go(func() error {
			batched, _ = r.columnsLiteBatch(gctx, data.Database)

			return nil
		})
	}

	if err := g.Wait(); err != nil {
		return nil, err
	}

	columns := make(map[string][]string)

	if data.Database != nil && len(tables) > 0 {
		if len(batched) > 0 {
			for _, table := range tables {
				if cols, ok := batched[table.Name]; ok {
					columns[table.Name] = cols
				} else {
					columns[table.Name] = []string{}
				}
			}
		} else {
			gColumns, gColumnsCtx := errgroup.WithContext(ctx)
			gColumns.SetLimit(autocompleteConcurrency)

			var columnMap sync.Map

			for _, table := range tables {
				tableName := table.Name
				databaseName := lo.FromPtr(data.Database)

				gColumns.Go(func() error {
					columnResult, err := r.columnsLite(gColumnsCtx, &databaseName, &tableName, true)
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
		}
	}

	for _, view := range views {
		if cols, ok := batched[view.Name]; ok {
			columns[view.Name] = cols
		}
	}

	return &dto.AutoCompleteResponse{
		Databases: lo.Map(databases, func(x Database, _ int) string { return x.Name }),
		Views:     lo.Map(views, func(x View, _ int) string { return x.Name }),
		Schemas:   []string{},
		Tables:    lo.Map(tables, func(x Table, _ int) string { return x.Name }),
		Columns:   columns,
	}, nil
}
