package databaseElasticsearch

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

// The assistant proposes writes as console requests. The preview reads what each would touch; the capture keeps what a
// single document held, so the change can be undone.

const (
	previewSample = 5
	maxDiffFields = 50
)

// docTarget reads the document a request writes. id is empty for POST /index/_doc, which generates one.
func docTarget(req request) (docRef, bool) {
	if len(req.path) < 2 || !slices.Contains(docAPIs, req.path[1]) {
		return docRef{}, false
	}

	ref := docRef{index: req.path[0], routing: req.query.Get("routing")}
	if len(req.path) > 2 {
		ref.id = req.path[2]
	}

	return ref, req.method != http.MethodGet && req.method != http.MethodHead
}

// before reads a document that may not exist.
func (c *client) before(ctx context.Context, ref docRef) (gjson.Result, bool, error) {
	res, err := c.get(ctx, docQuery(ref, nil), ref.index, "_doc", ref.id)
	if hasStatus(err, http.StatusNotFound) {
		return gjson.Result{}, false, nil
	}

	if err != nil {
		return gjson.Result{}, false, err
	}

	return gjson.ParseBytes(res.body), true, nil
}

func (r *Repository) PreviewStatement(ctx context.Context, statement string) (*contract.WritePreview, error) {
	requests, err := parseConsole(statement)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	out := &contract.WritePreview{Sample: []string{}}

	for _, req := range requests {
		if err := c.previewRequest(ctx, req, out); err != nil {
			return nil, err
		}
	}

	return out, nil
}

func (c *client) previewRequest(ctx context.Context, req request, out *contract.WritePreview) error {
	if ref, ok := docTarget(req); ok {
		return c.previewDocument(ctx, req, ref, out)
	}

	last := lo.LastOrEmpty(req.path)

	switch {
	case last == "_bulk":
		for _, line := range strings.Split(string(req.body), "\n") {
			action := gjson.Parse(line)
			if len(action.Map()) == 1 && lo.SomeBy([]string{"index", "create", "update", "delete"}, func(op string) bool { return action.Get(op).IsObject() }) {
				out.Affected++
			}
		}
	case last == "_delete_by_query" || last == "_update_by_query":
		return c.previewSearch(ctx, req.path[0], gjson.GetBytes(req.body, "query"), out)
	case last == "_reindex":
		return c.previewSearch(ctx, gjson.GetBytes(req.body, "source.index").String(), gjson.GetBytes(req.body, "source.query"), out)
	case req.method == http.MethodDelete && len(req.path) == 1 && !strings.HasPrefix(last, "_"):
		out.Note = fmt.Sprintf("Deletes the index %s with all of its documents.", last)

		return c.previewSearch(ctx, last, gjson.Result{}, out)
	default:
		out.Note = "This changes the cluster or an index, not single documents."
	}

	return nil
}

func (c *client) previewSearch(ctx context.Context, index string, query gjson.Result, out *contract.WritePreview) error {
	body := map[string]any{"query": map[string]any{"match_all": map[string]any{}}}
	if query.IsObject() {
		body["query"] = jsonRaw(query.Raw)
	}

	if index == "" || strings.HasPrefix(index, "[") {
		out.Note = "DBO cannot count what this touches."

		return nil
	}

	res, err := c.do(ctx, request{method: http.MethodPost, path: []string{index, "_count"}, body: mustJSON(body), retry: true})
	if err != nil {
		return err
	}

	out.Affected += gjson.GetBytes(res.body, "count").Int()

	body["size"] = previewSample

	res, err = c.do(ctx, request{method: http.MethodPost, path: []string{index, "_search"}, body: mustJSON(body), retry: true})
	if err != nil {
		return err
	}

	for _, hit := range gjson.GetBytes(res.body, "hits.hits").Array() {
		out.Sample = append(out.Sample, hitText(index, hit))
	}

	return nil
}

func (c *client) previewDocument(ctx context.Context, req request, ref docRef, out *contract.WritePreview) error {
	out.Affected++

	if ref.id == "" {
		out.Sample = append(out.Sample, string(req.body))

		return nil
	}

	doc, exists, err := c.before(ctx, ref)
	if err != nil {
		return err
	}

	if !exists {
		if req.method == http.MethodDelete || req.path[1] == "_update" {
			out.Affected--
			out.Note = fmt.Sprintf("The document %s does not exist.", ref.id)

			return nil
		}

		out.Sample = append(out.Sample, string(req.body))

		return nil
	}

	out.Sample = append(out.Sample, hitText(ref.index, doc))

	if req.method == http.MethodDelete {
		return nil
	}

	after, partial := gjson.ParseBytes(req.body), false
	if req.path[1] == "_update" {
		if after = after.Get("doc"); !after.IsObject() {
			out.Note = "A script decides what changes, so the result cannot be shown before it runs."

			return nil
		}

		partial = true
	}

	source := doc.Get("_source")

	keys := lo.Uniq(append(lo.Keys(source.Map()), lo.Keys(after.Map())...))
	slices.Sort(keys)

	for _, key := range keys {
		old, _ := child(source, key)

		now, changed := child(after, key)
		if (partial && !changed) || old.Raw == now.Raw || len(out.Diff) >= maxDiffFields {
			continue
		}

		out.Diff = append(out.Diff, contract.FieldDiff{ID: ref.id, Field: key, Before: old.Raw, After: now.Raw})
	}

	return nil
}

func (r *Repository) CaptureStatement(ctx context.Context, statement string) (*contract.StatementCapture, error) {
	requests, err := parseConsole(statement)
	if err != nil {
		return nil, err
	}

	ref, ok := docTarget(requests[0])
	if len(requests) > 1 || !ok {
		return &contract.StatementCapture{Note: "Only a change to a single document can be undone."}, nil
	}

	path := func(id string) string {
		out := escapePath([]string{ref.index, "_doc", id})
		if query := docQuery(ref, nil); len(query) > 0 {
			out += "?" + query.Encode()
		}

		return out
	}

	if ref.id == "" {
		return &contract.StatementCapture{After: func(output any) []string {
			rows, _ := output.([]consoleResponse)
			if len(rows) == 0 {
				return nil
			}

			id := gjson.Get(rows[0].Body, "_id").String()

			return lo.Ternary(id == "", nil, []string{"DELETE " + path(id)})
		}}, nil
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	doc, exists, err := c.before(ctx, ref)

	switch {
	case err != nil:
		return nil, err
	case !exists:
		return &contract.StatementCapture{Undo: []string{"DELETE " + path(ref.id)}}, nil
	case !doc.Get("_source").Exists():
		return &contract.StatementCapture{Note: "This index does not store its documents, so the old one cannot be put back."}, nil
	}

	source, err := consoleBody(doc.Get("_source").Raw, false)
	if err != nil {
		return nil, err
	}

	return &contract.StatementCapture{Undo: []string{"PUT " + path(ref.id) + "\n" + string(source)}}, nil
}
