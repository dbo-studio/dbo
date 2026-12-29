package databaseElasticsearch

import (
	"context"
	stdjson "encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

const (
	exportPage = 500
	// maxBulkBytes splits an import into _bulk bodies of a size every cluster takes.
	maxBulkBytes = 4 << 20
	taskPoll     = 500 * time.Millisecond
)

// CountMatching is exact: _count has no cap.
func (r *Repository) CountMatching(ctx context.Context, containerID, pattern string, _ int) (int, bool, error) {
	name, err := container(containerID)
	if err != nil {
		return 0, false, err
	}

	query, err := parseFilter(pattern)
	if err != nil {
		return 0, false, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return 0, false, err
	}
	defer r.release(c)

	n, err := c.count(ctx, name, query)

	return n, false, err
}

func (c *client) count(ctx context.Context, name string, query stdjson.RawMessage) (int, error) {
	res, err := c.do(ctx, request{method: http.MethodPost, path: []string{name, "_count"}, body: mustJSON(map[string]any{"query": query}), retry: true})
	if err != nil {
		return 0, err
	}

	return int(gjson.GetBytes(res.body, "count").Int()), nil
}

// DeleteMatching runs _delete_by_query as a task on the cluster and follows it. Canceling ctx cancels the task.
func (r *Repository) DeleteMatching(ctx context.Context, containerID, pattern string, progress func(deleted int)) (int, error) {
	name, err := container(containerID)
	if err != nil {
		return 0, err
	}

	query, err := parseFilter(pattern)
	if err != nil {
		return 0, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return 0, err
	}
	defer r.release(c)

	res, err := c.do(ctx, request{
		method: http.MethodPost, path: []string{name, "_delete_by_query"}, body: mustJSON(map[string]any{"query": query}),
		query: url.Values{"wait_for_completion": {"false"}, "conflicts": {"proceed"}, "refresh": {"true"}},
	})
	if err != nil {
		return 0, err
	}

	task := gjson.GetBytes(res.body, "task").String()
	deleted := 0

	for {
		select {
		case <-ctx.Done():
			stop, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()

			_, _ = c.send(stop, request{method: http.MethodPost, path: []string{"_tasks", task, "_cancel"}})

			return deleted, ctx.Err()
		case <-time.After(taskPoll):
		}

		res, err := c.get(ctx, nil, "_tasks", task)
		if err != nil {
			if ctx.Err() != nil {
				continue
			}

			return deleted, err
		}

		state := gjson.ParseBytes(res.body)
		deleted = int(state.Get("task.status.deleted").Int())
		progress(deleted)

		if !state.Get("completed").Bool() {
			continue
		}

		if reason := state.Get("error.reason"); reason.Exists() {
			return deleted, contract.Invalid("%s", reason.String())
		}

		if failures := state.Get("response.failures").Array(); len(failures) > 0 {
			return deleted, contract.Invalid("%d documents could not be deleted: %s", len(failures), failures[0].Get("cause.reason").String())
		}

		if skipped := state.Get("response.version_conflicts").Int(); skipped > 0 {
			return deleted, contract.Invalid("%d documents changed during the delete and were kept", skipped)
		}

		return deleted, nil
	}
}

type exportIter struct {
	r     *Repository
	c     *client
	query searchQuery
	cur   cursor
	hits  []gjson.Result
	last  bool
}

func (e *exportIter) Next(ctx context.Context) (string, bool, error) {
	if len(e.hits) == 0 && !e.last {
		page, err := e.c.page(ctx, e.query, e.cur)
		if err != nil {
			return "", false, err
		}

		if page.last && page.cursor.From >= maxWindow {
			return "", false, contract.Invalid("this server can only export the first %d documents; narrow the filter", maxWindow)
		}

		e.hits, e.cur, e.last = page.hits, page.cursor, page.last
	}

	if len(e.hits) == 0 {
		return "", false, nil
	}

	line := hitText(e.query.name, e.hits[0])
	e.hits = e.hits[1:]

	return strings.ReplaceAll(line, "\n", " "), true, nil
}

func (e *exportIter) Close(ctx context.Context) {
	if e.cur.PIT != "" {
		e.c.closePIT(ctx, e.cur.PIT)
	}

	e.r.release(e.c)
}

func (r *Repository) Export(ctx context.Context, containerID, filter string) (contract.ExportIter, error) {
	name, err := container(containerID)
	if err != nil {
		return nil, err
	}

	query, err := parseFilter(filter)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}

	// A bad filter must fail before any output is written.
	if _, err := c.count(ctx, name, query); err != nil {
		r.release(c)

		return nil, err
	}

	return &exportIter{r: r, c: c, query: searchQuery{name: name, query: query, source: true, limit: exportPage}}, nil
}

func (r *Repository) Import(ctx context.Context, containerID, data, format string) (int, error) {
	if len(data) > contract.MaxImportBytes {
		return 0, contract.Invalid("input is larger than %d MiB", contract.MaxImportBytes>>20)
	}

	var docs []string

	switch format {
	case "json":
		if !stdjson.Valid([]byte(data)) || !gjson.Parse(data).IsArray() {
			return 0, contract.Invalid("expected a JSON array of documents")
		}

		docs = lo.Map(gjson.Parse(data).Array(), func(v gjson.Result, _ int) string { return v.Raw })
	case "ndjson":
		docs = lo.Filter(strings.Split(data, "\n"), func(l string, _ int) bool { return strings.TrimSpace(l) != "" })
	default:
		return 0, contract.Invalid("format must be ndjson or json")
	}

	return r.ImportDocs(ctx, containerID, docs)
}

func (r *Repository) ImportDocs(ctx context.Context, containerID string, docs []string) (int, error) {
	return r.ImportDocsMode(ctx, containerID, docs, contract.ImportStop)
}

// ImportDocsMode writes documents with _bulk. The cluster tries every document of a body, so an error lists the ones
// that failed while the rest are written; nothing after that body is sent.
func (r *Repository) ImportDocsMode(ctx context.Context, containerID string, docs []string, mode string) (int, error) {
	name, err := container(containerID)
	if err != nil {
		return 0, err
	}

	op := "create"

	switch mode {
	case "", contract.ImportStop, contract.ImportSkip:
	case contract.ImportReplace:
		op = "index"
	default:
		return 0, contract.Invalid("mode must be stop, skip or replace")
	}

	c, err := r.client(ctx)
	if err != nil {
		return 0, err
	}
	defer r.release(c)

	var (
		body           []byte
		written, first int
	)

	flush := func(next int) error {
		done, failed, err := c.bulk(ctx, body, url.Values{})
		if err != nil {
			return err
		}

		written += done

		if mode == contract.ImportSkip {
			failed = lo.Filter(failed, func(f bulkFailure, _ int) bool { return f.status != http.StatusConflict })
		}

		err = bulkError(failed, first)
		body, first = body[:0], next

		return err
	}

	for i, text := range docs {
		id, source, err := splitDoc(text)
		if err != nil {
			return written, contract.Invalid("document %d: %v", i+1, err)
		}

		line, err := consoleBody(source, true)
		if err != nil {
			return written, contract.Invalid("document %d: %v", i+1, err)
		}

		if len(body) > 0 && len(body)+len(line) > maxBulkBytes {
			if err := flush(i); err != nil {
				return written, err
			}
		}

		body = append(append(body, bulkAction(op, docRef{index: name, id: id})...), line...)
	}

	if err := flush(len(docs)); err != nil {
		return written, err
	}

	_, err = c.do(ctx, request{method: http.MethodPost, path: []string{name, "_refresh"}})
	// Making the documents visible now needs its own privilege; they appear a moment later without it.
	if hasStatus(err, http.StatusForbidden) {
		err = nil
	}

	return written, err
}
