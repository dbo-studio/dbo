package sqlguard

import (
	"slices"
	"strings"
)

// Split cuts a script into its statements, the way the engine of syntax reads it. A statement keeps the comments before
// it; what is only comments is not a statement. The BEGIN … END body of a routine is not cut.
func Split(syntax Syntax, sql string) []string {
	return split(syntax, sql, false)
}

// SplitToRun is Split for a script that is sent statement by statement. A T-SQL variable lives until its batch ends, so
// from the first DECLARE on the script stays in one piece.
func SplitToRun(syntax Syntax, sql string) []string {
	return split(syntax, sql, syntax.batchVariables)
}

func split(syntax Syntax, sql string, keepsVariables bool) []string {
	runes := []rune(sql)
	parts := make([]string, 0, 4)

	var (
		start, end int
		isOpen     bool // the statement at start has a token
		isBatch    bool
		body       routineBody
	)

	flush := func() {
		if isOpen {
			parts = append(parts, strings.TrimSpace(string(runes[start:end])))
		}
	}

	err := syntax.scan(runes, func(t token) {
		if t.is(";") && !isBatch && body.depth == 0 {
			flush()

			start, isOpen, body = t.end, false, routineBody{}

			return
		}

		isBatch = isBatch || keepsVariables && !isOpen && t.is("declare")
		body.read(syntax, t)
		isOpen, end = true, t.end
	})
	if err != nil {
		// A quote or comment is left open: the rest belongs to the last statement, and the engine reports it.
		isOpen, end = true, len(runes)
	}

	flush()

	if len(parts) == 0 {
		return []string{sql}
	}

	return parts
}

// routineBody follows a CREATE or ALTER to tell the semicolons inside a routine's BEGIN … END from the one after it.
type routineBody struct {
	depth     int
	seen      int
	isDDL     bool
	isRoutine bool
	last      token
}

var (
	// otherObjects are named before any word of the statement that could pass for a routine.
	otherObjects = []string{"table", "view", "index", "database", "schema", "type", "sequence", "user", "role", "dictionary"}
	// blockEnds follow END where MySQL closes a block other than BEGIN; those are not counted when they open.
	blockEnds = []string{"if", "loop", "repeat", "while"}
)

func (b *routineBody) read(syntax Syntax, t token) {
	last := b.last
	b.last = t
	b.seen++

	if b.seen == 1 {
		b.isDDL = t.is("create") || t.is("alter")
	}

	if !b.isDDL || t.kind != tokenWord || last.is(".") {
		return
	}

	if !b.isRoutine {
		b.isRoutine = slices.Contains(routines, t.text)
		b.isDDL = !slices.Contains(otherObjects, t.text)

		return
	}

	switch {
	case t.is("begin"):
		b.depth++
	case t.is("case") && !last.is("end"):
		b.depth++
	case t.is("end"):
		b.depth = max(b.depth-1, 0)
	// T-SQL has no END IF: there the word starts the next statement.
	case last.is("end") && !syntax.topRows && slices.Contains(blockEnds, t.text):
		b.depth++
	// A transaction ends with COMMIT, not with END.
	case last.is("begin") && slices.Contains([]string{"tran", "transaction", "distributed"}, t.text):
		b.depth--
	}
}
