package repository

import (
	"context"

	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"gorm.io/gorm"
)

type DashboardRepoImpl struct{ db *gorm.DB }

func NewDashboardRepo(db *gorm.DB) IDashboardRepo {
	return &DashboardRepoImpl{db: db}
}

func (r DashboardRepoImpl) withCards(db *gorm.DB) *gorm.DB {
	return db.Preload("Cards", func(db *gorm.DB) *gorm.DB { return db.Order("position") }).Preload("Cards.Question")
}

// List returns the caller's boards on a connection with their cards, oldest first.
func (r DashboardRepoImpl) List(ctx context.Context, connectionID uint) ([]model.Dashboard, error) {
	var dashboards []model.Dashboard

	actor := helper.CtxOwnerID(ctx)

	roles, err := collectionRoles(r.db.WithContext(ctx), connectionID, actor)
	if err != nil {
		return nil, err
	}

	err = r.withCards(visible(r.db.WithContext(ctx), actor, roles)).Where("(connection_id = ? OR connection_id IS NULL)", connectionID).
		Order("id").
		Find(&dashboards).Error
	if err != nil {
		return nil, err
	}

	result := dashboards[:0]
	for i := range dashboards {
		if markBoard(r.db.WithContext(ctx), &dashboards[i], actor, roles) {
			result = append(result, dashboards[i])
		}
	}

	return result, nil
}

func (r DashboardRepoImpl) Find(ctx context.Context, id uint) (*model.Dashboard, error) {
	var dashboard model.Dashboard

	err := r.withCards(r.db.WithContext(ctx)).
		Where("id = ? AND owner_id = ?", id, helper.CtxOwnerID(ctx)).
		First(&dashboard).Error
	if err != nil {
		return nil, err
	}

	return &dashboard, nil
}

func (r DashboardRepoImpl) FindByName(ctx context.Context, connectionID uint, name string) (*model.Dashboard, error) {
	var dashboard model.Dashboard

	err := r.withCards(r.db.WithContext(ctx)).
		Where("connection_id = ? AND owner_id = ? AND name = ?", connectionID, helper.CtxOwnerID(ctx), name).
		First(&dashboard).Error
	if err != nil {
		return nil, err
	}

	return &dashboard, nil
}

func (r DashboardRepoImpl) Create(ctx context.Context, dashboard *model.Dashboard) error {
	dashboard.OwnerID = helper.CtxOwnerID(ctx)

	db := r.db.WithContext(ctx)
	if dashboard.ConnectionID == 0 {
		db = db.Omit("ConnectionID")
	}

	return db.Create(dashboard).Error
}

func (r DashboardRepoImpl) Rename(ctx context.Context, dashboard *model.Dashboard) error {
	return r.db.WithContext(ctx).Model(dashboard).Select("name").Updates(dashboard).Error
}

func (r DashboardRepoImpl) Delete(ctx context.Context, dashboard *model.Dashboard) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// The runs of its subscriptions go first: they hang off the subscriptions, not the dashboard.
		runs := tx.Model(&model.DashboardSubscription{}).Select("id").Where("dashboard_id = ?", dashboard.ID)
		if err := tx.Where("subscription_id IN (?)", runs).Delete(&model.DashboardSubscriptionRun{}).Error; err != nil {
			return err
		}

		shares := tx.Model(&model.DashboardShare{}).Select("id").Where("dashboard_id = ?", dashboard.ID)
		if err := tx.Where("share_id IN (?)", shares).Delete(&model.DashboardShareView{}).Error; err != nil {
			return err
		}

		return tx.Select("Cards", "Shares", "Subscriptions").Delete(dashboard).Error
	})
}

func (r DashboardRepoImpl) AddCard(ctx context.Context, card *model.DashboardCard) error {
	return r.db.WithContext(ctx).Create(card).Error
}

func (r DashboardRepoImpl) DeleteCard(ctx context.Context, card *model.DashboardCard) error {
	return r.db.WithContext(ctx).Delete(card).Error
}

// SaveLayout verifies board membership in the same transaction as the writes.
func (r DashboardRepoImpl) SaveLayout(ctx context.Context, id uint, cards []model.DashboardCard, tabs []model.DashboardTab) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if tabs != nil {
			board := model.Dashboard{ID: id, Tabs: tabs}
			if err := tx.Model(&board).Select("tabs").Updates(&board).Error; err != nil {
				return err
			}
		}

		var count int64
		if err := tx.Model(&model.DashboardCard{}).Where("dashboard_id = ?", id).Count(&count).Error; err != nil {
			return err
		}

		if count != int64(len(cards)) {
			return gorm.ErrRecordNotFound
		}

		for i := range cards {
			result := tx.Model(&cards[i]).Where("dashboard_id = ?", id).Select("tab_id", "width", "position", "x", "y", "w", "h").Updates(&cards[i])
			if result.Error != nil {
				return result.Error
			}

			if result.RowsAffected != 1 {
				return gorm.ErrRecordNotFound
			}
		}

		return nil
	})
}

func (r DashboardRepoImpl) SaveFilters(ctx context.Context, dashboard *model.Dashboard) error {
	return r.db.WithContext(ctx).Model(dashboard).Select("filters").Updates(dashboard).Error
}

func (r DashboardRepoImpl) SaveCardConfig(ctx context.Context, card *model.DashboardCard) error {
	return r.db.WithContext(ctx).Model(card).Select("content", "click_action").Updates(card).Error
}
