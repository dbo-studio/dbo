package databaseElasticsearch

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	stdjson "encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

const (
	keepAlive = "1m"
	// maxWindow is index.max_result_window's default: from+size cannot reach past it.
	maxWindow = 10000
	// maxRowBytes is the largest document sent inside a list; a bigger one is loaded when it is opened.
	maxRowBytes = 16 << 10
)

// cursor is a page position. The point in time stays in memory under PIT: its id can be many kilobytes long.
type cursor struct {
	PIT   string               `json:"p,omitempty"`
	After []stdjson.RawMessage `json:"a,omitempty"`
	From  int                  `json:"f,omitempty"`
}

func (c cursor) encode() string { return base64.RawURLEncoding.EncodeToString(mustJSON(c)) }

func decodeCursor(s string) (cursor, error) {
	var c cursor
	if s == "" {
		return c, nil
	}

	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil || json.Unmarshal(raw, &c) != nil {
		return c, contract.Invalid("invalid cursor")
	}

	return c, nil
}

type pit struct {
	id   string
	used time.Time
}

// openPIT opens a point in time and returns the token it is remembered under. An empty token means this server or
// account has none, and paging falls back to from/size.
func (c *client) openPIT(ctx context.Context, name string) (string, error) {
	info, err := c.cluster(ctx)
	if err != nil {
		return "", err
	}

	req := request{method: http.MethodPost, path: []string{name, "_pit"}, query: url.Values{"keep_alive": {keepAlive}}}

	switch {
	case info.opensearch && info.atLeast(2, 4):
		req.path = []string{name, "_search", "point_in_time"}
	case !info.opensearch && info.atLeast(7, 12):
		// 7.10 has a point in time too, but not the _shard_doc tiebreaker.
	default:
		return "", nil
	}

	res, err := c.do(ctx, req)
	if hasStatus(err, http.StatusForbidden) || hasStatus(err, http.StatusBadRequest) {
		return "", nil
	}

	if err != nil {
		return "", err
	}

	body := gjson.ParseBytes(res.body)
	token := rand.Text()

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.pits == nil {
		c.pits = map[string]pit{}
	}

	// The server already dropped the ones nobody used for longer than the keep-alive.
	for k, p := range c.pits {
		if time.Since(p.used) > 2*time.Minute {
			delete(c.pits, k)
		}
	}

	c.pits[token] = pit{id: lo.CoalesceOrEmpty(body.Get("id").String(), body.Get("pit_id").String()), used: time.Now()}

	return token, nil
}

func (c *client) pitID(token string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	p, ok := c.pits[token]

	return p.id, ok
}

func (c *client) keepPIT(token, id string) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if id != "" {
		c.pits[token] = pit{id: id, used: time.Now()}
	}
}

// closePIT frees a point in time. A failure is ignored: the server frees it a minute later anyway.
func (c *client) closePIT(ctx context.Context, token string) {
	id, ok := c.pitID(token)
	if !ok {
		return
	}

	c.mu.Lock()
	delete(c.pits, token)
	opensearch := c.info != nil && c.info.opensearch
	c.mu.Unlock()

	req := request{method: http.MethodDelete, path: []string{"_pit"}, body: mustJSON(map[string]any{"id": id})}
	if opensearch {
		req.path, req.body = []string{"_search", "point_in_time"}, mustJSON(map[string]any{"pit_id": []string{id}})
	}

	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()

	_, _ = c.send(ctx, req)
}

func (r *Repository) CloseCursor(ctx context.Context, raw string) error {
	cur, err := decodeCursor(raw)
	if err != nil || cur.PIT == "" {
		return err
	}

	c, err := r.client(ctx)
	if err != nil {
		return err
	}
	defer r.release(c)

	c.closePIT(ctx, cur.PIT)

	return nil
}

// parseFilter turns the filter text into a query: JSON is Query DSL (a query, or a body with one), other text is
// Lucene query_string syntax, and nothing matches everything.
func parseFilter(text string) (stdjson.RawMessage, error) {
	text = strings.TrimSpace(text)

	switch {
	case text == "" || text == "*":
		return stdjson.RawMessage(`{"match_all":{}}`), nil
	case !strings.HasPrefix(text, "{"):
		return mustJSON(map[string]any{"query_string": map[string]any{"query": text}}), nil
	}

	doc, err := parseObject(text)
	if err != nil {
		return nil, err
	}

	if hasScript([]byte(text)) {
		return nil, contract.Invalid("a filter cannot run a script; use the console")
	}

	if inner := doc.Get("query"); inner.IsObject() {
		if len(doc.Map()) > 1 {
			return nil, contract.Invalid(`a filter takes only "query"; run other search options in the console`)
		}

		return stdjson.RawMessage(inner.Raw), nil
	}

	if len(doc.Map()) == 0 {
		return stdjson.RawMessage(`{"match_all":{}}`), nil
	}

	return stdjson.RawMessage(text), nil
}

func searchSource(projection string) (any, error) {
	projection = strings.TrimSpace(projection)
	if projection == "" {
		return true, nil
	}

	// A field list ("a,b.c"), or the _source option itself as JSON.
	if !strings.HasPrefix(projection, "{") && !strings.HasPrefix(projection, "[") {
		return lo.Map(strings.Split(projection, ","), func(f string, _ int) string { return strings.TrimSpace(f) }), nil
	}

	if !stdjson.Valid([]byte(projection)) {
		return nil, contract.Invalid("the projection is not valid JSON")
	}

	return stdjson.RawMessage(projection), nil
}

type searchPage struct {
	hits   []gjson.Result
	body   gjson.Result
	cursor cursor // where the next page starts
	last   bool
}

// searchQuery is what Browse and Export share.
type searchQuery struct {
	name   string
	query  stdjson.RawMessage
	sorts  []contract.BrowseSort
	source any
	limit  int
	total  bool
}

// page reads one page from cur, opening a point in time on the first one.
func (c *client) page(ctx context.Context, q searchQuery, cur cursor) (*searchPage, error) {
	info, err := c.cluster(ctx)
	if err != nil {
		return nil, err
	}

	first := len(cur.After) == 0 && cur.From == 0

	if _, open := c.pitID(cur.PIT); !open && cur.From == 0 {
		// First page, or the user read for longer than the keep-alive: a new point in time continues after the same
		// sort values. shortcut: a document written in between can shift the tie order of equal values.
		if cur.PIT, err = c.openPIT(ctx, q.name); err != nil {
			return nil, err
		}

		if cur.PIT == "" && !first {
			return nil, contract.Invalid("this page has expired; refresh the list")
		}
	}

	sorts := make([]any, 0, len(q.sorts)+1)
	for _, s := range q.sorts {
		sorts = append(sorts, map[string]any{s.Field: map[string]any{"order": lo.Ternary(s.Desc, "desc", "asc")}})
	}

	body := map[string]any{"size": q.limit, "query": q.query, "_source": q.source, "track_total_hits": false}
	if q.total {
		body["track_total_hits"] = maxWindow
		if info.major < 7 && !info.opensearch {
			body["track_total_hits"] = true // 6.x only takes a boolean
		}
	}

	req := request{method: http.MethodPost, path: []string{"_search"}, retry: true}

	if id, ok := c.pitID(cur.PIT); ok {
		body["pit"] = map[string]any{"id": id, "keep_alive": keepAlive}
		// Every page needs a total order. OpenSearch 2 has no _shard_doc, but can sort on _id.
		sorts = append(sorts, map[string]any{lo.Ternary(info.opensearch, "_id", "_shard_doc"): "asc"})

		if len(cur.After) > 0 {
			body["search_after"] = cur.After
		}
	} else {
		req.path = []string{q.name, "_search"}
		body["from"] = cur.From
		q.limit = min(q.limit, maxWindow-cur.From)
		body["size"] = q.limit
	}

	if len(sorts) > 0 {
		body["sort"] = sorts
	}

	if info.opensearch || info.atLeast(6, 7) {
		body["seq_no_primary_term"] = true
	}

	req.body = mustJSON(body)

	res, err := c.do(ctx, req)
	if hasStatus(err, http.StatusNotFound) && cur.PIT != "" {
		// The point in time expired on the server. Forget it and open another, once.
		c.mu.Lock()
		delete(c.pits, cur.PIT)
		c.mu.Unlock()

		if cur.PIT, err = c.openPIT(ctx, q.name); err != nil || cur.PIT == "" {
			return nil, lo.CoalesceOrEmpty(err, contract.Invalid("this page has expired; refresh the list"))
		}

		id, _ := c.pitID(cur.PIT)
		body["pit"] = map[string]any{"id": id, "keep_alive": keepAlive}
		req.body = mustJSON(body)
		res, err = c.do(ctx, req)
	}

	if err != nil {
		c.closePIT(ctx, cur.PIT)

		return nil, err
	}

	out := &searchPage{body: gjson.ParseBytes(res.body)}
	out.hits = out.body.Get("hits.hits").Array()
	out.last = len(out.hits) < q.limit || len(out.hits) == 0

	if cur.PIT != "" {
		c.keepPIT(cur.PIT, out.body.Get("pit_id").String())

		if !out.last {
			after := lo.Map(out.hits[len(out.hits)-1].Get("sort").Array(), func(v gjson.Result, _ int) stdjson.RawMessage {
				return stdjson.RawMessage(v.Raw)
			})
			out.cursor = cursor{PIT: cur.PIT, After: after}
		} else {
			c.closePIT(ctx, cur.PIT)
		}

		return out, nil
	}

	out.cursor = cursor{From: cur.From + len(out.hits)}
	// shortcut: without a point in time a list stops at 10,000 documents; the console can scroll past it.
	out.last = out.last || out.cursor.From >= maxWindow

	return out, nil
}

// Browse lists documents a page at a time.
func (r *Repository) Browse(ctx context.Context, containerID string, q contract.BrowseQuery) (*contract.BrowsePage, error) {
	name, err := container(containerID)
	if err != nil {
		return nil, err
	}

	query, err := parseFilter(q.Filter)
	if err != nil {
		return nil, err
	}

	source, err := searchSource(q.Projection)
	if err != nil {
		return nil, err
	}

	cur, err := decodeCursor(q.Cursor)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	page, err := c.page(ctx, searchQuery{
		name: name, query: query, sorts: q.Sorts, source: source, limit: q.ClampLimit(100), total: q.Cursor == "",
	}, cur)
	if err != nil {
		return nil, err
	}

	out := &contract.BrowsePage{Items: make([]contract.Item, 0, len(page.hits))}

	for _, hit := range page.hits {
		item := newItem(name, hit)
		if q.Projection != "" {
			item.Meta["projected"] = true
		}

		if text, _ := item.Value.(string); len(text) > maxRowBytes {
			item.Value = nil
			item.Meta["truncated"] = true
		}

		out.Items = append(out.Items, item)
	}

	if !page.last {
		out.NextCursor = page.cursor.encode()
	}

	if total := page.body.Get("hits.total"); total.Exists() {
		// 6.x gives a plain number, later versions {value, relation}.
		n := lo.Ternary(total.IsObject(), total.Get("value").Int(), total.Int())
		out.Total, out.TotalCapped = &n, total.Get("relation").String() == "gte"
	}

	return out, nil
}

func newItem(containerID string, hit gjson.Result) contract.Item {
	text := hitText(containerID, hit)
	meta := map[string]any{"size": len(hit.Get("_source").Raw), "index": hit.Get("_index").String()}

	if seq := hit.Get("_seq_no"); seq.Exists() {
		meta["seqNo"], meta["primaryTerm"] = seq.Int(), hit.Get("_primary_term").Int()
	}

	if !hit.Get("_source").Exists() {
		meta["readonly"] = true
	}

	return contract.Item{ID: itemID(containerID, hit), View: contract.ViewDocument, Value: text, Meta: meta}
}

func docQuery(ref docRef, extra url.Values) url.Values {
	if ref.routing != "" {
		if extra == nil {
			extra = url.Values{}
		}

		extra.Set("routing", ref.routing)
	}

	return extra
}

func (c *client) document(ctx context.Context, ref docRef) (gjson.Result, error) {
	res, err := c.get(ctx, docQuery(ref, nil), ref.index, "_doc", ref.id)
	if hasStatus(err, http.StatusNotFound) {
		return gjson.Result{}, contract.Invalid("document %q does not exist", ref.id)
	}

	if err != nil {
		return gjson.Result{}, err
	}

	return gjson.ParseBytes(res.body), nil
}

// locate resolves items to their documents. A bare id behind an alias or data stream (typed by a user, or given by the
// assistant) is searched for, because only a search spans several indices.
func (c *client) locate(ctx context.Context, containerID string, items ...string) ([]docRef, error) {
	name, err := container(containerID)
	if err != nil {
		return nil, err
	}

	refs := make([]docRef, len(items))
	bare := map[string]int{}

	for i, item := range items {
		if refs[i], err = parseItemID(name, item); err != nil {
			return nil, err
		}

		if !strings.Contains(item, idSep) {
			bare[item] = i
		}
	}

	if len(bare) == 0 {
		return refs, nil
	}

	res, err := c.do(ctx, request{
		method: http.MethodPost, path: []string{name, "_search"}, retry: true,
		body: mustJSON(map[string]any{
			"size": min(2*len(bare), maxWindow), "_source": false,
			"query": map[string]any{"ids": map[string]any{"values": lo.Keys(bare)}},
		}),
	})
	if err != nil {
		return nil, err
	}

	seen := map[string]bool{}

	for _, hit := range gjson.GetBytes(res.body, "hits.hits").Array() {
		id := hit.Get("_id").String()
		if seen[id] {
			return nil, contract.Invalid("several documents have the id %q; open it from the list", id)
		}

		seen[id] = true
		refs[bare[id]].index, refs[bare[id]].routing = hit.Get("_index").String(), hit.Get("_routing").String()
	}

	return refs, nil
}

// find reads one document with where it lives.
func (c *client) find(ctx context.Context, containerID, item string) (docRef, gjson.Result, error) {
	refs, err := c.locate(ctx, containerID, item)
	if err != nil {
		return docRef{}, gjson.Result{}, err
	}

	doc, err := c.document(ctx, refs[0])

	return refs[0], doc, err
}

func (r *Repository) Get(ctx context.Context, containerID, item string) (*contract.Item, error) {
	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	_, doc, err := c.find(ctx, containerID, item)
	if err != nil {
		return nil, err
	}

	out := newItem(containerID, doc)

	return &out, nil
}

var errConflict = contract.Invalid("this document changed since you opened it. Reload it, then apply your edit again")

// put replaces a document. With a sequence number the write only succeeds when nobody changed it since it was read.
func (c *client) put(ctx context.Context, ref docRef, source string, seqNo, term *int64) error {
	query := docQuery(ref, url.Values{"refresh": {"true"}})
	if seqNo != nil && term != nil {
		query.Set("if_seq_no", strconv.FormatInt(*seqNo, 10))
		query.Set("if_primary_term", strconv.FormatInt(*term, 10))
	}

	_, err := c.do(ctx, request{method: http.MethodPut, path: []string{ref.index, "_doc", ref.id}, query: query, body: []byte(source)})
	if hasStatus(err, http.StatusConflict) {
		return errConflict
	}

	return err
}

func metaInt(meta map[string]any, key string) *int64 {
	switch n := meta[key].(type) {
	case float64:
		return lo.ToPtr(int64(n))
	case int64:
		return &n
	case json.Number:
		if v, err := n.Int64(); err == nil {
			return &v
		}
	}

	return nil
}

// Save replaces one document. Meta's seqNo and primaryTerm, as read by Get or Browse, guard against a lost update.
func (r *Repository) Save(ctx context.Context, containerID, item string, change contract.ItemChange) error {
	if change.Value == nil {
		return contract.Invalid("only the document can be changed")
	}

	id, source, err := splitDoc(change.Value)
	if err != nil {
		return err
	}

	c, err := r.client(ctx)
	if err != nil {
		return err
	}
	defer r.release(c)

	// Reading first keeps a save from creating a document that was deleted meanwhile, and guards callers without Meta.
	ref, doc, err := c.find(ctx, containerID, item)
	if err != nil {
		return err
	}

	if id != "" && id != ref.id {
		return contract.Invalid("_id cannot be changed")
	}

	seqNo, term := metaInt(change.Meta, "seqNo"), metaInt(change.Meta, "primaryTerm")

	if seqNo == nil || term == nil {
		if current := doc.Get("_seq_no"); current.Exists() {
			seqNo, term = lo.ToPtr(current.Int()), lo.ToPtr(doc.Get("_primary_term").Int())
		}
	}

	return c.put(ctx, ref, source, seqNo, term)
}

func (r *Repository) Insert(ctx context.Context, containerID string, in contract.ItemInput) (string, error) {
	name, err := container(containerID)
	if err != nil {
		return "", err
	}

	if in.Value == nil {
		in.Value = "{}"
	}

	id, source, err := splitDoc(in.Value)
	if err != nil {
		return "", err
	}

	id = lo.CoalesceOrEmpty(id, in.ID)

	c, err := r.client(ctx)
	if err != nil {
		return "", err
	}
	defer r.release(c)

	req := request{method: http.MethodPost, path: []string{name, "_doc"}, query: url.Values{"refresh": {"true"}}, body: []byte(source)}
	if id != "" {
		req.method, req.path = http.MethodPut, append(req.path, id)
		req.query.Set("op_type", "create")
	}

	res, err := c.do(ctx, req)
	if hasStatus(err, http.StatusConflict) {
		return "", contract.Invalid("a document with this _id already exists")
	}

	if err != nil {
		return "", err
	}

	return itemID(name, gjson.ParseBytes(res.body)), nil
}

// Delete removes documents by id in one _bulk call.
func (r *Repository) Delete(ctx context.Context, containerID string, items []string) error {
	if len(items) > contract.MaxBrowseLimit {
		return contract.Invalid("at most %d documents per delete", contract.MaxBrowseLimit)
	}

	c, err := r.client(ctx)
	if err != nil {
		return err
	}
	defer r.release(c)

	var body []byte

	refs, err := c.locate(ctx, containerID, items...)
	if err != nil {
		return err
	}

	for _, ref := range refs {
		body = append(body, bulkAction("delete", ref)...)
	}

	_, failed, err := c.bulk(ctx, body, nil)
	if err != nil {
		return err
	}

	return bulkError(failed, 0)
}

func bulkAction(op string, ref docRef) []byte {
	meta := map[string]any{"_index": ref.index}
	if ref.id != "" {
		meta["_id"] = ref.id
	}

	if ref.routing != "" {
		meta["routing"] = ref.routing
	}

	return append(mustJSON(map[string]any{op: meta}), '\n')
}

type bulkFailure struct {
	item   int
	status int
	reason string
}

// bulk sends one _bulk body and returns how many items worked and which failed.
func (c *client) bulk(ctx context.Context, body []byte, query url.Values) (int, []bulkFailure, error) {
	if len(body) == 0 {
		return 0, nil, nil
	}

	if query == nil {
		query = url.Values{"refresh": {"true"}}
	}

	info, err := c.cluster(ctx)
	if err != nil {
		return 0, nil, err
	}

	path := []string{"_bulk"}
	if info.major < 7 && !info.opensearch {
		// 6.x needs a document type, and takes it from the path; each action still names its own index.
		path = []string{"bulk", "_doc", "_bulk"}
	}

	res, err := c.do(ctx, request{method: http.MethodPost, path: path, query: query, body: body, ndjson: true})
	if err != nil {
		return 0, nil, err
	}

	var failed []bulkFailure

	done := 0

	for i, entry := range gjson.GetBytes(res.body, "items").Array() {
		entry.ForEach(func(op, item gjson.Result) bool {
			// Deleting what is already gone is not a failure.
			if status := int(item.Get("status").Int()); status >= http.StatusBadRequest && (op.String() != "delete" || status != http.StatusNotFound) {
				failed = append(failed, bulkFailure{item: i, status: status, reason: item.Get("error.type").String() + ": " + item.Get("error.reason").String()})
			} else {
				done++
			}

			return false
		})
	}

	return done, failed, nil
}

// maxReported is how many failed documents an error names.
const maxReported = 10

// bulkError lists the documents that failed; offset is the position of the first one in the whole input.
func bulkError(failed []bulkFailure, offset int) error {
	if len(failed) == 0 {
		return nil
	}

	lines := lo.Map(failed[:min(len(failed), maxReported)], func(f bulkFailure, _ int) string {
		return "document " + strconv.Itoa(offset+f.item+1) + ": " + f.reason
	})
	if len(failed) > maxReported {
		lines = append(lines, "and "+strconv.Itoa(len(failed)-maxReported)+" more")
	}

	return contract.Invalid("%d documents failed. %s", len(failed), strings.Join(lines, "; "))
}

const (
	maxChildren   = 200  // fields returned per Children call
	maxNodeString = 2000 // longest scalar text sent inline
)

// Children lists one level of a document.
func (r *Repository) Children(ctx context.Context, containerID, item string, path []string, offset, limit int) (*contract.DocChildren, error) {
	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	_, hit, err := c.find(ctx, containerID, item)
	if err != nil {
		return nil, err
	}

	node := gjson.Parse(hitText(containerID, hit))

	for _, seg := range path {
		var ok bool
		if node, ok = child(node, seg); !ok {
			return nil, contract.Invalid("path does not exist")
		}
	}

	if !node.IsObject() && !node.IsArray() {
		return nil, contract.Invalid("path is not an object or array")
	}

	if limit <= 0 || limit > maxChildren {
		limit = maxChildren
	}

	out := &contract.DocChildren{Nodes: []contract.DocNode{}}

	node.ForEach(func(key, v gjson.Result) bool {
		if i := out.Total; i >= max(offset, 0) && len(out.Nodes) < limit {
			name := key.String()
			if node.IsArray() {
				name = strconv.Itoa(i)
			}

			out.Nodes = append(out.Nodes, docNode(name, path, v))
		}

		out.Total++

		return true
	})

	return out, nil
}

func docNode(key string, parent []string, v gjson.Result) contract.DocNode {
	n := contract.DocNode{Key: key, Path: append(append([]string{}, parent...), key)}

	switch {
	case v.IsObject():
		n.Type, n.Count = "object", len(v.Map())
	case v.IsArray():
		n.Type, n.Count = "array", len(v.Array())
	default:
		n.Type = map[gjson.Type]string{gjson.Null: "null", gjson.String: "string", gjson.True: "bool", gjson.False: "bool", gjson.Number: "double"}[v.Type]
		if v.Type == gjson.Number && !strings.ContainsAny(v.Raw, ".eE") {
			n.Type = "int"
		}

		n.Value = v.Raw
		if len(n.Value) > maxNodeString {
			n.Value, n.Truncated = strings.ToValidUTF8(n.Value[:maxNodeString], ""), true
		}
	}

	return n
}

func (r *Repository) SetField(ctx context.Context, containerID, item string, path []string, value, _ string) error {
	if !stdjson.Valid([]byte(value)) {
		return contract.Invalid("invalid value")
	}

	return r.editField(ctx, containerID, item, path, &value)
}

func (r *Repository) UnsetField(ctx context.Context, containerID, item string, path []string) error {
	return r.editField(ctx, containerID, item, path, nil)
}

// editField rewrites one field on the document as it is now; the sequence number stops it from undoing another
// writer's change made between the read and the write.
func (r *Repository) editField(ctx context.Context, containerID, item string, path []string, value *string) error {
	if len(path) == 0 || path[0] == "_id" || path[0] == "_index" {
		return contract.Invalid("this field cannot be changed")
	}

	c, err := r.client(ctx)
	if err != nil {
		return err
	}
	defer r.release(c)

	ref, doc, err := c.find(ctx, containerID, item)
	if err != nil {
		return err
	}

	source, err := setPath(doc.Get("_source"), path, value)
	if err != nil {
		return err
	}

	var seqNo, term *int64
	if current := doc.Get("_seq_no"); current.Exists() {
		seqNo, term = lo.ToPtr(current.Int()), lo.ToPtr(doc.Get("_primary_term").Int())
	}

	return c.put(ctx, ref, source, seqNo, term)
}
