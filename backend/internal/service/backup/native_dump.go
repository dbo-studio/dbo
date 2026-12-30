package serviceBackup

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

// ErrNativeUnavailable means no native tool can serve this connection, so the
// caller may fall back to DBO's built-in dump. A tool that ran and failed is
// never reported this way.
var ErrNativeUnavailable = errors.New("native backup tool unavailable")

// maxToolStderr bounds the tool output kept in an error message.
const maxToolStderr = 500

// NativeCommand is a ready-to-run pg_dump, mysqldump, psql or mysql command.
// The password travels in Env only, never on the command line.
type NativeCommand struct {
	Tool    string
	Version string
	Path    string
	Args    []string
	Env     []string
	// StdinPath, when set, is a file fed to the tool's standard input.
	StdinPath string
	secret    string
	// cleanup lists temporary files removed when the command ends.
	cleanup []string
	// closers are released when the command ends: the SSH tunnel it runs through.
	closers []io.Closer
}

// withTunnel hands the SSH tunnel (nil when the connection has none) to the planned command, which closes it
// when it ends; when planning failed the tunnel is closed here.
func withTunnel(cmd *NativeCommand, err error) func(tunnel io.Closer) (*NativeCommand, error) {
	return func(tunnel io.Closer) (*NativeCommand, error) {
		if err != nil {
			if tunnel != nil {
				_ = tunnel.Close()
			}

			return nil, err
		}

		if tunnel != nil {
			cmd.closers = append(cmd.closers, tunnel)
		}

		return cmd, nil
	}
}

// requireNativeFamily keeps pg_dump, mysqldump, psql and mysql away from servers they do not speak to:
// SQL Server and ClickHouse use the built-in dump and restore.
func requireNativeFamily(connection *model.Connection) error {
	if databaseContract.IsPostgresFamily(connection.ConnectionType) || databaseContract.IsMysqlFamily(connection.ConnectionType) {
		return nil
	}

	return fmt.Errorf("%w: no native tool for %s", ErrNativeUnavailable, connection.ConnectionType)
}

type dumpTarget struct {
	host, user, database, sslMode string
	port                          int32
	needsCertFiles                bool
}

// PlanNativeDump builds the dump command for a Postgres or MySQL connection
// from the best detected tool. database and schema come from the request; an
// empty database falls back to the connection's own.
func PlanNativeDump(ctx context.Context, connection *model.Connection, password, database, schema, destPath string) (*NativeCommand, error) {
	dial, tunnel, err := databaseConnection.OpenTunnel(ctx, connection)
	if err != nil {
		return nil, err
	}

	return withTunnel(planNativeDump(ctx, dial, password, database, schema, destPath))(tunnel)
}

func planNativeDump(ctx context.Context, connection *model.Connection, password, database, schema, destPath string) (*NativeCommand, error) {
	if err := requireNativeFamily(connection); err != nil {
		return nil, err
	}

	target, err := resolveDumpTarget(connection)
	if err != nil {
		return nil, err
	}

	if target.needsCertFiles {
		return nil, fmt.Errorf("%w: certificate files are not supported yet", ErrNativeUnavailable)
	}

	database = lo.CoalesceOrEmpty(database, target.database)
	if database == "" {
		return nil, errors.New("database is required")
	}

	dumpName := "mysqldump"
	if databaseContract.IsPostgresFamily(connection.ConnectionType) {
		dumpName = "pg_dump"
	}

	tools := DetectTools(ctx)

	tool, ok := bestTool(tools, dumpName)
	if !ok {
		return nil, fmt.Errorf("%w: %s not found", ErrNativeUnavailable, dumpName)
	}

	if dumpName == "pg_dump" {
		if tool.Source != ToolSourceConfigured {
			// A newer pg_dump can emit SQL that the source server cannot replay.
			server := versionPattern.FindString(lo.FromPtr(connection.Version))
			matching := lo.Filter(tools, func(candidate dto.BackupTool, _ int) bool {
				return majorOf(candidate.Version) == majorOf(server)
			})

			if sameMajor, found := bestTool(matching, dumpName); found {
				tool = sameMajor
			}
		}

		if err := checkPgDumpVersion(connection, tool); err != nil {
			return nil, err
		}
	}

	dump := &NativeCommand{Tool: dumpName, Version: tool.Version, Path: tool.Path, secret: password}

	if dumpName == "pg_dump" {
		dump.Args = []string{
			"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--username", target.user,
			"--dbname", database, "--no-password", "--format=plain", "--file", destPath,
			"--clean", "--if-exists", "--no-owner", "--no-privileges",
		}
		if schema != "" {
			dump.Args = append(dump.Args, "--schema", schema)
		}

		dump.Env = []string{"PGPASSWORD=" + password, "PGSSLMODE=" + pgSSLMode(target.sslMode)}

		return dump, nil
	}

	dump.Args = []string{
		"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--user", target.user, "--protocol=tcp",
		"--single-transaction", "--routines", "--triggers", "--events", "--result-file", destPath, database,
	}
	if mode := mysqlSSLMode(target.sslMode); mode != "" {
		dump.Args = append([]string{"--ssl-mode=" + mode}, dump.Args...)
	}

	dump.Env = []string{"MYSQL_PWD=" + password}

	return dump, nil
}

// nativeClient finds the psql or mysql that talks to a connection's server, and where that server is.
func nativeClient(ctx context.Context, connection *model.Connection, password string) (*NativeCommand, dumpTarget, error) {
	if err := requireNativeFamily(connection); err != nil {
		return nil, dumpTarget{}, err
	}

	target, err := resolveDumpTarget(connection)
	if err != nil {
		return nil, dumpTarget{}, err
	}

	if target.needsCertFiles {
		return nil, dumpTarget{}, fmt.Errorf("%w: certificate files are not supported yet", ErrNativeUnavailable)
	}

	name := "mysql"
	if databaseContract.IsPostgresFamily(connection.ConnectionType) {
		name = "psql"
	}

	tool, ok := bestTool(DetectTools(ctx), name)
	if !ok {
		return nil, dumpTarget{}, fmt.Errorf("%w: %s not found", ErrNativeUnavailable, name)
	}

	return &NativeCommand{Tool: name, Version: tool.Version, Path: tool.Path, secret: password}, target, nil
}

// PlanNativeQuery builds the psql or mysql command that runs one statement against database (the
// connection's own when empty) and prints bare values, so the caller can read a number back.
func PlanNativeQuery(ctx context.Context, connection *model.Connection, password, database, statement string) (*NativeCommand, error) {
	dial, tunnel, err := databaseConnection.OpenTunnel(ctx, connection)
	if err != nil {
		return nil, err
	}

	return withTunnel(planNativeQuery(ctx, dial, password, database, statement))(tunnel)
}

func planNativeQuery(ctx context.Context, connection *model.Connection, password, database, statement string) (*NativeCommand, error) {
	cmd, target, err := nativeClient(ctx, connection, password)
	if err != nil {
		return nil, err
	}

	database = lo.CoalesceOrEmpty(database, target.database)

	if cmd.Tool == "psql" {
		cmd.Args = []string{
			"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--username", target.user,
			"--dbname", database, "--no-password", "--no-psqlrc", "--quiet", "--tuples-only", "--no-align", "--command", statement,
		}
		cmd.Env = []string{"PGPASSWORD=" + password, "PGSSLMODE=" + pgSSLMode(target.sslMode)}

		return cmd, nil
	}

	cmd.Args = []string{
		"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--user", target.user, "--protocol=tcp",
		"--batch", "--skip-column-names", "--execute", statement, database,
	}
	if mode := mysqlSSLMode(target.sslMode); mode != "" {
		cmd.Args = append([]string{"--ssl-mode=" + mode}, cmd.Args...)
	}

	cmd.Env = []string{"MYSQL_PWD=" + password}

	return cmd, nil
}

// Run executes the command and returns its redacted stderr. The job context
// cancels the process.
func (d *NativeCommand) Run(ctx context.Context) (string, error) {
	_, stderr, err := d.exec(ctx)

	return stderr, err
}

// Output runs the command and returns its standard output, for a statement that answers with a value.
func (d *NativeCommand) Output(ctx context.Context) (string, error) {
	stdout, _, err := d.exec(ctx)

	return strings.TrimSpace(stdout), err
}

func (d *NativeCommand) exec(ctx context.Context) (string, string, error) {
	var stdout, stderr bytes.Buffer

	defer func() {
		for _, f := range d.cleanup {
			_ = os.Remove(f)
		}

		for _, c := range d.closers {
			_ = c.Close()
		}
	}()

	cmd := exec.CommandContext(ctx, d.Path, d.Args...) //nolint:gosec // path comes from tool detection, args are built here
	cmd.Env = append(cmd.Environ(), d.Env...)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if d.StdinPath != "" {
		in, err := os.Open(d.StdinPath)
		if err != nil {
			return "", "", err
		}

		defer func() { _ = in.Close() }()

		cmd.Stdin = in
	}

	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", "", ctx.Err()
		}

		return "", "", fmt.Errorf("%s failed: %s", d.Tool, d.redact(stderr.String()))
	}

	return stdout.String(), d.redactAll(stderr.String()), nil
}

func (d *NativeCommand) redactAll(output string) string {
	if d.secret != "" {
		// A URI carries the password percent-encoded.
		for _, form := range []string{d.secret, url.QueryEscape(d.secret), url.PathEscape(d.secret)} {
			output = strings.ReplaceAll(output, form, "***")
		}
	}

	return output
}

func (d *NativeCommand) redact(output string) string {
	output = strings.TrimSpace(d.redactAll(output))
	if len(output) > maxToolStderr {
		output = output[len(output)-maxToolStderr:]
	}

	return output
}

// bestTool picks the working install of name with the highest version.
func bestTool(tools []dto.BackupTool, name string) (dto.BackupTool, bool) {
	candidates := lo.Filter(tools, func(t dto.BackupTool, _ int) bool {
		return t.Name == name && t.Found && t.Error == ""
	})
	if len(candidates) == 0 {
		return dto.BackupTool{}, false
	}

	// A path the user configured always wins over auto-detected installs.
	if configured, ok := lo.Find(candidates, func(t dto.BackupTool) bool { return t.Source == ToolSourceConfigured }); ok {
		return configured, true
	}

	best := candidates[0]
	for _, c := range candidates[1:] {
		if compareVersions(c.Version, best.Version) > 0 {
			best = c
		}
	}

	return best, true
}

func compareVersions(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")

	for i := 0; i < max(len(pa), len(pb)); i++ {
		var na, nb int
		if i < len(pa) {
			na, _ = strconv.Atoi(pa[i])
		}

		if i < len(pb) {
			nb, _ = strconv.Atoi(pb[i])
		}

		if na != nb {
			return na - nb
		}
	}

	return 0
}

func resolveDumpTarget(connection *model.Connection) (dumpTarget, error) {
	var (
		host, user, database string
		port                 int32
		uri                  *string
		ssl                  *dto.ConnectionSSLParams
	)

	if databaseContract.IsPostgresFamily(connection.ConnectionType) {
		o, err := parseOptions[dto.PostgresqlCreateConnectionParams](connection)
		if err != nil {
			return dumpTarget{}, err
		}

		host, user, port, database, uri, ssl = o.Host, o.Username, o.Port, lo.FromPtr(o.Database), o.URI, o.SSL
	} else {
		o, err := parseOptions[dto.MysqlCreateConnectionParams](connection)
		if err != nil {
			return dumpTarget{}, err
		}

		host, user, port, database, uri, ssl = o.Host, o.Username, o.Port, lo.FromPtr(o.Database), o.URI, o.SSL
	}

	target := dumpTarget{host: host, user: user, port: port, database: database}

	if uri != nil && *uri != "" {
		parsed, err := url.Parse(*uri)
		if err != nil {
			return dumpTarget{}, err
		}

		target.host = lo.CoalesceOrEmpty(parsed.Hostname(), host)
		target.user = lo.CoalesceOrEmpty(parsed.User.Username(), user)
		target.database = lo.CoalesceOrEmpty(strings.TrimPrefix(parsed.Path, "/"), database)

		if p, err := strconv.Atoi(parsed.Port()); err == nil {
			target.port = int32(p)
		}
	}

	if ssl != nil {
		target.sslMode = dto.NormalizeSSLMode(ssl.Mode)
		target.needsCertFiles = lo.FromPtr(ssl.CACert) != "" || lo.FromPtr(ssl.ClientCert) != "" || lo.FromPtr(ssl.ClientKey) != ""
	}

	if target.host == "" || target.port == 0 {
		return dumpTarget{}, errors.New("connection host and port are required")
	}

	return target, nil
}

func parseOptions[T any](connection *model.Connection) (T, error) {
	return helper.RawJSONToStruct[T](json.RawMessage(connection.Options))
}

func pgSSLMode(mode string) string {
	if mode == "" {
		return dto.SSLModePrefer
	}

	return mode
}

// mysqlSSLMode maps DBO's modes to mysqldump's --ssl-mode; empty omits it.
func mysqlSSLMode(mode string) string {
	switch mode {
	case dto.SSLModeDisable:
		return "DISABLED"
	case dto.SSLModePrefer:
		return "PREFERRED"
	case dto.SSLModeRequire:
		return "REQUIRED"
	case dto.SSLModeVerifyCA:
		return "VERIFY_CA"
	case dto.SSLModeVerifyFull:
		return "VERIFY_IDENTITY"
	default:
		return ""
	}
}

// checkPgDumpVersion refuses a pg_dump older than the server, which pg_dump
// itself would reject with a less helpful message.
func checkPgDumpVersion(connection *model.Connection, tool dto.BackupTool) error {
	server := versionPattern.FindString(lo.FromPtr(connection.Version))
	if server == "" || compareVersions(majorOf(tool.Version), majorOf(server)) >= 0 {
		return nil
	}

	return fmt.Errorf("pg_dump %s is older than the server (%s); install a newer pg_dump", tool.Version, server)
}

func majorOf(version string) string {
	major, _, _ := strings.Cut(version, ".")

	return major
}

// PlanNativeRestore builds the psql or mysql command that replays a plain SQL
// artifact into database. Missing tools report ErrNativeUnavailable.
func PlanNativeRestore(ctx context.Context, connection *model.Connection, password, database string, artifact *model.BackupArtifact) (*NativeCommand, error) {
	dial, tunnel, err := databaseConnection.OpenTunnel(ctx, connection)
	if err != nil {
		return nil, err
	}

	return withTunnel(planNativeRestore(ctx, dial, password, database, artifact))(tunnel)
}

func planNativeRestore(ctx context.Context, connection *model.Connection, password, database string, artifact *model.BackupArtifact) (*NativeCommand, error) {
	cmd, target, err := nativeClient(ctx, connection, password)
	if err != nil {
		return nil, err
	}

	if cmd.Tool == "psql" {
		cmd.Args = []string{
			"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--username", target.user,
			"--dbname", database, "--no-password", "--quiet", "--no-psqlrc",
			"--set", "ON_ERROR_STOP=1", "--single-transaction",
		}
		if !artifact.PostgresClean && artifact.Method != model.BackupMethodUploaded {
			cmd.Args = append(cmd.Args, "--command", requireEmptyPostgres)

			// A legacy pg_dump --schema public explicitly creates the schema
			// that PostgreSQL already supplies in an empty database.
			if artifact.Tool == "pg_dump" && artifact.Schema == "public" {
				cmd.Args = append(cmd.Args, "--command", "DROP SCHEMA IF EXISTS public RESTRICT")
			}
		}

		replay, err := replayablePostgresDump(ctx, connection, password, database, artifact.FilePath)
		if err != nil {
			return nil, err
		}

		if replay != artifact.FilePath {
			cmd.cleanup = append(cmd.cleanup, replay)
		}

		cmd.Args = append(cmd.Args, "--file", replay)
		cmd.Env = []string{"PGPASSWORD=" + password, "PGSSLMODE=" + pgSSLMode(target.sslMode)}

		return cmd, nil
	}

	cmd.Args = []string{"--host", target.host, "--port", strconv.Itoa(int(target.port)), "--user", target.user, "--protocol=tcp", database}
	if mode := mysqlSSLMode(target.sslMode); mode != "" {
		cmd.Args = append([]string{"--ssl-mode=" + mode}, cmd.Args...)
	}

	cmd.Env = []string{"MYSQL_PWD=" + password}
	cmd.StdinPath = artifact.FilePath

	return cmd, nil
}

// transactionTimeoutLine is written by pg_dump 17 and newer; older servers reject the setting.
const transactionTimeoutLine = "SET transaction_timeout = 0;"

// replayablePostgresDump returns path itself, or a temporary copy without the transaction_timeout header
// line when the target server is older than 17. The caller removes the copy.
func replayablePostgresDump(ctx context.Context, connection *model.Connection, password, database, path string) (string, error) {
	src, err := os.Open(path)
	if err != nil {
		return "", err
	}

	defer func() { _ = src.Close() }()

	start, end, err := findTransactionTimeout(src)
	if err != nil || end == 0 {
		return path, err
	}

	// Ask the server: the version stored on the connection is only set when it is created.
	query, err := planNativeQuery(ctx, connection, password, database, "SHOW server_version_num")
	if err != nil {
		return "", err
	}

	out, err := query.Output(ctx)
	if err != nil {
		return "", err
	}

	version, err := strconv.Atoi(out)
	if err != nil {
		return "", fmt.Errorf("unexpected PostgreSQL server version %q", out)
	}

	if version >= 170000 {
		return path, nil
	}

	if _, err := src.Seek(end, io.SeekStart); err != nil {
		return "", err
	}

	dst, err := os.CreateTemp(helper.BackupDir, "restore_*.sql")
	if err != nil {
		return "", err
	}

	// A file, not a pipe: psql commits what it has read when a pipe closes early.
	_, err = io.Copy(dst, io.MultiReader(io.NewSectionReader(src, 0, start), src))
	if err = errors.Join(err, dst.Close()); err != nil {
		_ = os.Remove(dst.Name())

		return "", err
	}

	return dst.Name(), nil
}

// findTransactionTimeout returns the byte range of the transaction_timeout line, or zeros when the dump has
// none. It reads only the header: blank lines, comments, \restrict and SET, so table data is never matched.
func findTransactionTimeout(r io.Reader) (start, end int64, err error) {
	reader := bufio.NewReader(r)

	for {
		raw, err := reader.ReadSlice('\n')

		line := string(bytes.TrimSpace(raw))
		if line == transactionTimeoutLine {
			return start, start + int64(len(raw)), nil
		}

		header := line == "" || strings.HasPrefix(line, "--") || strings.HasPrefix(line, "SET ") || strings.HasPrefix(line, `\restrict `)
		if err == nil && header {
			start += int64(len(raw))

			continue
		}

		if errors.Is(err, io.EOF) || errors.Is(err, bufio.ErrBufferFull) {
			return 0, 0, nil
		}

		return 0, 0, err
	}
}

// Check in the target session before replaying a legacy dump. The standard
// public schema and system objects are present even in a fresh database.
const requireEmptyPostgres = `DO $$
BEGIN
	IF EXISTS (
		SELECT FROM pg_catalog.pg_namespace
		WHERE nspname <> 'public' AND nspname <> 'information_schema' AND nspname !~ '^pg_'
	) OR EXISTS (
		SELECT FROM pg_catalog.pg_depend
		WHERE refclassid = 'pg_catalog.pg_namespace'::regclass
		  AND refobjid = pg_catalog.to_regnamespace('public')
	) OR EXISTS (
		SELECT FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql'
	) OR EXISTS (
		SELECT FROM pg_catalog.pg_largeobject_metadata
	) THEN
		RAISE EXCEPTION 'This PostgreSQL backup was made without overwrite support. Restore it into an empty database.';
	END IF;
END
$$;`
