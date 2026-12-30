package serviceQuery

import (
	"context"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
)

// checkTimeout bounds a check: its answer is worth nothing once the user has typed on.
const checkTimeout = 3 * time.Second

func (i IQueryServiceImpl) Check(ctx context.Context, req *dto.RawQueryRequest) (*dto.CheckQueryResponse, error) {
	conn, err := i.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	// Nothing is written, so the statement counts as a read. A mode that asks before every query refuses the check.
	if err := serviceSafemode.Enforce(serviceSafemode.FromConnection(conn), sqlguard.ClassRead, false); err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, checkTimeout)
	defer cancel()

	repo, err := database.NewDatabaseRepository(ctx, conn, i.cm)
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	result, err := repo.RunRawQuery(ctx, &dto.RawQueryRequest{
		ConnectionID: req.ConnectionID,
		Query:        req.Query,
		Database:     req.Database,
		Schema:       req.Schema,
		CheckOnly:    true,
	})
	if err != nil {
		return nil, err
	}

	// Without a place the error is about the session, not about the text.
	if result.ErrorAt == nil {
		return &dto.CheckQueryResponse{}, nil
	}

	return &dto.CheckQueryResponse{Error: result.Error, ErrorAt: result.ErrorAt}, nil
}
