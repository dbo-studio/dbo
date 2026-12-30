package databaseContract

import (
	"fmt"
	"strings"
)

// WhereDialect is how one engine writes the parts of a grid condition.
type WhereDialect struct {
	Quote func(name string) string
	// CastText wraps a quoted column so LIKE works on any column type.
	CastText func(column string) string
	Literal  func(value string) string
	// BoolKeywords is set for engines that store booleans as numbers, where 'true' matches nothing.
	BoolKeywords bool
}

// WhereClause renders the inline condition and the filter panel of req, with a leading space, or "" when both are empty.
func WhereClause(req *RunQueryRequest, d WhereDialect) string {
	var conditions []string

	if len(req.Inline) > 0 {
		conditions = append(conditions, req.Inline.sql(d))
	}

	if len(req.Filters) > 0 {
		var sb strings.Builder

		for i, filter := range req.Filters {
			column := d.Quote(filter.Column)
			if FilterIsLikeOperator(filter.Operator) {
				column = d.CastText(column)
			}

			_, _ = fmt.Fprintf(&sb, "%s %s", column, FilterPredicate(filter.Operator, filter.Value))

			if i < len(req.Filters)-1 {
				_, _ = fmt.Fprintf(&sb, " %s ", filter.Next)
			}
		}

		conditions = append(conditions, sb.String())
	}

	switch len(conditions) {
	case 0:
		return ""
	case 1:
		return " WHERE " + conditions[0]
	default:
		return " WHERE (" + strings.Join(conditions, ") AND (") + ")"
	}
}

func (c InlineCondition) sql(d WhereDialect) string {
	var sb strings.Builder

	for _, part := range c {
		switch part.kind {
		case inlineColumn:
			sb.WriteString(d.Quote(part.text))
		case inlineTextColumn:
			sb.WriteString(d.CastText(d.Quote(part.text)))
		case inlineLiteral:
			sb.WriteString(d.Literal(part.text))
		case inlineBool:
			if d.BoolKeywords {
				sb.WriteString(part.text)
			} else {
				sb.WriteString(d.Literal(strings.ToLower(part.text)))
			}
		default:
			sb.WriteString(part.text)
		}
	}

	return sb.String()
}
