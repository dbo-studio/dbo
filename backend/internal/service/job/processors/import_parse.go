package processors

import (
	"fmt"
	"sort"
	"strings"

	"github.com/blastrain/vitess-sqlparser/sqlparser"
	"github.com/dbo-studio/dbo/pkg/csv"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/goccy/go-json"
)

// ParseImportFile reads an import file into rows and the column names found in it.
// delimiter only matters for csv and may be empty.
func ParseImportFile(syntax sqlguard.Syntax, format, delimiter string, data []byte) (rows [][]string, columns []string, err error) {
	switch format {
	case "csv":
		var comma rune
		if delimiter != "" {
			comma = []rune(delimiter)[0]
		}

		return csv.Reader(string(data), comma)
	case "json":
		return parseJSONFile(data)
	case "sql":
		return parseSQLFile(syntax, data)
	default:
		return nil, nil, fmt.Errorf("unsupported file format: %s", format)
	}
}

// ApplyImportMapping keeps the mapped file columns and renames them to their table columns.
// A nil mapping keeps the file as it is. Two file columns may not feed one table column.
func ApplyImportMapping(rows [][]string, columns []string, mapping map[string]string) ([][]string, []string, error) {
	if mapping == nil {
		return rows, columns, nil
	}

	var (
		keep   []int
		target []string
		used   = map[string]bool{}
	)

	for i, col := range columns {
		to := mapping[col]
		if to == "" {
			continue
		}

		if used[to] {
			return nil, nil, fmt.Errorf("column %q is mapped more than once", to)
		}

		used[to] = true

		keep = append(keep, i)
		target = append(target, to)
	}

	if len(keep) == 0 {
		return nil, nil, fmt.Errorf("no column is mapped to the table")
	}

	out := make([][]string, len(rows))

	for r, row := range rows {
		picked := make([]string, len(keep))

		for j, i := range keep {
			if i < len(row) {
				picked[j] = row[i]
			}
		}

		out[r] = picked
	}

	return out, target, nil
}

func parseSQLFile(syntax sqlguard.Syntax, fileData []byte) ([][]string, []string, error) {
	statements := sqlguard.Split(syntax, string(fileData))
	if len(statements) == 0 {
		return nil, nil, fmt.Errorf("empty SQL file")
	}

	var (
		columns []string
		rows    [][]string
	)

	for i, statement := range statements {
		stmt := stripLeadingSQLComments(statement)
		if stmt == "" {
			continue
		}

		parsed, err := sqlguard.Parse(stmt)
		if err != nil {
			return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
		}

		insertStmt, ok := parsed.(*sqlparser.Insert)
		if !ok {
			return nil, nil, fmt.Errorf("statement %d: not an INSERT statement", i+1)
		}

		stmtColumns := make([]string, 0, len(insertStmt.Columns))
		for _, col := range insertStmt.Columns {
			stmtColumns = append(stmtColumns, col.String())
		}

		if columns == nil {
			columns = stmtColumns
		}

		values, ok := insertStmt.Rows.(sqlparser.Values)
		if !ok {
			return nil, nil, fmt.Errorf("statement %d: INSERT has no VALUES", i+1)
		}

		for _, rowTuple := range values {
			row := make([]string, 0, len(rowTuple))
			for _, expr := range rowTuple {
				row = append(row, sqlparser.String(expr))
			}

			rows = append(rows, row)
		}
	}

	if columns == nil {
		return nil, nil, fmt.Errorf("not an INSERT statement")
	}

	return rows, columns, nil
}

func parseJSONFile(fileData []byte) ([][]string, []string, error) {
	var jsonData []map[string]any
	if err := json.Unmarshal(fileData, &jsonData); err != nil {
		return nil, nil, fmt.Errorf("failed to parse JSON: %w", err)
	}

	if len(jsonData) == 0 {
		return nil, nil, fmt.Errorf("empty JSON file")
	}

	seen := map[string]bool{}

	var columns []string

	for _, row := range jsonData {
		for key := range row {
			if !seen[key] {
				seen[key] = true
				columns = append(columns, key)
			}
		}
	}

	sort.Strings(columns)

	rows := make([][]string, 0, len(jsonData))

	for _, row := range jsonData {
		rowData := make([]string, len(columns))
		for i, colName := range columns {
			rowData[i] = helper.FormatSQLValue(row[colName])
		}

		rows = append(rows, rowData)
	}

	return rows, columns, nil
}

func stripLeadingSQLComments(statement string) string {
	s := strings.TrimSpace(statement)

	for s != "" {
		switch {
		case strings.HasPrefix(s, "--"):
			_, rest, found := strings.Cut(s, "\n")
			if !found {
				return ""
			}

			s = strings.TrimSpace(rest)
		case strings.HasPrefix(s, "/*"):
			end := strings.Index(s, "*/")
			if end < 0 {
				return ""
			}

			s = strings.TrimSpace(s[end+2:])
		default:
			return s
		}
	}

	return s
}
