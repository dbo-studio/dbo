package serviceDashboard

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
)

var filterName = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,99}$`)

var errBoardPublished = errors.New("this board is published; only its owner can change its filters")

func (s IDashboardServiceImpl) UpdateFilters(ctx context.Context, id uint, req *dto.DashboardFiltersRequest) (*dto.DashboardResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BoardsDashboards); err != nil {
		return nil, err
	}

	board, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}

	// Links and schedules send the board out with its owner's access and these default values.
	if board.Shared {
		published, err := s.dashboardRepo.Published(ctx, id)
		if err != nil {
			return nil, apperror.InternalServerError(err)
		}

		if published {
			return nil, apperror.Forbidden(errBoardPublished)
		}
	}

	if err := validateFilters(board, req.Filters); err != nil {
		return nil, apperror.BadRequest(err)
	}

	board.Filters = req.Filters
	if err := s.dashboardRepo.SaveFilters(ctx, board); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return s.reload(ctx, id)
}

func declarations(board *model.Dashboard) map[model.FilterTarget]string {
	targets := map[model.FilterTarget]string{}

	for i := range board.Cards {
		card := &board.Cards[i]

		for _, decl := range serviceQuestion.Declared(card.Question.SQL) {
			kind := decl.Type
			if kind == "" {
				kind = "text"
			}

			targets[model.FilterTarget{CardID: card.ID, Param: decl.Name}] = kind
		}
	}

	return targets
}

func targetInScope(board *model.Dashboard, filter model.DashboardFilter, target model.FilterTarget) bool {
	if filter.TabID == "" {
		return true
	}

	for i := range board.Cards {
		card := &board.Cards[i]
		if card.ID == target.CardID {
			return card.TabID == filter.TabID
		}
	}

	return false
}

func validateFilters(board *model.Dashboard, filters []model.DashboardFilter) error {
	if len(filters) > maxViewerParams {
		return errors.New("too many dashboard filters")
	}

	remaining := declarations(board)
	seen := map[string]bool{}

	for _, filter := range filters {
		switch filter.Type {
		case "text", "field", "number", "range", "date", "boolean":
		default:
			return errors.New("unsupported dashboard filter type")
		}

		if filter.Default != "" && filter.Type != "field" {
			if _, _, err := serviceQuestion.RenderParams("{{value:"+filter.Type+"}}", map[string]string{"value": filter.Default}, ""); err != nil {
				return err
			}
		}

		if !filterName.MatchString(filter.Name) || seen[filter.Name] || len(filter.Default) > maxViewerParamLength || strings.ContainsRune(filter.Default, 0) || len(filter.Targets) == 0 {
			return errors.New("invalid or repeated dashboard filter")
		}

		seen[filter.Name] = true

		for _, target := range filter.Targets {
			kind, ok := remaining[target]
			if !ok || !targetInScope(board, filter, target) || (kind != filter.Type && kind != "text") {
				return errors.New("unknown, incompatible or repeated filter target")
			}

			delete(remaining, target)
		}
	}

	return nil
}

// A report can be edited independently of its board. Discard mappings that no longer exist.
func currentFilters(board *model.Dashboard) []model.DashboardFilter {
	if board.Filters == nil {
		return nil
	}

	available := declarations(board)

	out := make([]model.DashboardFilter, 0, len(board.Filters))
	for _, filter := range board.Filters {
		targets := make([]model.FilterTarget, 0, len(filter.Targets))
		for _, target := range filter.Targets {
			if kind, ok := available[target]; ok && targetInScope(board, filter, target) && (kind == filter.Type || kind == "text") {
				targets = append(targets, target)
			}
		}

		if len(targets) > 0 {
			filter.Targets = targets
			out = append(out, filter)
		}
	}

	return out
}

func mappedParams(filters []model.DashboardFilter, cardID uint, values map[string]string) map[string]string {
	if filters == nil {
		return values
	}

	out := map[string]string{}

	for _, filter := range filters {
		value, ok := values[filter.Name]
		if !ok {
			value = filter.Default
		}

		for _, target := range filter.Targets {
			if target.CardID == cardID && (value != "" || filter.Required || filter.Type == "field") {
				out[target.Param] = value
			}
		}
	}

	return out
}
