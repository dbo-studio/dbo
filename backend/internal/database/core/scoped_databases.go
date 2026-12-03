package databaseCore

import (
	"context"
	"fmt"

	"github.com/dbo-studio/dbo/pkg/cache"
)

// VisibleDatabaseNames is the tree for a connection that has a database set:
// that database, plus any database that appears after the first time the connection is opened with it.
// An empty configured name returns names unchanged.
// shortcut: a database created outside DBO after that first open is shown too; set a different database on the connection to snapshot again.
func VisibleDatabaseNames(ctx context.Context, c cache.Cache, connectionID uint, configured string, names []string) ([]string, error) {
	if configured == "" || c == nil {
		return names, nil
	}

	key := fmt.Sprintf("scoped-db:%d:%s", connectionID, configured)

	var hidden []string
	if err := c.Get(ctx, key, &hidden); err != nil {
		return nil, err
	}

	if hidden == nil {
		hidden = make([]string, 0, len(names))
		for _, name := range names {
			if name != configured {
				hidden = append(hidden, name)
			}
		}

		if err := c.Set(ctx, key, hidden, nil); err != nil {
			return nil, err
		}
	}

	skip := make(map[string]struct{}, len(hidden))
	for _, name := range hidden {
		skip[name] = struct{}{}
	}

	out := make([]string, 0, len(names)+1)
	seen := false

	for _, name := range names {
		if _, ok := skip[name]; ok {
			continue
		}

		if name == configured {
			seen = true
		}

		out = append(out, name)
	}

	if !seen {
		out = append([]string{configured}, out...)
	}

	return out, nil
}
