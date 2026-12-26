package serviceAi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/http"
	"sync"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
)

// agentRun is one local-agent turn: an MCP server whose tools are the turn's tools, run like the built-in agent's.
type agentRun struct {
	handler http.Handler
}

func (s *AiServiceImpl) AgentRun(token string) (http.Handler, bool) {
	if token == "" {
		return nil, false
	}

	run, ok := s.agentRuns.Load(token)
	if !ok {
		return nil, false
	}

	return run.(*agentRun).handler, true
}

// runLocalAgent lets a local agent answer the turn. Its tool calls come back over MCP and go through runToolCall,
// so the mode, the connection's agent level, the cards and the user's approvals work as with any provider.
func (s *AiServiceImpl) runLocalAgent(
	ctx context.Context,
	provider aiProvider.IAiProvider,
	providerReq *aiProvider.ChatRequest,
	chatID uint,
	req *dto.AiChatRequest,
	emitEvent func(aiProvider.StreamEvent) error,
) (*aiProvider.ChatResponse, []model.AiChatMessage, error) {
	token, err := runToken()
	if err != nil {
		return nil, nil, err
	}

	toolCtx := serviceDbtools.ToolContext{ConnectionID: req.ConnectionID, NoSQL: req.NoSQL}
	if req.ContextOpts != nil {
		toolCtx.Schema = req.ContextOpts.Schema
		toolCtx.Database = req.ContextOpts.Database
	}

	// Tool calls arrive on MCP requests while the agent's answer streams; both write to the one chat stream.
	var (
		mu     sync.Mutex
		traces []model.AiChatMessage
		calls  int
	)

	emit := func(event aiProvider.StreamEvent) error {
		mu.Lock()
		defer mu.Unlock()

		return emitEvent(event)
	}

	server := sdkmcp.NewServer(&sdkmcp.Implementation{Name: "dbo", Version: "2.0.1"}, nil)

	for _, tool := range providerReq.Tools {
		if tool.OfFunction == nil {
			continue
		}

		fn := tool.OfFunction.Function

		schema := map[string]any(fn.Parameters)
		if schema == nil {
			schema = map[string]any{}
		}

		if schema["type"] == nil {
			schema["type"] = "object"
		}

		server.AddTool(&sdkmcp.Tool{Name: fn.Name, Description: fn.Description.Value, InputSchema: schema},
			func(_ context.Context, call *sdkmcp.CallToolRequest) (*sdkmcp.CallToolResult, error) {
				mu.Lock()
				calls++
				id := fmt.Sprintf("agent_%d", calls)
				mu.Unlock()

				result, callTraces, err := s.runToolCall(ctx, chatID, req, aiProvider.ToolCall{
					ID: id, Name: fn.Name, Arguments: string(call.Params.Arguments),
				}, toolCtx, emit)

				mu.Lock()

				traces = append(traces, callTraces...)

				mu.Unlock()

				if err != nil {
					return nil, err
				}

				return &sdkmcp.CallToolResult{Content: []sdkmcp.Content{&sdkmcp.TextContent{Text: result}}}, nil
			})
	}

	s.agentRuns.Store(token, &agentRun{handler: sdkmcp.NewStreamableHTTPHandler(func(*http.Request) *sdkmcp.Server {
		return server
	}, &sdkmcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})})
	defer s.agentRuns.Delete(token)

	providerReq.McpURL, providerReq.McpToken = s.cfg.App.AgentRunURL(), token

	resp, _, err := provider.StreamChatWithTools(ctx, providerReq, emit)

	mu.Lock()
	defer mu.Unlock()

	return resp, traces, err
}

func runToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}

	return hex.EncodeToString(buf), nil
}
