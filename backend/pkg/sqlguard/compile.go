package sqlguard

import "slices"

// compiled are the statements an engine can be asked to compile. SQLite runs some others (PRAGMA) while it does.
var compiled = []string{"select", "with", "insert", "update", "delete", "merge", "replace", "values", "create", "alter", "drop", "truncate"}

// routines hold statements of their own.
var routines = []string{"procedure", "proc", "function", "trigger", "event", "package"}

// Compilable reports whether sql is one statement that the engine of syntax can check without running it.
func Compilable(syntax Syntax, sql string) bool {
	tokens, err := syntax.tokens([]rune(sql))
	if err != nil {
		return false
	}

	for len(tokens) > 0 && tokens[len(tokens)-1].is(";") {
		tokens = tokens[:len(tokens)-1]
	}

	if len(tokens) == 0 || !slices.Contains(compiled, tokens[0].text) {
		return false
	}

	isDDL := slices.Contains([]string{"create", "alter", "drop", "truncate"}, tokens[0].text)
	// SQL Server compiles DDL only by running it.
	if isDDL && syntax.topRows {
		return false
	}

	return !slices.ContainsFunc(tokens, func(t token) bool {
		return t.is(";") || isDDL && slices.ContainsFunc(routines, t.is)
	})
}
