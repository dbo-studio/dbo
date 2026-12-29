package serviceDashboard

import (
	"context"
	"errors"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"gorm.io/gorm"
	"sort"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/samber/lo"
)

var (
	errDashboardNotFound = errors.New("board not found")
	errCardNotFound      = errors.New("card not found")
	errQuestionNotFound  = errors.New("report not found")
	errCardOrder         = errors.New("the order must list each card of the board once")
)

type IDashboardService interface {
	Collections(ctx context.Context, id uint) ([]model.ReportCollection, error)
	CollectionTeams(ctx context.Context, connectionID uint) ([]model.CollectionTeam, error)
	Organize(ctx context.Context, req dto.CollectionRequest) error
	Index(ctx context.Context, req *dto.DashboardListRequest) ([]dto.DashboardResponse, error)
	Create(ctx context.Context, req *dto.DashboardCreateRequest) (*dto.DashboardResponse, error)
	Rename(ctx context.Context, id uint, req *dto.DashboardRenameRequest) (*dto.DashboardResponse, error)
	// Duplicate copies a board and its card layout; the cards keep pointing at the same reports.
	Duplicate(ctx context.Context, id uint) (*dto.DashboardResponse, error)
	Delete(ctx context.Context, id uint) error
	ReorderCards(ctx context.Context, id uint, req *dto.DashboardCardOrderRequest) (*dto.DashboardResponse, error)
	UpdateLayout(ctx context.Context, id uint, req *dto.DashboardLayoutRequest) (*dto.DashboardResponse, error)
	UpdateFilters(ctx context.Context, id uint, req *dto.DashboardFiltersRequest) (*dto.DashboardResponse, error)
	Pin(ctx context.Context, id uint, req *dto.DashboardPinRequest) (*dto.DashboardResponse, error)
	// PinByName pins a report to the board of that name on the report's connection, creating the board when needed.
	PinByName(ctx context.Context, name string, questionID uint) (*dto.DashboardResponse, error)
	UpdateCard(ctx context.Context, id, cardID uint, req *dto.DashboardCardUpdateRequest) (*dto.DashboardResponse, error)
	Unpin(ctx context.Context, id, cardID uint) (*dto.DashboardResponse, error)
}

var _ IDashboardService = (*IDashboardServiceImpl)(nil)

type IDashboardServiceImpl struct {
	dashboardRepo  repository.IDashboardRepo
	questionRepo   repository.IQuestionRepo
	connectionRepo repository.IConnectionRepo
}

func NewDashboardService(
	dashboardRepo repository.IDashboardRepo,
	questionRepo repository.IQuestionRepo,
	connectionRepo repository.IConnectionRepo,
) IDashboardService {
	return &IDashboardServiceImpl{dashboardRepo: dashboardRepo, questionRepo: questionRepo, connectionRepo: connectionRepo}
}

func (s IDashboardServiceImpl) requireConnection(ctx context.Context, connectionID uint) error {
	if connectionID == 0 {
		return nil
	}

	if _, err := s.connectionRepo.Find(ctx, int32(connectionID)); err != nil {
		return apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	return nil
}

func (s IDashboardServiceImpl) find(ctx context.Context, id uint) (*model.Dashboard, error) {
	dashboard, err := s.dashboardRepo.Visible(ctx, id)
	if err != nil {
		return nil, apperror.NotFound(errDashboardNotFound)
	}

	if err := s.requireConnection(ctx, dashboard.ConnectionID); err != nil {
		return nil, apperror.NotFound(errDashboardNotFound)
	}

	if dashboard.ReadOnly {
		return nil, apperror.Forbidden(errDashboardNotFound)
	}

	return dashboard, nil
}

func (s IDashboardServiceImpl) reload(ctx context.Context, id uint) (*dto.DashboardResponse, error) {
	dashboard, err := s.dashboardRepo.Visible(ctx, id)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	response := toResponse(dashboard)

	return &response, nil
}

func (s IDashboardServiceImpl) Index(ctx context.Context, req *dto.DashboardListRequest) ([]dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	if err := s.requireConnection(ctx, uint(req.ConnectionID)); err != nil {
		return nil, err
	}

	dashboards, err := s.dashboardRepo.List(ctx, uint(req.ConnectionID))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return lo.Map(dashboards, func(dashboard model.Dashboard, _ int) dto.DashboardResponse { return toResponse(&dashboard) }), nil
}

func (s IDashboardServiceImpl) Create(ctx context.Context, req *dto.DashboardCreateRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	if err := s.requireConnection(ctx, uint(req.ConnectionID)); err != nil {
		return nil, err
	}

	dashboard := &model.Dashboard{ConnectionID: uint(req.ConnectionID), Name: req.Name}
	if err := s.dashboardRepo.Create(ctx, dashboard); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	response := toResponse(dashboard)

	return &response, nil
}

func (s IDashboardServiceImpl) Rename(ctx context.Context, id uint, req *dto.DashboardRenameRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	dashboard.Name = req.Name
	if err := s.dashboardRepo.Rename(ctx, dashboard); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, id)
}

func (s IDashboardServiceImpl) Duplicate(ctx context.Context, id uint) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	source, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	copied := &model.Dashboard{Tabs: source.Tabs, ConnectionID: source.ConnectionID, Name: source.Name + " (copy)"}
	if err := s.dashboardRepo.Create(ctx, copied); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	ids := map[uint]uint{}

	for _, card := range source.Cards {
		next := &model.DashboardCard{TabID: card.TabID, DashboardID: copied.ID, QuestionID: card.QuestionID, Kind: card.Kind, Content: card.Content, X: card.X, Y: card.Y, W: card.W, H: card.H, Position: card.Position, Width: card.Width}
		if err := s.dashboardRepo.AddCard(ctx, next); err != nil {
			return nil, apperror.InternalServerError(err)
		}

		ids[card.ID] = next.ID
	}

	for i := range source.Cards {
		card := &source.Cards[i]
		if card.ClickAction == nil {
			continue
		}

		action := *card.ClickAction
		action.CardID = ids[action.CardID]

		copiedCard := model.DashboardCard{ID: ids[card.ID], ClickAction: &action}
		if err := s.dashboardRepo.SaveCardConfig(ctx, &copiedCard); err != nil {
			return nil, apperror.InternalServerError(err)
		}
	}

	if source.Filters != nil {
		copied.Filters = currentFilters(source)

		for _, filter := range copied.Filters {
			for i, target := range filter.Targets {
				filter.Targets[i].CardID = ids[target.CardID]
			}
		}

		if err := s.dashboardRepo.SaveFilters(ctx, copied); err != nil {
			return nil, apperror.InternalServerError(err)
		}
	}

	return s.reload(ctx, copied.ID)
}

func (s IDashboardServiceImpl) Delete(ctx context.Context, id uint) error {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return err
	}

	if err := s.dashboardRepo.Delete(ctx, dashboard); err != nil {
		return apperror.InternalServerError(err)
	}

	return nil
}

func (s IDashboardServiceImpl) Pin(ctx context.Context, id uint, req *dto.DashboardPinRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	// Cards come ordered by position; after a removal positions have gaps, so append after the last one.
	position := 0
	if len(dashboard.Cards) > 0 {
		position = dashboard.Cards[len(dashboard.Cards)-1].Position + 1
	}

	if req.TabID == "" {
		req.TabID = dashboardTabs(dashboard)[0].ID
	}

	if !lo.ContainsBy(dashboardTabs(dashboard), func(tab model.DashboardTab) bool { return tab.ID == req.TabID }) {
		return nil, apperror.BadRequest(errInvalidTabs)
	}

	bottom := 0

	for _, existing := range dashboard.Cards {
		if existing.TabID != req.TabID {
			continue
		}

		bottom = max(bottom, existing.Y+existing.H)
	}

	card := &model.DashboardCard{TabID: req.TabID, Y: bottom, W: 6, H: 4, DashboardID: dashboard.ID, QuestionID: req.QuestionID, Kind: req.Kind, Content: req.Content, Position: position, Width: 1}
	if req.Kind != "" {
		card.W, card.Width, card.H = 12, 2, 3
		if req.Kind == "heading" {
			card.H = 2
		}
	} else {
		if err := helper.RequirePermission(ctx, permission.BoardsReports); err != nil {
			return nil, err
		}

		question, err := s.questionRepo.Find(ctx, req.QuestionID)
		if err != nil || question.OwnerID != dashboard.OwnerID || s.requireConnection(ctx, question.ConnectionID) != nil {
			return nil, apperror.NotFound(errQuestionNotFound)
		}

		// Ordinary pins remain idempotent. Explicit copies share the saved report.
		if req.DuplicateFrom == 0 && lo.ContainsBy(dashboard.Cards, func(card model.DashboardCard) bool { return card.QuestionID == question.ID }) {
			return s.reload(ctx, dashboard.ID)
		}

		if req.DuplicateFrom != 0 {
			source, found := lo.Find(dashboard.Cards, func(item model.DashboardCard) bool {
				return item.ID == req.DuplicateFrom && item.QuestionID == question.ID
			})
			if !found {
				return nil, apperror.NotFound(errCardNotFound)
			}

			card.ClickAction = source.ClickAction
			card.X, card.W, card.H, card.Width = source.X, source.W, source.H, source.Width
		}
	}

	if err := s.dashboardRepo.AddCard(ctx, card); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, dashboard.ID)
}

func (s IDashboardServiceImpl) PinByName(ctx context.Context, name string, questionID uint) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	question, err := s.questionRepo.Find(ctx, questionID)
	if err != nil {
		return nil, apperror.NotFound(errQuestionNotFound)
	}

	dashboard, err := s.dashboardRepo.FindByName(ctx, question.ConnectionID, name)
	if err != nil {
		created, createErr := s.Create(ctx, &dto.DashboardCreateRequest{ConnectionID: int32(question.ConnectionID), Name: name})
		if createErr != nil {
			return nil, createErr
		}

		return s.Pin(ctx, created.ID, &dto.DashboardPinRequest{QuestionID: questionID})
	}

	return s.Pin(ctx, dashboard.ID, &dto.DashboardPinRequest{QuestionID: questionID})
}

func (s IDashboardServiceImpl) card(ctx context.Context, id, cardID uint) (*model.DashboardCard, error) {
	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	card, found := lo.Find(dashboard.Cards, func(card model.DashboardCard) bool { return card.ID == cardID })
	if !found {
		return nil, apperror.NotFound(errCardNotFound)
	}

	return &card, nil
}

func (s IDashboardServiceImpl) UpdateCard(ctx context.Context, id, cardID uint, req *dto.DashboardCardUpdateRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	for i := range dashboard.Cards {
		if dashboard.Cards[i].ID == cardID {
			if req.ClickAction != nil {
				card := &dashboard.Cards[i]
				if err := setCardAction(dashboard, card, req.ClickAction); err != nil {
					return nil, apperror.BadRequest(err)
				}

				if err := s.dashboardRepo.SaveCardConfig(ctx, card); err != nil {
					return nil, apperror.InternalServerError(err)
				}

				return s.reload(ctx, id)
			}

			if req.Content != nil {
				card := &dashboard.Cards[i]
				if card.Kind == "" {
					return nil, apperror.BadRequest(errors.New("report cards have no text"))
				}

				card.Content = *req.Content
				if err := s.dashboardRepo.SaveCardConfig(ctx, card); err != nil {
					return nil, apperror.InternalServerError(err)
				}

				return s.reload(ctx, id)
			}

			dashboard.Cards[i].Width = req.Width

			return s.saveLegacyOrder(ctx, dashboard)
		}
	}

	return nil, apperror.NotFound(errCardNotFound)
}

// Older clients describe rows by order and half/full width. Repack on legacy edits only.
func (s IDashboardServiceImpl) saveLegacyOrder(ctx context.Context, dashboard *model.Dashboard) (*dto.DashboardResponse, error) {
	x, y, bottom := 0, 0, 0

	for i := range dashboard.Cards {
		card := &dashboard.Cards[i]
		card.Position = i
		card.W = card.Width * 6

		if x+card.W > 12 {
			x, y = 0, bottom
		}

		card.X, card.Y = x, y
		x += card.W
		bottom = max(bottom, y+card.H)
	}

	if err := s.dashboardRepo.SaveLayout(ctx, dashboard.ID, dashboard.Cards, nil); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, dashboard.ID)
}

var errInvalidTabs = errors.New("invalid dashboard tabs or card assignment")

func dashboardTabs(dashboard *model.Dashboard) []model.DashboardTab {
	if len(dashboard.Tabs) > 0 {
		return dashboard.Tabs
	}

	return []model.DashboardTab{{ID: "main", Name: "Main"}}
}

func tabOrder(tabs []model.DashboardTab) (map[string]int, error) {
	if len(tabs) == 0 || len(tabs) > 100 {
		return nil, errInvalidTabs
	}

	order := make(map[string]int, len(tabs))
	for i, tab := range tabs {
		if _, exists := order[tab.ID]; exists || strings.TrimSpace(tab.ID) == "" || len(tab.ID) > 80 || strings.TrimSpace(tab.Name) == "" || len(tab.Name) > 255 {
			return nil, errInvalidTabs
		}

		order[tab.ID] = i
	}

	return order, nil
}

func (s IDashboardServiceImpl) UpdateLayout(ctx context.Context, id uint, req *dto.DashboardLayoutRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	remaining := lo.KeyBy(dashboard.Cards, func(card model.DashboardCard) uint { return card.ID })
	if len(remaining) != len(req.Cards) {
		return nil, apperror.BadRequest(errCardOrder)
	}

	tabs := req.Tabs
	if tabs == nil {
		tabs = dashboardTabs(dashboard)
	}

	order, err := tabOrder(tabs)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	for i := range req.Cards {
		item := &req.Cards[i]
		if item.TabID == "" {
			item.TabID = remaining[item.ID].TabID
		}

		if _, ok := order[item.TabID]; !ok {
			return nil, apperror.BadRequest(errInvalidTabs)
		}
	}

	sort.SliceStable(req.Cards, func(i, j int) bool {
		a, b := req.Cards[i], req.Cards[j]
		if a.TabID != b.TabID {
			return order[a.TabID] < order[b.TabID]
		}

		if a.Y != b.Y {
			return a.Y < b.Y
		}

		return a.X < b.X
	})

	for i, place := range req.Cards {
		card, ok := remaining[place.ID]
		if !ok {
			return nil, apperror.BadRequest(errCardOrder)
		}

		delete(remaining, place.ID)

		if place.W < 1 || place.W > 12 || place.H < 2 || place.H > 24 || place.X < 0 || place.X > 12-place.W || place.Y < 0 || place.Y > int(^uint(0)>>1)-place.H {
			return nil, apperror.BadRequest(errors.New("invalid card bounds"))
		}

		card.TabID = place.TabID
		card.X, card.Y, card.W, card.H = place.X, place.Y, place.W, place.H
		card.Position = i

		card.Width = 1
		if card.W > 6 {
			card.Width = 2
		}

		dashboard.Cards[i] = card
	}

	if err := s.dashboardRepo.SaveLayout(ctx, id, dashboard.Cards, req.Tabs); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.BadRequest(errCardOrder)
		}

		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, id)
}

func (s IDashboardServiceImpl) ReorderCards(ctx context.Context, id uint, req *dto.DashboardCardOrderRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	dashboard, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	// The list must be exactly this board's cards, so a stale client cannot drop or duplicate one.
	cards := lo.KeyBy(dashboard.Cards, func(card model.DashboardCard) uint { return card.ID })
	if len(req.CardIDs) != len(cards) || len(lo.Uniq(req.CardIDs)) != len(cards) {
		return nil, apperror.BadRequest(errCardOrder)
	}

	for position, cardID := range req.CardIDs {
		card, found := cards[cardID]
		if !found {
			return nil, apperror.BadRequest(errCardOrder)
		}

		dashboard.Cards[position] = card
	}

	return s.saveLegacyOrder(ctx, dashboard)
}

func (s IDashboardServiceImpl) Unpin(ctx context.Context, id, cardID uint) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	card, err := s.card(ctx, id, cardID)
	if err != nil {
		return nil, err
	}

	if err := s.dashboardRepo.DeleteCard(ctx, card); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, id)
}

func toResponse(dashboard *model.Dashboard) dto.DashboardResponse {
	return dto.DashboardResponse{
		ID:           dashboard.ID,
		CollectionID: dashboard.CollectionID, ReadOnly: dashboard.ReadOnly, Shared: dashboard.Shared, ConnectionID: dashboard.ConnectionID,
		Tabs:    dashboardTabs(dashboard),
		Name:    dashboard.Name,
		Filters: currentFilters(dashboard),
		Cards: lo.Map(dashboard.Cards, func(card model.DashboardCard, _ int) dto.DashboardCardResponse {
			item := dto.DashboardCardResponse{ClickAction: card.ClickAction,
				ID: card.ID,
				X:  card.X, Y: card.Y, W: card.W, H: card.H, Position: card.Position,
				Width: card.Width,
				TabID: card.TabID, Kind: card.Kind, Content: card.Content,
			}
			if card.QuestionID != 0 {
				question := serviceQuestion.ToResponse(&card.Question)
				item.Question = &question
			}

			return item
		}),
	}
}
