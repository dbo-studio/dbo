package repository

import (
	"context"
	"time"

	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"gorm.io/gorm"
)

type IAiUsageRepo interface {
	Record(ctx context.Context, event *model.AiUsageEvent) error
	ListSince(ctx context.Context, since time.Time) ([]model.AiUsageEvent, error)
	Clear(ctx context.Context) error
}

type AiUsageRepoImpl struct {
	db *gorm.DB
}

func NewAiUsageRepo(db *gorm.DB) IAiUsageRepo {
	return &AiUsageRepoImpl{db: db}
}

func (r *AiUsageRepoImpl) Record(ctx context.Context, event *model.AiUsageEvent) error {
	event.OwnerID = helper.CtxOwnerID(ctx)

	return r.db.WithContext(ctx).Create(event).Error
}

func (r *AiUsageRepoImpl) ListSince(ctx context.Context, since time.Time) ([]model.AiUsageEvent, error) {
	var items []model.AiUsageEvent

	err := r.db.WithContext(ctx).
		Where("owner_id = ? AND created_at >= ?", helper.CtxOwnerID(ctx), since).
		Order("created_at DESC, id DESC").
		Find(&items).Error

	return items, err
}

func (r *AiUsageRepoImpl) Clear(ctx context.Context) error {
	return r.db.WithContext(ctx).
		Where("owner_id = ?", helper.CtxOwnerID(ctx)).
		Delete(&model.AiUsageEvent{}).Error
}
