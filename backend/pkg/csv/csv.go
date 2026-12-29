package csv

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strings"
)

// Reader parses CSV with a header row. A zero delimiter means a comma.
func Reader(data string, delimiter rune) (rows [][]string, headers []string, err error) {
	reader := csv.NewReader(strings.NewReader(data))
	if delimiter != 0 {
		reader.Comma = delimiter
	}

	allRows, err := reader.ReadAll()
	if err != nil {
		return nil, nil, err
	}

	if len(allRows) == 0 {
		return nil, nil, errors.New("empty CSV file")
	}

	headers = allRows[0]
	rows = allRows[1:]

	return rows, headers, nil
}

// Stream reads a CSV from r, calling fn once with the header and then once per
// data row. The whole file is never held in memory.
func Stream(r io.Reader, delimiter rune, fn func(headers []string, row []string) error) error {
	reader := csv.NewReader(r)
	if delimiter != 0 {
		reader.Comma = delimiter
	}

	headers, err := reader.Read()
	if err != nil {
		if errors.Is(err, io.EOF) {
			return errors.New("empty CSV file")
		}

		return err
	}

	if err := fn(headers, nil); err != nil {
		return err
	}

	for {
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}

		if err != nil {
			return err
		}

		if err := fn(headers, row); err != nil {
			return err
		}
	}
}

func Writer(headers []string, rows []map[string]any) string {
	return Header(headers) + Rows(headers, rows)
}

// Header returns the CSV header line; with Rows it lets callers stream a file
// chunk by chunk instead of building it in memory.
func Header(headers []string) string {
	var content strings.Builder

	for i, col := range headers {
		content.WriteString(csvEscapeCell(col))

		if i < len(headers)-1 {
			content.WriteString(",")
		}
	}

	content.WriteString("\n")

	return content.String()
}

func Rows(headers []string, rows []map[string]any) string {
	var content strings.Builder

	for _, row := range rows {
		for i := range headers {
			value := row[headers[i]]

			switch v := value.(type) {
			case nil:
				content.WriteString("NULL")
			default:
				strValue := fmt.Sprintf("%v", v)
				content.WriteString(csvEscapeCell(strValue))
			}

			if i < len(headers)-1 {
				content.WriteString(",")
			}
		}

		content.WriteString("\n")
	}

	return content.String()
}

// GuardFormula neutralizes spreadsheet formula injection: values starting with =, +, -, @, tab or CR would be
// interpreted as formulas by Excel/LibreOffice when the export is opened.
func GuardFormula(value string) string {
	if value != "" && needsFormulaGuard(value) {
		return "'" + value
	}

	return value
}

// csvEscapeCell guards against formulas and quotes the cell when needed.
func csvEscapeCell(value string) string {
	value = GuardFormula(value)

	if strings.ContainsAny(value, ",\"\n\r") {
		return fmt.Sprintf("\"%s\"", strings.ReplaceAll(value, "\"", "\"\""))
	}

	return value
}

func needsFormulaGuard(value string) bool {
	switch value[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return true
	default:
		return false
	}
}
