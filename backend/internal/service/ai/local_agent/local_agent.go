package aiLocalAgent

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dbo-studio/dbo/internal/model"
	"github.com/goccy/go-json"
)

// DefaultModel leaves the model to the agent's own configuration.
const DefaultModel = "default"

const (
	listTimeout   = 30 * time.Second
	maxStderrTail = 4096
	mcpServerName = "dbo"
	tokenEnv      = "DBO_MCP_TOKEN"
)

var ErrNotInstalled = errors.New("the agent was not found on this computer; install it or set the full path to its command")

// Run is one prompt sent to a coding agent installed on this computer.
type Run struct {
	// Command is the agent's executable; a bare name is looked up on PATH and in the usual install folders.
	Command string
	Model   string
	Effort  string
	Prompt  string
	// McpURL and McpToken give the agent DBO's tools for this run. Empty runs it without them.
	McpURL   string
	McpToken string
}

// Usage captures token counts reported by a CLI agent, or an estimate when the CLI emits plain text.
type Usage struct {
	// InputTokens is the whole prompt. CachedTokens is the part of it read from the cache.
	InputTokens     int64
	OutputTokens    int64
	CachedTokens    int64
	ReasoningTokens int64
	TotalTokens     int64
	CostUSD         float64
	Estimated       bool
}

type streamMode int

const (
	streamModeText streamMode = iota
	streamModeClaudeJSON
	streamModeCodexJSON
)

// invocation is how one agent is started for a run.
type invocation struct {
	args  []string
	env   []string
	stdin bool
	mode  streamMode
	// answerFile is where the agent writes its final answer, when stdout carries more than the answer.
	answerFile string
}

// Stream runs the agent and passes its answer to onText as it is printed. It returns the whole answer and token usage.
func Stream(ctx context.Context, kind model.AIProviderType, run Run, onText func(string) error) (string, Usage, error) {
	bin, err := Resolve(run.Command)
	if err != nil {
		return "", Usage{}, err
	}

	dir, err := os.MkdirTemp("", "dbo-agent-")
	if err != nil {
		return "", Usage{}, err
	}

	defer func() { _ = os.RemoveAll(dir) }()

	if err := os.WriteFile(filepath.Join(dir, "prompt.md"), []byte(run.Prompt), 0o600); err != nil {
		return "", Usage{}, err
	}

	inv, err := invoke(ctx, kind, bin, dir, run)
	if err != nil {
		return "", Usage{}, err
	}

	cmd := exec.CommandContext(ctx, bin, inv.args...)
	cmd.Dir = dir
	cmd.WaitDelay = 5 * time.Second

	cmd.Env = append(environ(), inv.env...)

	if inv.stdin {
		cmd.Stdin = strings.NewReader(run.Prompt)
	}

	stderr := &tailBuffer{}
	cmd.Stderr = stderr

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "", Usage{}, err
	}

	if err := cmd.Start(); err != nil {
		return "", Usage{}, fmt.Errorf("could not start %s: %w", filepath.Base(bin), err)
	}

	var (
		answer  strings.Builder
		usage   Usage
		readErr error
	)

	switch inv.mode {
	case streamModeClaudeJSON:
		readErr = readClaudeStream(stdout, &answer, &usage, onText)
	case streamModeCodexJSON:
		readErr = readCodexStream(stdout, &usage)
	default:
		readErr = readText(stdout, func(chunk string) error {
			if inv.answerFile != "" {
				return nil
			}

			answer.WriteString(chunk)

			return onText(chunk)
		})
	}

	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return "", Usage{}, ctx.Err()
		}

		return "", Usage{}, fmt.Errorf("%s stopped with an error: %s", filepath.Base(bin), strings.TrimSpace(lastLines(stderr.String(), err.Error())))
	}

	if readErr != nil {
		return "", Usage{}, readErr
	}

	if inv.answerFile != "" {
		text, err := os.ReadFile(inv.answerFile)
		if err != nil {
			return "", Usage{}, fmt.Errorf("%s gave no answer", filepath.Base(bin))
		}

		answer.Write(text)

		if err := onText(string(text)); err != nil {
			return "", Usage{}, err
		}
	}

	finalAnswer := strings.TrimSpace(answer.String())
	if usage.TotalTokens == 0 && (len(run.Prompt) > 0 || len(finalAnswer) > 0) {
		in := int64((len(run.Prompt) + 3) / 4)
		out := int64((len(finalAnswer) + 3) / 4)
		usage = Usage{InputTokens: in, OutputTokens: out, TotalTokens: in + out, Estimated: true}
	}

	return finalAnswer, usage, nil
}

func invoke(ctx context.Context, kind model.AIProviderType, bin, dir string, run Run) (*invocation, error) {
	inv := &invocation{}
	withTools := run.McpURL != ""
	pick := run.Model != "" && run.Model != DefaultModel
	effort := strings.TrimSpace(run.Effort)

	switch kind {
	case model.AIProviderTypeClaudeCode:
		// An empty --tools drops the built-in tools and dontAsk refuses what is left, so the agent only reaches DBO
		// even when the user's own settings allow Bash or Read.
		// stream-json emits live deltas plus exact token usage; non-JSON stdout falls back to plain text.
		inv.mode = streamModeClaudeJSON
		inv.args = []string{
			"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
			"--tools", "", "--strict-mcp-config", "--permission-mode", "dontAsk", "--no-session-persistence",
		}
		inv.stdin = true

		if withTools {
			path := filepath.Join(dir, "mcp.json")
			config := map[string]any{"mcpServers": map[string]any{mcpServerName: map[string]any{
				"type": "http", "url": run.McpURL, "headers": map[string]string{"Authorization": "Bearer " + run.McpToken},
			}}}

			if err := writeJSON(path, config); err != nil {
				return nil, err
			}

			inv.args = append(inv.args, "--mcp-config", path, "--allowedTools", "mcp__"+mcpServerName)
		}

		if pick {
			inv.args = append(inv.args, "--model", run.Model)
		}

		if effort != "" {
			inv.args = append(inv.args, "--effort", effort)
		}
	case model.AIProviderTypeCodex:
		inv.mode = streamModeCodexJSON
		inv.answerFile = filepath.Join(dir, "answer.md")
		inv.args = []string{"exec", "--json", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--color", "never", "-o", inv.answerFile, "-c", `approval_policy="never"`}
		inv.stdin = true

		// The read-only sandbox still lets a shell read every file, so the shell goes, with the user's apps and plugins.
		for _, feature := range []string{"shell_tool", "unified_exec", "apps", "plugins"} {
			inv.args = append(inv.args, "--disable", feature)
		}

		others, err := codexServersOff(ctx, bin, dir)
		if err != nil {
			return nil, err
		}

		if others != "" {
			inv.args = append(inv.args, "-c", others)
		}

		if withTools {
			inv.args = append(inv.args, "-c", fmt.Sprintf("mcp_servers.%s.url=%q", mcpServerName, run.McpURL), "-c", fmt.Sprintf("mcp_servers.%s.bearer_token_env_var=%q", mcpServerName, tokenEnv))
			inv.env = append(inv.env, tokenEnv+"="+run.McpToken)
		}

		if pick {
			inv.args = append(inv.args, "-m", run.Model)
		}

		if effort != "" {
			inv.args = append(inv.args, "-c", fmt.Sprintf("model_reasoning_effort=%q", effort))
		}

		inv.args = append(inv.args, "-")
	case model.AIProviderTypeGrokBuild:
		// dontAsk still lets file reads and read-only shell commands through. A deny rule wins over the mode and over
		// the user's own allow rules, so Grok Build only reaches DBO's MCP server.
		inv.args = []string{
			"--prompt-file", filepath.Join(dir, "prompt.md"),
			"--output-format", "plain",
			"--permission-mode", "dontAsk",
			"--no-memory", "--no-plan", "--no-subagents", "--disable-web-search",
		}

		for _, rule := range []string{"Bash", "Read", "Edit", "Write", "Grep", "WebFetch", "WebSearch"} {
			inv.args = append(inv.args, "--deny", rule)
		}

		if withTools {
			grokDir := filepath.Join(dir, ".grok")
			if err := os.MkdirAll(grokDir, 0o700); err != nil {
				return nil, err
			}

			cfg := fmt.Sprintf("[mcp_servers.%s]\nurl = %q\nenabled = true\n\n[mcp_servers.%s.headers]\nAuthorization = %q\n",
				mcpServerName, run.McpURL, mcpServerName, "Bearer "+run.McpToken)
			if err := os.WriteFile(filepath.Join(grokDir, "config.toml"), []byte(cfg), 0o600); err != nil {
				return nil, err
			}

			inv.args = append(inv.args, "--allow", "mcp__"+mcpServerName)
		}

		if pick {
			inv.args = append(inv.args, "--model", run.Model)
		}

		if effort != "" {
			inv.args = append(inv.args, "--effort", effort)
		}
	case model.AIProviderTypePi:
		if withTools {
			inv.env = append(inv.env, tokenEnv+"="+run.McpToken)

			add := exec.CommandContext(ctx, bin, "mcp", "add", mcpServerName, "-l", "--url", run.McpURL, "--bearer-token-env-var", tokenEnv, "--exposure", "direct")
			add.Dir = dir

			add.Env = append(environ(), inv.env...)

			if out, err := add.CombinedOutput(); err != nil {
				return nil, fmt.Errorf("pi could not add DBO's tools: %s", strings.TrimSpace(lastLines(string(out), err.Error())))
			}
		}

		inv.args = []string{"-p", "--approve", "--no-session", "--no-builtin-tools", "--no-context-files", "--no-skills", "--no-prompt-templates", "--no-extensions"}
		if pick {
			inv.args = append(inv.args, "--model", run.Model)
		}

		if effort != "" {
			inv.args = append(inv.args, "--thinking", effort)
		}

		inv.args = append(inv.args, "@prompt.md")
	case model.AIProviderTypeOpencode:
		config := map[string]any{"permission": map[string]string{"*": "deny", mcpServerName + "_*": "allow"}}
		if withTools {
			config["mcp"] = map[string]any{mcpServerName: map[string]any{
				"type": "remote", "url": run.McpURL, "enabled": true, "headers": map[string]string{"Authorization": "Bearer " + run.McpToken},
			}}
		}

		encoded, err := json.Marshal(config)
		if err != nil {
			return nil, err
		}

		inv.env = append(inv.env, "OPENCODE_CONFIG_CONTENT="+string(encoded))

		inv.args = []string{"run", "--file", filepath.Join(dir, "prompt.md")}
		if pick {
			inv.args = append(inv.args, "--model", run.Model)
		}

		if effort != "" {
			inv.args = append(inv.args, "--variant", effort)
		}

		inv.args = append(inv.args, "Answer the request in the attached prompt.md.")
	case model.AIProviderTypeHermes:
		// Hermes reads its MCP servers from its own config.yaml; DBO's server is used when the user added it there.
		// Naming it as the only toolset drops the terminal, files and every other tool.
		inv.args = []string{"chat", "-Q", "--query-file", "-", "--toolsets", mcpServerName}
		inv.stdin = true

		if pick {
			inv.args = append(inv.args, "--model", run.Model)
		}
	default:
		return nil, fmt.Errorf("unsupported agent: %s", kind)
	}

	return inv, nil
}

// codexServersOff is the config override that turns off the MCP servers of the user's own Codex config for one run.
func codexServersOff(ctx context.Context, bin, dir string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, listTimeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, bin, "mcp", "list", "--json")
	cmd.Dir = dir
	cmd.Env = environ()

	stderr := &tailBuffer{}
	cmd.Stderr = stderr

	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("could not list the tools of codex: %s", strings.TrimSpace(lastLines(stderr.String(), err.Error())))
	}

	var servers []struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(out, &servers); err != nil {
		return "", fmt.Errorf("could not read the tools of codex: %w", err)
	}

	off := make([]string, 0, len(servers))

	for _, server := range servers {
		if server.Name != mcpServerName {
			off = append(off, fmt.Sprintf("%q={enabled=false}", server.Name))
		}
	}

	if len(off) == 0 {
		return "", nil
	}

	return "mcp_servers={" + strings.Join(off, ",") + "}", nil
}

// readClaudeStream parses Claude Code's stream-json lines for text deltas and exact token usage.
// Plain text lines (for example from a wrapper or e2e fake CLI) pass straight through.
func readClaudeStream(r io.Reader, answer *strings.Builder, usage *Usage, onText func(string) error) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)

	streamed := false

	for scanner.Scan() {
		line := scanner.Text()

		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}

		if !strings.HasPrefix(trimmed, "{") {
			streamed = true
			chunk := line + "\n"
			answer.WriteString(chunk)

			if err := onText(chunk); err != nil {
				return err
			}

			continue
		}

		var ev struct {
			Type  string `json:"type"`
			Event struct {
				Type  string `json:"type"`
				Delta struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"delta"`
			} `json:"event"`
			Result       string  `json:"result"`
			TotalCostUSD float64 `json:"total_cost_usd"`
			Usage        struct {
				InputTokens              int64 `json:"input_tokens"`
				OutputTokens             int64 `json:"output_tokens"`
				CacheReadInputTokens     int64 `json:"cache_read_input_tokens"`
				CacheCreationInputTokens int64 `json:"cache_creation_input_tokens"`
			} `json:"usage"`
		}

		if err := json.Unmarshal([]byte(trimmed), &ev); err != nil {
			streamed = true
			chunk := line + "\n"
			answer.WriteString(chunk)

			if err := onText(chunk); err != nil {
				return err
			}

			continue
		}

		switch ev.Type {
		case "stream_event":
			if ev.Event.Type == "content_block_delta" && ev.Event.Delta.Type == "text_delta" && ev.Event.Delta.Text != "" {
				streamed = true

				answer.WriteString(ev.Event.Delta.Text)

				if err := onText(ev.Event.Delta.Text); err != nil {
					return err
				}
			}
		case "result":
			// Claude reports the prompt in three parts; InputTokens is the whole prompt, as with every other provider.
			input := ev.Usage.InputTokens + ev.Usage.CacheReadInputTokens + ev.Usage.CacheCreationInputTokens

			total := input + ev.Usage.OutputTokens
			if total > 0 || ev.TotalCostUSD > 0 {
				*usage = Usage{
					InputTokens:  input,
					OutputTokens: ev.Usage.OutputTokens,
					CachedTokens: ev.Usage.CacheReadInputTokens,
					TotalTokens:  total,
					CostUSD:      ev.TotalCostUSD,
				}
			}

			if !streamed && ev.Result != "" {
				answer.WriteString(ev.Result)

				if err := onText(ev.Result); err != nil {
					return err
				}
			}
		}
	}

	return scanner.Err()
}

// readCodexStream drains `codex exec --json` JSONL events to accumulate exact turn usage;
// the final answer itself is read from answerFile.
func readCodexStream(r io.Reader, usage *Usage) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)

	for scanner.Scan() {
		trimmed := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(trimmed, "{") {
			continue
		}

		var ev struct {
			Type  string `json:"type"`
			Usage struct {
				InputTokens       int64 `json:"input_tokens"`
				CachedInputTokens int64 `json:"cached_input_tokens"`
				OutputTokens      int64 `json:"output_tokens"`
			} `json:"usage"`
		}
		if err := json.Unmarshal([]byte(trimmed), &ev); err != nil {
			continue
		}

		if ev.Type == "turn.completed" {
			usage.InputTokens += ev.Usage.InputTokens
			usage.CachedTokens += ev.Usage.CachedInputTokens
			usage.OutputTokens += ev.Usage.OutputTokens
			usage.TotalTokens = usage.InputTokens + usage.OutputTokens
		}
	}

	return scanner.Err()
}

// Models lists the models the agent offers. DefaultModel comes first: it keeps the agent's own choice.
func Models(ctx context.Context, kind model.AIProviderType, command string) ([]string, error) {
	bin, err := Resolve(command)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, listTimeout)
	defer cancel()

	output := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, bin, args...)
		cmd.Env = environ()

		stderr := &tailBuffer{}
		cmd.Stderr = stderr

		out, err := cmd.Output()
		if err != nil {
			return "", fmt.Errorf("could not list the models of %s: %s", filepath.Base(bin), strings.TrimSpace(lastLines(stderr.String(), err.Error())))
		}

		return string(out), nil
	}

	models := []string{DefaultModel}

	switch kind {
	case model.AIProviderTypeClaudeCode:
		models = append(models, "sonnet", "opus", "fable")
	case model.AIProviderTypeCodex:
		out, err := output("debug", "models")
		if err != nil {
			return nil, err
		}

		var catalog struct {
			Models []struct {
				Slug       string `json:"slug"`
				Visibility string `json:"visibility"`
			} `json:"models"`
		}
		if err := json.Unmarshal([]byte(out), &catalog); err != nil {
			return nil, fmt.Errorf("could not read the models of codex: %w", err)
		}

		for _, item := range catalog.Models {
			if item.Visibility == "" || item.Visibility == "list" {
				models = append(models, item.Slug)
			}
		}
	case model.AIProviderTypeGrokBuild:
		out, err := output("models")
		if err != nil {
			return nil, err
		}

		for _, line := range strings.Split(out, "\n") {
			trimmed := strings.TrimSpace(line)
			if !strings.HasPrefix(trimmed, "- ") && !strings.HasPrefix(trimmed, "* ") {
				continue
			}

			fields := strings.Fields(trimmed[2:])
			if len(fields) > 0 && fields[0] != DefaultModel {
				models = append(models, fields[0])
			}
		}
	case model.AIProviderTypePi:
		out, err := output("--list-models")
		if err != nil {
			return nil, err
		}

		for i, line := range strings.Split(out, "\n") {
			fields := strings.Fields(line)
			if i == 0 || len(fields) < 2 {
				continue
			}

			models = append(models, fields[0]+"/"+fields[1])
		}
	case model.AIProviderTypeOpencode:
		out, err := output("models")
		if err != nil {
			return nil, err
		}

		for _, line := range strings.Split(out, "\n") {
			if line = strings.TrimSpace(line); line != "" && !strings.ContainsAny(line, " \t") {
				models = append(models, line)
			}
		}
	}

	return models, nil
}

// Resolve finds the agent's executable. A desktop app does not get the shell's PATH, so the usual install folders
// are searched too.
func Resolve(command string) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", ErrNotInstalled
	}

	if strings.ContainsRune(command, os.PathSeparator) || strings.ContainsRune(command, '/') {
		if info, err := os.Stat(command); err == nil && !info.IsDir() {
			return command, nil
		}

		return "", ErrNotInstalled
	}

	if path, err := exec.LookPath(command); err == nil {
		return path, nil
	}

	for _, dir := range extraDirs() {
		for _, name := range executableNames(command) {
			path := filepath.Join(dir, name)
			if info, err := os.Stat(path); err == nil && !info.IsDir() {
				return path, nil
			}
		}
	}

	return "", ErrNotInstalled
}

func extraDirs() []string {
	home, _ := os.UserHomeDir()
	dirs := []string{"/opt/homebrew/bin", "/usr/local/bin"}

	if home != "" {
		dirs = append(dirs,
			filepath.Join(home, ".local", "bin"),
			filepath.Join(home, ".npm-global", "bin"),
			filepath.Join(home, ".bun", "bin"),
			filepath.Join(home, ".opencode", "bin"),
			filepath.Join(home, ".claude", "local"),
		)

		if runtime.GOOS == "windows" {
			dirs = append(dirs, filepath.Join(home, "AppData", "Roaming", "npm"))
		}
	}

	return dirs
}

func executableNames(command string) []string {
	if runtime.GOOS == "windows" {
		return []string{command + ".exe", command + ".cmd", command}
	}

	return []string{command}
}

// environ is this process's environment with the install folders on PATH, so a script agent finds node.
func environ() []string {
	env := os.Environ()
	extra := strings.Join(extraDirs(), string(os.PathListSeparator))

	for i, item := range env {
		if name, value, ok := strings.Cut(item, "="); ok && strings.EqualFold(name, "PATH") {
			env[i] = name + "=" + value + string(os.PathListSeparator) + extra
			return env
		}
	}

	return append(env, "PATH="+extra)
}

// readText passes what r prints to onText, never splitting a UTF-8 character.
func readText(r io.Reader, onText func(string) error) error {
	buf := make([]byte, 4096)

	var pending []byte

	for {
		n, err := r.Read(buf)
		if n > 0 {
			pending = append(pending, buf[:n]...)

			cut := len(pending)
			for cut > 0 && !utf8.Valid(pending[:cut]) && len(pending)-cut < utf8.UTFMax {
				cut--
			}

			if cut > 0 {
				if cbErr := onText(string(pending[:cut])); cbErr != nil {
					return cbErr
				}

				pending = append(pending[:0], pending[cut:]...)
			}
		}

		if errors.Is(err, io.EOF) {
			if len(pending) > 0 {
				return onText(string(pending))
			}

			return nil
		}

		if err != nil {
			return err
		}
	}
}

func writeJSON(path string, v any) error {
	encoded, err := json.Marshal(v)
	if err != nil {
		return err
	}

	return os.WriteFile(path, encoded, 0o600)
}

// lastLines is the end of an agent's error output, or fallback when it printed none.
func lastLines(output, fallback string) string {
	output = strings.TrimSpace(output)
	if output == "" {
		return fallback
	}

	lines := strings.Split(output, "\n")

	return strings.Join(lines[max(0, len(lines)-5):], "\n")
}

// tailBuffer keeps the last maxStderrTail bytes written to it.
type tailBuffer struct {
	buf bytes.Buffer
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.buf.Write(p)

	if extra := t.buf.Len() - maxStderrTail; extra > 0 {
		t.buf.Next(extra)
	}

	return len(p), nil
}

func (t *tailBuffer) String() string {
	return t.buf.String()
}
