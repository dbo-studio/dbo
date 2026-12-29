package databaseElasticsearch

import (
	"bytes"
	"context"
	stdjson "encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/tidwall/gjson"
)

// The console takes one or more requests as "METHOD /path" with an optional JSON body after it, on the same line or the next.
// parseConsole is the only reader of that text: Classify rates exactly what RunCommand sends.

var requestLine = regexp.MustCompile(`^(GET|POST|PUT|DELETE|HEAD|PATCH)\s+(\S+)(?:\s+([{\[].*))?$`)

const maxConsoleRequests = 50

func parseConsole(input string) ([]request, error) {
	var (
		out  []request
		body strings.Builder
	)

	finish := func() error {
		if len(out) == 0 {
			if strings.TrimSpace(body.String()) != "" {
				return contract.Invalid("start with a method and path, for example GET /_search")
			}

			return nil
		}

		last := &out[len(out)-1]

		var err error

		last.body, err = consoleBody(body.String(), last.ndjson)
		body.Reset()

		return err
	}

	for line := range strings.Lines(input) {
		trimmed := strings.TrimSpace(line)
		// A JSON string cannot hold a raw line break, so a line like this is never inside a body.
		if m := requestLine.FindStringSubmatch(trimmed); m != nil {
			if err := finish(); err != nil {
				return nil, err
			}

			req, err := consoleRequest(m[1], m[2])
			if err != nil {
				return nil, err
			}

			out = append(out, req)

			body.WriteString(m[3])
			body.WriteByte('\n')

			continue
		}

		if strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "//") {
			continue
		}

		body.WriteString(line)
	}

	if err := finish(); err != nil {
		return nil, err
	}

	switch {
	case len(out) == 0:
		return nil, contract.Invalid("start with a method and path, for example GET /_search")
	case len(out) > maxConsoleRequests:
		return nil, contract.Invalid("at most %d requests in one run", maxConsoleRequests)
	}

	return out, nil
}

func consoleRequest(method, target string) (request, error) {
	path, rawQuery, _ := strings.Cut(target, "?")
	if strings.Contains(path, "://") || strings.Contains(path, "#") {
		return request{}, contract.Invalid("use a path such as /my-index/_search, not a full address")
	}

	req := request{method: method, path: []string{}, retry: method == http.MethodGet || method == http.MethodHead}

	for seg := range strings.SplitSeq(path, "/") {
		if seg == "" {
			continue
		}

		name, err := url.PathUnescape(seg)
		if err != nil || name == "." || name == ".." || strings.ContainsFunc(name, func(r rune) bool { return r < ' ' }) {
			return request{}, contract.Invalid("invalid path %q", path)
		}

		req.path = append(req.path, name)
	}

	query, err := url.ParseQuery(rawQuery)
	if err != nil {
		return request{}, contract.Invalid("invalid query string")
	}

	// ?source= is a second way to send a body, which the checks below would not see.
	if query.Has("source") || query.Has("source_content_type") {
		return request{}, contract.Invalid("send the body under the request line instead of ?source=")
	}

	req.query = query
	if len(req.path) > 0 {
		last := req.path[len(req.path)-1]
		req.ndjson = last == "_bulk" || last == "_msearch" || (last == "template" && slices.Contains(req.path, "_msearch"))
	}

	return req, nil
}

// consoleBody checks and compacts the JSON body: one value, or one per line for NDJSON endpoints.
func consoleBody(text string, ndjson bool) ([]byte, error) {
	dec := stdjson.NewDecoder(strings.NewReader(text))

	var out bytes.Buffer

	for n := 0; ; n++ {
		var value stdjson.RawMessage

		err := dec.Decode(&value)
		if errors.Is(err, io.EOF) {
			return out.Bytes(), nil
		}

		if err != nil {
			return nil, contract.Invalid("the body is not valid JSON: %v", err)
		}

		if n > 0 && !ndjson {
			return nil, contract.Invalid("this request takes one JSON body")
		}

		if err := stdjson.Compact(&out, value); err != nil {
			return nil, contract.Invalid("the body is not valid JSON: %v", err)
		}

		if ndjson {
			out.WriteByte('\n')
		}
	}
}

// consoleResponse is one answer, shown as the cluster gave it. An error status is a result, not a failure to run.
type consoleResponse struct {
	Method string `json:"method"`
	Path   string `json:"path"`
	Status int    `json:"status"`
	TookMs int64  `json:"tookMs"`
	Body   string `json:"body"`
	// Error is set for an error status: what went wrong, in one line.
	Error string `json:"error,omitempty"`
}

// RunCommand runs the console text, in order. It stops at the first request the cluster refuses, so a later request
// never runs on the assumption that an earlier one worked.
func (r *Repository) RunCommand(ctx context.Context, input string) (*contract.CommandResult, error) {
	requests, err := parseConsole(input)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	results := make([]consoleResponse, 0, len(requests))
	out := &contract.CommandResult{}

	for _, req := range requests {
		if classifyRequest(req) == contract.SafetyBlocked {
			return nil, contract.Invalid("%s /%s is blocked", req.method, strings.Join(req.path, "/"))
		}

		// _cat answers are tables; JSON is what the viewer and the assistant can read.
		if len(req.path) > 0 && req.path[0] == "_cat" && !req.query.Has("format") && !req.query.Has("help") {
			req.query.Set("format", "json")
		}

		start := time.Now()

		res, err := c.send(ctx, req)
		if err != nil {
			return nil, err
		}

		row := consoleResponse{
			Method: req.method, Path: escapePath(req.path), Status: res.status, TookMs: time.Since(start).Milliseconds(), Body: string(res.body),
		}

		if res.status >= http.StatusBadRequest {
			row.Error = newAPIError(res).Error()
		} else if gjson.GetBytes(res.body, "errors").Bool() && slices.Contains(req.path, "_bulk") {
			row.Error = "some items failed: " + firstItemError(res.body)
		}

		results = append(results, row)

		if row.Error != "" {
			out.Failed = row.Error

			break
		}
	}

	out.Output = results

	return out, nil
}

func firstItemError(body []byte) string {
	for _, entry := range gjson.GetBytes(body, "items").Array() {
		if reason := entry.Get("*.error.reason"); reason.Exists() {
			return reason.String()
		}
	}

	return ""
}
