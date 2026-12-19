package databasePostgres

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/samber/lo"
	"golang.org/x/sync/errgroup"
)

func (r *PostgresRepository) RunQuery(ctx context.Context, req *dto.RunQueryRequest) (*dto.RunQueryResponse, error) {
	node := r.base.ExtractNode(req.NodeID)
	query := r.runQueryGenerator(ctx, req, node)
	queryResults := make([]map[string]any, 0)
	columns := make([]Column, 0)

	if node.Table == "" {
		return nil, errors.New("table or view not found")
	}

	conn, err := r.db(ctx, &node.Database)
	if err != nil {
		return nil, err
	}

	g, gctx := errgroup.WithContext(ctx)

	g.Go(func() error {
		err := conn.WithContext(gctx).Raw(query).Find(&queryResults).Error
		if err != nil {
			return err
		}

		for i := range queryResults {
			queryResults[i]["dbo_index"] = i
		}

		return nil
	})

	var total int64

	g.Go(func() error {
		return conn.WithContext(gctx).Raw(r.countQuery(req, node)).Scan(&total).Error
	})

	g.Go(func() error {
		result, err := r.columns(gctx, &node.Database, &node.Table, &node.Schema, req.Columns, true, true)
		if err != nil {
			return err
		}

		columns = result

		return nil
	})

	if err := g.Wait(); err != nil {
		return nil, err
	}

	columnMappedTypes := make(map[string]string, len(columns))
	for _, column := range columns {
		columnMappedTypes[column.ColumnName] = column.MappedType
	}

	for i, row := range queryResults {
		queryResults[i] = databaseCore.SanitizeQueryResultsWithTypes(row, columnMappedTypes)
	}

	return &dto.RunQueryResponse{
		Query:   query,
		Columns: columnListToResponse(columns),
		Data:    queryResults,
		Total:   &total,
	}, nil
}

func (r *PostgresRepository) fromWhere(req *dto.RunQueryRequest, node contract.DBNode) string {
	var sb strings.Builder

	table := databaseCore.QuotePGIdent(node.Table)
	// Qualify with the schema: the session search_path only covers public, so other schemas' tables are not found.
	if node.Schema != "" {
		table = databaseCore.QuotePGIdent(node.Schema) + "." + table
	}

	_, _ = fmt.Fprintf(&sb, "FROM %s", table)

	if len(req.Filters) > 0 {
		sb.WriteString(" WHERE ")

		for i, filter := range req.Filters {
			columnExpr := databaseCore.QuotePGIdent(filter.Column)
			if dto.FilterIsLikeOperator(filter.Operator) {
				columnExpr = fmt.Sprintf("%s::text", columnExpr)
			}

			_, _ = fmt.Fprintf(&sb, "%s %s", columnExpr, dto.FilterPredicate(filter.Operator, filter.Value))
			if i < len(req.Filters)-1 {
				_, _ = fmt.Fprintf(&sb, " %s ", filter.Next)
			}
		}
	}

	return sb.String()
}

// countQuery counts the rows the grid filters match, ignoring sort and page.
func (r *PostgresRepository) countQuery(req *dto.RunQueryRequest, node contract.DBNode) string {
	return "SELECT COUNT(*) " + r.fromWhere(req, node)
}

func (r *PostgresRepository) runQueryGenerator(ctx context.Context, req *dto.RunQueryRequest, node contract.DBNode) string {
	var sb strings.Builder

	selectColumns := "*"

	if len(req.Columns) > 0 {
		quoted := make([]string, len(req.Columns))
		for i, col := range req.Columns {
			quoted[i] = databaseCore.QuotePGIdent(col)
		}

		selectColumns = strings.Join(quoted, ", ")
	}

	_, _ = fmt.Fprintf(&sb, "SELECT %s %s", selectColumns, r.fromWhere(req, node))

	if len(req.Sorts) > 0 {
		sb.WriteString(" ORDER BY ")

		sortClauses := make([]string, len(req.Sorts))
		for i, sort := range req.Sorts {
			sortClauses[i] = fmt.Sprintf("%s %s", databaseCore.QuotePGIdent(sort.Column), sort.Operator)
		}

		sb.WriteString(strings.Join(sortClauses, ", "))
	} else {
		keys, err := r.primaryKeys(ctx, &node.Database, &node.Table, &node.Schema, true)
		if err == nil && len(keys) > 0 {
			sb.WriteString(" ORDER BY ")
			sb.WriteString(strings.Join(lo.Map(keys, func(key PrimaryKey, _ int) string {
				return databaseCore.QuotePGIdent(key.ColumnName)
			}), ", "))
		}
	}

	limit := 100
	if req.Limit != nil && lo.FromPtr(req.Limit) > 0 {
		limit = lo.FromPtr(req.Limit)
	}

	offset := 0
	if req.Page != nil && lo.FromPtr(req.Page) > 0 {
		offset = (*req.Page - 1) * limit
	}

	_, _ = fmt.Fprintf(&sb, " LIMIT %d OFFSET %d;", limit, offset)

	return sb.String()
}
