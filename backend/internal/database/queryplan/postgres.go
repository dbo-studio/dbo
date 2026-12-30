package databaseQueryplan

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

type pgAnswer struct {
	Plan      map[string]any `json:"Plan"`
	Planning  *float64       `json:"Planning Time"`
	Execution *float64       `json:"Execution Time"`
}

// pgFirst are the details worth reading first; pgHidden are shown elsewhere or say nothing.
var (
	pgFirst = []string{
		"Filter", "Index Cond", "Recheck Cond", "Hash Cond", "Merge Cond", "Join Filter", "Sort Key", "Presorted Key", "Group Key", "Cache Key",
		"Rows Removed by Filter", "Rows Removed by Join Filter", "Rows Removed by Index Recheck", "Heap Fetches", "Sort Method", "Sort Space Used",
		"Sort Space Type", "Workers Planned", "Workers Launched",
	}
	pgHidden = []string{
		"Node Type", "Plans", "Startup Cost", "Total Cost", "Plan Rows", "Actual Startup Time", "Actual Total Time", "Actual Rows", "Actual Loops",
		"Relation Name", "Alias", "Schema", "Index Name", "Parent Relationship", "Parallel Aware", "Async Capable", "Workers", "Full-sort Groups",
		"Pre-sorted Groups",
	}
	pgConditions = []string{"Index Cond", "Hash Cond", "Merge Cond", "Join Filter", "Recheck Cond", "Filter", "Sort Key", "Group Key"}
)

// Postgres reads EXPLAIN (FORMAT JSON), with or without ANALYZE. An estimate leaves out how many rows a scan reads, so
// tableRows tells how many each table has.
func Postgres(raw string, tableRows map[string]float64) (*plan, error) {
	var answers []pgAnswer
	if err := json.Unmarshal([]byte(raw), &answers); err != nil {
		return nil, err
	}

	if len(answers) == 0 || answers[0].Plan == nil {
		return nil, ErrNoPlan
	}

	reader := pgReader{ctes: map[string]float64{}, tableRows: tableRows}
	root := reader.node(answers[0].Plan, 1, 1)

	return &plan{
		Root: finish(root), Raw: raw, RawFormat: "json",
		PlanningMs: answers[0].Planning, ExecutionMs: answers[0].Execution, Analyzed: answers[0].Execution != nil,
	}, nil
}

type pgReader struct {
	// ctes holds the time of each WITH query, which the scans that read it include.
	ctes      map[string]float64
	tableRows map[string]float64
}

// node reads a step that runs in this many processes, and whose estimates are for one of planned processes.
func (r pgReader) node(in map[string]any, processes, planned float64) *node {
	text := func(key string) string { value, _ := in[key].(string); return value }
	num := func(key string) *float64 {
		if value, ok := in[key].(float64); ok {
			return &value
		}

		return nil
	}

	out := &node{
		Op: pgOp(text), Kind: pgKind(text("Node Type")),
		Table: text("Relation Name"), Alias: text("Alias"), Index: text("Index Name"),
		Cost: num("Total Cost"), Rows: num("Plan Rows"), Loops: num("Actual Loops"), Filter: text("Filter"),
	}
	if out.Table == "" {
		out.Table = lo.CoalesceOrEmpty(text("CTE Name"), text("Function Name"))
	}

	if name := text("Subplan Name"); name != "" {
		addDetail(out, "Subplan", name)
	}

	for _, key := range pgConditions {
		if value := pgValue(in[key]); value != "" {
			out.Condition = value

			break
		}
	}

	below, plannedBelow := processes, planned
	if strings.HasPrefix(text("Node Type"), "Gather") {
		// The steps below run in each worker and in the leader at the same time.
		below += lo.FromPtr(num("Workers Launched"))
		// The planner counts on less help from the leader the more workers there are.
		workers := lo.FromPtr(num("Workers Planned"))
		plannedBelow = workers + max(0, 1-0.3*workers)
	}

	var ctes []*node

	children, _ := in["Plans"].([]any)
	for _, child := range children {
		if fields, ok := child.(map[string]any); ok {
			next := r.node(fields, below, plannedBelow)
			out.Children = append(out.Children, next)

			if name, isCTE := strings.CutPrefix(fmt.Sprint(fields["Subplan Name"]), "CTE "); isCTE {
				r.ctes[name] = lo.FromPtr(next.TimeMs)
				ctes = append(ctes, next)
			}
		}
	}

	if total := r.tableRows[out.Table]; total > 0 && out.Kind == databaseContract.PlanFullScan {
		out.RowsRead = lo.ToPtr(total / lo.Ternary(in["Parallel Aware"] == true, planned, 1))
	}

	if loops := lo.FromPtr(out.Loops); out.Loops != nil {
		out.Rows, out.ActualRows = times(out.Rows, max(loops, 1)), times(num("Actual Rows"), loops)
		out.TimeMs = times(num("Actual Total Time"), loops/processes)

		removed := lo.FromPtr(num("Rows Removed by Filter")) + lo.FromPtr(num("Rows Removed by Index Recheck"))
		if out.Kind == databaseContract.PlanFullScan || out.Kind == databaseContract.PlanIndexScan {
			out.RowsRead = lo.ToPtr(lo.FromPtr(out.ActualRows) + removed*loops)
		}

		if fetches := lo.FromPtr(num("Heap Fetches")); fetches > 1000 && fetches*loops > lo.FromPtr(out.ActualRows)/2 {
			addFact(out, databaseContract.PlanHeapFetches)
		}
	}

	// A WITH query is timed inside the scan that reads it, not inside the step it hangs from.
	timed := lo.Filter(out.Children, func(child *node, _ int) bool { return !slices.Contains(ctes, child) })
	out.SelfTimeMs = without(out.TimeMs, timed, func(c *node) *float64 { return c.TimeMs })

	if text("Node Type") == "CTE Scan" && out.SelfTimeMs != nil {
		out.SelfTimeMs = lo.ToPtr(max(*out.SelfTimeMs-r.ctes[text("CTE Name")], 0))
	}

	if text("Sort Space Type") == "Disk" || lo.FromPtr(num("Hash Batches")) > 1 && lo.FromPtr(num("Temp Written Blocks")) > 0 ||
		lo.FromPtr(num("Disk Usage")) > 0 {
		addFact(out, databaseContract.PlanSpilled)
	}

	keys := lo.Filter(lo.Keys(in), func(key string, _ int) bool { return !slices.Contains(pgHidden, key) && !slices.Contains(pgFirst, key) })
	slices.Sort(keys)

	for _, key := range append(slices.Clone(pgFirst), keys...) {
		if in[key] != nil && in[key] != 0.0 {
			addDetail(out, key, pgValue(in[key]))
		}
	}

	return out
}

func pgValue(value any) string {
	switch value := value.(type) {
	case nil:
		return ""
	case []any:
		return strings.Join(lo.Map(value, func(item any, _ int) string { return pgValue(item) }), ", ")
	case map[string]any:
		raw, _ := json.Marshal(value)

		return string(raw)
	case float64:
		return format(value)
	default:
		return fmt.Sprint(value)
	}
}

func pgOp(text func(string) string) string {
	op := text("Node Type")

	switch {
	case op == "Aggregate":
		op = map[string]string{"Hashed": "Hash Aggregate", "Sorted": "Group Aggregate", "Mixed": "Mixed Aggregate"}[text("Strategy")]
		op = lo.CoalesceOrEmpty(op, "Aggregate")
	case op == "ModifyTable":
		op = text("Operation")
	case text("Join Type") != "" && text("Join Type") != "Inner":
		op = strings.TrimSuffix(op, " Join") + " " + text("Join Type") + " Join"
	}

	if partial := text("Partial Mode"); partial == "Partial" || partial == "Finalize" {
		op = partial + " " + op
	}

	return op
}

func pgKind(op string) databaseContract.PlanKind {
	switch op {
	case "Seq Scan", "Sample Scan":
		return databaseContract.PlanFullScan
	case "Index Scan", "Index Only Scan", "Bitmap Index Scan", "Bitmap Heap Scan", "Tid Scan", "Tid Range Scan":
		return databaseContract.PlanIndexScan
	case "Nested Loop":
		return databaseContract.PlanLoopJoin
	case "Hash Join", "Merge Join":
		return databaseContract.PlanJoin
	case "Sort", "Incremental Sort":
		return databaseContract.PlanSort
	case "Aggregate", "Group", "WindowAgg", "Unique", "SetOp":
		return databaseContract.PlanAggregate
	case "Limit":
		return databaseContract.PlanLimit
	case "ModifyTable":
		return databaseContract.PlanWrite
	case "Hash", "Materialize", "Memoize":
		return databaseContract.PlanStore
	default:
		return databaseContract.PlanOther
	}
}
