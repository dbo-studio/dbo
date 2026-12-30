package databaseCore

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mattn/go-sqlite3"
	mssql "github.com/microsoft/go-mssqldb"
	"github.com/samber/lo"
)

// statementError is a failure of one statement of a script.
type statementError struct {
	index, total int
	err          error
}

func (e *statementError) Error() string {
	return fmt.Sprintf("statement %d of %d: %v", e.index+1, e.total, e.err)
}

func (e *statementError) Unwrap() error { return e.err }

// explainError is a failure of a statement that went out behind an EXPLAIN prefix.
type explainError struct {
	prefix string
	err    error
}

func (e *explainError) Error() string { return e.err.Error() }

func (e *explainError) Unwrap() error { return e.err }

// place is what a driver said about a failure. offset is in bytes of the statement, line starts at 1.
type place struct {
	offset *int
	line   int
	name   string
	hint   string
}

var (
	mysqlSyntaxPattern      = regexp.MustCompile(`(?s)near '(.*)' at line (\d+)$`)
	quotedNamePattern       = regexp.MustCompile(`['"]([^'"]+)['"]`)
	mssqlBeforeNamePattern  = regexp.MustCompile(`^'([^']+)' is not a recognized`)
	sqliteNamePattern       = regexp.MustCompile(`(?:no such \w+|has no column named|ambiguous column name):? (.+)$`)
	clickhousePlacePattern  = regexp.MustCompile(`failed at position (\d+)`)
	clickhouseNamePattern   = regexp.MustCompile("(?i)(?:identifier|function with name|column|table) [`']([^`']+)[`']")
	clickhouseTablePattern  = regexp.MustCompile(`Table (\S+) does not exist`)
	clickhouseFamilyPattern = regexp.MustCompile(`Unknown data type family: (\w+)`)
)

// mysqlNearLimit is how much of the remaining text MySQL repeats in a syntax error.
const mysqlNearLimit = 80

// ErrorLocation says where in query the database found the error. It is nil when the database did not answer
// (a lost connection).
func ErrorLocation(syntax sqlguard.Syntax, query string, err error) *dto.QueryErrorAt {
	start, statement := 0, query

	var failed *statementError

	parts := sqlguard.SplitToRun(syntax, query)
	if errors.As(err, &failed) || len(parts) == 1 {
		index := 0
		if failed != nil {
			index = failed.index
		}

		// The parts are cut from the query in order.
		for i := 0; i <= index && i < len(parts); i++ {
			start += strings.Index(query[start:], parts[i])
			statement = parts[i]

			if i < index {
				start += len(statement)
			}
		}
	}

	sent := statement
	if failed == nil {
		// Not split: the text went out as written, with what surrounds the statement.
		sent = query
	}

	var explained *explainError

	prefix := ""
	if errors.As(err, &explained) {
		prefix = explained.prefix
	}

	found := driverPlace(prefix+sent, err)
	if found == nil {
		return nil
	}

	if found.offset != nil {
		found.offset = lo.ToPtr(*found.offset - len(prefix))
	}

	at := &dto.QueryErrorAt{
		Start: editorLength(query[:start]),
		End:   editorLength(query[:start+len(statement)]),
		Name:  found.name,
		Hint:  found.hint,
	}

	base := lo.Ternary(failed == nil, 0, start)
	if found.offset != nil {
		at.Offset = lo.ToPtr(editorLength(query[:base+min(max(*found.offset, 0), len(sent))]))
	}

	if found.line > 0 {
		from, to := lineBounds(sent, found.line)
		at.Line = []int{editorLength(query[:base+from]), editorLength(query[:base+to])}
	}

	return narrowToLine(syntax, query, statement, start, at)
}

// narrowToLine picks the statement of a batch sent in one piece by the line of the error.
func narrowToLine(syntax sqlguard.Syntax, query, batch string, start int, at *dto.QueryErrorAt) *dto.QueryErrorAt {
	parts := sqlguard.Split(syntax, batch)
	if len(parts) < 2 || len(at.Line) == 0 {
		return at
	}

	var onLine [][]int

	for _, part := range parts {
		start += strings.Index(query[start:], part)
		from, to := editorLength(query[:start]), editorLength(query[:start+len(part)])
		start += len(part)

		if from <= at.Line[1] && to >= at.Line[0] {
			onLine = append(onLine, []int{from, to})
		}
	}

	if len(onLine) == 1 {
		at.Start, at.End = onLine[0][0], onLine[0][1]
	}

	return at
}

// MoveErrorLocation turns places in a paged query, which starts with the statement and ends with an added LIMIT,
// into places in the original text around that statement.
func MoveErrorLocation(syntax sqlguard.Syntax, at *dto.QueryErrorAt, original string) *dto.QueryErrorAt {
	if at == nil {
		return nil
	}

	statement := sqlguard.Split(syntax, original)[0]
	before := strings.Index(original, statement)
	start, end := editorLength(original[:before]), editorLength(original[:before+len(statement)])

	moved := *at
	moved.Start, moved.End = start, end

	if at.Offset != nil {
		moved.Offset = lo.ToPtr(min(start+*at.Offset, end))
	}

	moved.Line = lo.Map(at.Line, func(position, _ int) int { return min(start+position, end) })

	return &moved
}

func driverPlace(sent string, err error) *place {
	var (
		pg   *pgconn.PgError
		my   *mysql.MySQLError
		lite sqlite3.Error
		ms   mssql.Error
		ch   *clickhouse.Exception
	)

	switch {
	case errors.As(err, &pg):
		return postgresPlace(sent, pg)
	case errors.As(err, &my):
		return mysqlPlace(sent, my)
	case errors.As(err, &lite):
		return sqlitePlace(sent, lite)
	case errors.As(err, &ms):
		return mssqlPlace(ms)
	case errors.As(err, &ch):
		return clickhousePlace(sent, ch)
	default:
		return nil
	}
}

func postgresPlace(sent string, err *pgconn.PgError) *place {
	found := &place{hint: err.Hint}

	if err.Position > 0 {
		runes := []rune(sent)
		found.offset = lo.ToPtr(len(string(runes[:min(int(err.Position)-1, len(runes))])))
	}

	return found
}

func mysqlPlace(sent string, err *mysql.MySQLError) *place {
	if match := mysqlSyntaxPattern.FindStringSubmatch(err.Message); match != nil {
		near := match[1]
		if strings.HasSuffix(sent, near) {
			return &place{offset: lo.ToPtr(len(sent) - len(near))}
		}

		line, _ := strconv.Atoi(match[2])
		from, to := lineBounds(sent, line)

		// Cut at the limit: the text is found only when it stands once on its line.
		first := strings.Index(sent[from:], near)
		if len([]rune(near)) >= mysqlNearLimit && first >= 0 && from+first <= to &&
			!strings.Contains(sent[from+first+1:], near) {
			return &place{offset: lo.ToPtr(from + first)}
		}

		return &place{}
	}

	switch err.Number {
	case 1052, 1054, 1072, 1091, 1109, 1146, 1305, 1049, 1051:
		return &place{name: firstName(quotedNamePattern, err.Message, "FUNCTION ", "PROCEDURE ")}
	default:
		return &place{}
	}
}

func sqlitePlace(sent string, err sqlite3.Error) *place {
	if offset := err.SQLOffset(); offset >= 0 {
		return &place{offset: &offset}
	}

	if err.Error() == "incomplete input" {
		return &place{offset: lo.ToPtr(len(sent))}
	}

	if match := sqliteNamePattern.FindStringSubmatch(err.Error()); match != nil {
		return &place{name: match[1]}
	}

	return &place{}
}

func mssqlPlace(err mssql.Error) *place {
	// The first error is the cause; the ones after it follow from it.
	if len(err.All) > 0 {
		err = err.All[0]
	}

	// Inside a procedure or trigger the line counts in its text, not in this one.
	if err.ProcName != "" {
		return &place{}
	}

	found := &place{line: int(err.LineNo)}

	switch err.Number {
	case 102, 105, 156, 195, 207, 208, 209, 2715, 2812, 4104:
		found.name = firstName(quotedNamePattern, err.Message)
	}

	if match := mssqlBeforeNamePattern.FindStringSubmatch(err.Message); match != nil {
		found.name = match[1]
	}

	return found
}

func clickhousePlace(sent string, err *clickhouse.Exception) *place {
	if match := clickhousePlacePattern.FindStringSubmatch(err.Message); match != nil {
		position, _ := strconv.Atoi(match[1])

		return &place{offset: lo.ToPtr(min(position-1, len(sent)))}
	}

	for _, pattern := range []*regexp.Regexp{clickhouseNamePattern, clickhouseTablePattern, clickhouseFamilyPattern} {
		if match := pattern.FindStringSubmatch(err.Message); match != nil {
			return &place{name: strings.Trim(match[1], "`.")}
		}
	}

	return &place{}
}

func firstName(pattern *regexp.Regexp, message string, bare ...string) string {
	for _, prefix := range bare {
		if rest, ok := strings.CutPrefix(message, prefix); ok {
			return strings.Fields(rest)[0]
		}
	}

	if match := pattern.FindStringSubmatch(message); match != nil {
		return match[1]
	}

	return ""
}

// lineBounds returns where the line (from 1) starts and ends in text.
func lineBounds(text string, line int) (int, int) {
	start := 0

	for range line - 1 {
		next := strings.IndexByte(text[start:], '\n')
		if next < 0 {
			break
		}

		start += next + 1
	}

	if end := strings.IndexByte(text[start:], '\n'); end >= 0 {
		return start, start + end
	}

	return start, len(text)
}

// editorLength counts text the way the editor does, in UTF-16 units.
func editorLength(text string) int {
	return len(utf16.Encode([]rune(text)))
}
