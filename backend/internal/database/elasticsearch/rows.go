package databaseElasticsearch

import (
	"errors"
	"maps"
	"strconv"

	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

// CommandRows turns the last answer of a run into report rows: one per aggregation bucket, SQL row, hit or _cat line.
func (r *Repository) CommandRows(output any) ([]any, error) {
	answers, _ := output.([]consoleResponse)
	if len(answers) == 0 {
		return []any{}, nil
	}

	last := answers[len(answers)-1]
	if last.Error != "" {
		return nil, errors.New(last.Error)
	}

	body := gjson.Parse(last.Body)

	switch {
	case body.IsArray():
		return catRows(body.Array()), nil
	case body.Get("columns").IsArray(): // Elasticsearch SQL
		return sqlRows(body.Get("columns"), body.Get("rows")), nil
	case body.Get("schema").IsArray(): // OpenSearch SQL
		return sqlRows(body.Get("schema"), body.Get("datarows")), nil
	case body.Get("aggregations").IsObject():
		return lo.ToAnySlice(aggregationRows(body.Get("aggregations"), map[string]any{})), nil
	case body.Get("hits.hits").IsArray():
		return lo.Map(body.Get("hits.hits").Array(), func(hit gjson.Result, _ int) any {
			row := map[string]any{"_id": hit.Get("_id").String()}
			hit.Get("_source").ForEach(func(k, v gjson.Result) bool {
				row[k.String()] = rowValue(v)

				return true
			})

			return row
		}), nil
	}

	return []any{rowValue(body)}, nil
}

// rowValue decodes JSON. An integer a double cannot hold stays text, so an id is never shown rounded.
func rowValue(v gjson.Result) any {
	switch {
	case v.IsObject():
		out := map[string]any{}

		v.ForEach(func(k, child gjson.Result) bool {
			out[k.String()] = rowValue(child)

			return true
		})

		return out
	case v.IsArray():
		return lo.Map(v.Array(), func(item gjson.Result, _ int) any { return rowValue(item) })
	case v.Type == gjson.Number:
		if n, err := strconv.ParseInt(v.Raw, 10, 64); err == nil && n > -(1<<53) && n < 1<<53 {
			return float64(n)
		} else if _, err := strconv.ParseUint(v.Raw, 10, 64); err == nil {
			return v.Raw
		}

		return v.Num
	}

	return v.Value()
}

func sqlRows(columns, rows gjson.Result) []any {
	names := lo.Map(columns.Array(), func(c gjson.Result, _ int) string {
		return lo.CoalesceOrEmpty(c.Get("alias").String(), c.Get("name").String())
	})

	return lo.Map(rows.Array(), func(row gjson.Result, _ int) any {
		out := map[string]any{}

		for i, v := range row.Array() {
			if i < len(names) {
				out[names[i]] = rowValue(v)
			}
		}

		return out
	})
}

// catRows reads _cat lines, whose values are all text: a column that holds only numbers becomes a number column.
func catRows(lines []gjson.Result) []any {
	text := map[string]bool{}

	for _, line := range lines {
		line.ForEach(func(k, v gjson.Result) bool {
			if _, err := strconv.ParseFloat(v.String(), 64); v.Type == gjson.String && err != nil {
				text[k.String()] = true
			}

			return true
		})
	}

	return lo.Map(lines, func(line gjson.Result, _ int) any {
		row, ok := rowValue(line).(map[string]any)
		if !ok {
			return rowValue(line)
		}

		for k, v := range row {
			if s, ok := v.(string); ok && !text[k] {
				row[k] = rowValue(gjson.Parse(s))
			}
		}

		return row
	})
}

// aggregationRows gives one row per innermost bucket. A column is named after its aggregation; the number of
// documents in the bucket is "count".
func aggregationRows(aggs gjson.Result, parent map[string]any) []map[string]any {
	row := maps.Clone(parent)

	var groups, inner []gjson.Result

	names := map[int]string{}

	aggs.ForEach(func(key, agg gjson.Result) bool {
		if !agg.IsObject() {
			return true
		}

		name := key.String()
		value, buckets := agg.Get("value"), agg.Get("buckets")

		switch {
		case buckets.Exists():
			names[len(groups)] = name
			groups = append(groups, buckets)
		case value.Exists():
			row[name] = rowValue(value)
		case agg.Get("values").IsObject(): // percentiles
			row[name] = rowValue(agg.Get("values"))
		case agg.Get("doc_count").Exists(): // filter, nested, global: one bucket without a list
			if hasBuckets(agg) {
				inner = append(inner, agg)

				break
			}

			row[name] = rowValue(agg.Get("doc_count"))
			for k, v := range aggregationRows(agg, map[string]any{})[0] {
				row[name+"."+k] = v
			}
		default:
			row[name] = rowValue(agg)
		}

		return true
	})

	if len(groups)+len(inner) == 0 {
		return []map[string]any{row}
	}

	var out []map[string]any

	for _, agg := range inner {
		out = append(out, aggregationRows(agg, row)...)
	}

	for i, buckets := range groups {
		buckets.ForEach(func(key, bucket gjson.Result) bool {
			next := maps.Clone(row)
			next["count"] = rowValue(bucket.Get("doc_count"))

			switch {
			case bucket.Get("key_as_string").Exists():
				next[names[i]] = bucket.Get("key_as_string").String()
			case bucket.Get("key").Exists():
				next[names[i]] = rowValue(bucket.Get("key"))
			default: // named filters: the name is the key of the object
				next[names[i]] = key.String()
			}

			out = append(out, aggregationRows(bucket, next)...)

			return true
		})
	}

	return out
}

// hasBuckets tells whether a single-bucket aggregation (filter, nested) holds one that lists buckets, at any depth.
func hasBuckets(agg gjson.Result) bool {
	found := false

	agg.ForEach(func(_, sub gjson.Result) bool {
		found = sub.IsObject() && (sub.Get("buckets").Exists() || sub.Get("doc_count").Exists() && hasBuckets(sub))

		return !found
	})

	return found
}
