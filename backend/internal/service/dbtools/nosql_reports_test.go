package serviceDbtools

import "testing"

func TestNoSQLReportToolsAreMongoOnly(t *testing.T) {
	names := func(engine string) map[string]bool {
		out := map[string]bool{}
		for _, tool := range NoSQLChatTools(true, "", engine) {
			out[tool.OfFunction.Function.Name] = true
		}

		return out
	}

	mongo, redis := names("mongodb"), names("redis")

	for _, name := range []string{ToolShowChart, ToolSaveReport, ToolListReports, ToolPinReport} {
		if !mongo[name] || redis[name] {
			t.Errorf("%s: mongo=%v redis=%v", name, mongo[name], redis[name])
		}

		if !AllowedNoSQLTool(true, "", "mongodb", name) || AllowedNoSQLTool(true, "", "redis", name) {
			t.Errorf("%s: wrong allow verdict", name)
		}
	}

	if !redis[ToolRunCommand] {
		t.Error("redis lost run_command")
	}
}
