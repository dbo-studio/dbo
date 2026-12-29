package serviceCatalog

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
)

const (
	rankExact = iota
	rankPrefix
	rankWord
	rankSubstring
	rankFuzzy
	rankNone
)

type SearchHit struct {
	Node contract.TreeNode
	Path []contract.TreeNode
}

type SearchResult struct {
	Hits []SearchHit
	// Truncated: more names matched than the limit lets through.
	Truncated bool
	// Partial: some of the connection could not be indexed.
	Partial bool
}

// Search answers from the stored names, without touching the user's server. ok is false until the
// connection has been indexed once.
func (s *Service) Search(ctx context.Context, connectionID uint, query, kind string, limit int) (result *SearchResult, ok bool, err error) {
	snap, err := s.entry(ctx, connectionID).load(ctx)
	if err != nil {
		return nil, false, err
	}

	if snap.state.CompletedAt == nil {
		return nil, false, nil
	}

	return snap.search(query, kind, limit), true, nil
}

func (s *snapshot) search(query, kind string, limit int) *SearchResult {
	needle := strings.ToLower(strings.TrimSpace(query))
	words := splitWords(needle)

	type match struct {
		level *level
		item  item
		rank  int
	}

	collect := func(rank func(it item) int) []match {
		var out []match

		for _, l := range s.levels {
			for _, it := range l.Items {
				if kind != "" && string(l.Kinds[it.Kind].Type) != kind {
					continue
				}

				if r := rank(it); r < rankNone {
					out = append(out, match{level: l, item: it, rank: r})
				}
			}
		}

		return out
	}

	matches := collect(func(it item) int { return rankName(it.Name, it.lower, needle, words) })
	// Scattered letters match far too much to be mixed in, so they count only when nothing better did.
	if len(matches) == 0 && utf8.RuneCountInString(needle) >= 3 {
		matches = collect(func(it item) int {
			if isSubsequence(it.lower, needle) {
				return rankFuzzy
			}

			return rankNone
		})
	}

	container := func(m match) int {
		if m.level.Kinds[m.item.Kind].HasChildren {
			return 0
		}

		return 1
	}

	slices.SortFunc(matches, func(a, b match) int {
		return cmp.Or(
			cmp.Compare(a.rank, b.rank),
			cmp.Compare(container(a), container(b)),
			cmp.Compare(len(a.item.Name), len(b.item.Name)),
			cmp.Compare(a.item.lower, b.item.lower),
			cmp.Compare(a.level.ParentID, b.level.ParentID),
		)
	})

	result := &SearchResult{
		Hits:    make([]SearchHit, 0, min(limit, len(matches))),
		Partial: s.state.TooLarge || len(s.state.Failed) > 0,
	}

	for _, m := range matches {
		if len(result.Hits) == limit {
			result.Truncated = true

			break
		}

		if path, ok := s.path(m.level.ParentID); ok {
			result.Hits = append(result.Hits, SearchHit{Node: m.level.node(m.item), Path: path})
		}
	}

	return result
}

func rankName(name, lower, needle string, words []string) int {
	switch at := strings.Index(lower, needle); {
	case lower == needle:
		return rankExact
	case at == 0:
		return rankPrefix
	case at > 0:
		if startsWord(name, lower, needle, at) {
			return rankWord
		}

		return rankSubstring
	}

	// "ord_cre" finds "orders_created": each part starts the next word.
	if len(words) < 2 {
		return rankNone
	}

	next := 0

	for _, part := range splitWords(lower) {
		if next < len(words) && strings.HasPrefix(part, words[next]) {
			next++
		}
	}

	if next == len(words) {
		return rankWord
	}

	return rankNone
}

// startsWord reports whether any occurrence of needle, from at on, begins a word: after a separator or at a capital.
func startsWord(name, lower, needle string, at int) bool {
	for at >= 0 {
		before, _ := utf8.DecodeLastRuneInString(lower[:at])
		if !unicode.IsLetter(before) && !unicode.IsDigit(before) {
			return true
		}

		// Lowercasing can change a name's byte length; the capital is only looked up when it did not.
		if len(name) == len(lower) {
			first, _ := utf8.DecodeRuneInString(name[at:])
			previous, _ := utf8.DecodeLastRuneInString(name[:at])

			if unicode.IsUpper(first) && !unicode.IsUpper(previous) {
				return true
			}
		}

		_, size := utf8.DecodeRuneInString(lower[at:])

		following := strings.Index(lower[at+size:], needle)
		if following < 0 {
			return false
		}

		at += size + following
	}

	return false
}

func splitWords(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
}

func isSubsequence(name, needle string) bool {
	for _, want := range needle {
		at := strings.IndexRune(name, want)
		if at < 0 {
			return false
		}

		name = name[at+utf8.RuneLen(want):]
	}

	return true
}
