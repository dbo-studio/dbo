package repository

import (
	"context"

	"github.com/dbo-studio/dbo/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type CatalogRepoImpl struct{ db *gorm.DB }

func NewCatalogRepo(db *gorm.DB) ICatalogRepo {
	return &CatalogRepoImpl{db: db}
}

func (r CatalogRepoImpl) Load(ctx context.Context, ownerID string, connectionID uint) (*model.CatalogState, []model.CatalogLevel, error) {
	state := model.CatalogState{OwnerID: ownerID, ConnectionID: connectionID}

	var levels []model.CatalogLevel

	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("owner_id = ? AND connection_id = ?", ownerID, connectionID).Limit(1).Find(&state).Error; err != nil {
			return err
		}

		return tx.Where("owner_id = ? AND connection_id = ?", ownerID, connectionID).Find(&levels).Error
	})

	return &state, levels, err
}

func (r CatalogRepoImpl) Save(ctx context.Context, state *model.CatalogState, upserts []model.CatalogLevel, deletes []string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// A read that was still running when its connection was deleted must not leave rows behind.
		var connections int64
		if err := tx.Model(&model.Connection{}).Where("id = ?", state.ConnectionID).Count(&connections).Error; err != nil {
			return err
		}

		if connections == 0 {
			return gorm.ErrRecordNotFound
		}

		for start := 0; start < len(deletes); start += catalogBatch {
			batch := deletes[start:min(start+catalogBatch, len(deletes))]

			err := tx.Where("owner_id = ? AND connection_id = ? AND parent_id IN ?", state.OwnerID, state.ConnectionID, batch).
				Delete(&model.CatalogLevel{}).Error
			if err != nil {
				return err
			}
		}

		overwrite := tx.Clauses(clause.OnConflict{UpdateAll: true})

		if len(upserts) > 0 {
			if err := overwrite.CreateInBatches(upserts, catalogBatch).Error; err != nil {
				return err
			}
		}

		return tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(state).Error
	})
}

const catalogBatch = 100

func (r CatalogRepoImpl) DeleteByConnection(ctx context.Context, connectionID uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("connection_id = ?", connectionID).Delete(&model.CatalogLevel{}).Error; err != nil {
			return err
		}

		return tx.Where("connection_id = ?", connectionID).Delete(&model.CatalogState{}).Error
	})
}
