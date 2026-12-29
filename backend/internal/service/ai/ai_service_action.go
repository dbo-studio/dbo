package serviceAi

import (
	"context"
	"fmt"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

// ReviewAction approves or rejects a restore or copy the agent proposed. An
// approval runs it through the backup service, which checks the typed name,
// the user's rights and Safe Mode as for a restore the user starts.
func (s *AiServiceImpl) ReviewAction(ctx context.Context, chatID uint, actionID string, req *dto.AiActionReviewRequest) (*dto.AiAction, error) {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return nil, err
	}

	chat, err := s.aiChatRepo.Find(ctx, chatID, &dto.PaginationRequest{Page: lo.ToPtr(1), Count: lo.ToPtr(1)})
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrAiChatNotFound)
	}

	if _, err := s.connectionRepo.Find(ctx, int32(chat.ConnectionID)); err != nil {
		return nil, apperror.NotFound(apperror.ErrAiChatNotFound)
	}

	messages, err := s.aiChatRepo.MessagesOfType(ctx, chatID, model.AiChatMessageTypeAction)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	var (
		msg    *model.AiChatMessage
		action dto.AiAction
	)

	for i := range messages {
		var candidate dto.AiAction
		if json.Unmarshal([]byte(messages[i].Content), &candidate) == nil && candidate.ID == actionID {
			msg, action = &messages[i], candidate
			break
		}
	}

	if msg == nil {
		return nil, apperror.NotFound(apperror.ErrAiActionNotFound)
	}

	if action.Status != dto.AiActionPending || (action.Kind != dto.AiActionRestore && action.Kind != dto.AiActionCopy) {
		return nil, apperror.BadRequest(apperror.ErrAiActionNotPending)
	}

	// Claim the action first, so a second click cannot queue it twice.
	action.Status = lo.Ternary(req.Approve, dto.AiActionQueued, dto.AiActionRejected)
	claimed, _ := json.Marshal(action)

	swapped, err := s.aiChatRepo.SwapMessageContent(ctx, msg.ID, msg.Content, string(claimed))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if !swapped {
		return nil, apperror.BadRequest(apperror.ErrAiActionNotPending)
	}

	if !req.Approve {
		return &action, nil
	}

	if err := s.runApprovedAction(ctx, &action, req); err != nil {
		// Nothing was queued, so the action waits for the user again.
		if _, revertErr := s.aiChatRepo.SwapMessageContent(context.WithoutCancel(ctx), msg.ID, string(claimed), msg.Content); revertErr != nil {
			s.logger.Error(fmt.Sprintf("Failed to reopen action %s: %v", actionID, revertErr))
		}

		return nil, err
	}

	queued, _ := json.Marshal(action)
	if _, err := s.aiChatRepo.SwapMessageContent(ctx, msg.ID, string(claimed), string(queued)); err != nil {
		s.logger.Error(fmt.Sprintf("Failed to save the jobs of action %s: %v", actionID, err))
	}

	return &action, nil
}

func (s *AiServiceImpl) runApprovedAction(ctx context.Context, action *dto.AiAction, req *dto.AiActionReviewRequest) error {
	switch action.Kind {
	case dto.AiActionRestore:
		restore := *action.Restore
		restore.ConfirmName = req.ConfirmName
		restore.Passphrase = req.Passphrase

		if err := restore.Validate(); err != nil {
			return apperror.Validation(err)
		}

		resp, err := s.backupService.Restore(ctx, &restore)
		if err != nil {
			return err
		}

		action.JobID = resp.JobID
	case dto.AiActionCopy:
		copyReq := *action.Copy
		copyReq.ConfirmName = req.ConfirmName

		if err := copyReq.Validate(); err != nil {
			return apperror.Validation(err)
		}

		resp, err := s.backupService.Copy(ctx, &copyReq)
		if err != nil {
			return err
		}

		action.JobID, action.BackupJobID = resp.JobID, resp.BackupJobID
	}

	return nil
}
