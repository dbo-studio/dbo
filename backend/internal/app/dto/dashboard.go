package dto

import (
	"errors"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/invopop/validation"
	"strings"
)

type CollectionRequest struct {
	Members      []string          `json:"members"`
	ConnectionID uint              `json:"connectionId"`
	ID           uint              `json:"id"`
	ParentID     uint              `json:"parentId"`
	Name         string            `json:"name"`
	Action       string            `json:"action"`
	Grants       map[string]string `json:"grants"`
}

type (
	DashboardFiltersRequest struct {
		Filters []model.DashboardFilter `json:"filters"`
	}
	DashboardLayoutRequest struct {
		Tabs  []model.DashboardTab `json:"tabs"`
		Cards []DashboardPlacement `json:"cards"`
	}
	DashboardPlacement struct {
		TabID string `json:"tabId,omitempty"`
		ID    uint   `json:"id"`
		X     int    `json:"x"`
		Y     int    `json:"y"`
		W     int    `json:"w"`
		H     int    `json:"h"`
	}

	DashboardListRequest struct {
		ConnectionID int32 `query:"connectionId"`
	}

	DashboardCreateRequest struct {
		ConnectionID int32  `json:"connectionId"`
		Name         string `json:"name"`
	}

	DashboardRenameRequest struct {
		Name string `json:"name"`
	}

	DashboardPinRequest struct {
		TabID         string `json:"tabId,omitempty"`
		Kind          string `json:"kind,omitempty"`
		Content       string `json:"content,omitempty"`
		DuplicateFrom uint   `json:"duplicateFrom,omitempty"`
		QuestionID    uint   `json:"questionId"`
	}

	// DashboardCardOrderRequest lists every card of the board, in the new order.
	DashboardCardOrderRequest struct {
		CardIDs []uint `json:"cardIds"`
	}

	DashboardCardUpdateRequest struct {
		ClickAction *model.CardClickAction `json:"clickAction,omitempty"`
		Content     *string                `json:"content,omitempty"`
		Width       int                    `json:"width"`
	}

	DashboardCardResponse struct {
		ClickAction *model.CardClickAction `json:"clickAction,omitempty"`
		TabID       string                 `json:"tabId,omitempty"`
		Kind        string                 `json:"kind,omitempty"`
		Content     string                 `json:"content,omitempty"`
		X           int                    `json:"x"`
		Y           int                    `json:"y"`
		W           int                    `json:"w"`
		H           int                    `json:"h"`

		ID       uint              `json:"id"`
		Position int               `json:"position"`
		Width    int               `json:"width"`
		Question *QuestionResponse `json:"question,omitempty"`
	}

	DashboardResponse struct {
		CollectionID uint                    `json:"collectionId"`
		ReadOnly     bool                    `json:"readOnly"`
		Shared       bool                    `json:"shared"`
		Tabs         []model.DashboardTab    `json:"tabs"`
		Filters      []model.DashboardFilter `json:"filters"`
		ID           uint                    `json:"id"`
		ConnectionID uint                    `json:"connectionId"`
		Name         string                  `json:"name"`
		Cards        []DashboardCardResponse `json:"cards"`
	}
)

func (req DashboardListRequest) Validate() error {
	return validation.ValidateStruct(&req, validation.Field(&req.ConnectionID, validation.Required, validation.Min(1)))
}

func (req DashboardCreateRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Min(0)),
		validation.Field(&req.Name, validation.Required, validation.Length(1, 255)),
	)
}

func (req DashboardPinRequest) Validate() error {
	if req.Kind != "" || req.Content != "" {
		if (req.Kind != "heading" && req.Kind != "markdown") || req.QuestionID != 0 || req.DuplicateFrom != 0 {
			return errors.New("invalid text card")
		}

		return validateContent(req.Content)
	}

	return validation.ValidateStruct(&req, validation.Field(&req.QuestionID, validation.Required))
}

func validateContent(content string) error {
	if strings.TrimSpace(content) == "" || len(content) > 20000 || strings.ContainsRune(content, 0) {
		return errors.New("empty or invalid card content")
	}

	return nil
}

func (req DashboardCardUpdateRequest) Validate() error {
	if req.ClickAction != nil {
		if req.Width != 0 || req.Content != nil {
			return errors.New("only one card update is allowed")
		}

		return nil
	}

	if req.Content != nil {
		return validateContent(*req.Content)
	}

	return validation.ValidateStruct(&req, validation.Field(&req.Width, validation.Required, validation.In(1, 2)))
}

func (req DashboardCardOrderRequest) Validate() error {
	return validation.ValidateStruct(&req, validation.Field(&req.CardIDs, validation.Required, validation.Length(1, 500)))
}

func (req DashboardRenameRequest) Validate() error {
	return validation.ValidateStruct(&req, validation.Field(&req.Name, validation.Required, validation.Length(1, 255)))
}
