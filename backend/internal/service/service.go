package service

import (
	"github.com/dbo-studio/dbo/config"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceAccount "github.com/dbo-studio/dbo/internal/service/account"
	serviceAdminUsers "github.com/dbo-studio/dbo/internal/service/admin_users"
	serviceAI "github.com/dbo-studio/dbo/internal/service/ai"
	serviceAiChangeset "github.com/dbo-studio/dbo/internal/service/ai_changeset"
	serviceAiChat "github.com/dbo-studio/dbo/internal/service/ai_chat"
	serviceAiProvider "github.com/dbo-studio/dbo/internal/service/ai_provider"
	serviceAuth "github.com/dbo-studio/dbo/internal/service/auth"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	serviceCatalog "github.com/dbo-studio/dbo/internal/service/catalog"
	serviceCLI "github.com/dbo-studio/dbo/internal/service/cli"
	serviceConfig "github.com/dbo-studio/dbo/internal/service/config"
	serviceConnection "github.com/dbo-studio/dbo/internal/service/connection"
	serviceConnector "github.com/dbo-studio/dbo/internal/service/connector"
	serviceDashboard "github.com/dbo-studio/dbo/internal/service/dashboard"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	serviceEvents "github.com/dbo-studio/dbo/internal/service/events"
	serviceHistory "github.com/dbo-studio/dbo/internal/service/history"
	serviceImportExport "github.com/dbo-studio/dbo/internal/service/import_export"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	"github.com/dbo-studio/dbo/internal/service/job/processors"
	serviceMCP "github.com/dbo-studio/dbo/internal/service/mcp"
	serviceNoSQL "github.com/dbo-studio/dbo/internal/service/nosql"
	serviceNotification "github.com/dbo-studio/dbo/internal/service/notification"
	serviceQuery "github.com/dbo-studio/dbo/internal/service/query"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	serviceSavedQuery "github.com/dbo-studio/dbo/internal/service/saved_query"
	serviceSchema "github.com/dbo-studio/dbo/internal/service/schema"
	serviceSecretStore "github.com/dbo-studio/dbo/internal/service/secret_store"
	serviceTree "github.com/dbo-studio/dbo/internal/service/tree"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/logger"
)

type Service struct {
	ConnectionService            serviceConnection.IConnectionService
	HistoryService               serviceHistory.IHistoryService
	SavedQueryService            serviceSavedQuery.ISavedQueryService
	QuestionService              serviceQuestion.IQuestionService
	DashboardService             serviceDashboard.IDashboardService
	DashboardShareService        serviceDashboard.IShareService
	EventHub                     serviceEvents.IHub
	NotificationService          serviceNotification.INotificationService
	DashboardSubscriptionService serviceDashboard.ISubscriptionService
	TreeService                  serviceTree.ITreeService
	NoSQLService                 serviceNoSQL.INoSQLService
	CLIService                   serviceCLI.ICLIService
	QueryService                 serviceQuery.IQueryService
	ImportExportService          serviceImportExport.IImportExport
	JobService                   serviceJob.IJobService
	JobManager                   serviceJob.IJobManager
	BackupService                serviceBackup.IBackupService
	BackupScheduleService        serviceBackup.IBackupScheduleService
	ConnectorService             serviceConnector.IConnectorService
	BackupScheduler              *serviceBackup.Scheduler
	AiService                    serviceAI.IAiService
	AiProviderService            serviceAiProvider.IAiProviderService
	AiChatService                serviceAiChat.IAiChatService
	AiChangesetService           serviceAiChangeset.IAiChangesetService
	ConfigService                serviceConfig.IConfigService
	AccountService               serviceAccount.IAccountService
	McpService                   serviceMCP.IMcpService
	SchemaService                serviceSchema.ISchemaService
	SafeModePasswordService      serviceSafemode.ISafeModePasswordService
	AuthService                  serviceAuth.IAuthService
	AdminUsersService            serviceAdminUsers.IAdminUsersService
}

// Deps carries the process-wide dependencies services used to fetch from the
// global container themselves.
type Deps struct {
	Logger    logger.Logger
	Cache     cache.Cache
	Config    *config.Config
	CipherKey []byte
}

func NewService(repo *repository.Repository, cm *databaseConnection.ConnectionManager, ss serviceSecretStore.ISecretStore, deps Deps) *Service {
	eventHub := serviceEvents.NewHub()
	notificationService := serviceNotification.NewNotificationService(repo.NotificationRepo, eventHub)
	jobManager := serviceJob.NewJobManager(repo.JobRepo, deps.Logger, eventHub, notificationService)
	connectorService := serviceConnector.NewService(repo.BackupConnectorRepo, repo.DashboardSubscriptionRepo, deps.Config, deps.CipherKey, deps.Logger)

	jobManager.RegisterProcessor(processors.NewImportProcessor(jobManager, cm, repo.ConnectionRepo, ss, deps.Cache))
	jobManager.RegisterProcessor(processors.NewExportProcessor(jobManager, cm, repo.ConnectionRepo, ss, deps.Cache))
	jobManager.RegisterProcessor(processors.NewBackupProcessor(jobManager, cm, repo.ConnectionRepo, repo.BackupArtifactRepo, repo.BackupScheduleRepo, ss, connectorService, deps.Cache))
	jobManager.RegisterProcessor(processors.NewRestoreProcessor(jobManager, cm, repo.ConnectionRepo, repo.BackupArtifactRepo, ss, connectorService))
	jobManager.RegisterProcessor(processors.NewRestoreDrillProcessor(jobManager, cm, repo.ConnectionRepo, repo.BackupArtifactRepo, repo.BackupScheduleRepo, ss, connectorService))
	jobManager.RegisterProcessor(processors.NewToolInstallProcessor(jobManager))
	jobManager.RegisterProcessor(processors.NewNoSQLBulkDeleteProcessor(jobManager, cm, repo.ConnectionRepo))
	jobManager.RegisterProcessor(processors.NewNoSQLImportProcessor(jobManager, cm, repo.ConnectionRepo))

	aiProviderService := serviceAiProvider.NewAiProviderService(repo.AiProviderRepo)
	toolRegistry := serviceDbtools.NewRegistry(cm, repo.ConnectionRepo, deps.Cache)
	questionService := serviceQuestion.NewQuestionService(repo.QuestionRepo, repo.ConnectionRepo, toolRegistry)
	dashboardService := serviceDashboard.NewDashboardService(repo.DashboardRepo, repo.QuestionRepo, repo.ConnectionRepo)
	dashboardShareService := serviceDashboard.NewShareService(repo.DashboardShareRepo, repo.DashboardRepo, questionService, deps.Config, deps.CipherKey, deps.Logger)
	dashboardSubscriptionService := serviceDashboard.NewSubscriptionService(repo.DashboardSubscriptionRepo, repo.DashboardRepo, questionService, deps.Config, deps.CipherKey, deps.Logger, notificationService)
	safeModePasswordService := serviceSafemode.NewPasswordService(repo.SafeModePasswordRepo, deps.Config, deps.Logger, deps.Cache)
	authService := serviceAuth.NewAuthService(
		repo.UserRepo,
		repo.WebSessionRepo,
		repo.TotpLoginChallengeRepo,
		deps.CipherKey,
		deps.Config,
		deps.Logger,
	)
	catalogService := serviceCatalog.NewCatalogService(repo.CatalogRepo, repo.ConnectionRepo, cm, deps.Cache, eventHub, deps.Logger)
	schemaService := serviceSchema.NewSchemaService(repo.ConnectionRepo, cm, deps.Cache, catalogService)
	nosqlService := serviceNoSQL.NewService(repo.ConnectionRepo, cm, deps.Cache, jobManager, repo.NoSQLRecycleRepo, repo.HistoryRepo)
	aiChangesetService := serviceAiChangeset.NewAiChangesetService(repo.AiChangesetRepo, repo.AiAuditRepo, repo.AiChatRepo, repo.ConnectionRepo, schemaService, nosqlService, deps.Logger)
	adminUsersService := serviceAdminUsers.NewAdminUsersService(repo.UserRepo, repo.WebSessionRepo)

	queryService := serviceQuery.NewQueryService(repo.ConnectionRepo, repo.HistoryRepo, cm, deps.Cache, jobManager, catalogService)
	backupService := serviceBackup.NewBackupService(jobManager, repo.ConnectionRepo, repo.ConnectionShareRepo, repo.BackupArtifactRepo, repo.BackupConnectorRepo, connectorService, deps.Config, deps.Cache)
	jobService := serviceJob.NewJobService(repo.JobRepo, jobManager)
	mcpService := serviceMCP.NewMcpService(repo.McpSettingsRepo, repo.UserRepo, repo.ConnectionRepo, toolRegistry, backupService, jobService, deps.Logger, deps.Config)

	return &Service{
		ConnectionService:            serviceConnection.NewConnectionService(repo.ConnectionRepo, repo.ConnectionShareRepo, repo.UserRepo, cm, ss, safeModePasswordService, deps.Cache, deps.Logger, catalogService),
		HistoryService:               serviceHistory.NewHistoryService(repo.HistoryRepo, repo.ConnectionRepo),
		SavedQueryService:            serviceSavedQuery.NewSavedQueryService(repo.SavedQueryRepo, repo.ConnectionRepo),
		QuestionService:              questionService,
		DashboardService:             dashboardService,
		DashboardShareService:        dashboardShareService,
		EventHub:                     eventHub,
		NotificationService:          notificationService,
		DashboardSubscriptionService: dashboardSubscriptionService,
		TreeService:                  serviceTree.NewTreeService(repo.ConnectionRepo, cm, deps.Cache, catalogService),
		NoSQLService:                 nosqlService,
		CLIService:                   serviceCLI.NewService(repo.ConnectionRepo, queryService, nosqlService, deps.Logger),
		QueryService:                 queryService,
		ImportExportService:          serviceImportExport.NewImportExportService(jobManager, deps.Config, deps.Logger, repo.ConnectionRepo, cm, ss, deps.Cache),
		JobService:                   jobService,
		JobManager:                   jobManager,
		ConnectorService:             connectorService,
		BackupScheduleService:        serviceBackup.NewBackupScheduleService(jobManager, repo.ConnectionRepo, repo.ConnectionShareRepo, repo.BackupScheduleRepo, repo.BackupConnectorRepo, ss),
		BackupScheduler:              serviceBackup.NewScheduler(repo.BackupScheduleRepo, jobManager, repo.JobRepo, repo.ConnectionRepo, connectorService, deps.Logger),
		BackupService:                backupService,
		AiService:                    serviceAI.NewAiService(repo.ConnectionRepo, repo.AiProviderRepo, repo.AiChatRepo, repo.AiUsageRepo, aiChangesetService, questionService, dashboardService, schemaService, nosqlService, backupService, cm, toolRegistry, deps.Logger, deps.Cache, deps.Config),
		AiProviderService:            aiProviderService,
		AiChatService:                serviceAiChat.NewAiChatService(repo.AiChatRepo, repo.ConnectionRepo, deps.Config),
		AiChangesetService:           aiChangesetService,
		AccountService:               serviceAccount.NewAccountService(deps.Config),
		ConfigService:                serviceConfig.NewConfigService(repo.ConfigRepo, aiProviderService, authService, deps.Config, deps.Cache, deps.Logger),
		McpService:                   mcpService,
		SchemaService:                schemaService,
		SafeModePasswordService:      safeModePasswordService,
		AuthService:                  authService,
		AdminUsersService:            adminUsersService,
	}
}
