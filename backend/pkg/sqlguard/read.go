package sqlguard

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ErrNotRead marks a statement that is not exactly one SELECT.
var ErrNotRead = errors.New("exactly one SELECT is allowed")

// Syntax is what a guard must know of an engine's lexer to see the same words the engine sees.
type Syntax struct {
	dollarQuotes   bool // $tag$ … $tag$
	brackets       bool // [name]
	backslash      bool // \' inside a string
	hashComments   bool // # …
	nestedComments bool
	foldsNames     bool // an unquoted name means its lower case
	topRows        bool // no LIMIT
	dashSpace      bool // "--" is a comment only before a space
	// words are refused outside strings and quoted names; functions are refused when called, a trailing * is a prefix.
	words     []string
	functions []string
}

var (
	SyntaxPostgres = Syntax{
		dollarQuotes: true, nestedComments: true, foldsNames: true,
		functions: []string{
			"pg_read_*", "pg_ls_*", "pg_stat_file", "pg_terminate_backend", "pg_cancel_backend", "pg_reload_conf", "pg_rotate_logfile*",
			"pg_switch_*", "pg_create_*", "pg_drop_*", "pg_promote", "pg_backup_*", "pg_start_backup", "pg_stop_backup", "pg_sleep*",
			"pg_advisory_*", "pg_try_advisory_*", "pg_logical_*", "pg_replication_*", "pg_wal_replay_*", "pg_log_*", "pg_stat_reset*",
			"pg_file_*", "pg_notify", "lo_*", "dblink*", "set_config", "setval", "nextval", "query_to_xml*", "cursor_to_xml*",
		},
	}
	SyntaxMySQL = Syntax{
		backslash: true, hashComments: true, dashSpace: true,
		functions: []string{
			"load_file", "sleep", "benchmark", "get_lock", "release_lock", "release_all_locks", "master_pos_wait", "source_pos_wait",
			"sys_exec", "sys_eval",
		},
	}
	SyntaxSQLite     = Syntax{brackets: true, functions: []string{"load_extension", "readfile", "writefile", "edit", "fts3_tokenizer"}}
	SyntaxClickHouse = Syntax{
		dollarQuotes: true, backslash: true, hashComments: true,
		functions: []string{
			"url", "urlcluster", "file", "filecluster", "s3*", "gcs", "remote*", "mysql", "postgresql", "mongodb", "redis", "sqlite", "jdbc", "odbc", "hdfs*",
			"executable", "azureblobstorage*", "iceberg*", "deltalake*", "hudi*", "sleep*",
		},
	}
	// SyntaxSQLServer refuses words because T-SQL starts a new statement without a semicolon. All of them are
	// reserved there, so none can be an unquoted name.
	SyntaxSQLServer = Syntax{
		brackets: true, nestedComments: true, topRows: true,
		words: []string{
			"insert", "update", "delete", "merge", "drop", "alter", "create", "truncate", "exec", "execute", "grant", "revoke", "deny",
			"bulk", "backup", "restore", "shutdown", "kill", "dbcc", "use", "set", "declare", "waitfor", "openrowset", "openquery",
			"opendatasource", "reconfigure", "writetext", "updatetext", "begin", "commit", "rollback", "save", "tran", "transaction",
			"trigger", "while", "if", "goto", "print", "raiserror", "checkpoint", "setuser", "revert",
		},
	}
)

type tokenKind int

const (
	tokenSymbol tokenKind = iota
	tokenWord
	tokenName    // a quoted identifier
	tokenLiteral // a string or a number
)

type token struct {
	kind       tokenKind
	text       string // lower case; empty for a literal
	name       string // the identifier as written, without its quotes
	start, end int
}

// ReadStatement returns the one SELECT (or WITH … SELECT) in sql as the engine of syntax would read it, without
// the comments around it. It is the first of two locks: the driver also runs it in a read-only session.
func ReadStatement(syntax Syntax, sql string) (string, error) {
	// A lone CR ends a line comment on some engines and not on others.
	sql = strings.ReplaceAll(strings.ReplaceAll(sql, "\r\n", "\n"), "\r", "\n")
	runes := []rune(sql)

	tokens, err := syntax.tokens(runes)
	if err != nil {
		return "", err
	}

	for len(tokens) > 0 && tokens[len(tokens)-1].is(";") {
		tokens = tokens[:len(tokens)-1]
	}

	if len(tokens) == 0 || !tokens[0].is("select") && !tokens[0].is("with") {
		return "", ErrNotRead
	}

	for i, t := range tokens {
		switch {
		case t.is(";"), t.is("into"), t.kind == tokenWord && slices.Contains(syntax.words, t.text):
			return "", ErrNotRead
		case i+1 < len(tokens) && tokens[i+1].is("(") && matches(syntax.functions, t.text):
			return "", fmt.Errorf("%w: the function %s is not allowed here", ErrBlocked, t.text)
		}
	}

	statement := string(runes[tokens[0].start:tokens[len(tokens)-1].end])
	if classifySingle(statement) != ClassRead {
		return "", ErrNotRead
	}

	return statement, nil
}

// IsExpression reports whether every engine reads sql as one expression that stays inside the parentheses it is
// put in: no statement break, no comment left open, no parenthesis closed that it did not open.
func IsExpression(sql string) bool {
	for _, syntax := range []Syntax{SyntaxPostgres, SyntaxMySQL, SyntaxSQLite, SyntaxClickHouse, SyntaxSQLServer} {
		tokens, err := syntax.tokens([]rune(sql))
		if err != nil || len(tokens) == 0 {
			return false
		}

		depth := 0

		for _, t := range tokens {
			switch {
			case t.is(";"):
				return false
			case t.is("("):
				depth++
			case t.is(")"):
				if depth--; depth < 0 {
					return false
				}
			}
		}

		if depth != 0 {
			return false
		}
	}

	return true
}

func (t token) is(text string) bool { return t.kind != tokenName && t.text == text }

func matches(names []string, name string) bool {
	return slices.ContainsFunc(names, func(pattern string) bool {
		prefix, isPrefix := strings.CutSuffix(pattern, "*")

		return name == prefix || isPrefix && strings.HasPrefix(name, prefix)
	})
}

// tokens splits sql into words, quoted names and single symbols, dropping comments.
func (s Syntax) tokens(runes []rune) ([]token, error) {
	var tokens []token

	at := func(i int) rune {
		if i < len(runes) {
			return runes[i]
		}

		return 0
	}

	for i := 0; i < len(runes); {
		start, ch := i, runes[i]

		switch {
		case unicode.IsSpace(ch):
			i++

		case ch == '-' && at(i+1) == '-' && (!s.dashSpace || i+2 >= len(runes) || unicode.IsSpace(at(i+2))),
			ch == '#' && s.hashComments:
			for i < len(runes) && runes[i] != '\n' {
				i++
			}

		case ch == '/' && at(i+1) == '*':
			// MySQL and MariaDB run the text of /*! … */ and /*M! … */.
			if at(i+2) == '!' || at(i+2) == 'M' && at(i+3) == '!' {
				return nil, fmt.Errorf("%w: executable comments are not allowed", ErrBlocked)
			}

			depth := 1
			for i += 2; depth > 0; {
				switch {
				case i >= len(runes):
					return nil, fmt.Errorf("%w: unterminated comment", ErrBlocked)
				case runes[i] == '*' && at(i+1) == '/':
					depth--
					i += 2
				case s.nestedComments && runes[i] == '/' && at(i+1) == '*':
					depth++
					i += 2
				default:
					i++
				}
			}

		case ch == '\'' || ch == '"' || ch == '`' || ch == '[' && s.brackets:
			closing := ch
			if ch == '[' {
				closing = ']'
			}

			last := token{}
			if len(tokens) > 0 {
				last = tokens[len(tokens)-1]
			}

			// U&"…" can spell any name with escapes.
			if ch == '"' && last.is("&") && last.end == start && len(tokens) > 1 && tokens[len(tokens)-2].is("u") {
				return nil, fmt.Errorf("%w: escaped names are not allowed", ErrBlocked)
			}

			// Postgres reads backslashes only in E'…'.
			escapes := s.backslash || s.dollarQuotes && ch == '\'' && last.is("e") && last.end == start

			var name strings.Builder

			for i++; ; i++ {
				if i >= len(runes) {
					return nil, fmt.Errorf("%w: unterminated quote", ErrBlocked)
				}

				if runes[i] == '\\' && escapes && (ch != '`' || s.dollarQuotes) {
					i++

					continue
				}

				if runes[i] == closing {
					if at(i+1) != closing {
						break
					}

					i++
				}

				name.WriteRune(runes[i])
			}

			i++

			if ch == '\'' {
				tokens = append(tokens, token{kind: tokenLiteral, start: start, end: i})
			} else {
				tokens = append(tokens, token{kind: tokenName, text: strings.ToLower(name.String()), name: name.String(), start: start, end: i})
			}

		case ch == '$' && s.dollarQuotes:
			tag, ok := readDollarQuoteTag(runes, i)
			if !ok {
				tokens = append(tokens, token{text: "$", start: start, end: i + 1})
				i++

				continue
			}

			length := utf8.RuneCountInString(tag)
			rest := string(runes[i+length:])

			end := strings.Index(rest, tag)
			if end < 0 {
				return nil, fmt.Errorf("%w: unterminated quote", ErrBlocked)
			}

			i += 2*length + utf8.RuneCountInString(rest[:end])
			tokens = append(tokens, token{kind: tokenLiteral, start: start, end: i})

		// A number ends where its digits do: T-SQL reads 1DELETE and 1eDELETE as a number and a word.
		case ch >= '0' && ch <= '9':
			i = numberEnd(runes, i)
			tokens = append(tokens, token{kind: tokenLiteral, start: start, end: i})

		case ch == '_' || unicode.IsLetter(ch):
			for i < len(runes) && isWordRune(runes[i]) {
				i++
			}

			word := string(runes[start:i])
			tokens = append(tokens, token{kind: tokenWord, text: strings.ToLower(word), name: word, start: start, end: i})

		default:
			i++
			tokens = append(tokens, token{text: string(ch), start: start, end: i})
		}
	}

	return tokens, nil
}

func isWordRune(r rune) bool {
	return r == '_' || r == '$' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

func numberEnd(runes []rune, i int) int {
	digits := func(set string) {
		for i < len(runes) && strings.ContainsRune(set, runes[i]) {
			i++
		}
	}

	if runes[i] == '0' && i+1 < len(runes) && (runes[i+1] == 'x' || runes[i+1] == 'X') {
		i += 2

		digits("0123456789abcdefABCDEF")

		return i
	}

	digits("0123456789")

	if i < len(runes) && runes[i] == '.' {
		i++

		digits("0123456789")
	}

	if i < len(runes) && (runes[i] == 'e' || runes[i] == 'E') {
		i++
		if i < len(runes) && (runes[i] == '+' || runes[i] == '-') {
			i++
		}

		digits("0123456789")
	}

	return i
}
