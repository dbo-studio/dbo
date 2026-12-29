package serviceMCP

import (
	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/pkg/permission"

	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
)

type IMcpService interface {
	Status(ctx context.Context) (*dto.McpStatusResponse, error)
	Update(ctx context.Context, req *dto.McpUpdateRequest) (*dto.McpUpdateResponse, error)
	RegenerateToken(ctx context.Context) (*dto.McpRegenerateTokenResponse, error)
	AuthenticateToken(ctx context.Context, token string) (*model.McpSettings, bool)
	ValidateToken(ctx context.Context, token string) bool
	HTTPHandler() http.Handler
	IsEnabled(ctx context.Context) bool
	Boot(ctx context.Context)
	Rebind(ctx context.Context) (*dto.McpStatusResponse, error)
	Stop(ctx context.Context)
}

type McpServiceImpl struct {
	settingsRepo repository.IMcpSettingsRepo
	userRepo     repository.IUserRepo
	nativeServer *NativeServer
	logger       logger.Logger
	cfg          *config.Config

	mu        sync.Mutex
	srv       *http.Server
	boundPort int
	listenErr string
}

func NewMcpService(
	settingsRepo repository.IMcpSettingsRepo,
	userRepo repository.IUserRepo,
	connectionRepo repository.IConnectionRepo,
	toolRegistry *serviceDbtools.Registry,
	backupService serviceBackup.IBackupService,
	jobService serviceJob.IJobService,
	appLogger logger.Logger,
	cfg *config.Config,
) IMcpService {
	return &McpServiceImpl{
		settingsRepo: settingsRepo,
		userRepo:     userRepo,
		nativeServer: NewNativeServer(toolRegistry, settingsRepo, connectionRepo, backupService, jobService),
		logger:       appLogger,
		cfg:          cfg,
	}
}

func (s *McpServiceImpl) Status(ctx context.Context) (*dto.McpStatusResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiMcp); err != nil {
		return nil, err
	}

	settings, err := s.settingsRepo.FindByOwner(ctx, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, err
	}

	return s.buildStatus(settings), nil
}

func (s *McpServiceImpl) Update(ctx context.Context, req *dto.McpUpdateRequest) (*dto.McpUpdateResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiMcp); err != nil {
		return nil, err
	}

	settings, err := s.settingsRepo.FindByOwner(ctx, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, err
	}

	if req.Enabled {
		settings.Enabled = true

		// Keep a readable token so toggling or reopening never forces a rotation.
		if settings.Token == "" {
			token, hash, err := generateToken()
			if err != nil {
				return nil, err
			}

			settings.Token, settings.TokenHash = token, &hash
		}

		if req.DefaultConnectionID != nil {
			settings.DefaultConnectionID = req.DefaultConnectionID
		}

		if _, err := s.settingsRepo.Upsert(ctx, settings); err != nil {
			return nil, err
		}

		if s.stickyPort() {
			_ = s.listenSaved(ctx, settings.Port)
		}

		status := s.buildStatus(settings)

		return &dto.McpUpdateResponse{Token: settings.Token, McpStatusResponse: *status}, nil
	}

	settings.Enabled = false
	settings.TokenHash = nil
	settings.Token = ""

	if _, err := s.settingsRepo.Upsert(ctx, settings); err != nil {
		return nil, err
	}

	s.Stop(ctx)

	status := s.buildStatus(settings)

	return &dto.McpUpdateResponse{McpStatusResponse: *status}, nil
}

func (s *McpServiceImpl) RegenerateToken(ctx context.Context) (*dto.McpRegenerateTokenResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiMcp); err != nil {
		return nil, err
	}

	settings, err := s.settingsRepo.FindByOwner(ctx, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, err
	}

	if !settings.Enabled {
		return nil, fmt.Errorf("mcp is not enabled")
	}

	token, hash, err := generateToken()
	if err != nil {
		return nil, err
	}

	settings.TokenHash, settings.Token = &hash, token
	if _, err := s.settingsRepo.Upsert(ctx, settings); err != nil {
		return nil, err
	}

	return &dto.McpRegenerateTokenResponse{Token: token}, nil
}

func (s *McpServiceImpl) AuthenticateToken(ctx context.Context, token string) (*model.McpSettings, bool) {
	if token == "" {
		return nil, false
	}

	hash := hashToken(token)

	settings, err := s.settingsRepo.FindByTokenHash(ctx, hash)
	if err != nil || settings == nil || !settings.Enabled || settings.TokenHash == nil {
		return nil, false
	}

	if subtle.ConstantTimeCompare([]byte(*settings.TokenHash), []byte(hash)) != 1 {
		return nil, false
	}

	return settings, s.ownerMayUse(ctx, settings.OwnerID)
}

// ownerMayUse checks the token's owner on every call: disabling a user or taking the MCP permission away must end
// the access their token gives. Without a login the owner is not a user, and the token alone decides.
func (s *McpServiceImpl) ownerMayUse(ctx context.Context, ownerID string) bool {
	if !s.cfg.App.AuthRequiresSession() {
		return true
	}

	user, err := s.userRepo.FindByID(ctx, ownerID)

	return err == nil && !user.IsDisabled() && user.PermissionSet()[permission.AiMcp]
}

func (s *McpServiceImpl) ValidateToken(ctx context.Context, token string) bool {
	_, ok := s.AuthenticateToken(ctx, token)
	return ok
}

func (s *McpServiceImpl) HTTPHandler() http.Handler {
	return s.nativeServer.HTTPHandler()
}

func (s *McpServiceImpl) IsEnabled(ctx context.Context) bool {
	settings, err := s.settingsRepo.FindByOwner(ctx, helper.CtxOwnerID(ctx))
	return err == nil && settings.Enabled
}

func (s *McpServiceImpl) buildStatus(settings *model.McpSettings) *dto.McpStatusResponse {
	masked := ""

	if settings.TokenHash != nil {
		hash := *settings.TokenHash
		if len(hash) >= 4 {
			masked = "****" + hash[len(hash)-4:]
		}
	}

	cfg := s.cfg.App
	running := settings.Enabled
	healthy := settings.Enabled
	proxy := cfg.MCPPublicURL()
	listenErr := ""

	if s.stickyPort() {
		port := settings.Port
		if port <= 0 {
			port = 5001
		}

		proxy = fmt.Sprintf("http://127.0.0.1:%d/mcp", port)
		running, listenErr = s.listenState()
		healthy = settings.Enabled && running

		if !settings.Enabled {
			running = false
			listenErr = ""
		}
	}

	return &dto.McpStatusResponse{
		Enabled:             settings.Enabled,
		Running:             running,
		Port:                settings.Port,
		ProxyURL:            proxy,
		TokenMasked:         masked,
		Token:               settings.Token,
		DefaultConnectionID: settings.DefaultConnectionID,
		Healthy:             healthy,
		Error:               listenErr,
	}
}

func generateToken() (string, string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}

	token := hex.EncodeToString(buf)

	return token, hashToken(token), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func ExtractBearer(authHeader string) string {
	if authHeader == "" {
		return ""
	}

	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
		return ""
	}

	return strings.TrimSpace(parts[1])
}
