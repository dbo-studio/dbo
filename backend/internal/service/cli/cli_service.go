// Package serviceCLI runs terminal lines against SQL and NoSQL connections. It adds no database capability:
// every line goes through the same Safe Mode, history and driver paths as the editors. It only adds the
// terminal permission, extra blocks for host-escaping SQL, a hard timeout, and an audit log.
package serviceCLI

import (
	"context"
	"errors"
	"github.com/dbo-studio/dbo/pkg/permission"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceNoSQL "github.com/dbo-studio/dbo/internal/service/nosql"
	serviceQuery "github.com/dbo-studio/dbo/internal/service/query"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
)

// cliTimeout bounds one line. The editor can move slow queries to the background; a terminal cannot.
const cliTimeout = 30 * time.Second

// ErrHostEscape is returned for SQL that reaches the database host (files, programs) instead of data.
var ErrHostEscape = errors.New("this statement can reach the database host and is not allowed in the terminal")

// hostEscape matches statements that read or write server files, run programs, or load code. The SQL editor
// is the place for deliberate use of these under Safe Mode; the terminal refuses them outright. It runs on text
// with comments and string contents removed (see stripForGuard), so a comment cannot split a keyword.
// shortcut: a blocklist, not a parser; keep it in step with new dialect functions.
var hostEscape = regexp.MustCompile(`(?is)\b(copy\b[^;]*\b(to|from)\s+(program\b|'')|pg_(read_(binary_)?file|ls_\w+|stat_file|read_server_files|write_server_files|execute_server_program)|lo_(import|export|get|put|from_bytea)|load_file\s*\(|into\s+(out|dump)file|xp_\w+|sp_configure|sp_oa\w+|openrowset|opendatasource|bulk\s+insert|load\s+data|attach\s+database|load_extension|readfile\s*\(|writefile\s*\(|dblink\w*|create\s+extension|(file|url|s3|hdfs|executable|remote|remoteSecure|jdbc|odbc)\s*\(|create\s+(or\s+replace\s+)?(function|procedure)[^;]*\blanguage\s+(plpython\w*|plperl\w*|c)\b)`)

var (
	guardExecComment = regexp.MustCompile(`/\*!\d*`)
	guardBlock       = regexp.MustCompile(`(?s)/\*.*?\*/`)
	guardLine        = regexp.MustCompile(`--[^\n]*`)
	guardLiteral     = regexp.MustCompile(`'(?:[^']|'')*'`)
)

// stripForGuard removes what could hide or fake a keyword: comments (MySQL executable comments keep their body)
// and the contents of string literals.
func stripForGuard(sql string) string {
	sql = guardExecComment.ReplaceAllString(sql, " ")
	sql = guardBlock.ReplaceAllString(sql, " ")
	sql = strings.ReplaceAll(sql, "*/", " ")
	sql = guardLine.ReplaceAllString(sql, " ")

	return guardLiteral.ReplaceAllString(sql, "''")
}

// ErrBusy is returned while the same user already has a statement running.
var ErrBusy = errors.New("a statement is already running; wait for it or press Ctrl+C")

type ICLIService interface {
	Run(ctx context.Context, req *dto.CliRunRequest) (*dto.CliResult, error)
	// Cancel stops the caller's running statement, if any.
	Cancel(ctx context.Context) error
}

type Service struct {
	connectionRepo repository.IConnectionRepo
	queries        serviceQuery.IQueryService
	nosql          serviceNoSQL.INoSQLService
	logger         logger.Logger

	mu      sync.Mutex
	running map[string]context.CancelFunc
}

func NewService(cr repository.IConnectionRepo, q serviceQuery.IQueryService, n serviceNoSQL.INoSQLService, l logger.Logger) *Service {
	return &Service{connectionRepo: cr, queries: q, nosql: n, logger: l, running: map[string]context.CancelFunc{}}
}

var _ ICLIService = (*Service)(nil)

func (s *Service) Run(ctx context.Context, req *dto.CliRunRequest) (*dto.CliResult, error) {
	if err := helper.RequirePermission(ctx, permission.DataCli); err != nil {
		return nil, err
	}

	// One statement in flight per user: a terminal is serial, and this keeps a script loop from fanning out.
	// The request context never ends when the client leaves, so Cancel (Ctrl+C) stops the statement instead.
	owner := helper.CtxOwnerID(ctx)

	ctx, cancel := context.WithTimeout(ctx, cliTimeout)
	defer cancel()

	s.mu.Lock()
	if _, busy := s.running[owner]; busy {
		s.mu.Unlock()

		return nil, apperror.BadRequest(ErrBusy)
	}

	s.running[owner] = cancel
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		delete(s.running, owner)
		s.mu.Unlock()
	}()

	connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	// Audit before running: the line is recorded even when it is rejected or fails. Statement text is truncated
	// and never logged for NoSQL, where lines such as AUTH or CONFIG SET carry secrets.
	nosql := databaseContract.IsNoSQL(connection.ConnectionType)
	s.audit(ctx, connection.ID, connection.ConnectionType, req.Input, nosql)

	if nosql {
		res, err := s.nosql.RunCommand(ctx, &dto.NoSQLCommandRequest{
			ConnectionID: req.ConnectionID,
			Input:        req.Input,
			Confirmed:    req.Confirmed,
			Database:     req.Database,
		})
		if err != nil {
			return nil, err
		}

		return &dto.CliResult{Kind: "value", Output: res.Output, Engine: "nosql"}, nil
	}

	if hostEscape.MatchString(stripForGuard(req.Input)) {
		return nil, apperror.Forbidden(ErrHostEscape)
	}

	limit, page := dto.CliRowLimit, 1

	resp, err := s.queries.Raw(ctx, &dto.RawQueryRequest{
		ConnectionID: req.ConnectionID, Query: req.Input, Confirmed: req.Confirmed, Limit: &limit, Page: &page,
	})
	if err != nil {
		return nil, err
	}

	return toTable(resp), nil
}

func (s *Service) Cancel(ctx context.Context) error {
	if err := helper.RequirePermission(ctx, permission.DataCli); err != nil {
		return err
	}

	s.mu.Lock()
	cancel := s.running[helper.CtxOwnerID(ctx)]
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}

	return nil
}

func (s *Service) audit(ctx context.Context, connectionID uint, kind, input string, redact bool) {
	text := "[redacted]"
	if !redact {
		// Literals are dropped: CREATE USER ... PASSWORD 'x' must not reach the log.
		text = strings.Join(strings.Fields(guardLiteral.ReplaceAllString(input, "'?'")), " ")
		if r := []rune(text); len(r) > 500 {
			text = string(r[:500]) + "…"
		}
	}

	s.logger.Info("cli: owner=" + helper.CtxOwnerID(ctx) + " user=" + helper.CtxUserID(ctx) + " connection=" + strconv.FormatUint(uint64(connectionID), 10) + " type=" + kind + " input=" + text)
}

func toTable(resp *dto.RawQueryResponse) *dto.CliResult {
	if resp == nil {
		return &dto.CliResult{Kind: "table", Engine: "sql"}
	}

	cols := make([]string, len(resp.Columns))
	for i, c := range resp.Columns {
		cols[i] = c.Name
	}

	rows := make([][]any, 0, len(resp.Data))
	for _, r := range resp.Data {
		row := make([]any, len(cols))
		for i, c := range cols {
			row[i] = r[c]
		}

		rows = append(rows, row)
	}

	// A full page means there may be more; the terminal says so instead of silently cutting.
	return &dto.CliResult{Kind: "table", Columns: cols, Rows: rows, RowCount: len(rows), Truncated: resp.Paginated && len(rows) >= resp.Limit, Engine: "sql"}
}
