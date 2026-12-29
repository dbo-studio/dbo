package databaseElasticsearch

import (
	"bytes"
	stdjson "encoding/json"
	"net/http"
	"slices"
	"strings"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/tidwall/gjson"
)

var severity = map[contract.SafetyClass]int{
	contract.SafetyRead: 0, contract.SafetyWrite: 1, contract.SafetyDestructive: 2, contract.SafetyBlocked: 3,
}

func worst(a, b contract.SafetyClass) contract.SafetyClass {
	if severity[b] > severity[a] {
		return b
	}

	return a
}

// Classify rates one operation for Safe Mode. Raw holds the filter or console text.
func (r *Repository) Classify(op contract.Operation) contract.SafetyClass {
	switch op.Name {
	case "browse", "get", "export", "server-read":
		if hasScript([]byte(op.Raw)) {
			return contract.SafetyBlocked
		}

		return contract.SafetyRead
	case "save", "insert", "import", "server-write":
		return contract.SafetyWrite
	case "delete":
		if op.Count > 1 {
			return contract.SafetyDestructive
		}

		return contract.SafetyWrite
	case "bulk-delete", "server-destructive":
		return contract.SafetyDestructive
	case "command":
		return classifyConsole(op.Raw)
	default:
		return contract.SafetyBlocked
	}
}

func classifyConsole(input string) contract.SafetyClass {
	requests, err := parseConsole(input)
	if err != nil {
		// RunCommand reads the text with the same parser and answers this error without sending anything.
		return contract.SafetyRead
	}

	class := contract.SafetyRead
	for _, req := range requests {
		class = worst(class, classifyRequest(req))
	}

	return class
}

var (
	// Endpoints that only read, whatever the method.
	readAPIs = []string{
		"_search", "_count", "_msearch", "_mget", "_field_caps", "_explain", "_analyze", "_validate", "_rank_eval",
		"_termvectors", "_mtermvectors", "_search_shards", "_pit", "_async_search", "_eql", "_esql", "_sql", "_query", "_terms_enum",
		"_knn_search", "_render", "_resolve",
	}
	writeAPIs = []string{
		"_doc", "_create", "_update", "_bulk", "_mapping", "_mappings", "_settings", "_alias", "_aliases", "_refresh", "_flush",
		"_cache", "_open", "_rollover", "_clone", "_split", "_shrink", "_block", "_index_template", "_component_template", "_template",
		"_ingest", "_data_stream", "_ilm", "_slm", "_scripts", "_snapshot", "_tasks", "_synced", "_upgrade", "_enrich",
		"_transform", "_plugins", "_opendistro",
	}
	// Old versions also accept these as GET, so a GET is rated like the write it is.
	maintenanceAPIs = []string{"_refresh", "_flush", "_forcemerge", "_cache", "_upgrade", "_synced"}
	// What a DELETE only frees on the server: a cursor, not data.
	cursorAPIs = []string{"_pit", "_search", "_async_search", "_sql"}
	docAPIs    = []string{"_doc", "_create", "_update"}
)

func everything(target string) bool {
	return target == "" || target == "_all" || strings.Trim(target, "*,") == "" || slices.ContainsFunc(strings.Split(target, ","), func(p string) bool {
		return p == "_all" || strings.Trim(p, "*") == ""
	})
}

func isPattern(name string) bool {
	return strings.ContainsAny(name, "*?") || slices.Contains(strings.Split(name, ","), "_all")
}

// classifyRequest rates one request. What it does not know, and is not a read, is destructive.
func classifyRequest(req request) contract.SafetyClass {
	// The path is an optional index expression followed by an API name; _all in front is an index expression.
	at := slices.IndexFunc(req.path, func(s string) bool { return strings.HasPrefix(s, "_") && s != "_all" })

	target, api := req.path, []string{""}
	if at >= 0 {
		target, api = req.path[:at], req.path[at:]
	}

	index := ""
	if len(target) > 0 {
		index = target[0]
	}

	last := api[len(api)-1]

	node := api[0] == "_cluster" || api[0] == "_nodes"
	if req.method != http.MethodGet && req.method != http.MethodHead && (api[0] == "_shutdown" || (node && strings.TrimPrefix(last, "_") == "shutdown")) {
		return contract.SafetyBlocked
	}

	class := classifyAPI(req, index, target, api, last)
	if class == contract.SafetyRead && hasScript(req.body) {
		return contract.SafetyWrite
	}

	return class
}

func classifyAPI(req request, index string, target, api []string, last string) contract.SafetyClass {
	name := api[0]

	switch req.method {
	case http.MethodHead:
		return contract.SafetyRead
	case http.MethodGet:
		if !slices.Contains(maintenanceAPIs, name) {
			return contract.SafetyRead
		}
	case http.MethodDelete:
		return classifyDelete(index, target, api)
	}

	switch {
	case name == "":
		return contract.SafetyWrite // PUT /index, or a 6.x typed document
	case name == "_plugins" || name == "_opendistro":
		return classifyPlugin(req, api)
	case last == "_restore", name == "_close", name == "_delete_by_query", name == "_update_by_query":
		if last != "_restore" && everything(index) {
			return contract.SafetyBlocked
		}

		return contract.SafetyDestructive
	case name == "_reindex":
		// Only op_type create is sure to leave documents that already exist alone.
		if gjson.GetBytes(req.body, "dest.op_type").String() == "create" {
			return contract.SafetyWrite
		}

		return contract.SafetyDestructive
	case name == "_aliases":
		return classifyAliases(req.body)
	case name == "_bulk":
		return classifyBulk(req.body)
	case last == "_simulate", len(api) > 1 && api[1] == "_simulate_index", name == "_cluster" && last == "explain":
		return contract.SafetyRead
	case name == "_scripts" && last == "_execute":
		return contract.SafetyWrite
	case slices.Contains(readAPIs, name) && req.method != http.MethodPut:
		return contract.SafetyRead
	case slices.Contains(writeAPIs, name):
		return contract.SafetyWrite
	default:
		return contract.SafetyDestructive
	}
}

func classifyDelete(index string, target, api []string) contract.SafetyClass {
	name := api[0]

	switch {
	case slices.Contains(cursorAPIs, name) && len(target) == 0:
		return contract.SafetyRead
	case name == "" && index == "":
		return contract.SafetyBlocked
	case isPattern(index):
		return contract.SafetyBlocked
	case slices.Contains(docAPIs, name):
		return contract.SafetyDestructive // what follows is one document id, not a pattern
	case slices.ContainsFunc(append(slices.Clone(target), api...), isPattern):
		return contract.SafetyBlocked
	default:
		return contract.SafetyDestructive
	}
}

// classifyAliases catches remove_index, which deletes an index from inside an alias change.
func classifyAliases(body []byte) contract.SafetyClass {
	class := contract.SafetyWrite

	for _, action := range gjson.GetBytes(body, "actions").Array() {
		removed := action.Get("remove_index")
		if !removed.Exists() {
			continue
		}

		class = worst(class, contract.SafetyDestructive)

		names := append(removed.Get("indices").Array(), removed.Get("index"))
		if slices.ContainsFunc(names, func(n gjson.Result) bool { return isPattern(n.String()) }) {
			return contract.SafetyBlocked
		}
	}

	return class
}

func classifyBulk(body []byte) contract.SafetyClass {
	source := false

	for line := range bytes.Lines(body) {
		// Every action but delete is followed by a line of its own document, which may have any keys.
		if source {
			source = false

			continue
		}

		if gjson.GetBytes(line, "delete").Exists() {
			return contract.SafetyDestructive
		}

		source = true
	}

	return contract.SafetyWrite
}

// classifyPlugin rates OpenSearch plugin calls. Its SQL has a DELETE statement, so the statement decides.
func classifyPlugin(req request, api []string) contract.SafetyClass {
	if len(api) < 2 || !slices.Contains([]string{"_sql", "_ppl"}, api[1]) {
		return contract.SafetyDestructive
	}

	if len(api) > 2 && api[2] == "_settings" {
		return contract.SafetyDestructive
	}

	words := strings.Fields(strings.ToLower(gjson.GetBytes(req.body, "query").String()))
	if len(words) == 0 {
		return contract.SafetyDestructive
	}

	if strings.HasPrefix(words[0], "source") || slices.Contains([]string{"select", "show", "describe", "explain", "search"}, words[0]) {
		return contract.SafetyRead
	}

	return contract.SafetyDestructive
}

var scriptKeys = []string{"script", "script_fields", "script_score", "scripted_metric", "scripted_upsert", "runtime_mappings"}

// hasScript reports whether a body can run a script. It walks tokens, so an escaped or repeated key is still seen.
// A template is text that becomes a query, so script inside its text counts too.
func hasScript(body []byte) bool {
	dec := stdjson.NewDecoder(bytes.NewReader(body))

	type level struct{ object, key bool }

	var stack []level

	for {
		tok, err := dec.Token()
		if err != nil {
			return false
		}

		isKey := len(stack) > 0 && stack[len(stack)-1].object && stack[len(stack)-1].key

		switch t := tok.(type) {
		case stdjson.Delim:
			if t == '{' || t == '[' {
				if len(stack) > 0 {
					stack[len(stack)-1].key = true
				}

				stack = append(stack, level{object: t == '{', key: true})
			} else {
				stack = stack[:len(stack)-1]
			}

			continue
		case string:
			if isKey {
				if slices.Contains(scriptKeys, t) {
					return true
				}

				stack[len(stack)-1].key = false

				continue
			}

			if strings.Contains(t, `"script`) {
				return true
			}
		}

		if len(stack) > 0 {
			stack[len(stack)-1].key = true
		}
	}
}
