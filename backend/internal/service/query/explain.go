package serviceQuery

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	databaseQueryplan "github.com/dbo-studio/dbo/internal/database/queryplan"
	"github.com/dbo-studio/dbo/internal/model"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
)

const (
	explainTimeout = 15 * time.Second
	// analyzeTimeout stops a query that is only run to be measured.
	analyzeTimeout = 60 * time.Second
	maxPlanRows    = 1000
)

var (
	errNotExplainable = errors.New("only one SELECT, INSERT, UPDATE, DELETE or MERGE has a plan")
	errNotRead        = errors.New("only one plain SELECT can be explained this way")
	// mysqlUnknownFormat is the answer of a server without that EXPLAIN form (MySQL 5.7, MariaDB).
	mysqlUnknownFormat = regexp.MustCompile(`^Error (?:1064|1235|1791)\b`)
)

// refusedError is the database's message about the statement, which the user reads in place of a plan.
type refusedError string

func (e refusedError) Error() string { return string(e) }

func (i IQueryServiceImpl) Explain(ctx context.Context, req *dto.ExplainRequest) (*dto.QueryPlan, error) {
	conn, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	engine := conn.ConnectionType

	statement, err := explainable(engine, req)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	policy := i.unlockStore.WithUnlock(ctx, helper.CtxOwnerID(ctx), conn.ID, serviceSafemode.FromConnection(conn))
	if err := serviceSafemode.Enforce(policy, sqlguard.ClassRead, req.Confirmed); err != nil {
		return nil, err
	}

	if req.Analyze && !req.Confirmed && (conn.Env == serviceSafemode.EnvProd || policy.Mode != model.SafeModeSilent) {
		return nil, apperror.SafeModeConfirmRequired(map[string]any{
			"class": string(sqlguard.ClassRead), "safeMode": string(policy.Mode), "requiresConfirm": true,
			"reason": "measuring the plan runs the whole query on this connection",
		})
	}

	i.unlockStore.ConsumeGate(ctx, helper.CtxOwnerID(ctx), conn.ID, policy.Unlocked)

	ctx, cancel := context.WithTimeout(ctx, lo.Ternary(req.Analyze, analyzeTimeout, explainTimeout))
	defer cancel()

	plan, err := i.plan(ctx, conn, req, statement)

	var refused refusedError
	if errors.As(err, &refused) {
		plan, err = &dto.QueryPlan{Error: refused.Error()}, nil
	}

	if err != nil {
		if apperror.Resolve(err) != nil || apperror.IsCanceled(err) {
			return nil, err
		}

		return nil, apperror.DriverError(err)
	}

	plan.Engine, plan.Query = engine, req.Query
	plan.CanAnalyze = canAnalyze(engine) && sqlguard.ClassifySQL(databaseContract.SyntaxOf(engine), req.Query).Class == sqlguard.ClassRead

	return plan, nil
}

func canAnalyze(engine string) bool {
	return databaseContract.IsPostgresFamily(engine) || databaseContract.IsMysqlFamily(engine) || engine == databaseContract.SQLServer
}

// explainable checks the statement. One that will run, or that ClickHouse partly runs to plan it, must be a plain read.
func explainable(engine string, req *dto.ExplainRequest) (string, error) {
	if req.Analyze && !canAnalyze(engine) {
		return "", fmt.Errorf("%s cannot measure a plan", engine)
	}

	if req.Analyze || engine == databaseContract.ClickHouse {
		statement, err := sqlguard.ReadStatement(databaseContract.SyntaxOf(engine), req.Query)
		if errors.Is(err, sqlguard.ErrNotRead) {
			err = errNotRead
		}

		return statement, err
	}

	class := sqlguard.ClassifySQL(databaseContract.SyntaxOf(engine), req.Query).Class
	if !sqlguard.Compilable(databaseContract.SyntaxOf(engine), req.Query) || class == sqlguard.ClassDDL || class == sqlguard.ClassCatastrophicDDL {
		return "", errNotExplainable
	}

	return req.Query, nil
}

func (i IQueryServiceImpl) plan(ctx context.Context, conn *model.Connection, req *dto.ExplainRequest, statement string) (*dto.QueryPlan, error) {
	if conn.ConnectionType == databaseContract.SQLServer {
		return i.planSQLServer(ctx, conn, req.Analyze, statement)
	}

	repo, err := database.NewDatabaseRepository(ctx, conn, i.cm)
	if err != nil {
		return nil, err
	}

	// MySQL refuses even the plan of a write in a read-only transaction.
	readOnly := !databaseContract.IsMysqlFamily(conn.ConnectionType) || sqlguard.ClassifySQL(databaseContract.SyntaxOf(conn.ConnectionType), statement).Class == sqlguard.ClassRead

	run := func(query string) ([]map[string]any, error) {
		resp, err := repo.RunRawQuery(ctx, &dto.RawQueryRequest{
			ConnectionID: req.ConnectionID, Query: query, Database: req.Database, Schema: req.Schema, ReadOnly: readOnly, Limit: lo.ToPtr(maxPlanRows),
		})
		if err != nil {
			return nil, err
		}

		if resp.Error != "" {
			return nil, refusedError(resp.Error)
		}

		// SQLite does not say the type of these columns, so gorm hands out pointers.
		for _, row := range resp.Data {
			for column, value := range row {
				if pointer, ok := value.(*any); ok && pointer != nil {
					row[column] = *pointer
				}
			}
		}

		return resp.Data, nil
	}
	explain := func(prefix string) ([]map[string]any, error) { return run(prefix + statement) }

	switch engine := conn.ConnectionType; {
	case databaseContract.IsPostgresFamily(engine):
		rows, err := explain(lo.Ternary(req.Analyze, "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ", "EXPLAIN (FORMAT JSON) "))
		if err != nil {
			return nil, err
		}

		raw := firstValue(rows, "QUERY PLAN")

		plan, err := databaseQueryplan.Postgres(raw, nil)
		if err != nil || req.Analyze || len(databaseQueryplan.ScannedTables(plan)) == 0 {
			return plan, err
		}

		return databaseQueryplan.Postgres(raw, postgresTableRows(run, databaseQueryplan.ScannedTables(plan)))

	case databaseContract.IsMysqlFamily(engine):
		return planMySQL(explain, req.Analyze)

	case engine == databaseContract.Sqlite:
		rows, err := explain("EXPLAIN QUERY PLAN ")
		if err != nil {
			return nil, err
		}

		return databaseQueryplan.SQLite(rows)

	default:
		rows, err := explain("EXPLAIN PLAN json = 1, indexes = 1 ")
		if err != nil {
			return nil, err
		}

		// Only tables with parts have an estimate; the plan is worth showing without it.
		estimates, _ := explain("EXPLAIN ESTIMATE ")
		read := lo.SliceToMap(estimates, func(row map[string]any) (string, float64) {
			var count float64

			_, _ = fmt.Sscan(fmt.Sprint(row["rows"]), &count)

			return fmt.Sprintf("%v.%v", row["database"], row["table"]), count
		})

		return databaseQueryplan.ClickHouse(firstValue(rows, "explain"), read)
	}
}

// postgresTableRows is how many rows the statistics count in each table; a table never analyzed is left out.
func postgresTableRows(run func(query string) ([]map[string]any, error), tables []string) map[string]float64 {
	names := strings.Join(lo.Map(tables, func(table string, _ int) string {
		return "to_regclass(quote_ident('" + strings.ReplaceAll(table, "'", "''") + "'))"
	}), ", ")
	// The advice is worth less without it, the plan is not.
	rows, _ := run("SELECT relname::text AS name, reltuples::float8 AS total FROM pg_class WHERE oid IN (" + names + ")")

	return lo.SliceToMap(rows, func(row map[string]any) (string, float64) {
		var total float64

		_, _ = fmt.Sscan(fmt.Sprint(row["total"]), &total)

		return fmt.Sprint(row["name"]), total
	})
}

func planMySQL(explain func(prefix string) ([]map[string]any, error), analyze bool) (*dto.QueryPlan, error) {
	rows, err := explain(lo.Ternary(analyze, "EXPLAIN ANALYZE ", "EXPLAIN FORMAT=TREE "))
	if err == nil {
		// UPDATE and DELETE answer one line that says they have no tree.
		if plan, treeErr := databaseQueryplan.MySQLTree(firstValue(rows, "EXPLAIN")); treeErr != nil || plan.Root.Op != "<not executable by iterator executor>" {
			return plan, treeErr
		}
	} else if !mysqlUnknownFormat.MatchString(err.Error()) {
		return nil, err
	}

	rows, err = explain(lo.Ternary(analyze, "ANALYZE FORMAT=JSON ", "EXPLAIN FORMAT=JSON "))
	if err != nil {
		return nil, err
	}

	return databaseQueryplan.MySQLJSON(lo.CoalesceOrEmpty(firstValue(rows, "EXPLAIN"), firstValue(rows, "ANALYZE")))
}

func (i IQueryServiceImpl) planSQLServer(ctx context.Context, conn *model.Connection, analyze bool, statement string) (*dto.QueryPlan, error) {
	db, err := i.cm.GetConnection(ctx, conn, true)
	if err != nil {
		return nil, err
	}

	read := lo.Ternary(analyze, databaseCore.ActualPlan, databaseCore.ShowPlan)

	// A MERGE is only valid with its semicolon.
	raw, err := read(ctx, db, statement+";")
	if err != nil {
		if databaseCore.ErrorLocation(sqlguard.SyntaxSQLServer, statement, err) != nil {
			return nil, refusedError(err.Error())
		}

		return nil, err
	}

	return databaseQueryplan.ShowPlan(raw)
}

func firstValue(rows []map[string]any, column string) string {
	if len(rows) == 0 || rows[0][column] == nil {
		return ""
	}

	return fmt.Sprint(rows[0][column])
}
