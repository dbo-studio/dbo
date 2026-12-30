package databaseQueryplan

import (
	"encoding/json"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

type (
	chAnswer struct {
		Plan *chNode `json:"Plan"`
	}

	chNode struct {
		Type        string           `json:"Node Type"`
		Description string           `json:"Description"`
		Indexes     []map[string]any `json:"Indexes"`
		Plans       []*chNode        `json:"Plans"`
	}
)

// ClickHouse reads EXPLAIN PLAN json = 1, indexes = 1. rows are the rows each table will read (EXPLAIN ESTIMATE).
func ClickHouse(raw string, rows map[string]float64) (*plan, error) {
	var answers []chAnswer
	if err := json.Unmarshal([]byte(raw), &answers); err != nil {
		return nil, err
	}

	if len(answers) == 0 || answers[0].Plan == nil {
		return nil, ErrNoPlan
	}

	return &plan{Root: finish(clickhouseNode(answers[0].Plan, rows)), Raw: raw, RawFormat: "json"}, nil
}

func clickhouseNode(in *chNode, rows map[string]float64) *node {
	// Expressions only rename or compute columns between the steps; the raw plan still has them.
	for in.Type == "Expression" && len(in.Plans) == 1 {
		in = in.Plans[0]
	}

	out := &node{Op: in.Type, Kind: clickhouseKind(in.Type), Condition: in.Description}
	addDetail(out, "Description", in.Description)

	if strings.HasPrefix(in.Type, "ReadFrom") {
		out.Op, out.Table, out.Condition = "Read "+strings.TrimPrefix(in.Type, "ReadFrom"), in.Description, ""
		if count, ok := rows[in.Description]; ok {
			out.Rows, out.RowsRead = &count, &count
		}
	}

	for _, index := range in.Indexes {
		initial, selected := lo.FromPtr(field(index, "Initial Granules")), lo.FromPtr(field(index, "Selected Granules"))
		if selected < initial {
			out.Kind = databaseContract.PlanIndexScan
		}

		name := lo.CoalesceOrEmpty(pgValue(index["Name"]), pgValue(index["Type"]))
		addDetail(out, name, "granules "+format(selected)+" of "+format(initial)+
			", parts "+pgValue(index["Selected Parts"])+" of "+pgValue(index["Initial Parts"]))
		addDetail(out, name+" keys", pgValue(index["Keys"]))

		if condition := pgValue(index["Condition"]); condition != "true" {
			addDetail(out, name+" condition", condition)
			out.Condition = condition
		}
	}

	out.Children = lo.Map(in.Plans, func(child *chNode, _ int) *node { return clickhouseNode(child, rows) })

	return out
}

func clickhouseKind(step string) databaseContract.PlanKind {
	switch {
	case strings.HasPrefix(step, "ReadFromMergeTree"):
		return databaseContract.PlanFullScan
	case strings.Contains(step, "Join"):
		return databaseContract.PlanJoin
	case strings.Contains(step, "Sorting"):
		return databaseContract.PlanSort
	case strings.Contains(step, "Aggregat"), step == "Distinct", step == "Window", step == "Rollup", step == "Cube":
		return databaseContract.PlanAggregate
	case step == "Limit", step == "LimitBy", step == "Offset":
		return databaseContract.PlanLimit
	case step == "Filter":
		return databaseContract.PlanFilter
	case strings.Contains(step, "CreatingSet"):
		return databaseContract.PlanStore
	default:
		return databaseContract.PlanOther
	}
}
