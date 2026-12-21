package server

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/internal/app/handler"
	"github.com/dbo-studio/dbo/internal/app/server/middleware"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceAuth "github.com/dbo-studio/dbo/internal/service/auth"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/compress"
	"github.com/gofiber/fiber/v3/middleware/cors"
	fiberLogger "github.com/gofiber/fiber/v3/middleware/logger"
	"github.com/gofiber/fiber/v3/middleware/recover"
)

type Handlers struct {
	Account               *handler.AccountHandler
	Config                *handler.ConfigHandler
	Connection            *handler.ConnectionHandler
	SavedQuery            *handler.SavedQueryHandler
	Question              *handler.QuestionHandler
	Dashboard             *handler.DashboardHandler
	DashboardShare        *handler.DashboardShareHandler
	Notification          *handler.NotificationHandler
	DashboardSubscription *handler.DashboardSubscriptionHandler
	History               *handler.HistoryHandler
	TreeHandler           *handler.TreeHandler
	NoSQL                 *handler.NoSQLHandler
	CLI                   *handler.CLIHandler
	QueryHandler          *handler.QueryHandler
	ImportExport          *handler.ImportExportHandler
	Backup                *handler.BackupHandler
	BackupSchedule        *handler.BackupScheduleHandler
	BackupDestination     *handler.ConnectorHandler
	NotificationChannel   *handler.ConnectorHandler
	Job                   *handler.JobHandler
	AI                    *handler.AiHandler
	AiProvider            *handler.AiProviderHandler
	AiChat                *handler.AiChatHandler
	AiChangeset           *handler.AiChangesetHandler
	Mcp                   *handler.McpHandler
	Schema                *handler.SchemaHandler
	SafeMode              *handler.SafeModeHandler
	Auth                  *handler.AuthHandler
	AdminUsers            *handler.AdminUsersHandler
}

type Server struct {
	app            *fiber.App
	cfg            *config.Config
	handlers       Handlers
	webSessionRepo repository.IWebSessionRepo
	authService    serviceAuth.IAuthService
}

func New(
	logger logger.Logger,
	cfg *config.Config,
	handlers Handlers,
	webSessionRepo repository.IWebSessionRepo,
	authService serviceAuth.IAuthService,
) *Server {
	return &Server{
		app: fiber.New(fiber.Config{
			ReadBufferSize: 32 * 1024,
			// Backup uploads and imports arrive as one multipart body.
			BodyLimit:    helper.MaxUploadSize,
			ReadTimeout:  30 * time.Second,
			WriteTimeout: 0,
			IdleTimeout:  120 * time.Second,
			// A reverse proxy on the host or a Docker network sends the client address in X-Forwarded-For;
			// only those private peers are believed, so rate limits key on the real client.
			TrustProxy:         true,
			TrustProxyConfig:   fiber.TrustProxyConfig{Loopback: true, Private: true},
			ProxyHeader:        fiber.HeaderXForwardedFor,
			EnableIPValidation: true,
			ErrorHandler: func(c fiber.Ctx, err error) error {
				logger.Error(err)

				var fiberErr *fiber.Error
				if errors.As(err, &fiberErr) {
					return c.Status(fiberErr.Code).JSON(fiber.Map{
						"code":    fiberErr.Code,
						"message": fiberErr.Message,
					})
				}

				return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{
					"code":    fiber.StatusInternalServerError,
					"message": "Internal server error",
				})
			},
		}),
		cfg:            cfg,
		handlers:       handlers,
		webSessionRepo: webSessionRepo,
		authService:    authService,
	}
}

func (r *Server) Start(gracefulCtx context.Context, isLocal bool, port string) error {
	// Recover middleware must run in every environment: without it a panic in
	// a handler (or processor goroutine) kills the whole process on desktop.
	r.app.Use(recover.New())

	// Keep the UI out of frames on other sites and share-link tokens out of Referer headers.
	r.app.Use(func(c fiber.Ctx) error {
		c.Set(fiber.HeaderXContentTypeOptions, "nosniff")
		c.Set(fiber.HeaderXFrameOptions, "SAMEORIGIN")
		c.Set(fiber.HeaderReferrerPolicy, "no-referrer")

		return c.Next()
	})

	if isLocal {
		r.app.Use(fiberLogger.New())
	} else {
		// Compression would hold the event stream back until its buffer fills.
		r.app.Use(compress.New(compress.Config{Next: func(c fiber.Ctx) bool { return c.Path() == "/api/events" }}))
	}

	r.app.Use(cors.New(cors.Config{
		AllowOrigins:     []string{},
		AllowOriginsFunc: allowOriginFunc(r.cfg),
		AllowCredentials: true,
	}))

	r.app.Use(middleware.OwnerSessionMiddleware(r.cfg, r.webSessionRepo, r.authService))

	r.routing()

	// Desktop has no login, so its API must not be reachable from the network.
	host := ""
	if r.cfg != nil && r.cfg.App.Client == config.ClientDesktop {
		host = "127.0.0.1"
	}

	return r.app.Listen(host+":"+port, fiber.ListenConfig{
		GracefulContext:       gracefulCtx,
		ShutdownTimeout:       15 * time.Second,
		DisableStartupMessage: true,
		BeforeServeFunc: func(_ *fiber.App) error {
			fmt.Printf("DBO %s\n", r.cfg.App.Version)

			return nil
		},
	})
}

func (r *Server) Shutdown() error {
	return r.app.Shutdown()
}

func allowOriginFunc(cfg *config.Config) func(string) bool {
	allowed := make(map[string]struct{}, len(cfg.App.AllowedOrigins))
	for _, origin := range cfg.App.AllowedOrigins {
		allowed[strings.TrimRight(origin, "/")] = struct{}{}
	}

	serverWeb := cfg != nil && cfg.App.AuthRequiresSession()

	return func(origin string) bool {
		if origin == "" {
			return false
		}

		if _, ok := allowed[strings.TrimRight(origin, "/")]; ok {
			return true
		}

		if serverWeb {
			return false
		}

		u, err := url.Parse(origin)
		if err != nil {
			return false
		}

		switch u.Hostname() {
		case "localhost", "127.0.0.1", "::1", "tauri.localhost":
			return true
		default:
			return false
		}
	}
}
