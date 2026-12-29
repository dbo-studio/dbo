package repository

import (
	"context"
	"errors"
	"fmt"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"gorm.io/gorm"
	"strings"
)

func teamKey(id uint) string { return fmt.Sprintf("team:%d", id) }

func (r DashboardRepoImpl) CollectionTeams(ctx context.Context, connectionID uint) ([]model.CollectionTeam, error) {
	teams := []model.CollectionTeam{}
	err := r.db.WithContext(ctx).Where("owner_id = ? AND connection_id = ?", helper.CtxOwnerID(ctx), connectionID).Preload("Members").Order("name").Find(&teams).Error

	return teams, err
}

func (r DashboardRepoImpl) SaveCollectionTeam(ctx context.Context, team model.CollectionTeam, remove bool) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		scope := tx.Where("owner_id = ? AND connection_id = ? AND id = ?", team.OwnerID, team.ConnectionID, team.ID)
		if team.ID != 0 {
			if err := scope.First(&model.CollectionTeam{}).Error; err != nil {
				return err
			}

			if err := tx.Where("team_id = ?", team.ID).Delete(&model.CollectionTeamMember{}).Error; err != nil {
				return err
			}

			if remove {
				// Remove grants as well so the editor never resubmits a dangling team.
				owned := tx.Where("connection_id = ? AND owner_id = ?", team.ConnectionID, team.OwnerID)
				if err := dropGrant(tx, owned, teamKey(team.ID)); err != nil {
					return err
				}

				return tx.Delete(&team).Error
			}

			if err := tx.Model(&team).Omit("Members").Update("name", team.Name).Error; err != nil {
				return err
			}
		} else if err := tx.Omit("Members").Create(&team).Error; err != nil {
			return err
		}

		if len(team.Members) == 0 {
			return nil
		}

		ids := make([]string, 0, len(team.Members))
		for i := range team.Members {
			team.Members[i].TeamID = team.ID
			ids = append(ids, team.Members[i].UserID)
		}

		var count int64
		if err := tx.Model(&model.ConnectionShare{}).Where("connection_id = ? AND user_id IN ?", team.ConnectionID, ids).Count(&count).Error; err != nil {
			return err
		}

		if count != int64(len(ids)) {
			return errors.New("team members must have access to this connection")
		}

		return tx.Create(&team.Members).Error
	})
}

func checkCollectionGrants(tx *gorm.DB, f model.ReportCollection) error {
	if len(f.Grants) == 0 {
		return nil
	}

	var ids []uint
	if err := tx.Model(&model.CollectionTeam{}).Where("connection_id = ? AND owner_id = ?", f.ConnectionID, f.OwnerID).Pluck("id", &ids).Error; err != nil {
		return err
	}

	valid := map[string]bool{"*": true}
	for _, id := range ids {
		valid[teamKey(id)] = true
	}

	for member, role := range f.Grants {
		if strings.HasPrefix(member, "team:") && (!valid[member] || role == "none") {
			return errors.New("invalid collection team")
		}
	}

	return nil
}

// dropGrant removes one team or user from the grants of the collections in scope.
func dropGrant(tx, scope *gorm.DB, key string) error {
	var rows []model.ReportCollection
	if err := scope.Find(&rows).Error; err != nil {
		return err
	}

	for i := range rows {
		row := &rows[i]
		if _, ok := row.Grants[key]; !ok {
			continue
		}

		delete(row.Grants, key)

		if err := tx.Model(row).Select("grants").Updates(row).Error; err != nil {
			return err
		}
	}

	return nil
}
