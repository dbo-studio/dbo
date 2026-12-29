package repository

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/db/scope"
	"github.com/dbo-studio/dbo/pkg/helper"
	"gorm.io/gorm"
)

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

type AiChatRepoImpl struct{ db *gorm.DB }

func NewAiChatRepo(db *gorm.DB) IAiChatRepo {
	return &AiChatRepoImpl{
		db: db,
	}
}

func (r AiChatRepoImpl) List(ctx context.Context, req *dto.AiChatListRequest) ([]model.AiChat, error) {
	var chats []model.AiChat

	query := r.db.WithContext(ctx).Scopes(scope.Paginate(&req.PaginationRequest)).
		Where("connection_id = ? AND owner_id = ?", req.ConnectionID, helper.CtxOwnerID(ctx))

	if term := strings.TrimSpace(req.Search); term != "" {
		like := "%" + likeEscaper.Replace(term) + "%"
		query = query.Where(
			"(title LIKE ? ESCAPE '\\' OR id IN (SELECT chat_id FROM ai_chat_messages WHERE role IN (?, ?) AND content LIKE ? ESCAPE '\\'))",
			like, model.AiChatMessageRoleUser, model.AiChatMessageRoleAssistant, like,
		)
	}

	result := query.Order("pinned desc, updated_at desc").Find(&chats)

	if result.Error != nil {
		return nil, result.Error
	}

	return chats, nil
}

func (r AiChatRepoImpl) Find(ctx context.Context, id uint, pagination *dto.PaginationRequest) (*model.AiChat, error) {
	var chat model.AiChat

	err := r.db.WithContext(ctx).
		Where("id = ? AND owner_id = ?", id, helper.CtxOwnerID(ctx)).
		First(&chat).Error
	if err != nil {
		return nil, err
	}

	var messages []model.AiChatMessage

	db := r.db.WithContext(ctx)
	if pagination != nil {
		db = db.Scopes(scope.Paginate(pagination))
	}

	err = db.Where("chat_id = ?", id).
		Order("created_at desc").
		Order("id desc").
		Find(&messages).Error
	if err != nil {
		return nil, err
	}

	slices.Reverse(messages)
	chat.Messages = messages

	return &chat, nil
}

func (r AiChatRepoImpl) Create(ctx context.Context, dto *dto.AiChatCreateRequest) (*model.AiChat, error) {
	title := dto.Title
	if runes := []rune(title); len(runes) > 20 {
		title = string(runes[:20])
	}

	err := r.db.WithContext(ctx).
		Where("id IN (SELECT ai_chats.id FROM ai_chats LEFT JOIN ai_chat_messages ON ai_chats.id = ai_chat_messages.chat_id GROUP BY ai_chats.id HAVING COUNT(ai_chat_messages.id) = 0)").
		Where("created_at < ?", time.Now().Add(-time.Hour*24)).
		Where("owner_id = ?", helper.CtxOwnerID(ctx)).
		Delete(&model.AiChat{}).Error
	if err != nil {
		return nil, err
	}

	var chat = &model.AiChat{
		OwnerID:      helper.CtxOwnerID(ctx),
		Title:        title,
		ConnectionID: uint(dto.ConnectionID),
	}

	result := r.db.WithContext(ctx).Create(chat)

	return chat, result.Error
}

func (r AiChatRepoImpl) Update(ctx context.Context, chat *model.AiChat) error {
	return r.db.WithContext(ctx).Save(chat).Error
}

// UpdateSummary stores the running summary without touching updated_at.
func (r AiChatRepoImpl) UpdateSummary(ctx context.Context, chatID uint, summary string, upTo uint) error {
	return r.db.WithContext(ctx).Model(&model.AiChat{}).Where("id = ?", chatID).
		UpdateColumns(map[string]any{"summary": summary, "summary_up_to": upTo}).Error
}

// UpdateContext stores the chat context without touching updated_at, so history order is unchanged.
func (r AiChatRepoImpl) UpdateContext(ctx context.Context, chatID uint, contextJSON string) error {
	return r.db.WithContext(ctx).Model(&model.AiChat{}).Where("id = ?", chatID).
		UpdateColumn("context_json", contextJSON).Error
}

func (r AiChatRepoImpl) Delete(ctx context.Context, chat *model.AiChat) error {
	return r.db.WithContext(ctx).Delete(chat).Error
}

// MessagesOfType lists a chat's messages of one type, oldest first. The caller has checked the chat is the owner's.
func (r AiChatRepoImpl) MessagesOfType(ctx context.Context, chatID uint, msgType model.AiChatMessageType) ([]model.AiChatMessage, error) {
	var messages []model.AiChatMessage

	err := r.db.WithContext(ctx).Where("chat_id = ? AND type = ?", chatID, msgType).Order("id").Find(&messages).Error

	return messages, err
}

func (r AiChatRepoImpl) MessagesBefore(ctx context.Context, chatID, id uint, count int) ([]model.AiChatMessage, error) {
	var messages []model.AiChatMessage

	err := r.db.WithContext(ctx).
		Scopes(scope.Paginate(&dto.PaginationRequest{Count: &count})).
		Where("chat_id = ? AND id < ?", chatID, id).
		Order("id desc").
		Find(&messages).Error

	slices.Reverse(messages)

	return messages, err
}

// SwapMessageContent replaces a message's content only if it still is from, so two
// concurrent updates cannot both win. It reports whether the content was replaced.
func (r AiChatRepoImpl) SwapMessageContent(ctx context.Context, id uint, from, to string) (bool, error) {
	result := r.db.WithContext(ctx).Model(&model.AiChatMessage{}).
		Where("id = ? AND content = ?", id, from).
		UpdateColumn("content", to)

	return result.RowsAffected == 1, result.Error
}

func (r AiChatRepoImpl) AddMessage(ctx context.Context, m *model.AiChatMessage) error {
	if len(m.Content) == 0 {
		return nil
	}

	return r.db.WithContext(ctx).Create(m).Error
}
