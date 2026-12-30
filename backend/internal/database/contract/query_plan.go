package databaseContract

type (
	// ExplainRequest asks for the plan of one statement. Analyze also runs it, and is for reads only.
	ExplainRequest struct {
		RawQueryRequest

		Analyze bool `json:"analyze"`
	}

	// QueryPlan is a plan in one shape for every engine; Raw is what the engine answered.
	QueryPlan struct {
		Engine string `json:"engine"`
		// Error is the database's message when it refused the statement; there is no plan then.
		Error string    `json:"error,omitempty"`
		Query string    `json:"query"`
		Root  *PlanNode `json:"root"`
		Raw   string    `json:"raw"`
		// RawFormat is json, xml or text.
		RawFormat string `json:"rawFormat"`
		// Analyzed plans carry what really happened next to the estimates.
		Analyzed    bool     `json:"analyzed"`
		CanAnalyze  bool     `json:"canAnalyze"`
		PlanningMs  *float64 `json:"planningMs,omitempty"`
		ExecutionMs *float64 `json:"executionMs,omitempty"`
		// MissingIndexes are the engine's own advice (SQL Server).
		MissingIndexes []MissingIndex `json:"missingIndexes,omitempty"`
	}

	// PlanNode is one step. A number the engine does not give is nil, never zero.
	PlanNode struct {
		ID int `json:"id"`
		// Op is the engine's name of the step; Kind groups the names of all engines.
		Op    string   `json:"op"`
		Kind  PlanKind `json:"kind"`
		Table string   `json:"table,omitempty"`
		Alias string   `json:"alias,omitempty"`
		Index string   `json:"index,omitempty"`
		// Condition is the filter, the join or the sort key that says most about the step.
		Condition string `json:"condition,omitempty"`
		// Filter is a condition checked on rows that were already read.
		Filter string `json:"filter,omitempty"`
		// Cost and TimeMs include the steps below; the Self values do not. Time is over all loops.
		Cost       *float64 `json:"cost,omitempty"`
		SelfCost   *float64 `json:"selfCost,omitempty"`
		TimeMs     *float64 `json:"timeMs,omitempty"`
		SelfTimeMs *float64 `json:"selfTimeMs,omitempty"`
		// Rows is the estimate, over all loops once the plan was analyzed.
		Rows       *float64 `json:"rows,omitempty"`
		ActualRows *float64 `json:"actualRows,omitempty"`
		// RowsRead is how many rows were (or will be) read to give Rows.
		RowsRead *float64     `json:"rowsRead,omitempty"`
		Loops    *float64     `json:"loops,omitempty"`
		Facts    []PlanFact   `json:"facts,omitempty"`
		Details  []PlanDetail `json:"details,omitempty"`
		Children []*PlanNode  `json:"children,omitempty"`
	}

	PlanDetail struct {
		Label string `json:"label"`
		Value string `json:"value"`
	}

	MissingIndex struct {
		Table   string   `json:"table"`
		Columns []string `json:"columns"`
		Include []string `json:"include,omitempty"`
		// Impact is the engine's guess of how much cheaper the query gets, in percent.
		Impact float64 `json:"impact"`
	}
)

type PlanKind string

const (
	PlanFullScan  PlanKind = "fullScan"
	PlanIndexScan PlanKind = "indexScan"
	PlanJoin      PlanKind = "join"
	// PlanLoopJoin runs its second input again for every row of the first.
	PlanLoopJoin  PlanKind = "loopJoin"
	PlanSort      PlanKind = "sort"
	PlanAggregate PlanKind = "aggregate"
	PlanFilter    PlanKind = "filter"
	PlanLimit     PlanKind = "limit"
	PlanWrite     PlanKind = "write"
	PlanStore     PlanKind = "store" // keeps rows for later: a hash table, a temporary table
	PlanOther     PlanKind = "other"
)

// PlanFact is something the engine states about a step that advice is based on.
type PlanFact string

const (
	PlanSpilled     PlanFact = "spilled"     // did not fit in memory
	PlanHeapFetches PlanFact = "heapFetches" // an index-only scan that had to visit the table for most rows
	PlanAutoIndex   PlanFact = "autoIndex"   // an index built for this run only
	PlanNoJoinCond  PlanFact = "noJoinCondition"
	PlanLookup      PlanFact = "lookup" // fetches each row from the table after an index
	PlanConversion  PlanFact = "conversion"
)
