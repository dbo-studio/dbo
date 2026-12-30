package databaseSqlite

import (
	"context"
	"sync"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/samber/lo"
	"golang.org/x/sync/errgroup"
)

const autocompleteConcurrency = 6

func (r *SQLiteRepository) AutoComplete(ctx context.Context, _ *dto.AutoCompleteRequest) (*dto.AutoCompleteResponse, error) {
	g, _ := errgroup.WithContext(ctx)

	var (
		views  []ViewBasic
		tables []Table
	)

	g.Go(func() error {
		result, err := r.getAllViewList(ctx)
		if err != nil {
			return err
		}

		views = result

		return nil
	})

	g.Go(func() error {
		result, err := r.getAllTableList(ctx)
		if err != nil {
			return err
		}

		tables = result

		return nil
	})

	if err := g.Wait(); err != nil {
		return nil, err
	}

	columns := make(map[string][]string)

	names := append(lo.Map(tables, func(x Table, _ int) string { return x.Name }), lo.Map(views, func(x ViewBasic, _ int) string { return x.Name })...)

	if len(names) > 0 {
		gColumns, gColumnsCtx := errgroup.WithContext(ctx)
		gColumns.SetLimit(autocompleteConcurrency)

		var columnMap sync.Map

		for i, tableName := range names {
			gColumns.Go(func() error {
				columnResult, err := r.columnsLite(gColumnsCtx, tableName)
				if err != nil {
					// A view over a dropped table has no columns; it must not hide the rest.
					if i >= len(tables) {
						return nil
					}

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

	return &dto.AutoCompleteResponse{
		Databases: []string{},
		Views:     lo.Map(views, func(x ViewBasic, _ int) string { return x.Name }),
		Schemas:   []string{},
		Tables:    lo.Map(tables, func(x Table, _ int) string { return x.Name }),
		Columns:   columns,
	}, nil
}
