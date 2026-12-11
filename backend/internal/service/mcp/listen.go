package serviceMCP

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"syscall"
	"time"

	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
	"github.com/dbo-studio/dbo/pkg/permission"
)

// shortcut: web stays on the API port, split it the same way if a hosted MCP URL starts changing
func (s *McpServiceImpl) stickyPort() bool {
	return s.cfg != nil && s.cfg.App.Client == config.ClientDesktop && s.cfg.App.MCPURLOverride == ""
}

func (s *McpServiceImpl) Boot(ctx context.Context) {
	if !s.stickyPort() {
		return
	}

	settings, err := s.settingsRepo.FindByOwner(ctx, "desktop")
	if err != nil || settings == nil || !settings.Enabled {
		return
	}

	if err := s.listenSaved(ctx, settings.Port); err != nil {
		s.logger.Error(fmt.Sprintf("mcp listen: %v", err))
	}
}

func (s *McpServiceImpl) Rebind(ctx context.Context) (*dto.McpStatusResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiMcp); err != nil {
		return nil, err
	}

	if !s.stickyPort() {
		return nil, fmt.Errorf("mcp port follows the server address")
	}

	settings, err := s.settingsRepo.FindByOwner(ctx, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, err
	}

	if !settings.Enabled {
		return nil, fmt.Errorf("mcp is not enabled")
	}

	if err := s.listenSaved(ctx, settings.Port); err == nil {
		return s.buildStatus(settings), nil
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		s.fail(ctx, fmt.Sprintf("Could not find a free port: %s", err.Error()))
		return s.buildStatus(settings), nil
	}

	port := ln.Addr().(*net.TCPAddr).Port
	settings.Port = port

	if _, err := s.settingsRepo.Upsert(ctx, settings); err != nil {
		_ = ln.Close()
		return nil, err
	}

	s.serve(ctx, ln)

	return s.buildStatus(settings), nil
}

func (s *McpServiceImpl) Stop(ctx context.Context) {
	s.mu.Lock()
	srv := s.srv
	s.srv = nil
	s.boundPort = 0
	s.listenErr = ""
	s.mu.Unlock()
	shutdownServer(ctx, s.logger, srv)
}

func (s *McpServiceImpl) listenSaved(ctx context.Context, port int) error {
	if port <= 0 {
		port = 5001
	}

	s.mu.Lock()
	if s.srv != nil && s.boundPort == port && s.listenErr == "" {
		s.mu.Unlock()
		return nil
	}
	s.mu.Unlock()

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		s.fail(ctx, portError(port, err))
		return err
	}

	s.serve(ctx, ln)

	return nil
}

func (s *McpServiceImpl) serve(ctx context.Context, ln net.Listener) {
	srv := &http.Server{
		Handler:           s.authHandler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	port := ln.Addr().(*net.TCPAddr).Port

	s.mu.Lock()
	old := s.srv
	s.srv = srv
	s.boundPort = port
	s.listenErr = ""
	s.mu.Unlock()

	shutdownServer(ctx, s.logger, old)

	go func() {
		err := srv.Serve(ln)
		if err == nil || errors.Is(err, http.ErrServerClosed) {
			return
		}

		s.mu.Lock()
		if s.srv == srv {
			s.listenErr = err.Error()
			s.srv = nil
			s.boundPort = 0
		}
		s.mu.Unlock()
	}()
}

func (s *McpServiceImpl) fail(ctx context.Context, msg string) {
	s.mu.Lock()
	srv := s.srv
	s.srv = nil
	s.boundPort = 0
	s.listenErr = msg
	s.mu.Unlock()
	shutdownServer(ctx, s.logger, srv)
}

func (s *McpServiceImpl) listenState() (bool, string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.srv != nil && s.listenErr == "", s.listenErr
}

func (s *McpServiceImpl) authHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		settings, ok := s.AuthenticateToken(r.Context(), ExtractBearer(r.Header.Get("Authorization")))
		if !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}

		ctx := helper.CtxWithOwnerID(r.Context(), settings.OwnerID)
		s.HTTPHandler().ServeHTTP(w, r.WithContext(ctx))
	})
}

func shutdownServer(ctx context.Context, log logger.Logger, srv *http.Server) {
	if srv == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()

	if err := srv.Shutdown(ctx); err != nil {
		log.Error(err)
	}
}

func portError(port int, err error) string {
	if errors.Is(err, syscall.EADDRINUSE) {
		return fmt.Sprintf("Port %d is already in use.", port)
	}

	return fmt.Sprintf("Port %d failed to start: %s", port, err.Error())
}
