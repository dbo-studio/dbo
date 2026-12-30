package databaseQueryplan

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
)

var sqliteAccess = regexp.MustCompile(`^(SCAN|SEARCH) (\S+)(?: USING (AUTOMATIC )?(?:PARTIAL )?(COVERING )?(INTEGER PRIMARY KEY|PRIMARY KEY|INDEX (\S+)|(?:COVERING )?INDEX))?\s*(.*)$`)

// SQLite reads the rows of EXPLAIN QUERY PLAN, which has no costs and no row counts.
func SQLite(rows []map[string]any) (*plan, error) {
	if len(rows) == 0 {
		return nil, ErrNoPlan
	}

	root := &node{Op: "Query", Kind: databaseContract.PlanOther}
	nodes := map[int]*node{0: root}
	depths := map[int]int{0: 0}

	var raw strings.Builder

	for _, row := range rows {
		id, _ := strconv.Atoi(fmt.Sprint(row["id"]))
		parent, _ := strconv.Atoi(fmt.Sprint(row["parent"]))
		text := fmt.Sprint(row["detail"])
		out := sqliteNode(text)
		nodes[id], depths[id] = out, depths[parent]+1

		if nodes[parent] == nil {
			parent = 0
		}

		nodes[parent].Children = append(nodes[parent].Children, out)

		fmt.Fprintf(&raw, "%s%s\n", strings.Repeat("  ", depths[id]-1), text)
	}

	if len(root.Children) == 1 {
		root = root.Children[0]
	}

	return &plan{Root: finish(root), Raw: raw.String(), RawFormat: "text"}, nil
}

func sqliteNode(text string) *node {
	out := &node{Op: text, Kind: databaseContract.PlanOther}

	if match := sqliteAccess.FindStringSubmatch(text); match != nil && match[2] != "CONSTANT" {
		out.Table, out.Condition = match[2], strings.Trim(match[7], "() ")
		out.Index = match[6]

		switch {
		case match[5] == "" && match[1] == "SCAN":
			out.Op, out.Kind = "Scan", databaseContract.PlanFullScan
		case match[1] == "SCAN":
			out.Op, out.Kind = "Index scan", databaseContract.PlanIndexScan
		default:
			out.Op, out.Kind = "Index search", databaseContract.PlanIndexScan
		}

		if strings.HasSuffix(match[5], "PRIMARY KEY") {
			out.Op = "Primary key search"
		}

		if match[3] != "" {
			out.Index = ""
			addFact(out, databaseContract.PlanAutoIndex)
		}

		addDetail(out, "Plan", text)

		return out
	}

	switch {
	case strings.HasPrefix(text, "USE TEMP B-TREE FOR"):
		what := strings.TrimPrefix(text, "USE TEMP B-TREE FOR ")
		out.Op, out.Condition, out.Kind = "Temporary B-tree", what, databaseContract.PlanSort

		if strings.Contains(what, "GROUP") || strings.Contains(what, "DISTINCT") {
			out.Kind = databaseContract.PlanAggregate
		}
	case strings.HasPrefix(text, "MATERIALIZE"), strings.HasPrefix(text, "CO-ROUTINE"):
		op, name, _ := strings.Cut(text, " ")
		out.Op, out.Table, out.Kind = strings.ToUpper(op[:1])+strings.ToLower(op[1:]), name, databaseContract.PlanStore
	default:
		out.Op = strings.ToUpper(text[:min(1, len(text))]) + strings.ToLower(text[min(1, len(text)):])
	}

	return out
}
