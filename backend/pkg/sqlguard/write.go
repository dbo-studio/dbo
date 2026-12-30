package sqlguard

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

// ErrBlocked marks a statement the agent may not propose as a data change.
var ErrBlocked = errors.New("blocked")

// WriteStatement returns the one INSERT, UPDATE or DELETE (with a WHERE) in
// sql. Anything else is refused: reads belong to execute_sql, schema changes to
// propose_schema_change, and the destructive or unclear to the user's own hands.
func WriteStatement(syntax Syntax, sql string) (string, error) {
	classification := ClassifySQL(syntax, sql)

	switch {
	case len(classification.Statements) != 1:
		return "", fmt.Errorf("%w: exactly one statement is allowed", ErrBlocked)
	case classification.Class == ClassRead:
		return "", errors.New("this is a read-only statement; use execute_sql instead")
	case classification.Class == ClassDangerousDML:
		return "", fmt.Errorf("%w: UPDATE/DELETE without WHERE is not allowed", ErrBlocked)
	case classification.Class == ClassCatastrophicDDL:
		return "", fmt.Errorf("%w: destructive DDL (DROP/TRUNCATE) is not allowed from the agent; the user must run it manually", ErrBlocked)
	case classification.Class == ClassDDL:
		return "", errors.New("this is a schema change; use propose_schema_change instead")
	case classification.Class != ClassWriteDML:
		return "", fmt.Errorf("%w: statement could not be classified", ErrBlocked)
	}

	return classification.Statements[0], nil
}

// WriteTarget is what a data change works on: its kind (INSERT, UPDATE, DELETE), its one table with the schema or
// database written before it, and for an UPDATE the columns it sets.
type WriteTarget struct {
	Kind       string
	Qualifier  string
	Table      string
	SetColumns []string
	// Upsert is an INSERT that may also change rows that were there.
	Upsert bool

	// Rows is how many rows an INSERT … VALUES adds; 0 when it cannot be told from the text.
	Rows int

	from, where string
	whereNames  []string
}

// CountQuery counts the rows an UPDATE or DELETE would touch, or is empty for an INSERT.
func (t WriteTarget) CountQuery() string {
	if t.where == "" {
		return ""
	}

	return "SELECT COUNT(*) AS n FROM " + t.from + " WHERE " + t.where
}

// Picks reports whether the statement chooses its rows by one of the columns.
func (t WriteTarget) Picks(columns []string) bool {
	return slices.ContainsFunc(t.whereNames, func(name string) bool {
		return slices.ContainsFunc(columns, func(column string) bool { return strings.EqualFold(name, column) })
	})
}

// ParseWriteTarget reads one INSERT, UPDATE or DELETE. It reports false for anything it is not sure about: more
// than one table, an ORDER BY or LIMIT that picks rows, a shape it does not know.
func ParseWriteTarget(syntax Syntax, sql string) (WriteTarget, bool) {
	runes := []rune(sql)

	tokens, err := syntax.tokens(runes)
	if err != nil {
		return WriteTarget{}, false
	}

	for len(tokens) > 0 && tokens[len(tokens)-1].is(";") {
		tokens = tokens[:len(tokens)-1]
	}

	p := writeParser{syntax: syntax, runes: runes, tokens: tokens}

	switch {
	case p.accept("insert"):
		return p.insert()
	case p.accept("update"):
		return p.update()
	case p.accept("delete"):
		return p.delete()
	default:
		return WriteTarget{}, false
	}
}

// SampleQuery is a SELECT of the rows an UPDATE or DELETE would touch, or empty for an INSERT.
func (t WriteTarget) SampleQuery(syntax Syntax, limit int) string {
	if t.where == "" {
		return ""
	}

	query := "SELECT * FROM " + t.from + " WHERE " + t.where
	if syntax.topRows {
		// The caller's row limit stops the reading instead.
		return query
	}

	return fmt.Sprintf("%s LIMIT %d", query, limit)
}

type writeParser struct {
	syntax Syntax
	runes  []rune
	tokens []token
	pos    int
}

func (p *writeParser) peek() token {
	if p.pos < len(p.tokens) {
		return p.tokens[p.pos]
	}

	return token{}
}

func (p *writeParser) done() bool { return p.pos >= len(p.tokens) }

func (p *writeParser) accept(word string) bool {
	if p.done() || !p.peek().is(word) {
		return false
	}

	p.pos++

	return true
}

func (p *writeParser) identifier() (string, bool) {
	t := p.peek()
	if p.done() || t.kind != tokenWord && t.kind != tokenName {
		return "", false
	}

	p.pos++

	if t.kind == tokenWord && p.syntax.foldsNames {
		return t.text, true
	}

	return t.name, true
}

// name reads "name" or "qualifier.name".
func (p *writeParser) name() (qualifier, name string, ok bool) {
	if name, ok = p.identifier(); !ok || !p.accept(".") {
		return "", name, ok
	}

	qualifier = name
	name, ok = p.identifier()

	return qualifier, name, ok && !p.peek().is(".")
}

// table reads the one table of an UPDATE or DELETE and its alias, up to the word next.
func (p *writeParser) table(target *WriteTarget, next string) bool {
	start := p.peek().start

	// PostgreSQL: UPDATE ONLY parent.
	if p.peek().is("only") {
		return false
	}

	var ok bool
	if target.Qualifier, target.Table, ok = p.name(); !ok {
		return false
	}

	if !p.peek().is(next) {
		p.accept("as")

		if _, ok := p.identifier(); !ok {
			return false
		}
	}

	if !p.peek().is(next) {
		return false
	}

	target.from = string(p.runes[start:p.tokens[p.pos-1].end])
	p.pos++

	return true
}

// until moves to the first of the words outside parentheses, or to the end.
func (p *writeParser) until(words ...string) {
	for depth := 0; !p.done(); p.pos++ {
		t := p.peek()

		switch {
		case t.is("("), t.is("["):
			depth++
		case t.is(")"), t.is("]"):
			depth--
		case depth == 0 && slices.ContainsFunc(words, t.is):
			return
		}
	}
}

// condition reads what follows WHERE.
func (p *writeParser) condition(target *WriteTarget) bool {
	first := p.pos
	p.until("returning", "order", "limit", "option")

	if p.pos == first || !p.done() && !p.peek().is("returning") {
		return false
	}

	target.where = string(p.runes[p.tokens[first].start:p.tokens[p.pos-1].end])

	for _, t := range p.tokens[first:p.pos] {
		if t.kind == tokenWord || t.kind == tokenName {
			target.whereNames = append(target.whereNames, t.name)
		}
	}

	return true
}

func (p *writeParser) insert() (WriteTarget, bool) {
	target := WriteTarget{Kind: "INSERT"}

	// SQLite: INSERT OR REPLACE.
	if p.accept("or") {
		target.Upsert = true
		p.pos++
	}

	p.accept("ignore")

	if !p.accept("into") {
		return WriteTarget{}, false
	}

	var ok bool
	if target.Qualifier, target.Table, ok = p.name(); !ok {
		return WriteTarget{}, false
	}

	if values := *p; values.skipTo("values") {
		target.Rows = values.rows()
	}

	// ON CONFLICT DO UPDATE, ON DUPLICATE KEY UPDATE. An ON of a join in the SELECT counts too: no undo is the safe side.
	p.until("on")
	target.Upsert = target.Upsert || !p.done()

	return target, true
}

func (p *writeParser) skipTo(word string) bool {
	p.until(word)

	return p.accept(word)
}

// rows counts the (…) groups after VALUES.
func (p *writeParser) rows() int {
	count := 0

	for p.peek().is("(") {
		count++

		p.pos++
		for depth := 1; depth > 0 && !p.done(); p.pos++ {
			switch t := p.peek(); {
			case t.is("("):
				depth++
			case t.is(")"):
				depth--
			}
		}

		p.accept(",")
	}

	return count
}

func (p *writeParser) update() (WriteTarget, bool) {
	target := WriteTarget{Kind: "UPDATE"}
	if !p.table(&target, "set") {
		return WriteTarget{}, false
	}

	for {
		_, column, ok := p.name()
		if !ok || !p.accept("=") {
			return WriteTarget{}, false
		}

		target.SetColumns = append(target.SetColumns, column)

		p.until(",", "where", "from", "order", "limit", "option", "output", "returning")

		if p.accept(",") {
			continue
		}

		return target, p.accept("where") && p.condition(&target)
	}
}

func (p *writeParser) delete() (WriteTarget, bool) {
	target := WriteTarget{Kind: "DELETE"}

	return target, p.accept("from") && p.table(&target, "where") && p.condition(&target)
}
