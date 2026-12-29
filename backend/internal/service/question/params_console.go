package serviceQuestion

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/goccy/go-json"
)

// consoleBodyStart matches a request line up to the JSON body that follows it on the same line.
var (
	consoleLine      = regexp.MustCompile(`^\s*(?:GET|POST|PUT|DELETE|HEAD|PATCH)\s`)
	consoleBodyStart = regexp.MustCompile(`^\s*[A-Z]+\s+\S+\s+[{\[]`)
)

// renderConsole fills the filters of an Elasticsearch request. A value is escaped for where it stands: the path, the
// query string, inside a JSON string, or as a JSON value of its own. So it can never add a clause or a second request.
func renderConsole(text string, values map[string]string, missing *[]string, fail func(error)) string {
	var b strings.Builder

	for line := range strings.Lines(text) {
		last := 0

		for _, m := range paramPattern.FindAllStringSubmatchIndex(line, -1) {
			before := line[:m[0]]
			b.WriteString(line[last:m[0]])
			last = m[1]

			name, kind := line[m[2]:m[3]], ""
			if m[4] >= 0 {
				kind = line[m[4]:m[5]]
			}

			value, bare, err := consoleValue(name, kind, values[name])

			switch {
			case values[name] == "":
				*missing = append(*missing, name)
			case err != nil:
				fail(err)
			case consoleLine.MatchString(before) && !consoleBodyStart.MatchString(before):
				if strings.Contains(before, "?") {
					b.WriteString(url.QueryEscape(value))
				} else {
					b.WriteString(url.PathEscape(value))
				}
			case insideString(before):
				quoted, _ := json.Marshal(value)
				b.Write(quoted[1 : len(quoted)-1])
			case bare:
				b.WriteString(value)
			default:
				quoted, _ := json.Marshal(value)
				b.Write(quoted)
			}
		}

		b.WriteString(line[last:])
	}

	return b.String()
}

// consoleValue checks a value against its filter type. bare is true for a value that is JSON without quotes.
func consoleValue(name, kind, value string) (text string, bare bool, err error) {
	if strings.ContainsRune(value, 0) {
		return "", false, errParamNul
	}

	number := numberValue.MatchString(value)

	switch kind {
	case "":
		return value, number, nil
	case "text":
		return value, false, nil
	case "number":
		if !number {
			return "", false, fmt.Errorf("{{%s}}: %q is not a number", name, value)
		}

		return value, true, nil
	case "date":
		if !dateValue.MatchString(value) {
			return "", false, fmt.Errorf("{{%s}}: %q is not a date (YYYY-MM-DD)", name, value)
		}

		return toISO(value), false, nil
	case "boolean":
		value = strings.ToLower(value)
		if value != "true" && value != "false" {
			return "", false, fmt.Errorf("{{%s}}: %q is not true or false", name, value)
		}

		return value, true, nil
	case "field", "range":
		return "", false, errNoSQLFieldFilter
	}

	return "", false, fmt.Errorf("{{%s}}: unknown filter type %q", name, kind)
}

// insideString tells whether a JSON string is open at the end of text. A JSON string never spans lines.
func insideString(text string) bool {
	open := false

	for i := 0; i < len(text); i++ {
		switch {
		case text[i] == '\\' && open:
			i++
		case text[i] == '"':
			open = !open
		}
	}

	return open
}
