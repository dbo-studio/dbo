package serviceDashboard

import (
	"context"
	"errors"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"strings"
)

var errCollection = errors.New("invalid collection, destination or access")

func (s IDashboardServiceImpl) Collections(ctx context.Context, id uint) ([]model.ReportCollection, error) {
	if !helper.HasPermission(ctx, permission.BoardsReports) && !helper.HasPermission(ctx, permission.BoardsDashboards) {
		return nil, apperror.Forbidden(errCollection)
	}

	if err := s.requireConnection(ctx, id); err != nil {
		return nil, err
	}

	return s.dashboardRepo.Collections(ctx, id)
}

func (s IDashboardServiceImpl) Organize(ctx context.Context, req dto.CollectionRequest) error {
	conn, err := s.connectionRepo.Find(ctx, int32(req.ConnectionID))

	actor := helper.CtxOwnerID(ctx)
	if err != nil || conn.OwnerID != actor {
		return apperror.Forbidden(errCollection)
	}

	reports := helper.HasPermission(ctx, permission.BoardsReports)
	boards := helper.HasPermission(ctx, permission.BoardsDashboards)

	switch req.Action {
	case "report":
		if !reports {
			return apperror.Forbidden(errCollection)
		}
	case "dashboard":
		if !boards {
			return apperror.Forbidden(errCollection)
		}
	case "saveTeam", "deleteTeam":
		if !reports && !boards {
			return apperror.Forbidden(errCollection)
		}

		team := model.CollectionTeam{ID: req.ID, OwnerID: actor, ConnectionID: req.ConnectionID, Name: strings.TrimSpace(req.Name)}

		remove := req.Action == "deleteTeam"
		if (remove && team.ID == 0) || (!remove && (team.Name == "" || len(team.Name) > 150)) {
			return apperror.BadRequest(errCollection)
		}

		for _, member := range req.Members {
			team.Members = append(team.Members, model.CollectionTeamMember{ConnectionID: team.ConnectionID, UserID: member})
		}

		if err := s.dashboardRepo.SaveCollectionTeam(ctx, team, remove); err != nil {
			return apperror.BadRequest(errCollection)
		}

		return nil
	case "save", "delete":
		if !reports && !boards {
			return apperror.Forbidden(errCollection)
		}

		if req.Action == "save" && (strings.TrimSpace(req.Name) == "" || len(req.Name) > 150) {
			return apperror.BadRequest(errCollection)
		}

		for member, role := range req.Grants {
			if member == "" || (role != "read" && role != "edit" && role != "none") {
				return apperror.BadRequest(errCollection)
			}
		}
	default:
		return apperror.BadRequest(errCollection)
	}

	folder := model.ReportCollection{ConnectionID: req.ConnectionID, OwnerID: actor, ParentID: req.ParentID}
	if req.Action == "save" || req.Action == "delete" {
		folder.ID = req.ID
		folder.Name = strings.TrimSpace(req.Name)

		folder.Grants = req.Grants
		if folder.Grants == nil {
			folder.Grants = map[string]string{}
		}
	}

	if err := s.dashboardRepo.Organize(ctx, folder, req.Action, req.ID); err != nil {
		return apperror.BadRequest(errCollection)
	}

	return nil
}

func (s IDashboardServiceImpl) CollectionTeams(ctx context.Context, connectionID uint) ([]model.CollectionTeam, error) {
	conn, err := s.connectionRepo.Find(ctx, int32(connectionID))
	if err != nil || conn.OwnerID != helper.CtxOwnerID(ctx) || (!helper.HasPermission(ctx, permission.BoardsReports) && !helper.HasPermission(ctx, permission.BoardsDashboards)) {
		return nil, apperror.Forbidden(errCollection)
	}

	return s.dashboardRepo.CollectionTeams(ctx, connectionID)
}
