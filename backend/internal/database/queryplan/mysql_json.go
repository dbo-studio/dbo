package databaseQueryplan

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

// mysqlSteps are the objects of the JSON plan that are steps of their own. Any other object is looked through.
var mysqlSteps = map[string]struct {
	op   string
	kind databaseContract.PlanKind
}{
	"ordering_operation":         {"Sort", databaseContract.PlanSort},
	"filesort":                   {"Sort", databaseContract.PlanSort},
	"read_sorted_file":           {"Read sorted rows", databaseContract.PlanStore},
	"grouping_operation":         {"Group", databaseContract.PlanAggregate},
	"windowing":                  {"Window", databaseContract.PlanAggregate},
	"duplicates_removal":         {"Remove duplicates", databaseContract.PlanAggregate},
	"temporary_table":            {"Temporary table", databaseContract.PlanStore},
	"nested_loop":                {"Nested loop join", databaseContract.PlanLoopJoin},
	"block-nl-join":              {"Block nested loop join", databaseContract.PlanJoin},
	"union_result":               {"Union", databaseContract.PlanOther},
	"materialized_from_subquery": {"Materialize", databaseContract.PlanStore},
	"attached_subqueries":        {"Subqueries", databaseContract.PlanOther},
	"optimized_away_subqueries":  {"Subqueries read once", databaseContract.PlanOther},
	"select_list_subqueries":     {"Subqueries of the columns", databaseContract.PlanOther},
}

// MySQLJSON reads EXPLAIN FORMAT=JSON, for the servers and statements without a tree: MySQL 5.7, MariaDB, UPDATE.
func MySQLJSON(raw string) (*plan, error) {
	var answer map[string]any
	if err := json.Unmarshal([]byte(raw), &answer); err != nil {
		return nil, err
	}

	block, ok := answer["query_block"].(map[string]any)
	if !ok {
		return nil, ErrNoPlan
	}

	root := &node{Op: "Query", Kind: databaseContract.PlanOther, Cost: cost(block, "query_cost"), Children: mysqlChildren(block)}
	if message, _ := block["message"].(string); message != "" {
		addDetail(root, "Message", message)
	}

	// The query only wraps its one step.
	if len(root.Children) == 1 && len(root.Details) == 0 {
		inner := root.Children[0]
		inner.Cost = lo.CoalesceOrEmpty(inner.Cost, root.Cost)
		root = inner
	}

	out := &plan{Root: finish(root), Raw: raw, RawFormat: "json"}
	// MariaDB's ANALYZE FORMAT=JSON.
	out.ExecutionMs = field(block, "r_total_time_ms")
	out.Analyzed = out.ExecutionMs != nil

	return out, nil
}

func mysqlChildren(in map[string]any) []*node {
	keys := lo.Keys(in)
	slices.Sort(keys)

	var out []*node

	for _, key := range keys {
		out = append(out, mysqlStep(key, in[key])...)
	}

	return out
}

func mysqlStep(key string, value any) []*node {
	var below []*node

	switch value := value.(type) {
	case map[string]any:
		if key == "table" {
			return []*node{mysqlTable(value)}
		}

		below = mysqlChildren(value)
	case []any:
		for _, item := range value {
			if fields, ok := item.(map[string]any); ok {
				below = append(below, mysqlChildren(fields)...)
			}
		}
	}

	step, isStep := mysqlSteps[key]
	fields, _ := value.(map[string]any)

	switch {
	case len(below) == 0:
		return nil
	case !isStep, key == "nested_loop" && len(below) == 1, key == "ordering_operation" && fields["using_filesort"] == false:
		return below
	}

	out := &node{Op: step.op, Kind: step.kind, Children: below, SelfTimeMs: field(fields, "r_total_time_ms"), Loops: field(fields, "r_loops")}
	out.Condition, _ = fields["sort_key"].(string)

	if key == "nested_loop" {
		last := below[len(below)-1]
		out.Rows, out.ActualRows = last.Rows, last.ActualRows
	}

	return []*node{out}
}

func mysqlTable(in map[string]any) *node {
	text := func(key string) string { value, _ := in[key].(string); return value }
	access := text("access_type")

	out := &node{
		Op: "Table access", Kind: databaseContract.PlanIndexScan, Table: text("table_name"), Index: text("key"),
		Condition: text("attached_condition"), Filter: text("attached_condition"), Children: mysqlChildren(in),
		Loops: field(in, "r_loops"),
	}

	switch access {
	case "ALL":
		out.Op, out.Kind = "Table scan", databaseContract.PlanFullScan
	case "index":
		out.Op = "Index scan"
	case "range":
		out.Op = "Index range scan"
	case "ref", "ref_or_null", "fulltext":
		out.Op = "Index lookup"
	case "eq_ref":
		out.Op = "Single-row index lookup"
	case "const", "system":
		out.Op = "One row by key"
	case "index_merge":
		out.Op = "Index merge"
	case "":
		out.Kind = databaseContract.PlanOther
	}

	for _, write := range []string{"insert", "update", "delete"} {
		if in[write] == true {
			addDetail(out, "Statement", strings.ToUpper(write))
		}
	}

	out.RowsRead = field(in, "rows_examined_per_scan")
	out.Rows = field(in, "rows_produced_per_join")

	if out.Rows == nil {
		// MariaDB and the UPDATE of MySQL give the rows read and the part of them that stays.
		out.RowsRead = lo.CoalesceOrEmpty(out.RowsRead, field(in, "rows"))
		if filtered := field(in, "filtered"); out.RowsRead != nil && filtered != nil {
			out.Rows = lo.ToPtr(*out.RowsRead * *filtered / 100)
		}
	}

	read, eval := cost(in, "read_cost"), cost(in, "eval_cost")
	if read != nil && eval != nil {
		out.Cost = lo.ToPtr(*read + *eval)
	}

	if rows := field(in, "r_rows"); rows != nil {
		loops := lo.FromPtr(out.Loops)
		out.RowsRead = times(rows, loops)
		out.Rows = times(out.Rows, max(loops, 1))
		out.ActualRows = times(rows, loops*lo.FromPtrOr(field(in, "r_filtered"), 100)/100)
		out.TimeMs = field(in, "r_total_time_ms")

		if table := field(in, "r_table_time_ms"); table != nil {
			out.TimeMs = lo.ToPtr(*table + lo.FromPtr(field(in, "r_other_time_ms")))
		}
	}

	for _, key := range []string{"attached_condition", "index_condition", "used_key_parts", "possible_keys", "ref", "filtered", "used_columns"} {
		addDetail(out, strings.ReplaceAll(key, "_", " "), pgValue(in[key]))
	}

	return out
}

func field(in map[string]any, key string) *float64 {
	if value, ok := in[key]; ok && value != nil {
		return number(fmt.Sprint(value))
	}

	return nil
}

func cost(in map[string]any, key string) *float64 {
	info, _ := in["cost_info"].(map[string]any)

	return field(info, key)
}
