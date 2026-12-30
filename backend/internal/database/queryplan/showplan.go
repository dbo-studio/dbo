package databaseQueryplan

import (
	"encoding/xml"
	"regexp"
	"slices"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

type element struct {
	XMLName  xml.Name
	Attrs    []xml.Attr `xml:",any,attr"`
	Children []element  `xml:",any"`
}

func (e element) attr(name string) string {
	found, _ := lo.Find(e.Attrs, func(a xml.Attr) bool { return a.Name.Local == name })

	return found.Value
}

func (e element) num(name string) *float64 { return number(e.attr(name)) }

// within finds the elements called name below e. It does not enter the next steps of the plan.
func (e element) within(name string) []element {
	var out []element

	for _, child := range e.Children {
		if child.XMLName.Local == name {
			out = append(out, child)
		} else if child.XMLName.Local != "RelOp" {
			out = append(out, child.within(name)...)
		}
	}

	return out
}

// ShowPlan reads the XML plan of SQL Server, estimated or actual.
func ShowPlan(raw string) (*plan, error) {
	var document element
	// The text says UTF-16; the driver has already decoded it.
	if err := xml.Unmarshal([]byte(strings.Replace(raw, `encoding="utf-16"`, "", 1)), &document); err != nil {
		return nil, err
	}

	plans := document.within("QueryPlan")
	if len(plans) == 0 || len(plans[0].within("RelOp")) == 0 {
		return nil, ErrNoPlan
	}

	top := plans[0]
	out := &plan{Root: finish(showplanNode(top.within("RelOp")[0])), Raw: raw, RawFormat: "xml", PlanningMs: top.num("CompileTime")}

	if stats := top.within("QueryTimeStats"); len(stats) > 0 {
		out.ExecutionMs = stats[0].num("ElapsedTime")
	}

	out.Analyzed = len(plans[0].within("RelOp")[0].within("RunTimeCountersPerThread")) > 0

	for _, group := range top.within("MissingIndexGroup") {
		for _, index := range group.within("MissingIndex") {
			missing := databaseContract.MissingIndex{Table: index.attr("Schema") + "." + index.attr("Table"), Impact: lo.FromPtr(group.num("Impact"))}

			for _, columns := range index.within("ColumnGroup") {
				names := lo.Map(columns.within("Column"), func(column element, _ int) string { return column.attr("Name") })
				if columns.attr("Usage") == "INCLUDE" {
					missing.Include = append(missing.Include, names...)
				} else {
					missing.Columns = append(missing.Columns, names...)
				}
			}

			out.MissingIndexes = append(out.MissingIndexes, missing)
		}
	}

	slices.SortStableFunc(out.MissingIndexes, func(a, b databaseContract.MissingIndex) int { return int(b.Impact - a.Impact) })

	return out, nil
}

func showplanNode(in element) *node {
	physical, logical := in.attr("PhysicalOp"), in.attr("LogicalOp")
	out := &node{
		Op: physical, Kind: showplanKind(physical, logical),
		Cost: in.num("EstimatedTotalSubtreeCost"), Rows: in.num("EstimateRows"), RowsRead: in.num("EstimatedRowsRead"),
	}

	if logical != physical && logical != "" {
		out.Op += " (" + logical + ")"
	}

	if objects := in.within("Object"); len(objects) > 0 && (out.Kind == databaseContract.PlanFullScan || out.Kind == databaseContract.PlanIndexScan || out.Kind == databaseContract.PlanWrite) {
		out.Table, out.Index, out.Alias = unbracket(objects[0].attr("Table")), unbracket(objects[0].attr("Index")), unbracket(objects[0].attr("Alias"))
	}

	if scans := in.within("IndexScan"); len(scans) > 0 && (scans[0].attr("Lookup") == "1" || scans[0].attr("Lookup") == "true") {
		out.Op = "Key Lookup"
		addFact(out, databaseContract.PlanLookup)
	}

	showplanConditions(in, out)
	showplanCounters(in, out)

	if warnings := in.within("Warnings"); len(warnings) > 0 {
		if warnings[0].attr("NoJoinPredicate") == "true" || warnings[0].attr("NoJoinPredicate") == "1" {
			addFact(out, databaseContract.PlanNoJoinCond)
		}

		for _, warning := range warnings[0].Children {
			switch name := warning.XMLName.Local; {
			case strings.Contains(name, "Spill"):
				addFact(out, databaseContract.PlanSpilled)
			case name == "PlanAffectingConvert":
				addFact(out, databaseContract.PlanConversion)
			}

			addDetail(out, "Warning", warning.XMLName.Local)
		}
	}

	addDetail(out, "Row size", in.attr("AvgRowSize"))
	addDetail(out, "Parallel", map[string]string{"1": "yes", "true": "yes"}[in.attr("Parallel")])
	out.Children = lo.Map(in.within("RelOp"), func(child element, _ int) *node { return showplanNode(child) })

	return out
}

func showplanConditions(in element, out *node) {
	text := func(name string) string {
		found := in.within(name)
		if len(found) == 0 {
			return ""
		}

		return strings.Join(lo.FilterMap(found[0].within("ScalarOperator"), func(scalar element, _ int) (string, bool) {
			return readable(scalar.attr("ScalarString")), scalar.attr("ScalarString") != ""
		}), ", ")
	}
	columns := func(name string) string {
		found := in.within(name)
		if len(found) == 0 {
			return ""
		}

		return strings.Join(lo.Map(found[0].within("ColumnReference"), func(column element, _ int) string {
			return strings.TrimPrefix(unbracket(column.attr("Alias"))+"."+unbracket(column.attr("Column")), ".")
		}), ", ")
	}

	seek := in.within("SeekPredicateNew")
	if len(seek) > 0 {
		addDetail(out, "Seek", seekText(seek[0]))
	}

	out.Filter = text("Predicate")
	addDetail(out, "Predicate", out.Filter)
	addDetail(out, "Join residual", text("ProbeResidual"))
	addDetail(out, "Sort key", columns("OrderBy"))
	addDetail(out, "Group key", columns("GroupBy"))
	addDetail(out, "Hash key", columns("HashKeysProbe"))
	addDetail(out, "Outer references", columns("OuterReferences"))

	if len(out.Details) > 0 {
		out.Condition = out.Details[0].Value
	}
}

func seekText(seek element) string {
	return strings.Join(lo.Map(seek.within("SeekKeys"), func(keys element, _ int) string {
		names := lo.Map(keys.within("RangeColumns"), func(r element, _ int) string {
			return strings.Join(lo.Map(r.within("ColumnReference"), func(c element, _ int) string { return c.attr("Column") }), ", ")
		})
		values := lo.Map(keys.within("RangeExpressions"), func(r element, _ int) string {
			return strings.Join(lo.Map(r.within("ScalarOperator"), func(s element, _ int) string { return readable(s.attr("ScalarString")) }), ", ")
		})

		return strings.Join(names, ", ") + " = " + strings.Join(values, ", ")
	}), " and ")
}

// showplanCounters adds up the threads. In row mode a step's time includes the steps below; in batch mode it does not.
func showplanCounters(in element, out *node) {
	counters := in.within("RunTimeCountersPerThread")
	if len(counters) == 0 {
		return
	}

	total := func(name string) float64 {
		return lo.SumBy(counters, func(counter element) float64 { return lo.FromPtr(counter.num(name)) })
	}
	slowest := lo.Max(lo.Map(counters, func(counter element, _ int) float64 { return lo.FromPtr(counter.num("ActualElapsedms")) }))
	loops := lo.Max(lo.Map(counters, func(counter element, _ int) float64 { return lo.FromPtr(counter.num("ActualExecutions")) }))

	out.ActualRows, out.Loops = lo.ToPtr(total("ActualRows")), &loops
	out.Rows = times(out.Rows, max(loops, 1))
	out.RowsRead = nil

	if read := total("ActualRowsRead"); read > 0 {
		out.RowsRead = &read
	}

	if counters[0].attr("ActualElapsedms") == "" {
		return
	}

	if counters[0].attr("ActualExecutionMode") == "Batch" {
		out.SelfTimeMs = &slowest
	} else {
		out.TimeMs = &slowest
	}
}

func showplanKind(physical, logical string) databaseContract.PlanKind {
	switch {
	case strings.Contains(physical, "Insert"), strings.Contains(physical, "Update"), strings.Contains(physical, "Delete"), strings.Contains(physical, "Merge") && !strings.Contains(physical, "Join"):
		return databaseContract.PlanWrite
	case physical == "Table Scan", physical == "Clustered Index Scan", physical == "Columnstore Index Scan":
		return databaseContract.PlanFullScan
	case strings.Contains(physical, "Index"), strings.Contains(physical, "Lookup"):
		return databaseContract.PlanIndexScan
	case physical == "Nested Loops":
		return databaseContract.PlanLoopJoin
	case strings.Contains(logical, "Join"):
		return databaseContract.PlanJoin
	case strings.Contains(physical, "Sort"):
		return databaseContract.PlanSort
	case strings.Contains(logical, "Aggregate"), physical == "Segment", physical == "Window Aggregate":
		return databaseContract.PlanAggregate
	case physical == "Filter":
		return databaseContract.PlanFilter
	case physical == "Top":
		return databaseContract.PlanLimit
	case strings.Contains(physical, "Spool"):
		return databaseContract.PlanStore
	default:
		return databaseContract.PlanOther
	}
}

var (
	showplanAliased = regexp.MustCompile(`(?:\[[^\]]+\]\.){1,3}\[[^\]]+\] as \[([^\]]+)\]\.\[([^\]]+)\]`)
	showplanFull    = regexp.MustCompile(`(?:\[[^\]]+\]\.){2}\[([^\]]+)\]\.\[([^\]]+)\]`)
	showplanPlain   = regexp.MustCompile(`\[(\w+)\]`)
)

// readable shortens [db].[dbo].[orders].[total] as [o].[total] to o.total.
func readable(expression string) string {
	expression = showplanAliased.ReplaceAllString(expression, "[$1].[$2]")
	expression = showplanFull.ReplaceAllString(expression, "[$1].[$2]")

	return showplanPlain.ReplaceAllString(expression, "$1")
}

func unbracket(name string) string { return strings.Trim(name, "[]") }
