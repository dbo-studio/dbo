package serviceDashboard

import (
	"errors"
	"strings"

	"github.com/dbo-studio/dbo/internal/model"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
)

var errInvalidAction = errors.New("choose a report column and an available filter or detail parameter")

func setCardAction(board *model.Dashboard, card *model.DashboardCard, action *model.CardClickAction) error {
	if card.QuestionID == 0 {
		return errInvalidAction
	}

	if action.Kind == "none" {
		card.ClickAction = nil
		return nil
	}

	if strings.TrimSpace(action.Column) == "" || len(action.Column) > 255 || strings.ContainsRune(action.Column, 0) || !filterName.MatchString(action.Param) {
		return errInvalidAction
	}

	if !validActionTarget(board, card, action) {
		return errInvalidAction
	}

	card.ClickAction = action

	return nil
}

func validActionTarget(board *model.Dashboard, card *model.DashboardCard, action *model.CardClickAction) bool {
	switch action.Kind {
	case "detail":
		for i := range board.Cards {
			other := &board.Cards[i]
			if other.ID != action.CardID || other.QuestionID == 0 {
				continue
			}

			for _, decl := range serviceQuestion.Declared(other.Question.SQL) {
				if decl.Name == action.Param {
					return true
				}
			}
		}
	case "filter":
		if action.CardID != 0 {
			return false
		}

		if board.Filters != nil {
			for _, filter := range currentFilters(board) {
				if filter.Name == action.Param && (filter.TabID == "" || filter.TabID == card.TabID) {
					return true
				}
			}

			return false
		}

		for target := range declarations(board) {
			if target.Param == action.Param {
				return true
			}
		}
	}

	return false
}
