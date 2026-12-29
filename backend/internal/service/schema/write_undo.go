package serviceSchema

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
)

const (
	// maxUndoRows caps the rows a data change may touch and still be undone.
	maxUndoRows = 200
	// maxTrackedKeys caps the keys read to find the rows an INSERT adds.
	maxTrackedKeys = 10000
)

// WriteCapture is what a data change touches, read before it runs, so it can be undone after.
// Note says why it cannot be undone when that is the case.
type WriteCapture struct {
	target  sqlguard.WriteTarget
	scope   *dto.WritePreviewRequest
	keys    []string
	columns []string
	before  []map[string]any
	keySet  map[string]bool
	Note    string
}

func (s *ISchemaServiceImpl) undoRepo(ctx context.Context, connectionID int32) (string, contract.DatabaseRepository, error) {
	connection, err := s.connectionRepo.Find(ctx, connectionID)
	if err != nil {
		return "", nil, err
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, s.cm)

	return connection.ConnectionType, repo, err
}

// CaptureWrite reads what a data change will touch before it runs.
func (s *ISchemaServiceImpl) CaptureWrite(ctx context.Context, req *dto.WritePreviewRequest) *WriteCapture {
	connectionType, repo, err := s.undoRepo(ctx, req.ConnectionID)
	if err != nil {
		return &WriteCapture{Note: err.Error()}
	}

	syntax := contract.SyntaxOf(connectionType)

	target, ok := sqlguard.ParseWriteTarget(syntax, req.SQL)
	if !ok {
		return &WriteCapture{Note: "the statement could not be read to prepare an undo"}
	}

	if target.Upsert {
		return &WriteCapture{Note: "the insert may also change rows that were there"}
	}

	capture := &WriteCapture{target: target, scope: targetScope(connectionType, req, target.Qualifier)}

	structure, err := repo.TableStructure(ctx, target.Table, capture.scope.Database, capture.scope.Schema)
	if err != nil || len(structure.Columns) == 0 {
		capture.Note = "the table could not be read"
		return capture
	}

	capture.keys = lo.FilterMap(structure.Columns, func(column contract.StructureColumn, _ int) (string, bool) {
		return column.Name, column.IsPrimaryKey
	})
	if len(capture.keys) == 0 && target.Kind != "DELETE" {
		capture.Note = "the table has no primary key"
		return capture
	}

	// The statement may spell a column in another case than the table does.
	for i, name := range target.SetColumns {
		column, found := lo.Find(structure.Columns, func(column contract.StructureColumn) bool { return strings.EqualFold(column.Name, name) })
		if !found {
			capture.Note = fmt.Sprintf("the column %s could not be found", name)
			return capture
		}

		capture.target.SetColumns[i] = column.Name
	}

	if target.Kind == "UPDATE" && lo.Some(capture.keys, capture.target.SetColumns) {
		capture.Note = "the change rewrites the primary key"
		return capture
	}

	if target.Kind == "INSERT" {
		capture.keySet, capture.Note = s.readKeys(ctx, connectionType, repo, capture)

		return capture
	}

	// The statement itself runs in the chat's scope, so its rows are read there and not in the target's.
	result, err := readRows(ctx, repo, req, target.SampleQuery(syntax, maxUndoRows+1), maxUndoRows+1)
	if err != nil {
		capture.Note = "the rows it touches could not be read"
		return capture
	}

	if len(result.Data) > maxUndoRows {
		capture.Note = fmt.Sprintf("it touches more than %d rows", maxUndoRows)
		return capture
	}

	capture.before = result.Data
	capture.columns = lo.Map(result.Columns, func(column contract.Column, _ int) string { return column.Name })

	return capture
}

// After marks the undo as incomplete when an earlier change of the same batch set a column this one picks its rows
// by: the rows were read before either ran, so it may touch rows that were not captured.
func (c *WriteCapture) After(earlier *WriteCapture) {
	if c.Note == "" && earlier.target.Kind == "UPDATE" && strings.EqualFold(earlier.target.Table, c.target.Table) && c.target.Picks(earlier.target.SetColumns) {
		c.Note = "an earlier change in this proposal decides which rows it touches"
	}
}

// targetScope is where the table of a statement lives: the schema or database written before its name, else the chat's.
func targetScope(connectionType string, req *dto.WritePreviewRequest, qualifier string) *dto.WritePreviewRequest {
	scope := *req

	switch {
	case contract.IsMysqlFamily(connectionType):
		scope.Database = lo.CoalesceOrEmpty(lo.EmptyableToPtr(qualifier), req.Database)
	case connectionType == contract.SQLServer:
		// SQL Server resolves a bare name in the login's default schema, whatever the chat has selected.
		scope.Schema = lo.EmptyableToPtr(qualifier)
	default:
		scope.Schema = lo.CoalesceOrEmpty(lo.EmptyableToPtr(qualifier), req.Schema)
	}

	return &scope
}

// readRows reads at most limit rows. A tool query or an editor page stops at far fewer, so the limit is always given.
func readRows(ctx context.Context, repo contract.DatabaseRepository, scope *dto.WritePreviewRequest, query string, limit int) (*contract.RawQueryResponse, error) {
	result, err := repo.RunRawQuery(ctx, &contract.RawQueryRequest{
		ConnectionID: scope.ConnectionID, Query: query, Database: scope.Database, Schema: scope.Schema, Limit: &limit, ReadOnly: true,
	})
	if err != nil {
		return nil, err
	}

	return result, databaseCore.CommandError(result)
}

func (s *ISchemaServiceImpl) readKeys(ctx context.Context, connectionType string, repo contract.DatabaseRepository, capture *WriteCapture) (map[string]bool, string) {
	keys := lo.Map(capture.keys, func(key string, _ int) string { return identifier(connectionType, key) })

	query := "SELECT " + strings.Join(keys, ", ") + " FROM " + capture.table(connectionType)
	if connectionType != contract.SQLServer {
		query += fmt.Sprintf(" LIMIT %d", maxTrackedKeys+1)
	}

	result, err := readRows(ctx, repo, capture.scope, query, maxTrackedKeys+1)
	if err != nil {
		return nil, "the table's keys could not be read"
	}

	if len(result.Data) > maxTrackedKeys {
		return nil, fmt.Sprintf("the table has more than %d rows to compare", maxTrackedKeys)
	}

	set := make(map[string]bool, len(result.Data))
	for _, row := range result.Data {
		set[keyOf(row, capture.keys)] = true
	}

	return set, ""
}

func (c *WriteCapture) table(connectionType string) string {
	return qualifiedTable(connectionType, lo.FromPtr(c.scope.Database), lo.FromPtr(c.scope.Schema), c.target.Table)
}

// WriteUndo builds the one statement that takes an applied data change back, or says why there is none.
func (s *ISchemaServiceImpl) WriteUndo(ctx context.Context, req *dto.WritePreviewRequest, capture *WriteCapture) (string, string) {
	if capture.Note != "" {
		return "", capture.Note
	}

	connectionType, repo, err := s.undoRepo(ctx, req.ConnectionID)
	if err != nil {
		return "", err.Error()
	}

	table := capture.table(connectionType)
	ident := func(name string) string { return identifier(connectionType, name) }

	match := func(row map[string]any) (string, bool) {
		parts := make([]string, 0, len(capture.keys))
		for _, key := range capture.keys {
			value, ok := literal(connectionType, row[key])
			if !ok {
				return "", false
			}

			parts = append(parts, ident(key)+" = "+value)
		}

		return "(" + strings.Join(parts, " AND ") + ")", true
	}

	switch capture.target.Kind {
	case "INSERT":
		after, note := s.readKeys(ctx, connectionType, repo, capture)
		if note != "" {
			return "", note
		}

		var predicates []string

		for key := range after {
			if capture.keySet[key] {
				continue
			}

			predicate, ok := match(decodeKey(key, capture.keys))
			if !ok {
				return "", "a key value could not be written back"
			}

			predicates = append(predicates, predicate)
		}

		switch {
		case len(predicates) == 0:
			return "", "it added no rows"
		case len(predicates) > maxUndoRows:
			return "", fmt.Sprintf("it added more than %d rows", maxUndoRows)
		}

		return "DELETE FROM " + table + " WHERE " + strings.Join(predicates, " OR "), ""
	case "DELETE":
		if len(capture.before) == 0 {
			return "", "it removed no rows"
		}

		rows := make([]string, 0, len(capture.before))
		for _, row := range capture.before {
			values := make([]string, 0, len(capture.columns))
			for _, column := range capture.columns {
				value, ok := literal(connectionType, row[column])
				if !ok {
					return "", fmt.Sprintf("the value of %s could not be written back", column)
				}

				values = append(values, value)
			}

			rows = append(rows, "("+strings.Join(values, ", ")+")")
		}

		columns := lo.Map(capture.columns, func(column string, _ int) string { return ident(column) })

		return "INSERT INTO " + table + " (" + strings.Join(columns, ", ") + ") VALUES " + strings.Join(rows, ", "), ""
	default:
		if len(capture.before) == 0 {
			return "", "it changed no rows"
		}

		predicates := make([]string, 0, len(capture.before))
		sets := make([]string, 0, len(capture.target.SetColumns))

		for _, row := range capture.before {
			predicate, ok := match(row)
			if !ok {
				return "", "a key value could not be written back"
			}

			predicates = append(predicates, predicate)
		}

		for _, column := range capture.target.SetColumns {
			cases := make([]string, 0, len(capture.before))
			for i, row := range capture.before {
				value, ok := literal(connectionType, row[column])
				if !ok {
					return "", fmt.Sprintf("the value of %s could not be written back", column)
				}

				cases = append(cases, "WHEN "+predicates[i]+" THEN "+value)
			}

			sets = append(sets, ident(column)+" = CASE "+strings.Join(cases, " ")+" ELSE "+ident(column)+" END")
		}

		return "UPDATE " + table + " SET " + strings.Join(sets, ", ") + " WHERE " + strings.Join(predicates, " OR "), ""
	}
}

func qualifiedTable(connectionType, database, schema, table string) string {
	switch {
	case contract.IsPostgresFamily(connectionType):
		return identifier(connectionType, lo.CoalesceOrEmpty(schema, "public")) + "." + identifier(connectionType, table)
	case contract.IsMysqlFamily(connectionType) && database != "":
		return identifier(connectionType, database) + "." + identifier(connectionType, table)
	case connectionType == contract.SQLServer && schema != "":
		return identifier(connectionType, schema) + "." + identifier(connectionType, table)
	default:
		return identifier(connectionType, table)
	}
}

// literal writes a value read from the database back as SQL. Binary values and
// anything unknown are refused rather than guessed.
func literal(connectionType string, value any) (string, bool) {
	switch v := value.(type) {
	case nil:
		return "NULL", true
	case bool:
		if connectionType == contract.SQLServer {
			return lo.Ternary(v, "1", "0"), true
		}

		return strings.ToUpper(strconv.FormatBool(v)), true
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
		return fmt.Sprintf("%d", v), true
	case float32, float64:
		return fmt.Sprintf("%v", v), true
	case time.Time:
		// PostgreSQL ignores the offset for a column without a time zone and needs it for one with.
		if contract.IsPostgresFamily(connectionType) {
			return quoteString(connectionType, v.Format("2006-01-02 15:04:05.999999-07:00")), true
		}

		return quoteString(connectionType, v.Format("2006-01-02 15:04:05.999999")), true
	case string:
		return quoteString(connectionType, v), true
	default:
		return "", false
	}
}

func quoteString(connectionType, value string) string {
	escaped := strings.ReplaceAll(value, "'", "''")
	if contract.IsMysqlFamily(connectionType) {
		escaped = strings.ReplaceAll(escaped, `\`, `\\`)
	}

	return "'" + escaped + "'"
}

// keyOf joins a row's key values into a map key; decodeKey reads it back.
func keyOf(row map[string]any, keys []string) string {
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, fmt.Sprintf("%T\x1f%v", row[key], row[key]))
	}

	return strings.Join(parts, "\x1e")
}

func decodeKey(key string, keys []string) map[string]any {
	row := map[string]any{}

	for i, part := range strings.Split(key, "\x1e") {
		kind, value, _ := strings.Cut(part, "\x1f")

		switch {
		case strings.HasPrefix(kind, "int") || strings.HasPrefix(kind, "uint"):
			n, _ := strconv.ParseInt(value, 10, 64)
			row[keys[i]] = n
		case strings.HasPrefix(kind, "float"):
			f, _ := strconv.ParseFloat(value, 64)
			row[keys[i]] = f
		case kind == "<nil>":
			row[keys[i]] = nil
		default:
			row[keys[i]] = value
		}
	}

	return row
}
