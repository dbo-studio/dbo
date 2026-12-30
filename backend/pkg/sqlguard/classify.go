package sqlguard

import (
	"regexp"
	"strings"
	"unicode"

	"github.com/blastrain/vitess-sqlparser/sqlparser"
)

type Class string

const (
	ClassRead            Class = "read"
	ClassWriteDML        Class = "write_dml"
	ClassDangerousDML    Class = "dangerous_dml"
	ClassDDL             Class = "ddl"
	ClassCatastrophicDDL Class = "catastrophic_ddl"
	ClassUnknown         Class = "unknown"
)

var (
	wherePattern    = regexp.MustCompile(`(?i)\bwhere\b`)
	dropPattern     = regexp.MustCompile(`(?i)^\s*drop\b`)
	truncatePattern = regexp.MustCompile(`(?i)^\s*truncate\b`)
	alterPattern    = regexp.MustCompile(`(?i)^\s*alter\b`)
	createPattern   = regexp.MustCompile(`(?i)^\s*create\b`)
	insertPattern   = regexp.MustCompile(`(?i)^\s*insert\b`)
	updatePattern   = regexp.MustCompile(`(?i)^\s*update\b`)
	deletePattern   = regexp.MustCompile(`(?i)^\s*delete\b`)
	selectPattern   = regexp.MustCompile(`(?i)^\s*(with\b[\s\S]+)?select\b`)
	explainPattern  = regexp.MustCompile(`(?i)^\s*(explain|show|pragma|describe|desc)\b`)
	// SELECT ... INTO creates a table (Postgres) or writes a file or variables (MySQL); it is not a read.
	selectIntoPattern    = regexp.MustCompile(`(?is)^\s*(?:with\b.*\)\s*)?select\b.*\binto\b`)
	stringLiteralPattern = regexp.MustCompile(`'(?:[^']|'')*'`)
	writableCTEPattern   = regexp.MustCompile(`(?i)\bwith\b[\s\S]*?\bas\s*\([\s\S]*?\b(delete|insert|update|drop|truncate|alter|create)\b`)
	catastrophicPattern  = regexp.MustCompile(`(?i)\b(drop|truncate)\b`)
)

// Classification is the result of classifying one or more statements.
type Classification struct {
	Class      Class    `json:"class"`
	Statements []string `json:"statements,omitempty"`
}

// Rank returns relative risk (higher = more dangerous).
func (c Class) Rank() int {
	switch c {
	case ClassRead:
		return 0
	case ClassWriteDML:
		return 1
	case ClassDDL:
		return 2
	case ClassDangerousDML:
		return 3
	case ClassUnknown:
		return 4
	case ClassCatastrophicDDL:
		return 5
	default:
		return 4
	}
}

// ClassifySQL classifies a SQL batch. The highest-risk statement wins.
func ClassifySQL(syntax Syntax, sql string) Classification {
	trimmed := strings.TrimSpace(sql)
	if trimmed == "" {
		return Classification{Class: ClassUnknown}
	}

	parts := Split(syntax, trimmed)

	best := Classification{Class: ClassRead, Statements: parts}
	for _, part := range parts {
		class := classifySingle(part)
		if class.Rank() > best.Class.Rank() {
			best.Class = class
		}
	}

	return best
}

// ClassifyAction maps Object Form action names to a risk class.
func ClassifyAction(action string) Class {
	switch action {
	case "dropDatabase", "dropSchema", "dropTable", "dropView",
		"dropMaterializedView", "dropIndex", "dropSequence", "dropType",
		"dropFunction", "dropProcedure", "dropEvent", "dropUser":
		if action == "dropIndex" || action == "dropSequence" {
			return ClassDDL
		}

		return ClassCatastrophicDDL
	case "createDatabase", "editDatabase", "createCollection", "editCollection", "createUser", "editUser", "createSchema", "editSchema",
		"createTable", "editTable", "createView", "editView",
		"createMaterializedView", "editMaterializedView",
		"createIndex", "editIndex", "createSequence", "editSequence",
		"createType", "editType", "createFunction", "editFunction",
		"createProcedure", "editProcedure", "createEvent", "editEvent",
		"refreshMaterializedView", "refreshMaterializedViewNoData", "rename":
		return ClassDDL
	default:
		return ClassUnknown
	}
}

func readDollarQuoteTag(runes []rune, start int) (string, bool) {
	// A $ inside a name (a$$) quotes nothing, and a tag cannot start with a digit ($1 is a parameter).
	if start+1 >= len(runes) || runes[start] != '$' || start > 0 && isWordRune(runes[start-1]) || unicode.IsDigit(runes[start+1]) {
		return "", false
	}

	end := start + 1
	for end < len(runes) && (runes[end] == '_' || unicode.IsLetter(runes[end]) || unicode.IsDigit(runes[end])) {
		end++
	}

	if end >= len(runes) || runes[end] != '$' {
		return "", false
	}

	return string(runes[start : end+1]), true
}

func classifySingle(sql string) Class {
	trimmed := strings.TrimSpace(sql)
	if trimmed == "" {
		return ClassUnknown
	}

	if dropPattern.MatchString(trimmed) || truncatePattern.MatchString(trimmed) {
		return ClassCatastrophicDDL
	}

	// Writable CTEs (WITH x AS (DELETE ... RETURNING ...) SELECT ...) parse as
	// plain selects but mutate data; classify them by their mutating body.
	if hasWritableCTE(trimmed) {
		if catastrophicPattern.MatchString(trimmed) {
			return ClassCatastrophicDDL
		}

		return ClassWriteDML
	}

	if selectIntoPattern.MatchString(stringLiteralPattern.ReplaceAllString(trimmed, "''")) {
		return ClassDDL
	}

	stmt, err := Parse(trimmed)
	if err == nil {
		return classifyParsed(stmt, trimmed)
	}

	return classifyHeuristic(trimmed)
}

func classifyParsed(stmt sqlparser.Statement, raw string) Class {
	switch s := stmt.(type) {
	case *sqlparser.Select:
		return ClassRead
	case *sqlparser.Insert:
		return ClassWriteDML
	case *sqlparser.Update:
		if s.Where == nil && !wherePattern.MatchString(raw) {
			return ClassDangerousDML
		}

		return ClassWriteDML
	case *sqlparser.Delete:
		if s.Where == nil && !wherePattern.MatchString(raw) {
			return ClassDangerousDML
		}

		return ClassWriteDML
	case *sqlparser.DDL:
		action := strings.ToLower(s.Action)
		if action == "drop" || action == "truncate" {
			return ClassCatastrophicDDL
		}

		return ClassDDL
	default:
		return classifyHeuristic(raw)
	}
}

func classifyHeuristic(sql string) Class {
	switch {
	case explainPattern.MatchString(sql) || selectPattern.MatchString(sql):
		return ClassRead
	case dropPattern.MatchString(sql) || truncatePattern.MatchString(sql):
		return ClassCatastrophicDDL
	case alterPattern.MatchString(sql) || createPattern.MatchString(sql):
		return ClassDDL
	case deletePattern.MatchString(sql) || updatePattern.MatchString(sql):
		if !wherePattern.MatchString(sql) {
			return ClassDangerousDML
		}

		return ClassWriteDML
	case insertPattern.MatchString(sql):
		return ClassWriteDML
	default:
		return ClassUnknown
	}
}

func hasWritableCTE(sql string) bool {
	return writableCTEPattern.MatchString(sql)
}
