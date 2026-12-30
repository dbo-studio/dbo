package processors

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/dbo-studio/dbo/pkg/csv"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"sort"
)

const previewRows = 5

func openImportFile(path string) (*os.File, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, err
	}

	info, err := f.Stat()
	if err != nil {
		_ = f.Close()

		return nil, 0, err
	}

	return f, info.Size(), nil
}

func csvComma(delimiter string) rune {
	if delimiter == "" {
		return 0
	}

	return []rune(delimiter)[0]
}

// previewCSV streams the file, keeping the first rows and counting the rest.
// PreviewCSV streams the file, keeping the first rows and counting the rest.
func PreviewCSV(path, delimiter string) (columns []string, rows [][]string, total int, err error) {
	return previewCSV(path, delimiter)
}

func previewCSV(path, delimiter string) (columns []string, rows [][]string, total int, err error) {
	f, _, err := openImportFile(path)
	if err != nil {
		return nil, nil, 0, err
	}

	defer func() { _ = f.Close() }()

	err = csv.Stream(f, csvComma(delimiter), func(headers []string, row []string) error {
		if row == nil {
			columns = headers

			return nil
		}

		total++

		if len(rows) < previewRows {
			rows = append(rows, row)
		}

		return nil
	})

	return columns, rows, total, err
}

// PreviewJSON streams a JSON array, keeping the first rows and counting the rest.
func PreviewJSON(path string) (columns []string, rows [][]string, total int, err error) {
	return previewJSON(path)
}

func previewJSON(path string) (columns []string, rows [][]string, total int, err error) {
	f, _, err := openImportFile(path)
	if err != nil {
		return nil, nil, 0, err
	}

	defer func() { _ = f.Close() }()

	seen := map[string]bool{}

	err = streamJSONArray(f, func(obj map[string]any) error {
		for key := range obj {
			if !seen[key] {
				seen[key] = true
				columns = append(columns, key)
			}
		}

		return nil
	})
	if err != nil {
		return nil, nil, 0, err
	}

	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, nil, 0, err
	}

	sortStrings(columns)

	err = streamJSONArray(f, func(obj map[string]any) error {
		total++

		if len(rows) >= previewRows {
			return nil
		}

		row := make([]string, len(columns))
		for i, col := range columns {
			row[i] = helper.FormatSQLValue(obj[col])
		}

		rows = append(rows, row)

		return nil
	})

	return columns, rows, total, err
}

// PreviewSQLInserts reads INSERT statements for a single-table SQL import.
func PreviewSQLInserts(syntax sqlguard.Syntax, path string) (columns []string, rows [][]string, total int, statements int, err error) {
	return previewSQLInserts(syntax, path)
}

func previewSQLInserts(syntax sqlguard.Syntax, path string) (columns []string, rows [][]string, total int, statements int, err error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, 0, 0, err
	}

	parsedRows, parsedCols, err := parseSQLFile(syntax, raw)
	if err != nil {
		return nil, nil, 0, 0, err
	}

	statements = len(sqlguard.Split(syntax, string(raw)))
	if len(parsedRows) > previewRows {
		return parsedCols, parsedRows[:previewRows], len(parsedRows), statements, nil
	}

	return parsedCols, parsedRows, len(parsedRows), statements, nil
}

// PreviewSQLDump counts statements and lists tables named by CREATE/INSERT.
func PreviewSQLDump(syntax sqlguard.Syntax, path string) (statements int, tables []string, err error) {
	return previewSQLDump(syntax, path)
}

func previewSQLDump(syntax sqlguard.Syntax, path string) (statements int, tables []string, err error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, nil, err
	}

	seen := map[string]bool{}

	for _, statement := range sqlguard.Split(syntax, string(raw)) {
		stmt := stripLeadingSQLComments(statement)
		if stmt == "" {
			continue
		}

		statements++

		if name := sqlTargetTable(stmt); name != "" && !seen[strings.ToLower(name)] {
			seen[strings.ToLower(name)] = true
			tables = append(tables, name)
		}
	}

	return statements, tables, nil
}

func sqlTargetTable(statement string) string {
	upper := strings.ToUpper(strings.TrimSpace(statement))
	fields := strings.Fields(statement)

	switch {
	case strings.HasPrefix(upper, "INSERT INTO") && len(fields) >= 3:
		return unquoteIdent(fields[2])
	case strings.HasPrefix(upper, "CREATE TABLE"):
		rest := strings.TrimSpace(statement[len("CREATE TABLE"):])
		if strings.HasPrefix(strings.ToUpper(rest), "IF NOT EXISTS") {
			rest = strings.TrimSpace(rest[len("IF NOT EXISTS"):])
		}

		name, _, _ := strings.Cut(rest, "(")
		name = strings.TrimSpace(name)

		if i := strings.LastIndex(name, "."); i >= 0 {
			name = name[i+1:]
		}

		return unquoteIdent(name)
	default:
		return ""
	}
}

func unquoteIdent(name string) string {
	name = strings.TrimSpace(name)
	name = strings.Trim(name, "`\"[]")

	return name
}

// ListZipFiles returns csv/json member names in a zip.
func ListZipFiles(path string) ([]string, error) {
	return listZipFiles(path)
}

func listZipFiles(path string) ([]string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = zr.Close() }()

	var files []string

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}

		base := filepath.Base(f.Name)
		if strings.HasPrefix(base, ".") {
			continue
		}

		ext := strings.ToLower(filepath.Ext(base))
		if ext != ".csv" && ext != ".json" {
			continue
		}

		files = append(files, f.Name)
	}

	return files, nil
}

// ExtractZipEntry writes one zip member to dest.
func ExtractZipEntry(archive, name, dest string) error {
	return extractZipNamed(archive, name, dest)
}

func extractZipNamed(archive, name, dest string) error {
	zr, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}

	defer func() { _ = zr.Close() }()

	for _, f := range zr.File {
		if f.Name != name {
			continue
		}

		return extractZipEntry(f, dest)
	}

	return fmt.Errorf("zip member %s not found", name)
}

func extractZipEntry(f *zip.File, dest string) error {
	in, err := f.Open()
	if err != nil {
		return err
	}

	defer func() { _ = in.Close() }()

	out, err := os.Create(dest)
	if err != nil {
		return err
	}

	defer func() { _ = out.Close() }()

	_, err = io.Copy(out, io.LimitReader(in, helper.MaxUploadSize+1))

	return err
}

func streamJSONArray(r io.Reader, fn func(map[string]any) error) error {
	dec := json.NewDecoder(r)

	tok, err := dec.Token()
	if err != nil {
		return fmt.Errorf("failed to parse JSON: %w", err)
	}

	delim, ok := tok.(json.Delim)
	if !ok || delim != '[' {
		return fmt.Errorf("JSON import expects an array of objects")
	}

	n := 0

	for dec.More() {
		var obj map[string]any
		if err := dec.Decode(&obj); err != nil {
			return fmt.Errorf("failed to parse JSON: %w", err)
		}

		if err := fn(obj); err != nil {
			return err
		}

		n++
	}

	if _, err := dec.Token(); err != nil {
		return fmt.Errorf("failed to parse JSON: %w", err)
	}

	if n == 0 {
		return fmt.Errorf("empty JSON file")
	}

	return nil
}

func sortStrings(values []string) {
	sort.Strings(values)
}

// TableNameFromFile is the default target table for a zip member.
func TableNameFromFile(name string) string {
	return tableNameFromFile(name)
}

func tableNameFromFile(name string) string {
	base := filepath.Base(name)
	ext := filepath.Ext(base)

	return strings.TrimSuffix(base, ext)
}
