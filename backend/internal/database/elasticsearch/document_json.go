package databaseElasticsearch

import (
	stdjson "encoding/json"
	"strconv"
	"strings"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

// Documents are edited as text, not decoded maps: field order and number precision survive a save.

// idSep separates the parts of an item id that needs more than _id. It is a control character, so no name holds it.
const idSep = "\x1f"

// docRef addresses one document. index is the concrete index, which differs from the container for an alias.
type docRef struct {
	index, id, routing string
}

func itemID(containerID string, hit gjson.Result) string {
	ref := docRef{index: hit.Get("_index").String(), id: hit.Get("_id").String(), routing: hit.Get("_routing").String()}
	if ref.index == containerID && ref.routing == "" {
		return ref.id
	}

	return strings.Join([]string{ref.index, ref.id, ref.routing}, idSep)
}

func parseItemID(containerID, item string) (docRef, error) {
	if item == "" {
		return docRef{}, contract.Invalid("a document id is required")
	}

	parts := strings.Split(item, idSep)
	if len(parts) == 1 {
		return docRef{index: containerID, id: item}, nil
	}

	if len(parts) != 3 {
		return docRef{}, contract.Invalid("invalid document id")
	}

	if _, err := container(parts[0]); err != nil {
		return docRef{}, err
	}

	return docRef{index: parts[0], id: parts[1], routing: parts[2]}, nil
}

// hitText is a hit as one JSON document: its _id (and _index, behind an alias) followed by the source.
func hitText(containerID string, hit gjson.Result) string {
	head := `{"_id":` + hit.Get("_id").Raw
	if hit.Get("_index").String() != containerID {
		head += `,"_index":` + hit.Get("_index").Raw
	}

	source := strings.TrimSpace(hit.Get("_source").Raw)
	if len(source) < 2 || strings.TrimSpace(source[1:len(source)-1]) == "" {
		return head + "}"
	}

	return head + "," + strings.TrimSpace(source[1:])
}

func parseObject(text string) (gjson.Result, error) {
	if !stdjson.Valid([]byte(text)) {
		return gjson.Result{}, contract.Invalid("not valid JSON")
	}

	doc := gjson.Parse(text)
	if !doc.IsObject() {
		return doc, contract.Invalid("a document must be a JSON object")
	}

	return doc, nil
}

// splitDoc separates a document's text into its _id and the source to store.
func splitDoc(value any) (id, source string, err error) {
	text, ok := value.(string)
	if !ok {
		return "", "", contract.Invalid("a document must be JSON text")
	}

	doc, err := parseObject(text)
	if err != nil {
		return "", "", err
	}

	return doc.Get("_id").String(), rebuild(doc, func(key string, v gjson.Result) (string, bool) {
		return v.Raw, key != "_id" && key != "_index"
	}), nil
}

// rebuild copies an object or array, letting fn replace or drop each member.
func rebuild(node gjson.Result, fn func(key string, v gjson.Result) (raw string, keep bool)) string {
	var out []string

	i := 0

	node.ForEach(func(key, v gjson.Result) bool {
		name := key.String()
		if node.IsArray() {
			name = strconv.Itoa(i)
			i++
		}

		if raw, keep := fn(name, v); keep {
			out = append(out, lo.Ternary(node.IsArray(), raw, key.Raw+":"+raw))
		}

		return true
	})

	body := strings.Join(out, ",")

	return lo.Ternary(node.IsArray(), "["+body+"]", "{"+body+"}")
}

// setPath writes value at path, or removes the field when value is nil. A new key may only be added to an object.
func setPath(node gjson.Result, path []string, value *string) (string, error) {
	var (
		found bool
		fail  error
	)

	if !node.IsObject() && !node.IsArray() {
		return "", contract.Invalid("path does not exist")
	}

	last := len(path) == 1
	out := rebuild(node, func(key string, v gjson.Result) (string, bool) {
		if key != path[0] {
			return v.Raw, true
		}

		found = true

		if last {
			if value == nil {
				return "", false
			}

			return *value, true
		}

		raw, err := setPath(v, path[1:], value)
		if err != nil {
			fail = err
		}

		return raw, true
	})

	if fail != nil {
		return "", fail
	}

	if found {
		return out, nil
	}

	if !last || value == nil || node.IsArray() {
		return "", contract.Invalid("path does not exist")
	}

	key, err := stdjson.Marshal(path[0])
	if err != nil {
		return "", err
	}

	return strings.TrimSuffix(out, "}") + lo.Ternary(out == "{}", "", ",") + string(key) + ":" + *value + "}", nil
}

// child follows one path segment by exact name; gjson paths would treat dots and wildcards in a name as syntax.
func child(node gjson.Result, seg string) (gjson.Result, bool) {
	var (
		out   gjson.Result
		found bool
	)

	i := 0

	node.ForEach(func(key, v gjson.Result) bool {
		if (node.IsArray() && strconv.Itoa(i) == seg) || (node.IsObject() && key.String() == seg) {
			out, found = v, true

			return false
		}

		i++

		return true
	})

	return out, found
}

func jsonRaw(raw string) stdjson.RawMessage { return stdjson.RawMessage(raw) }
