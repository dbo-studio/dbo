package server

import (
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/limiter"
	"github.com/gofiber/fiber/v3/middleware/static"

	"github.com/dbo-studio/dbo/internal/app/handler"
	"github.com/dbo-studio/dbo/internal/app/server/middleware"
)

func (r *Server) routing() {
	r.app.Get("/healthz", handler.Healthz)

	api := r.app.Group("/api")

	clearBody := middleware.SkipClearRequestBody()

	api.Get("/auth/status", r.handlers.Auth.Status)
	// Slows password and code guessing; behind a proxy without a trusted IP header every client shares one bucket.
	authLimit := limiter.New(limiter.Config{
		Max:        10,
		Expiration: time.Minute,
		KeyGenerator: func(c fiber.Ctx) string {
			return c.IP() + c.Path()
		},
	})

	api.Post("/auth/setup", authLimit, r.handlers.Auth.Setup)
	api.Post("/auth/login", authLimit, r.handlers.Auth.Login)
	api.Post("/auth/login/totp", authLimit, r.handlers.Auth.LoginTotp)
	api.Post("/auth/password", authLimit, r.handlers.Auth.ChangePassword)
	api.Get("/auth/totp/status", r.handlers.Auth.TotpStatus)
	api.Post("/auth/totp/setup", r.handlers.Auth.TotpSetup)
	api.Post("/auth/totp/enable", r.handlers.Auth.TotpEnable)
	api.Post("/auth/totp/disable", r.handlers.Auth.TotpDisable)
	api.Post("/auth/logout", r.handlers.Auth.Logout)
	api.Get("/users", r.handlers.Auth.Directory)

	api.Get("/admin/permissions", r.handlers.AdminUsers.Permissions)
	api.Get("/admin/users", r.handlers.AdminUsers.List)
	api.Post("/admin/users", r.handlers.AdminUsers.Create)
	api.Patch("/admin/users/:id", r.handlers.AdminUsers.Update)
	api.Get("/admin/shares", r.handlers.Connection.AdminListShares)
	api.Get("/admin/connections", r.handlers.Connection.AdminListConnections)

	api.Get("/config", r.handlers.Config.Config)
	api.Get("/config/check-update", r.handlers.Config.CheckUpdate)
	api.Get("/config/logs", r.handlers.Config.Logs)
	api.Post("/config/reset", r.handlers.Config.ResetFactory)

	schema := api.Group("schema")
	schema.Get("/diagram", r.handlers.Schema.Diagram)

	api.Get("/server/capabilities", r.handlers.TreeHandler.ServerCapabilities)
	api.Get("/server/panels/:panel", r.handlers.TreeHandler.ServerPanel)
	api.Post("/server/activity/end", clearBody, r.handlers.TreeHandler.EndServerActivity)

	tree := api.Group("tree")
	tree.Get("/", r.handlers.TreeHandler.TreeHandler)
	tree.Get("/search", r.handlers.TreeHandler.Search)
	tree.Get("/:nodeId/tabs/:action", r.handlers.TreeHandler.Tabs)
	tree.Get("/:nodeId/tabs/:action/fields/:tabId/object", r.handlers.TreeHandler.ObjectDetail)
	tree.Get("/:nodeId/dynamic", r.handlers.TreeHandler.GetDynamicFieldOptions)
	tree.Post("/:nodeId/tabs/:action/fields/object", clearBody, r.handlers.TreeHandler.ExecuteHandler)
	tree.Post("/:nodeId/tabs/:action/fields/object/preview", clearBody, r.handlers.TreeHandler.PreviewExecuteHandler)

	nosql := api.Group("nosql")
	nosql.Get("/describe", r.handlers.NoSQL.Describe)
	nosql.Get("/browse", r.handlers.NoSQL.Browse)
	nosql.Get("/item", r.handlers.NoSQL.Get)
	nosql.Put("/item", clearBody, r.handlers.NoSQL.Save)
	nosql.Post("/item", clearBody, r.handlers.NoSQL.Insert)
	nosql.Get("/item/window", r.handlers.NoSQL.Window)
	nosql.Get("/indexes", r.handlers.NoSQL.Indexes)
	nosql.Post("/indexes", clearBody, r.handlers.NoSQL.IndexCreate)
	nosql.Post("/indexes/drop", clearBody, r.handlers.NoSQL.IndexDrop)
	nosql.Post("/aggregate", clearBody, r.handlers.NoSQL.Aggregate)
	nosql.Get("/export", r.handlers.NoSQL.Export)
	nosql.Post("/import", clearBody, r.handlers.NoSQL.Import)
	nosql.Post("/import/job", r.handlers.NoSQL.ImportUpload)
	nosql.Post("/collection/rename", clearBody, r.handlers.NoSQL.CollectionRename)
	nosql.Post("/collection/drop", clearBody, r.handlers.NoSQL.CollectionDrop)
	nosql.Get("/server/status", r.handlers.NoSQL.ServerStatus)
	nosql.Get("/server/operations", r.handlers.NoSQL.ServerOperations)
	nosql.Post("/server/operations/kill", clearBody, r.handlers.NoSQL.ServerKill)
	nosql.Get("/server/databases", r.handlers.NoSQL.ServerDatabases)
	nosql.Post("/server/databases", clearBody, r.handlers.NoSQL.ServerCreateDatabase)
	nosql.Post("/server/databases/drop", clearBody, r.handlers.NoSQL.ServerDropDatabase)
	nosql.Get("/server/collections", r.handlers.NoSQL.ServerCollections)
	nosql.Post("/server/collections", clearBody, r.handlers.NoSQL.ServerCreateCollection)
	nosql.Get("/server/users", r.handlers.NoSQL.ServerUsers)
	nosql.Get("/server/gridfs/buckets", r.handlers.NoSQL.GridFSBuckets)
	nosql.Get("/server/gridfs/files", r.handlers.NoSQL.GridFSFiles)
	nosql.Get("/server/gridfs/download", r.handlers.NoSQL.GridFSDownload)
	nosql.Post("/server/gridfs/delete", clearBody, r.handlers.NoSQL.GridFSDelete)
	nosql.Get("/server/changes", r.handlers.NoSQL.ChangeStream)
	nosql.Get("/schema", r.handlers.NoSQL.Schema)
	nosql.Get("/validator", r.handlers.NoSQL.GetValidator)
	nosql.Put("/validator", clearBody, r.handlers.NoSQL.SetValidator)
	nosql.Get("/explain", r.handlers.NoSQL.Explain)
	nosql.Get("/item/tree", r.handlers.NoSQL.DocChildren)
	nosql.Put("/item/field", clearBody, r.handlers.NoSQL.DocSetField)
	nosql.Post("/item/field/unset", clearBody, r.handlers.NoSQL.DocUnsetField)
	nosql.Post("/item/member", clearBody, r.handlers.NoSQL.ApplyMember)
	nosql.Post("/items/delete", clearBody, r.handlers.NoSQL.Delete)
	nosql.Get("/stats", r.handlers.NoSQL.Stats)
	nosql.Get("/recycle", r.handlers.NoSQL.RecycleList)
	nosql.Post("/recycle/:id/restore", clearBody, r.handlers.NoSQL.RecycleRestore)
	nosql.Get("/bulk-delete/preview", r.handlers.NoSQL.BulkDeletePreview)
	nosql.Post("/bulk-delete", clearBody, r.handlers.NoSQL.BulkDelete)
	nosql.Post("/tools/cli/run", clearBody, r.handlers.NoSQL.RunCommand)
	nosql.Get("/tools/pubsub/channels", r.handlers.NoSQL.PubSubChannels)
	nosql.Post("/tools/pubsub/publish", clearBody, r.handlers.NoSQL.PubSubPublish)
	nosql.Get("/tools/pubsub/stream", r.handlers.NoSQL.PubSubStream)

	api.Post("/cli/run", clearBody, r.handlers.CLI.Run)

	query := api.Group("query")
	query.Post("/run", clearBody, r.handlers.QueryHandler.Run)
	query.Post("/raw", clearBody, r.handlers.QueryHandler.Raw)
	query.Post("/explain", clearBody, r.handlers.QueryHandler.Explain)
	query.Post("/update", clearBody, r.handlers.QueryHandler.Update)
	query.Post("/transaction/begin", clearBody, r.handlers.QueryHandler.TransactionBegin)
	query.Post("/transaction/commit", clearBody, r.handlers.QueryHandler.TransactionCommit)
	query.Post("/transaction/rollback", clearBody, r.handlers.QueryHandler.TransactionRollback)
	query.Get("/transaction", r.handlers.QueryHandler.TransactionStatus)
	query.Get("/autocomplete", r.handlers.QueryHandler.Autocomplete)

	account := api.Group("v1/account")
	account.Post("/connect/start", r.handlers.Account.ConnectStart)
	account.Post("/connect/poll", r.handlers.Account.ConnectPoll)

	ai := api.Group("ai")
	ai.Post("/chat", r.handlers.AI.Chat)
	ai.Post("/chat/stream", r.handlers.AI.ChatStream)
	ai.Post("/complete", r.handlers.AI.Complete)

	aiProvider := ai.Group("providers")
	aiProvider.Get("/", r.handlers.AiProvider.Providers)
	aiProvider.Patch("/:id", r.handlers.AiProvider.Update)
	aiProvider.Post("/:id/models", r.handlers.AiProvider.Models)

	ai.Get("/audit", r.handlers.AiChangeset.Audit)

	aiChat := ai.Group("chats")
	aiChat.Get("/", r.handlers.AiChat.Chats)
	aiChat.Post("/", r.handlers.AiChat.Create)
	aiChat.Get("/:id", r.handlers.AiChat.Detail)
	aiChat.Patch("/:id", r.handlers.AiChat.Update)
	aiChat.Get("/:id/changesets", r.handlers.AiChangeset.Changesets)
	aiChat.Post("/:id/changesets", r.handlers.AiChangeset.Propose)
	aiChat.Patch("/:id/changesets/:changesetId", r.handlers.AiChangeset.Review)
	aiChat.Get("/:id/changesets/:changesetId/ops/:position/preview", r.handlers.AiChangeset.PreviewOp)
	aiChat.Put("/:id/changesets/:changesetId/ops/:position", r.handlers.AiChangeset.EditOp)
	aiChat.Get("/:id/changesets/:changesetId/before", r.handlers.AiChangeset.Before)
	aiChat.Post("/:id/changesets/:changesetId/preview", r.handlers.AiChangeset.Preview)
	aiChat.Post("/:id/changesets/:changesetId/apply", r.handlers.AiChangeset.Apply)
	aiChat.Post("/:id/changesets/:changesetId/undo", r.handlers.AiChangeset.Undo)
	aiChat.Post("/:id/feedback", r.handlers.AiChat.Feedback)
	aiChat.Delete("/:id", r.handlers.AiChat.Delete)

	mcp := api.Group("mcp")
	mcp.Get("/status", r.handlers.Mcp.Status)
	mcp.Post("/update", r.handlers.Mcp.Update)
	mcp.Post("/regenerate-token", r.handlers.Mcp.RegenerateToken)
	mcp.Post("/rebind", r.handlers.Mcp.Rebind)
	// The catch-all proxy must stay registered after every concrete mcp
	// route; MCP clients authenticate with their own bearer token.
	mcp.All("/", r.handlers.Mcp.Proxy)
	mcp.All("/*", r.handlers.Mcp.Proxy)

	safeMode := api.Group("safe-mode")
	safeMode.Get("/password", r.handlers.SafeMode.Status)
	safeMode.Post("/password", r.handlers.SafeMode.SetPassword)
	safeMode.Patch("/password", r.handlers.SafeMode.ChangePassword)
	safeMode.Post("/verify", r.handlers.SafeMode.Verify)

	connection := api.Group("connections")
	connection.Get("/", r.handlers.Connection.Connections)
	connection.Post("/", r.handlers.Connection.Create)
	connection.Post("/ping", r.handlers.Connection.Ping)
	connection.Get("/:id/shares", r.handlers.Connection.ListShares)
	connection.Post("/:id/shares", r.handlers.Connection.CreateShare)
	connection.Patch("/:id/shares/:userId", r.handlers.Connection.UpdateShare)
	connection.Delete("/:id/shares/:userId", r.handlers.Connection.DeleteShare)
	connection.Post("/:id/leave", r.handlers.Connection.LeaveShare)
	connection.Patch("/:id/password-share", r.handlers.Connection.UpdatePasswordShare)
	connection.Patch("/:id", r.handlers.Connection.Update)
	connection.Post("/:id/credentials", r.handlers.Connection.SetCredentials)
	connection.Post("/:id/safe-mode/unlock", r.handlers.Connection.UnlockSafeMode)
	connection.Post("/:id/safe-mode/lock", r.handlers.Connection.LockSafeMode)
	connection.Delete("/:id", r.handlers.Connection.Delete)

	saved := api.Group("saved")
	saved.Get("/", r.handlers.SavedQuery.SavedQueries)
	saved.Post("/", r.handlers.SavedQuery.Create)
	saved.Patch("/:id", r.handlers.SavedQuery.Update)
	saved.Delete("/:id", r.handlers.SavedQuery.Delete)

	questions := api.Group("questions")
	questions.Get("/", r.handlers.Question.Questions)
	questions.Post("/", r.handlers.Question.Create)
	questions.Patch("/:id", r.handlers.Question.Update)
	questions.Delete("/:id", r.handlers.Question.Delete)
	questions.Post("/preview", r.handlers.Question.Preview)
	questions.Post("/field-values", r.handlers.Question.FieldValues)
	questions.Post("/:id/run", r.handlers.Question.Run)

	dashboards := api.Group("dashboards")
	dashboards.Get("/", r.handlers.Dashboard.Dashboards)
	dashboards.Post("/", r.handlers.Dashboard.Create)
	dashboards.Patch("/:id", r.handlers.Dashboard.Rename)
	dashboards.Post("/:id/duplicate", r.handlers.Dashboard.Duplicate)
	dashboards.Delete("/:id", r.handlers.Dashboard.Delete)
	dashboards.Post("/:id/cards", r.handlers.Dashboard.Pin)
	dashboards.Put("/:id/cards/order", r.handlers.Dashboard.ReorderCards)
	dashboards.Patch("/:id/cards/:cardId", r.handlers.Dashboard.UpdateCard)
	dashboards.Delete("/:id/cards/:cardId", r.handlers.Dashboard.Unpin)
	dashboards.Get("/:id/subscriptions", r.handlers.DashboardSubscription.List)
	dashboards.Post("/:id/subscriptions", r.handlers.DashboardSubscription.Create)
	dashboards.Patch("/:id/subscriptions/:subId", r.handlers.DashboardSubscription.Update)
	dashboards.Delete("/:id/subscriptions/:subId", r.handlers.DashboardSubscription.Delete)
	dashboards.Post("/:id/subscriptions/:subId/run", r.handlers.DashboardSubscription.RunNow)
	dashboards.Get("/:id/subscriptions/:subId/runs", r.handlers.DashboardSubscription.Runs)
	dashboards.Get("/:id/shares", r.handlers.DashboardShare.List)
	dashboards.Post("/:id/shares", r.handlers.DashboardShare.Create)
	dashboards.Patch("/:id/shares/:shareId", r.handlers.DashboardShare.Update)
	dashboards.Delete("/:id/shares/:shareId", r.handlers.DashboardShare.Revoke)
	dashboards.Get("/:id/shares/:shareId/visits", r.handlers.DashboardShare.Visits)

	// Visitors of a share link have no session: the token is their proof, so this group skips sign-in
	// (see OwnerSessionMiddleware) and is rate limited per address and link.
	public := api.Group("public", limiter.New(limiter.Config{
		Max:        30,
		Expiration: time.Minute,
		KeyGenerator: func(c fiber.Ctx) string {
			return c.IP() + c.Path()
		},
	}))
	public.Post("/dashboards/:token", r.handlers.DashboardShare.View)

	// The one outgoing mail account the schedules send through; an instance admin sets it.
	api.Get("/subscriptions/smtp", r.handlers.DashboardSubscription.GetSMTP)
	api.Put("/subscriptions/smtp", r.handlers.DashboardSubscription.SaveSMTP)

	// One live stream per client replaces polling jobs, and the inbox of finished jobs.
	api.Get("/events", r.handlers.Notification.Stream)
	notifications := api.Group("notifications")
	notifications.Get("/", r.handlers.Notification.List)
	notifications.Post("/read", r.handlers.Notification.MarkAllRead)
	notifications.Post("/:id/read", r.handlers.Notification.MarkRead)
	notifications.Delete("/:id", r.handlers.Notification.Delete)

	history := api.Group("histories")
	history.Get("/", r.handlers.History.Histories)
	history.Delete("/", r.handlers.History.Delete)

	api.Post("/import", r.handlers.ImportExport.Start)
	api.Post("/import/preview", r.handlers.ImportExport.Preview)
	api.Post("/export", r.handlers.ImportExport.Export)

	backup := api.Group("backups")
	backup.Post("/", r.handlers.Backup.Create)
	backup.Post("/upload", r.handlers.Backup.Upload)
	backup.Post("/restore", r.handlers.Backup.Restore)
	backup.Get("/tools", r.handlers.Backup.Tools)
	backup.Get("/tools/downloads", r.handlers.Backup.ToolDownloads)
	backup.Post("/tools/install", r.handlers.Backup.InstallTool)
	backup.Put("/tools/:name/path", r.handlers.Backup.SetToolPath)
	backup.Post("/tools/:name/path/test", r.handlers.Backup.TestToolPath)
	backup.Delete("/tools/:name/path", r.handlers.Backup.ClearToolPath)
	// Registered after the /path routes: ':driver/:version' would swallow them.
	backup.Delete("/tools/:driver/:version", r.handlers.Backup.RemoveTool)
	backup.Get("/history", r.handlers.Backup.History)
	backup.Post("/:id/verify", r.handlers.Backup.Verify)
	backup.Post("/:id/drill", r.handlers.Backup.Drill)
	backup.Get("/:id/download", r.handlers.Backup.Download)
	backup.Delete("/:id", r.handlers.Backup.Delete)

	schedules := api.Group("backup-schedules")
	schedules.Get("/", r.handlers.BackupSchedule.List)
	schedules.Post("/", r.handlers.BackupSchedule.Create)
	schedules.Patch("/:id", r.handlers.BackupSchedule.Update)
	schedules.Delete("/:id", r.handlers.BackupSchedule.Delete)
	schedules.Post("/:id/run", r.handlers.BackupSchedule.Run)

	destinations := api.Group("backup-destinations")
	destinations.Get("/", r.handlers.BackupDestination.List)
	destinations.Post("/", r.handlers.BackupDestination.Create)
	destinations.Patch("/:id", r.handlers.BackupDestination.Update)
	destinations.Delete("/:id", r.handlers.BackupDestination.Delete)
	destinations.Post("/:id/test", r.handlers.BackupDestination.Test)

	channels := api.Group("notification-channels")
	channels.Get("/", r.handlers.NotificationChannel.List)
	channels.Post("/", r.handlers.NotificationChannel.Create)
	channels.Patch("/:id", r.handlers.NotificationChannel.Update)
	channels.Delete("/:id", r.handlers.NotificationChannel.Delete)
	channels.Post("/:id/test", r.handlers.NotificationChannel.Test)

	job := api.Group("jobs")
	job.Get("/active", r.handlers.Job.Active)
	job.Post("/:id/retry", r.handlers.Job.Retry)
	job.Get("/:id", r.handlers.Job.Detail)
	job.Delete("/:id", r.handlers.Job.Cancel)
	job.Get("/:id/result", r.handlers.Job.Result)

	// The SPA catch-all is registered last so it can never shadow an API
	// route regardless of registration order.
	// A share link is a page of the SPA: serve its shell for any token.
	r.app.Get("/share/*", func(c fiber.Ctx) error { return c.SendFile("out/index.html") })
	r.app.Get("/*", static.New("out"))
}
