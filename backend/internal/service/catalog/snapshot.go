package serviceCatalog

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"strings"
	"time"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
)

// Objects of one kind differ only in their name, so a level keeps one template per kind and a list of names.
// These marks stand for the object's own name and id inside a template.
const (
	nameMark = "\x00name"
	idMark   = "\x00id"
)

// level is one level of the tree. It is never changed after it is built.
type level struct {
	ParentID string              `json:"-"`
	ReadAt   time.Time           `json:"-"`
	Self     contract.TreeNode   `json:"self"`
	Kinds    []contract.TreeNode `json:"kinds"`
	Items    []item              `json:"items"`
	// Nested levels came inside their parent's, so they are never read on their own.
	Nested bool `json:"nested,omitempty"`
}

type item struct {
	Name string `json:"n"`
	// ID is empty when it is the kind's id prefix followed by the name.
	ID    string `json:"i,omitempty"`
	Kind  int    `json:"k,omitempty"`
	lower string
}

func (l *level) id(it item) string {
	if it.ID != "" {
		return it.ID
	}

	return l.Kinds[it.Kind].ID + it.Name
}

func (l *level) node(it item) contract.TreeNode {
	node := l.Kinds[it.Kind]
	node.ID = l.id(it)
	node.Name = it.Name
	node.Children = make([]contract.TreeNode, 0)
	node.Action, node.ContextMenu = mapParams(node, map[any]any{nameMark: node.Name, idMark: node.ID})

	return node
}

// mapParams copies a node's actions with whole parameter values swapped.
func mapParams(node contract.TreeNode, swap map[any]any) (*contract.TreeNodeAction, []contract.TreeNodeAction) {
	mapped := func(action contract.TreeNodeAction) contract.TreeNodeAction {
		if action.Params == nil {
			return action
		}

		params := make(map[string]any, len(action.Params))
		for key, value := range action.Params {
			if s, ok := value.(string); ok {
				if next, ok := swap[s]; ok {
					value = next
				}
			}

			params[key] = value
		}

		action.Params = params

		return action
	}

	var action *contract.TreeNodeAction

	if node.Action != nil {
		a := mapped(*node.Action)
		action = &a
	}

	var menu []contract.TreeNodeAction
	if node.ContextMenu != nil {
		menu = make([]contract.TreeNodeAction, len(node.ContextMenu))
		for i, a := range node.ContextMenu {
			menu[i] = mapped(a)
		}
	}

	return action, menu
}

func shallow(node contract.TreeNode) contract.TreeNode {
	node.Children = make([]contract.TreeNode, 0)

	return node
}

// newLevels turns one tree level into catalog levels: itself, and one more for each child that carries its own children.
func newLevels(src contract.TreeLevel, readAt time.Time) ([]*level, error) {
	l := &level{ParentID: src.ParentID, ReadAt: readAt, Self: shallow(*src.Node), Items: make([]item, 0, len(src.Node.Children))}
	out := []*level{l}
	kinds := map[string]int{}

	for _, child := range src.Node.Children {
		if len(child.Children) > 0 {
			nested, err := newLevels(contract.TreeLevel{ParentID: child.ID, Node: &child}, readAt)
			if err != nil {
				return nil, err
			}

			nested[0].Nested = true
			out = append(out, nested...)
		}

		it := item{Name: child.Name, lower: strings.ToLower(child.Name)}
		kind := child
		kind.Name = ""
		kind.Children = nil
		// When a name equals another fixed value of the action (a table called "data"), both are marked and
		// both are filled back with that same value.
		kind.Action, kind.ContextMenu = mapParams(child, map[any]any{child.Name: nameMark, child.ID: idMark})

		if prefix, ok := strings.CutSuffix(child.ID, child.Name); ok {
			kind.ID = prefix
		} else {
			kind.ID = ""
			it.ID = child.ID
		}

		key, err := json.Marshal(kind)
		if err != nil {
			return nil, err
		}

		index, ok := kinds[string(key)]
		if !ok {
			index = len(l.Kinds)
			kinds[string(key)] = index

			l.Kinds = append(l.Kinds, kind)
		}

		it.Kind = index
		l.Items = append(l.Items, it)
	}

	return out, nil
}

func encode(l *level) ([]byte, error) {
	var buf bytes.Buffer

	zw := gzip.NewWriter(&buf)
	if err := json.NewEncoder(zw).Encode(l); err != nil {
		return nil, err
	}

	if err := zw.Close(); err != nil {
		return nil, err
	}

	return buf.Bytes(), nil
}

func decode(row model.CatalogLevel) (*level, error) {
	zr, err := gzip.NewReader(bytes.NewReader(row.Payload))
	if err != nil {
		return nil, err
	}

	l := &level{ParentID: row.ParentID, ReadAt: row.ReadAt}
	if err := json.NewDecoder(zr).Decode(l); err != nil {
		return nil, err
	}

	for i := range l.Items {
		l.Items[i].lower = strings.ToLower(l.Items[i].Name)
	}

	return l, nil
}

type parentRef struct {
	level *level
	item  int
}

// snapshot is a whole catalog in memory. Writers build a new one and swap it in, so readers never wait.
type snapshot struct {
	state   model.CatalogState
	levels  map[string]*level
	parents map[string]parentRef
	objects int
}

func newSnapshot(state model.CatalogState, levels map[string]*level) *snapshot {
	s := &snapshot{state: state, levels: levels, parents: map[string]parentRef{}}

	for _, l := range levels {
		s.objects += len(l.Items)

		for i, it := range l.Items {
			if l.Kinds[it.Kind].HasChildren {
				s.parents[l.id(it)] = parentRef{level: l, item: i}
			}
		}
	}

	return s
}

// orphans are levels that can no longer be reached from the root, such as those of a dropped schema.
func (s *snapshot) orphans() []string {
	if s.levels[""] == nil {
		return nil
	}

	var out []string

	for id := range s.levels {
		if _, ok := s.path(id); !ok {
			out = append(out, id)
		}
	}

	return out
}

// path is the chain of nodes from the root to the parent of a level's items.
func (s *snapshot) path(parentID string) ([]contract.TreeNode, bool) {
	root := s.levels[""]
	if root == nil {
		return nil, false
	}

	var below []contract.TreeNode

	for id := parentID; id != ""; {
		ref, ok := s.parents[id]
		// The bound only guards against ids that would form a loop.
		if !ok || len(below) > 32 {
			return nil, false
		}

		below = append(below, ref.level.node(ref.level.Items[ref.item]))
		id = ref.level.ParentID
	}

	out := []contract.TreeNode{root.Self}
	for i := len(below) - 1; i >= 0; i-- {
		out = append(out, below[i])
	}

	return out, true
}

// units are the children of the root that hold objects, each read in one go: databases, or schemas on SQL Server.
func (s *snapshot) units() []string {
	root := s.levels[""]
	if root == nil {
		return nil
	}

	var out []string

	for _, it := range root.Items {
		id := root.id(it)
		if l := s.levels[id]; root.Kinds[it.Kind].HasChildren && (l == nil || !l.Nested) {
			out = append(out, id)
		}
	}

	return out
}
