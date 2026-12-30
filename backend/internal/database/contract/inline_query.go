package databaseContract

import (
	"errors"
	"fmt"
	"strings"
	"unicode"
)

// ErrInlineNotAllowed marks input that tries to be more than a condition (a second statement, a comment, a subquery).
var ErrInlineNotAllowed = errors.New("inline query not allowed")

// inlineMaxLength also bounds how deep parentheses can nest.
const inlineMaxLength = 4000

type inlinePartKind int

const (
	inlineRaw inlinePartKind = iota
	inlineColumn
	inlineTextColumn
	inlineLiteral
	inlineBool
)

type inlinePart struct {
	kind inlinePartKind
	text string
}

// InlineCondition is a parsed grid condition. Raw parts are only ever keywords, operators and numbers this package
// wrote itself: column names and values stay apart, so each driver quotes them its own way.
type InlineCondition []inlinePart

var inlineForbiddenWords = map[string]struct{}{
	"UNION": {}, "SELECT": {}, "INSERT": {}, "UPDATE": {}, "DELETE": {}, "DROP": {},
}

type inlineTokenKind int

const (
	inlineEnd inlineTokenKind = iota
	inlineWord
	inlineNumber
	inlineString
	inlineQuotedName
	inlineSymbol
)

type inlineToken struct {
	kind inlineTokenKind
	text string
}

func (t inlineToken) is(word string) bool {
	return (t.kind == inlineWord || t.kind == inlineSymbol) && strings.EqualFold(t.text, word)
}

// ParseInlineQuery reads the condition typed above the grid, such as `id=1 AND (name LIKE 'a%' OR age IN (1, 2))`.
func ParseInlineQuery(input string) (InlineCondition, error) {
	if len(input) > inlineMaxLength {
		return nil, fmt.Errorf("the condition is too long (up to %d characters)", inlineMaxLength)
	}

	tokens, err := scanInline(input)
	if err != nil {
		return nil, err
	}

	p := &inlineParser{tokens: tokens}
	if p.peek().is("WHERE") {
		p.next()
	}

	if err := p.expression(); err != nil {
		return nil, err
	}

	if t := p.peek(); t.kind != inlineEnd {
		return nil, fmt.Errorf("unexpected %q: join conditions with AND or OR, and put text with spaces in quotes", t.text)
	}

	return p.out, nil
}

func scanInline(input string) ([]inlineToken, error) {
	var tokens []inlineToken

	s := []rune(input)

	for i := 0; i < len(s); {
		c := s[i]

		switch {
		case unicode.IsSpace(c):
			i++
		case c == ';', c == '-' && i+1 < len(s) && s[i+1] == '-', c == '/' && i+1 < len(s) && s[i+1] == '*':
			return nil, ErrInlineNotAllowed
		case c == '\'', c == '"', c == '`':
			text, end, ok := scanInlineQuoted(s, i)
			if !ok {
				return nil, fmt.Errorf("missing closing %c", c)
			}

			kind := inlineQuotedName
			if c == '\'' {
				kind = inlineString
			}

			tokens = append(tokens, inlineToken{kind, text})
			i = end
		case strings.ContainsRune("(),", c):
			tokens = append(tokens, inlineToken{inlineSymbol, string(c)})
			i++
		case strings.ContainsRune("=!<>", c):
			end := i + 1
			for end < len(s) && strings.ContainsRune("=!<>", s[end]) {
				end++
			}

			tokens = append(tokens, inlineToken{inlineSymbol, string(s[i:end])})
			i = end
		default:
			end := i
			for end < len(s) && !unicode.IsSpace(s[end]) && !strings.ContainsRune("(),;'\"`=!<>", s[end]) {
				end++
			}

			word := string(s[i:end])
			if _, forbidden := inlineForbiddenWords[strings.ToUpper(word)]; forbidden || strings.Contains(word, "--") || strings.Contains(word, "/*") {
				return nil, ErrInlineNotAllowed
			}

			if number, ok := inlineNumeric(word); ok {
				tokens = append(tokens, inlineToken{inlineNumber, number})
			} else {
				tokens = append(tokens, inlineToken{inlineWord, word})
			}

			i = end
		}
	}

	return tokens, nil
}

// scanInlineQuoted reads a quoted run starting at s[start]; a doubled quote is the quote itself.
func scanInlineQuoted(s []rune, start int) (string, int, bool) {
	var sb strings.Builder

	for i := start + 1; i < len(s); i++ {
		if s[i] != s[start] {
			sb.WriteRune(s[i])
			continue
		}

		if i+1 < len(s) && s[i+1] == s[start] {
			sb.WriteRune(s[i])

			i++

			continue
		}

		return sb.String(), i + 1, true
	}

	return "", 0, false
}

// inlineNumeric accepts a plain decimal, typed with Latin, Persian or Arabic digits, and returns it with Latin ones.
func inlineNumeric(word string) (string, bool) {
	latin := strings.Map(func(r rune) rune {
		switch {
		case r >= '۰' && r <= '۹':
			return r - '۰' + '0'
		case r >= '٠' && r <= '٩':
			return r - '٠' + '0'
		default:
			return r
		}
	}, word)

	whole, fraction, dotted := strings.Cut(strings.TrimPrefix(latin, "-"), ".")
	if !onlyDigits(whole) || (dotted && !onlyDigits(fraction)) {
		return "", false
	}

	return latin, true
}

func onlyDigits(s string) bool {
	return s != "" && strings.Trim(s, "0123456789") == ""
}

type inlineParser struct {
	tokens []inlineToken
	pos    int
	out    InlineCondition
}

func (p *inlineParser) peek() inlineToken {
	if p.pos >= len(p.tokens) {
		return inlineToken{}
	}

	return p.tokens[p.pos]
}

func (p *inlineParser) next() inlineToken {
	t := p.peek()
	p.pos++

	return t
}

func (p *inlineParser) accept(word string) bool {
	if !p.peek().is(word) {
		return false
	}

	p.pos++

	return true
}

func (p *inlineParser) emit(kind inlinePartKind, text string) {
	p.out = append(p.out, inlinePart{kind, text})
}

// expression copies AND/OR as typed: the database applies the usual precedence.
func (p *inlineParser) expression() error {
	for {
		if err := p.condition(); err != nil {
			return err
		}

		switch {
		case p.accept("AND"):
			p.emit(inlineRaw, " AND ")
		case p.accept("OR"):
			p.emit(inlineRaw, " OR ")
		default:
			return nil
		}
	}
}

func (p *inlineParser) condition() error {
	if p.accept("NOT") {
		p.emit(inlineRaw, "NOT ")
		return p.condition()
	}

	if p.accept("(") {
		p.emit(inlineRaw, "(")

		if err := p.expression(); err != nil {
			return err
		}

		if !p.accept(")") {
			return errors.New("missing closing )")
		}

		p.emit(inlineRaw, ")")

		return nil
	}

	left := p.next()

	switch left.kind {
	case inlineNumber, inlineString:
		return p.constant(left)
	case inlineWord, inlineQuotedName:
		if left.kind == inlineWord && (left.is("AND") || left.is("OR") || !isInlineName(left.text)) {
			return fmt.Errorf("expected a column name before %q", left.text)
		}

		return p.columnCondition(left.text)
	case inlineEnd:
		return errors.New("the condition is not finished: add a column, for example id = 1")
	default:
		return fmt.Errorf("expected a column name before %q", left.text)
	}
}

func isInlineName(s string) bool {
	for i, r := range s {
		if r != '_' && !unicode.IsLetter(r) && (i == 0 || (r != '$' && !unicode.IsDigit(r) && !unicode.IsMark(r) && r != '\u200c')) {
			return false
		}
	}

	return s != ""
}

// constant is a condition with no column, such as 1=1.
func (p *inlineParser) constant(left inlineToken) error {
	op, ok := p.comparison()
	if !ok {
		return fmt.Errorf("add a comparison after %q, for example 1 = 1", left.text)
	}

	right := p.next()
	if right.kind == inlineEnd {
		return fmt.Errorf("add a value after %s", op)
	}

	if right.kind != left.kind {
		return errors.New("put the column first, for example id = 1")
	}

	kind := inlineLiteral
	if left.kind == inlineNumber {
		kind = inlineRaw
	}

	p.emit(kind, left.text)
	p.emit(inlineRaw, " "+op+" ")
	p.emit(kind, right.text)

	return nil
}

func (p *inlineParser) comparison() (string, bool) {
	t := p.peek()
	if t.kind != inlineSymbol {
		return "", false
	}

	switch t.text {
	case "=", "!=", "<>", "<", "<=", ">", ">=":
		p.pos++
		return t.text, true
	case "==":
		p.pos++
		return "=", true
	default:
		return "", false
	}
}

func (p *inlineParser) columnCondition(column string) error {
	if op, ok := p.comparison(); ok {
		return p.compare(column, op)
	}

	if p.accept("IS") {
		not := p.accept("NOT")
		if !p.accept("NULL") {
			return errors.New("write IS NULL or IS NOT NULL")
		}

		p.nullCheck(column, not)

		return nil
	}

	not := ""
	if p.accept("NOT") {
		not = "NOT "
	}

	switch {
	case p.accept("LIKE"):
		p.emit(inlineTextColumn, column)
		p.emit(inlineRaw, " "+not+"LIKE ")

		return p.value("LIKE")
	case p.accept("ILIKE"):
		p.emit(inlineRaw, "LOWER(")
		p.emit(inlineTextColumn, column)
		p.emit(inlineRaw, ") "+not+"LIKE LOWER(")

		if err := p.value("ILIKE"); err != nil {
			return err
		}

		p.emit(inlineRaw, ")")

		return nil
	case p.accept("BETWEEN"):
		p.emit(inlineColumn, column)
		p.emit(inlineRaw, " "+not+"BETWEEN ")

		if err := p.value("BETWEEN"); err != nil {
			return err
		}

		if !p.accept("AND") {
			return errors.New("BETWEEN needs two values, for example age BETWEEN 1 AND 10")
		}

		p.emit(inlineRaw, " AND ")

		return p.value("AND")
	case p.accept("IN"):
		p.emit(inlineColumn, column)
		p.emit(inlineRaw, " "+not+"IN (")

		return p.list()
	}

	if t := p.peek(); t.kind != inlineEnd {
		return fmt.Errorf("unknown operator %q after %q", t.text, column)
	}

	return fmt.Errorf("add a comparison after %q, for example %s = 1", column, column)
}

func (p *inlineParser) compare(column, op string) error {
	// `= NULL` never matches in SQL; what the user means is IS NULL.
	if p.peek().is("NULL") && (op == "=" || op == "!=" || op == "<>") {
		p.next()
		p.nullCheck(column, op != "=")

		return nil
	}

	p.emit(inlineColumn, column)
	p.emit(inlineRaw, " "+op+" ")

	return p.value(op)
}

func (p *inlineParser) nullCheck(column string, not bool) {
	p.emit(inlineColumn, column)

	if not {
		p.emit(inlineRaw, " IS NOT NULL")
	} else {
		p.emit(inlineRaw, " IS NULL")
	}
}

func (p *inlineParser) list() error {
	if !p.accept("(") {
		return errors.New("IN needs a list, for example id IN (1, 2)")
	}

	for {
		if err := p.value("IN ("); err != nil {
			return err
		}

		if p.accept(")") {
			p.emit(inlineRaw, ")")
			return nil
		}

		if !p.accept(",") {
			return errors.New("separate the values of IN with commas and close the list with )")
		}

		p.emit(inlineRaw, ", ")
	}
}

// value takes a quoted string, a number or one bare word (2024-01-31, active): numbers next to a column are sent
// quoted too, so the database converts them to the column's own type.
func (p *inlineParser) value(after string) error {
	t := p.next()

	switch {
	case t.kind == inlineEnd, t.kind == inlineSymbol, t.is("AND"), t.is("OR"):
		return fmt.Errorf("add a value after %s", after)
	case t.is("TRUE"), t.is("FALSE"):
		p.emit(inlineBool, strings.ToUpper(t.text))
	default:
		p.emit(inlineLiteral, t.text)
	}

	return nil
}
