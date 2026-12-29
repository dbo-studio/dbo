package serviceAi

import (
	"context"
	"net/http"
	"sync"

	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	"github.com/dbo-studio/dbo/internal/repository"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	serviceAiChangeset "github.com/dbo-studio/dbo/internal/service/ai_changeset"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	serviceDashboard "github.com/dbo-studio/dbo/internal/service/dashboard"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	serviceNoSQL "github.com/dbo-studio/dbo/internal/service/nosql"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
	serviceSchema "github.com/dbo-studio/dbo/internal/service/schema"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/logger"
)

type IAiService interface {
	Chat(ctx context.Context, req *dto.AiChatRequest) (*dto.AiChatResponse, error)
	ChatStream(ctx context.Context, req *dto.AiChatRequest, emit func([]byte) error) error
	Complete(ctx context.Context, req *dto.AiInlineCompleteRequest) (*dto.AiInlineCompleteResponse, error)
	ReviewAction(ctx context.Context, chatID uint, actionID string, req *dto.AiActionReviewRequest) (*dto.AiAction, error)
	Usage(ctx context.Context, days int) (*dto.AiUsageResponse, error)
	ClearUsage(ctx context.Context) error
	// AgentRun serves the tools of a local agent's running turn to the agent that holds token.
	AgentRun(token string) (http.Handler, bool)
}

type AiServiceImpl struct {
	connectionRepo   repository.IConnectionRepo
	aiProviderRepo   repository.IAiProviderRepo
	aiChatRepo       repository.IAiChatRepo
	aiUsageRepo      repository.IAiUsageRepo
	changesetService serviceAiChangeset.IAiChangesetService
	questionService  serviceQuestion.IQuestionService
	dashboardService serviceDashboard.IDashboardService
	schemaService    serviceSchema.ISchemaService
	nosqlService     serviceNoSQL.INoSQLService
	backupService    serviceBackup.IBackupService
	cm               *databaseConnection.ConnectionManager
	toolRegistry     *serviceDbtools.Registry
	logger           logger.Logger
	providerFactory  *aiProvider.ProviderFactory
	cache            cache.Cache
	cfg              *config.Config
	// agentRuns maps the token of each running local-agent turn to its *agentRun.
	agentRuns sync.Map
}

func NewAiService(
	connectionRepo repository.IConnectionRepo,
	aiProviderRepo repository.IAiProviderRepo,
	aiChatRepo repository.IAiChatRepo,
	aiUsageRepo repository.IAiUsageRepo,
	changesetService serviceAiChangeset.IAiChangesetService,
	questionService serviceQuestion.IQuestionService,
	dashboardService serviceDashboard.IDashboardService,
	schemaService serviceSchema.ISchemaService,
	nosqlService serviceNoSQL.INoSQLService,
	backupService serviceBackup.IBackupService,
	cm *databaseConnection.ConnectionManager,
	toolRegistry *serviceDbtools.Registry,
	appLogger logger.Logger,
	appCache cache.Cache,
	cfg *config.Config,
) IAiService {
	return &AiServiceImpl{
		connectionRepo:   connectionRepo,
		aiProviderRepo:   aiProviderRepo,
		aiChatRepo:       aiChatRepo,
		aiUsageRepo:      aiUsageRepo,
		changesetService: changesetService,
		questionService:  questionService,
		dashboardService: dashboardService,
		schemaService:    schemaService,
		nosqlService:     nosqlService,
		backupService:    backupService,
		cm:               cm,
		toolRegistry:     toolRegistry,
		logger:           appLogger,
		cache:            appCache,
		cfg:              cfg,
		providerFactory:  aiProvider.NewProviderFactory(),
	}
}
