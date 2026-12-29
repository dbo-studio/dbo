package serviceCatalog

import (
	"context"
	"encoding/json"
	"slices"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
)

// Export is the catalog as a client keeps it: one template per kind of object, the folders they sit in, and names.
type Export struct {
	Version int64 `json:"version"`
	// Unchanged: the client already holds this version, so nothing else is sent.
	Unchanged bool `json:"unchanged"`
	// Complete: the whole connection has been read once. Until then the client also asks the server.
	Complete bool                `json:"complete"`
	Kinds    []contract.TreeNode `json:"kinds"`
	Paths    [][]string          `json:"paths"`
	// Items are [name, kind, path] or [name, kind, path, id] when the id is not the kind's prefix plus the name.
	Items [][]any `json:"items"`
}

// Export lists every object that can be opened. Names and kinds only.
func (s *Service) Export(ctx context.Context, connectionID uint, since int64) (*Export, error) {
	snap, err := s.entry(ctx, connectionID).load(ctx)
	if err != nil {
		return nil, err
	}

	out := &Export{
		Version: snap.state.Version, Complete: snap.state.CompletedAt != nil,
		Kinds: []contract.TreeNode{}, Paths: [][]string{}, Items: [][]any{},
	}

	if since > 0 && since == snap.state.Version {
		out.Unchanged = true

		return out, nil
	}

	ids := make([]string, 0, len(snap.levels))
	for id := range snap.levels {
		ids = append(ids, id)
	}

	slices.Sort(ids)

	kinds := map[string]int{}

	for _, id := range ids {
		l := snap.levels[id]

		path, ok := snap.path(id)
		if !ok {
			continue
		}

		local := make([]int, len(l.Kinds))

		for i, kind := range l.Kinds {
			local[i] = -1

			// Folders only expand; there is nothing to open.
			if kind.Action == nil || kind.Action.Type != contract.TreeNodeActionTypeTab {
				continue
			}

			key, err := json.Marshal(kind)
			if err != nil {
				return nil, err
			}

			index, seen := kinds[string(key)]
			if !seen {
				index = len(out.Kinds)
				kinds[string(key)] = index

				out.Kinds = append(out.Kinds, kind)
			}

			local[i] = index
		}

		names := make([]string, 0, len(path))
		for _, node := range path[min(1, len(path)):] {
			names = append(names, node.Name)
		}

		pathIndex := -1

		for _, it := range l.Items {
			if local[it.Kind] < 0 {
				continue
			}

			if pathIndex < 0 {
				pathIndex = len(out.Paths)
				out.Paths = append(out.Paths, names)
			}

			row := []any{it.Name, local[it.Kind], pathIndex}
			if it.ID != "" {
				row = append(row, it.ID)
			}

			out.Items = append(out.Items, row)
		}
	}

	return out, nil
}
