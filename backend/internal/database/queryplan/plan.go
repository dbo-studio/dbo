// Package databaseQueryplan turns the plans of the engines into one tree.
package databaseQueryplan

import (
	"errors"
	"slices"
	"strconv"
	"strings"

	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
)

type (
	plan   = databaseContract.QueryPlan
	node   = databaseContract.PlanNode
	detail = databaseContract.PlanDetail
)

// ErrNoPlan is an answer without a plan in it.
var ErrNoPlan = errors.New("the database returned no plan for this statement")

// finish numbers the nodes from the top and works out what each step costs by itself.
func finish(root *node) *node {
	id := 0

	var walk func(n *node)

	walk = func(n *node) {
		id++
		n.ID = id

		for _, child := range n.Children {
			walk(child)
		}

		if n.SelfCost == nil {
			n.SelfCost = without(n.Cost, n.Children, func(c *node) *float64 { return c.Cost })
		}

		if n.SelfTimeMs == nil {
			n.SelfTimeMs = without(n.TimeMs, n.Children, func(c *node) *float64 { return c.TimeMs })
		}
	}

	walk(root)

	return root
}

// without takes the children's share off a total. A child that says nothing passes on what is below it.
func without(total *float64, children []*node, of func(*node) *float64) *float64 {
	if total == nil {
		return nil
	}

	left := *total - sum(children, of)

	return lo.ToPtr(max(left, 0))
}

func sum(children []*node, of func(*node) *float64) float64 {
	return lo.SumBy(children, func(child *node) float64 {
		if value := of(child); value != nil {
			return *value
		}

		return sum(child.Children, of)
	})
}

func times(value *float64, factor float64) *float64 {
	if value == nil {
		return nil
	}

	return lo.ToPtr(*value * factor)
}

func number(text string) *float64 {
	value, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
	if err != nil {
		return nil
	}

	return &value
}

func addFact(n *node, fact databaseContract.PlanFact) {
	if !slices.Contains(n.Facts, fact) {
		n.Facts = append(n.Facts, fact)
	}
}

func addDetail(n *node, label, value string) {
	if value != "" {
		n.Details = append(n.Details, detail{Label: label, Value: value})
	}
}

func format(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }

// ScannedTables are the tables that p reads whole.
func ScannedTables(p *plan) []string {
	var walk func(n *node) []string

	walk = func(n *node) []string {
		names := lo.FlatMap(n.Children, func(child *node, _ int) []string { return walk(child) })
		if n.Kind == databaseContract.PlanFullScan && n.Table != "" {
			names = append(names, n.Table)
		}

		return names
	}

	return lo.Uniq(walk(p.Root))
}
