package databaseContract

import (
	"fmt"
	"strings"

	"github.com/invopop/validation"
)

// Query-flow types shared by the HTTP layer and every database driver live
// here so the contract never depends on the app DTO package; internal/app/dto
// re-exports them as aliases.

type (
	RunQueryRequest struct {
		ConnectionID int32   `json:"connectionId"`
		NodeID       string  `json:"nodeId"`
		Limit        *int    `json:"limit"`
		Page         *int    `json:"page"`
		InlineQuery  *string `json:"inlineQuery"`
		// Inline is InlineQuery once parsed. It is never read from a request body.
		Inline    InlineCondition `json:"-"`
		Filters   []FilterDto     `json:"filters"`
		Sorts     []SortDto       `json:"sorts"`
		Columns   []string
		Confirmed bool `json:"confirmed"`
		// BackgroundAfterSeconds is how long the request waits before the query moves to the background
		// (default 10, 0 keeps it in the request).
		BackgroundAfterSeconds *int `json:"backgroundAfterSeconds"`
	}

	RunQueryResponse struct {
		Query   string           `json:"query"`
		Data    []map[string]any `json:"data"`
		Columns []Column         `json:"columns"`
		// Total is the number of rows the filters match across all pages; nil when the driver does not count.
		Total *int64 `json:"total,omitempty"`
		// Error is the database's message when the statement failed; Data then holds one row that repeats it.
		Error string `json:"error,omitempty"`
	}

	FilterDto struct {
		Column   string `json:"column"`
		Operator string `json:"operator"`
		Value    string `json:"value"`
		Next     string `json:"next"`
	}

	SortDto struct {
		Column   string `json:"column"`
		Operator string `json:"operator"`
	}

	RawQueryRequest struct {
		ConnectionID int32   `json:"connectionId"`
		Query        string  `json:"query"`
		Database     *string `json:"database"`
		Schema       *string `json:"schema"`
		Confirmed    bool    `json:"confirmed"`
		Limit        *int    `json:"limit"`
		Page         *int    `json:"page"`
		// BackgroundAfterSeconds is how long the request waits before the query moves to the background
		// (default 10, 0 keeps it in the request).
		BackgroundAfterSeconds *int `json:"backgroundAfterSeconds"`
		// TransactionTab is the editor tab whose open transaction the query runs in (see /query/transaction).
		// Empty runs outside any transaction.
		TransactionTab string `json:"transactionTab"`
		// Args are bound to the placeholders in Query. They are never read from a request body.
		Args []any `json:"-"`
		// ReadOnly runs the one statement in a read-only session, so the engine refuses what a guard missed.
		ReadOnly bool `json:"-"`
		// CheckOnly has the engine compile the one statement and does not run it. Only Error and ErrorAt are answered.
		CheckOnly bool `json:"-"`
	}

	RawQueryResponse struct {
		Query          string           `json:"query"`
		Data           []map[string]any `json:"data"`
		Columns        []Column         `json:"columns"`
		Editable       bool             `json:"editable"`
		NodeID         string           `json:"nodeId"`
		EditableReason *string          `json:"editableReason"`
		DrivingTable   *string          `json:"drivingTable"`
		Paginated      bool             `json:"paginated"`
		Limit          int              `json:"limit"`
		Page           int              `json:"page"`
		// Error is the database's message when the statement failed; Data then holds one row that repeats it.
		Error string `json:"error,omitempty"`
		// ErrorAt is where in Query the error is, when the database blames the text.
		ErrorAt *QueryErrorAt `json:"errorAt,omitempty"`
	}

	// QueryErrorAt places an error in the query. All positions are UTF-16 offsets into the query.
	QueryErrorAt struct {
		// Start and End enclose the failed statement.
		Start int `json:"start"`
		End   int `json:"end"`
		// Offset is the exact place, when the database gives one.
		Offset *int `json:"offset,omitempty"`
		// Name is what the message is about when there is no exact place; Line is where to look for it (from, to).
		Name string `json:"name,omitempty"`
		Line []int  `json:"line,omitempty"`
		Hint string `json:"hint,omitempty"`
	}

	Column struct {
		Name              string   `json:"name"`
		Type              string   `json:"type"`
		NotNull           bool     `json:"notNull"`
		Length            *int64   `json:"length"`
		Default           *string  `json:"default"`
		Comment           *string  `json:"comment"`
		MappedType        string   `json:"mappedType"`
		Editable          bool     `json:"editable"`
		IsActive          bool     `json:"isActive"`
		IsPrimaryKey      bool     `json:"isPrimaryKey"`
		IsForeignKey      bool     `json:"isForeignKey"`
		ReferencedSchema  *string  `json:"referencedSchema,omitempty"`
		ReferencedTable   *string  `json:"referencedTable,omitempty"`
		ReferencedColumns []string `json:"referencedColumns,omitempty"`
		LocalColumns      []string `json:"localColumns,omitempty"`
		EnumValues        []string `json:"enumValues,omitempty"`
		SourceTable       *string  `json:"sourceTable"`
		SourceColumn      *string  `json:"sourceColumn"`
	}

	UpdateQueryRequest struct {
		ConnectionID int32            `json:"connectionId"`
		NodeID       string           `json:"nodeId"`
		EditedItems  []EditedItem     `json:"edited"`
		DeletedItems []map[string]any `json:"deleted"`
		AddedItems   []map[string]any `json:"added"`
		Confirmed    bool             `json:"confirmed"`
	}

	UpdateQueryResponse struct {
		Query        []string `json:"query"`
		RowsAffected int      `json:"rowAffected"`
	}

	EditedItem struct {
		Conditions map[string]any `json:"conditions"`
		Values     map[string]any `json:"values"`
	}

	AutoCompleteRequest struct {
		ConnectionID int32   `query:"connectionId"`
		Database     *string `query:"database"`
		Schema       *string `query:"schema"`
	}

	// TableStructureRequest names one table, for its columns, keys and comments.
	TableStructureRequest struct {
		ConnectionID int32   `query:"connectionId"`
		Database     *string `query:"database"`
		Schema       *string `query:"schema"`
		Table        string  `query:"table"`
	}

	AutoCompleteResponse struct {
		Databases []string            `json:"databases"`
		Views     []string            `json:"views"`
		Schemas   []string            `json:"schemas"`
		Tables    []string            `json:"tables"`
		Columns   map[string][]string `json:"columns"`
	}

	// ImportTableMap is one file inside a zip (or one table inside a SQL dump)
	// and the table it should land in.
	ImportTableMap struct {
		File    string            `json:"file"`
		Table   string            `json:"table"`
		Create  bool              `json:"create"`
		Skip    bool              `json:"skip"`
		Mapping map[string]string `json:"mapping,omitempty"`
	}

	// ImportJob is the background-job payload for a data import.
	ImportJob struct {
		OwnerID      string
		ConnectionID int32
		Table        string
		// Data is the legacy in-memory payload. New jobs store FilePath instead.
		Data      []byte
		FilePath  string
		Format    string
		Delimiter string
		// Mapping sends a file column to a table column; a file column left out is not imported.
		// Nil means every file column goes to the table column of the same name.
		Mapping         map[string]string
		ContinueOnError bool
		SkipErrors      bool
		MaxErrors       int
		ChunkSize       int
		// Scope is empty or "table" for a single table, "database" for a dump or zip.
		Scope    string
		Database string
		Schema   string
		Tables   []ImportTableMap
	}
)

func (req RunQueryRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
		validation.Field(&req.NodeID, validation.Required, validation.Length(0, 120)),
		validation.Field(&req.Limit, validation.Min(1)),
		validation.Field(&req.Page, validation.Min(1)),
		validation.Field(&req.Filters),
		validation.Field(&req.Sorts),
		validation.Field(&req.Columns, validation.Each(validation.Length(0, 120))),
		validation.Field(&req.BackgroundAfterSeconds, validation.Min(0), validation.Max(3600)),
	)
}

func (req FilterDto) Validate() error {
	rules := []*validation.FieldRules{
		validation.Field(&req.Column, validation.Required, validation.Length(0, 120)),
		validation.Field(&req.Operator, validation.Required, validation.By(func(value any) error {
			if !FilterOperatorAllowed(value.(string)) {
				return fmt.Errorf("operator is not allowed")
			}

			return nil
		})),
		validation.Field(&req.Next, validation.Required, validation.In("AND", "OR")),
	}
	if FilterRequiresValue(req.Operator) {
		rules = append(rules, validation.Field(&req.Value, validation.Required))
	}

	return validation.ValidateStruct(&req, rules...)
}

func (req SortDto) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.Column, validation.Required, validation.Length(0, 120)),
		validation.Field(&req.Operator, validation.Required, validation.In("ASC", "DESC")),
	)
}

func (req RawQueryRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
		validation.Field(&req.Query, validation.Required),
		validation.Field(&req.Limit, validation.Min(1), validation.Max(10000)),
		validation.Field(&req.Page, validation.Min(1)),
		validation.Field(&req.BackgroundAfterSeconds, validation.Min(0), validation.Max(3600)),
	)
}

func (req UpdateQueryRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
		validation.Field(&req.NodeID, validation.Required, validation.Length(0, 120)),
		validation.Field(&req.EditedItems),
	)
}

func (req EditedItem) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.Conditions, validation.Required),
		validation.Field(&req.Values, validation.Required),
	)
}

func (req AutoCompleteRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
	)
}

func (req TableStructureRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
		validation.Field(&req.Table, validation.Required, validation.Length(0, 256)),
	)
}

// allowedFilterOperators is an allow-list: the operator string is interpolated
// into SQL, so anything outside this set must be rejected.
var allowedFilterOperators = map[string]struct{}{
	"=":             {},
	"!=":            {},
	"<>":            {},
	"<":             {},
	"<=":            {},
	">":             {},
	">=":            {},
	"IS NULL":       {},
	"IS NOT NULL":   {},
	"LIKE_CONTAINS": {},
	"LIKE_STARTS":   {},
	"LIKE_ENDS":     {},
}

// FilterOperatorAllowed reports whether the operator may be interpolated into SQL.
func FilterOperatorAllowed(operator string) bool {
	_, ok := allowedFilterOperators[operator]

	return ok
}

func FilterRequiresValue(operator string) bool {
	return operator != "IS NULL" && operator != "IS NOT NULL"
}

func FilterIsLikeOperator(operator string) bool {
	switch operator {
	case "LIKE_CONTAINS", "LIKE_STARTS", "LIKE_ENDS":
		return true
	default:
		return false
	}
}

func escapeLikeValue(value string) string {
	value = strings.ReplaceAll(value, `\`, `\\`)
	value = strings.ReplaceAll(value, `%`, `\%`)
	value = strings.ReplaceAll(value, `_`, `\_`)

	return strings.ReplaceAll(value, "'", "''")
}

func escapeLiteralValue(value string) string {
	return strings.ReplaceAll(value, "'", "''")
}

func FilterPredicate(operator, value string) string {
	switch operator {
	case "IS NULL", "IS NOT NULL":
		return operator
	case "LIKE_CONTAINS":
		return fmt.Sprintf("LIKE '%%%s%%'", escapeLikeValue(value))
	case "LIKE_STARTS":
		return fmt.Sprintf("LIKE '%s%%'", escapeLikeValue(value))
	case "LIKE_ENDS":
		return fmt.Sprintf("LIKE '%%%s'", escapeLikeValue(value))
	default:
		return fmt.Sprintf("%s '%s'", operator, escapeLiteralValue(value))
	}
}
