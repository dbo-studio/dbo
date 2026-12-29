package databaseElasticsearch

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

const (
	dialTimeout = 8 * time.Second
	// maxResponse guards memory: one response is never read past this, after decompression.
	maxResponse = 32 << 20
	maxAttempts = 3

	mimeJSON   = "application/json"
	mimeNDJSON = "application/x-ndjson"
)

type clientKey struct {
	owner  string
	connID uint
}

// clients holds one HTTP client (with its own pool and SSH tunnel) per (owner, connection).
var (
	clientsMu sync.Mutex
	clients   = map[clientKey]*client{}
)

// Register wires client cleanup to the connection manager. Call once at startup.
func Register(cm *databaseConnection.ConnectionManager) {
	cm.OnClose(func(owner string, connID uint) {
		clientsMu.Lock()
		defer clientsMu.Unlock()

		k := clientKey{owner, connID}
		if c, ok := clients[k]; ok {
			c.close()
			delete(clients, k)
		}
	})
}

type client struct {
	http   *http.Client
	base   *url.URL
	auth   string // Authorization header, empty for none
	aws    *awsSigner
	tunnel io.Closer

	mu   sync.Mutex
	info *clusterInfo
	pits map[string]pit // open points in time by cursor token
}

func (c *client) close() {
	c.http.CloseIdleConnections()

	if c.tunnel != nil {
		_ = c.tunnel.Close()
	}
}

// clusterInfo is what GET / says about the server.
type clusterInfo struct {
	version      string
	major, minor int
	opensearch   bool
	cluster      string
}

func (i *clusterInfo) atLeast(major, minor int) bool {
	return i.major > major || (i.major == major && i.minor >= minor)
}

func (i *clusterInfo) flavor() string { return lo.Ternary(i.opensearch, "OpenSearch", "Elasticsearch") }

func authHeader(o dto.ElasticConnectionParams, user *url.Userinfo) string {
	basic := func(name, pass string) string {
		return "Basic " + base64.StdEncoding.EncodeToString([]byte(name+":"+pass))
	}

	switch o.AuthType {
	case dto.ElasticAuthBasic:
		return basic(o.Username, o.Password)
	case dto.ElasticAuthAPIKey:
		key := strings.TrimSpace(o.Password)
		// Kibana shows a key either as "id:key" or already encoded.
		if strings.Contains(key, ":") {
			key = base64.StdEncoding.EncodeToString([]byte(key))
		}

		return "ApiKey " + key
	case dto.ElasticAuthBearer:
		return "Bearer " + strings.TrimSpace(o.Password)
	}

	// https://user:pass@host: the password was moved to the secret store, the name stayed in the address.
	if user != nil && user.Username() != "" {
		return basic(user.Username(), o.Password)
	}

	return ""
}

// connect builds a client, through the SSH tunnel when one is configured.
func (r *Repository) connect(ctx context.Context) (*client, error) {
	dialConn, tunnel, err := databaseConnection.OpenTunnel(ctx, r.conn)
	if err != nil {
		return nil, err
	}

	fail := func(err error) (*client, error) {
		if tunnel != nil {
			_ = tunnel.Close()
		}

		return nil, err
	}

	opts, err := parseOptions(dialConn.Options)
	if err != nil {
		return fail(err)
	}

	base, err := url.Parse(opts.URI)
	if err != nil {
		return fail(errors.New("invalid address"))
	}

	auth := authHeader(opts, base.User)
	base.User = nil

	// A tunneled certificate must match the real host, not the loopback listener.
	serverName := lo.CoalesceOrEmpty(databaseConnection.TunnelServerName(dialConn), base.Hostname())

	tlsConfig, err := databaseConnection.TLSConfig(&dto.ConnectionSSLParams{
		Mode:       lo.Ternary(opts.TLSInsecure, dto.SSLModeRequire, dto.SSLModeVerifyFull),
		CACert:     &opts.CACert,
		ClientCert: &opts.ClientCert,
		ClientKey:  &opts.ClientKey,
	}, serverName)
	if err != nil {
		return fail(err)
	}

	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = tlsConfig
	transport.TLSHandshakeTimeout = dialTimeout
	transport.DialContext = (&net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}).DialContext

	if tunnel != nil {
		transport.Proxy = nil
	}

	return &client{
		base: base, auth: auth, aws: newAWSSigner(opts, lo.Ternary(tunnel == nil, base.Host, serverName)), tunnel: tunnel,
		http: &http.Client{
			Transport: transport,
			// The API never redirects; following one could carry a request to another host.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

// client returns the cached client, creating it lazily. Unsaved connections (ping) get a throwaway client.
func (r *Repository) client(ctx context.Context) (*client, error) {
	if r.conn.ID == 0 {
		return r.connect(ctx)
	}

	k := clientKey{r.owner, r.conn.ID}

	clientsMu.Lock()
	c, ok := clients[k]
	clientsMu.Unlock()

	if ok {
		return c, nil
	}

	c, err := r.connect(ctx)
	if err != nil {
		return nil, err
	}

	clientsMu.Lock()
	defer clientsMu.Unlock()

	// A concurrent request may have connected first; keep its client and drop ours.
	if existing, ok := clients[k]; ok {
		c.close()

		return existing, nil
	}

	clients[k] = c

	return c, nil
}

// release closes clients that are not cached.
func (r *Repository) release(c *client) {
	if r.conn.ID == 0 {
		c.close()
	}
}

// request is one API call. path holds decoded segments, so a name can never add a segment or a query of its own.
type request struct {
	method string
	path   []string
	query  url.Values
	body   []byte
	ndjson bool
	// retry marks a call that is safe to send twice.
	retry bool
}

type response struct {
	status int
	body   []byte
}

func escapePath(path []string) string {
	return "/" + strings.Join(lo.Map(path, func(s string, _ int) string { return url.PathEscape(s) }), "/")
}

// send runs the request and returns the response whatever its status. Overloaded answers are retried when that is safe.
func (c *client) send(ctx context.Context, req request) (*response, error) {
	u := *c.base
	target := strings.TrimSuffix(u.String(), "/") + escapePath(req.path)

	if len(req.query) > 0 {
		// %20 instead of "+": both mean a space here, but a signature is made over the first.
		target += "?" + strings.ReplaceAll(req.query.Encode(), "+", "%20")
	}

	for attempt := 1; ; attempt++ {
		res, err := c.once(ctx, req, target)
		if err != nil {
			return nil, err
		}

		overloaded := res.status == http.StatusTooManyRequests || res.status == http.StatusServiceUnavailable
		if !overloaded || !req.retry || attempt == maxAttempts {
			return res, nil
		}

		wait := time.Duration(attempt) * (200*time.Millisecond + time.Duration(rand.IntN(200))*time.Millisecond) //nolint:gosec // jitter

		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait):
		}
	}
}

func (c *client) once(ctx context.Context, req request, target string) (*response, error) {
	hr, err := http.NewRequestWithContext(ctx, req.method, target, bytes.NewReader(req.body))
	if err != nil {
		return nil, errors.New("invalid request")
	}

	if len(req.body) > 0 {
		hr.Header.Set("Content-Type", lo.Ternary(req.ndjson, mimeNDJSON, mimeJSON))
	}

	hr.Header.Set("Accept", mimeJSON)

	if c.auth != "" {
		hr.Header.Set("Authorization", c.auth)
	}

	if c.aws != nil {
		c.aws.sign(hr, req.body, time.Now())
	}

	res, err := c.http.Do(hr)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()

	body, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
	if err != nil {
		return nil, err
	}

	if len(body) > maxResponse {
		return nil, contract.Invalid("the response is larger than %d MiB; ask for fewer documents or fields", maxResponse>>20)
	}

	return &response{status: res.StatusCode, body: body}, nil
}

// do is send for driver calls: a status of 400 or more is an error.
func (c *client) do(ctx context.Context, req request) (*response, error) {
	res, err := c.send(ctx, req)
	if err != nil {
		return nil, err
	}

	if res.status >= http.StatusBadRequest {
		return nil, newAPIError(res)
	}

	return res, nil
}

func (c *client) get(ctx context.Context, query url.Values, path ...string) (*response, error) {
	return c.do(ctx, request{method: http.MethodGet, path: path, query: query, retry: true})
}

// apiError is an error answer of the cluster.
type apiError struct {
	status int
	kind   string
	reason string
}

func newAPIError(res *response) *apiError {
	e := &apiError{status: res.status}
	root := gjson.GetBytes(res.body, "error")

	if root.IsObject() {
		e.kind, e.reason = root.Get("type").String(), root.Get("reason").String()

		// The root cause names the field or shard; the outer reason of a search is only "all shards failed".
		if cause := root.Get("root_cause.0"); cause.Exists() && cause.Get("reason").String() != "" {
			e.kind, e.reason = cause.Get("type").String(), cause.Get("reason").String()
		}
	} else {
		e.reason = root.String()
	}

	if e.reason == "" {
		e.reason = http.StatusText(res.status)
	}

	return e
}

func (e *apiError) Error() string {
	switch e.status {
	case http.StatusUnauthorized:
		return "authentication failed: " + e.reason
	case http.StatusForbidden:
		return "permission denied by the cluster: " + e.reason
	}

	if e.kind == "" {
		return fmt.Sprintf("%s (HTTP %d)", e.reason, e.status)
	}

	return e.kind + ": " + e.reason
}

// Unwrap makes a 4xx answer the caller's mistake, so the API answers 400 with the cluster's own words.
func (e *apiError) Unwrap() error {
	if e.status < http.StatusInternalServerError {
		return contract.InvalidInput{Msg: e.Error()}
	}

	return nil
}

func hasStatus(err error, status int) bool {
	var e *apiError

	return errors.As(err, &e) && e.status == status
}

// cluster reads and remembers the server's flavor and version.
func (c *client) cluster(ctx context.Context) (*clusterInfo, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.info != nil {
		return c.info, nil
	}

	res, err := c.get(ctx, nil)
	if err != nil {
		return nil, err
	}

	root := gjson.ParseBytes(res.body)

	info := &clusterInfo{version: root.Get("version.number").String(), cluster: root.Get("cluster_name").String()}
	if info.version == "" {
		return nil, contract.Invalid("this address did not answer like Elasticsearch or OpenSearch")
	}

	// OpenSearch can be told to report 7.10.2 for old clients; its tagline still gives it away.
	info.opensearch = root.Get("version.distribution").String() == "opensearch" || strings.Contains(root.Get("tagline").String(), "OpenSearch")

	parts := strings.SplitN(info.version, ".", 3)
	info.major, _ = strconv.Atoi(parts[0])

	if len(parts) > 1 {
		info.minor, _ = strconv.Atoi(parts[1])
	}

	c.info = info

	return info, nil
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte("null")
	}

	return b
}
