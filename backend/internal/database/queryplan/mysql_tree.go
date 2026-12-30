package databaseQueryplan

import (
	"regexp"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

var (
	mysqlLine   = regexp.MustCompile(`^( *)-> (.*)$`)
	mysqlCost   = regexp.MustCompile(`\s+\(cost=(?:[\d.e+-]+?\.\.)?([\d.e+-]+) rows=([\d.e+-]+)\)`)
	mysqlActual = regexp.MustCompile(`\s+\(actual time=[\d.e+-]+?\.\.([\d.e+-]+) rows=([\d.e+-]+) loops=(\d+)\)$`)
	mysqlTarget = regexp.MustCompile(`^(.+?) on (\S+)(?: using (\S+))?(?:\s+(.*))?$`)
)

// MySQLTree reads EXPLAIN FORMAT=TREE and EXPLAIN ANALYZE.
func MySQLTree(raw string) (*plan, error) {
	type open struct {
		depth int
		text  string
		node  *node
	}

	var lines []*open

	for line := range strings.Lines(raw) {
		line = strings.TrimRight(line, "\n")
		if match := mysqlLine.FindStringSubmatch(line); match != nil {
			lines = append(lines, &open{depth: len(match[1]) / 4, text: match[2]})
		} else if len(lines) > 0 && line != "" {
			// A string in a condition can hold a line break.
			lines[len(lines)-1].text += "\n" + line
		}
	}

	var (
		roots []*node
		stack []*open
	)

	for _, line := range lines {
		line.node = mysqlNode(line.text)

		for len(stack) > 0 && stack[len(stack)-1].depth >= line.depth {
			stack = stack[:len(stack)-1]
		}

		if len(stack) == 0 {
			roots = append(roots, line.node)
		} else {
			parent := stack[len(stack)-1].node
			parent.Children = append(parent.Children, line.node)
		}

		stack = append(stack, line)
	}

	if len(roots) == 0 {
		return nil, ErrNoPlan
	}

	root := roots[0]
	if len(roots) > 1 {
		root = &node{Op: "Query", Kind: databaseContract.PlanOther, Children: roots}
	}

	return &plan{Root: finish(root), Raw: raw, RawFormat: "text", ExecutionMs: root.TimeMs, Analyzed: strings.Contains(raw, "(actual time=")}, nil
}

func mysqlNode(text string) *node {
	out := &node{}

	if match := mysqlActual.FindStringSubmatch(text); match != nil {
		text = strings.TrimSuffix(text, match[0])
		out.Loops = number(match[3])
		out.TimeMs = times(number(match[1]), lo.FromPtr(out.Loops))
		out.ActualRows = times(number(match[2]), lo.FromPtr(out.Loops))
	} else if rest, never := strings.CutSuffix(text, "(never executed)"); never {
		text = strings.TrimSpace(rest)
		out.Loops, out.TimeMs, out.ActualRows = lo.ToPtr(0.0), lo.ToPtr(0.0), lo.ToPtr(0.0)
	}

	if match := mysqlCost.FindStringSubmatchIndex(text); match != nil && match[1] == len(text) {
		out.Cost, out.Rows = number(text[match[2]:match[3]]), times(number(text[match[4]:match[5]]), max(lo.FromPtr(out.Loops), 1))
		text = text[:match[0]]
	}

	text = strings.TrimSpace(text)
	out.Op = text

	op, condition, hasCondition := strings.Cut(text, ": ")

	switch match := mysqlTarget.FindStringSubmatch(text); {
	case match != nil && (strings.Contains(match[1], "scan") || strings.Contains(match[1], "lookup") || strings.Contains(match[1], "search")):
		out.Op, out.Table, out.Index, out.Condition = match[1], match[2], match[3], strings.Trim(match[4], " ")
	case hasCondition:
		out.Op, out.Condition = op, condition
	case strings.HasSuffix(text, ")") && strings.Contains(text, " ("):
		at := strings.Index(text, " (")
		out.Op, out.Condition = text[:at], strings.Trim(text[at:], " ()")
	}

	out.Kind = mysqlKind(out)
	addDetail(out, "Condition", out.Condition)

	if out.Kind == databaseContract.PlanFilter {
		out.Filter = out.Condition
	}

	return out
}

func mysqlKind(n *node) databaseContract.PlanKind {
	op := strings.ToLower(n.Op)

	switch {
	case strings.HasPrefix(op, "table scan"):
		if strings.HasPrefix(n.Table, "<") {
			return databaseContract.PlanStore
		}

		return databaseContract.PlanFullScan
	case n.Table != "":
		return databaseContract.PlanIndexScan
	case strings.HasPrefix(op, "nested loop"):
		return databaseContract.PlanLoopJoin
	case strings.Contains(op, "join"):
		return databaseContract.PlanJoin
	case strings.HasPrefix(op, "sort"):
		return databaseContract.PlanSort
	case strings.Contains(op, "aggregate"), strings.Contains(op, "window"), strings.Contains(op, "duplicate"):
		return databaseContract.PlanAggregate
	case strings.HasPrefix(op, "filter"):
		return databaseContract.PlanFilter
	case strings.HasPrefix(op, "limit"):
		return databaseContract.PlanLimit
	case strings.HasPrefix(op, "insert"), strings.HasPrefix(op, "update"), strings.HasPrefix(op, "delete"):
		return databaseContract.PlanWrite
	case strings.HasPrefix(op, "hash"), strings.HasPrefix(op, "materialize"), strings.HasPrefix(op, "temporary"):
		return databaseContract.PlanStore
	default:
		return databaseContract.PlanOther
	}
}
