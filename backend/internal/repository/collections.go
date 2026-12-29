package repository

import (
	"context"
	"errors"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"gorm.io/gorm"
	"time"
)

func (r DashboardRepoImpl) Collections(ctx context.Context, connectionID uint) ([]model.ReportCollection, error) {
	actor := helper.CtxOwnerID(ctx)

	var rows []model.ReportCollection

	db := r.db.WithContext(ctx)
	members := db.Model(&model.ConnectionShare{}).Select("connection_id").Where("user_id = ?", actor)
	err := db.Where("connection_id = ? AND (owner_id = ? OR connection_id IN (?))", connectionID, actor, members).Find(&rows).Error

	var teams []uint

	if err != nil {
		return nil, err
	}

	if len(rows) > 0 && connectionID != 0 {
		if err := db.Model(&model.CollectionTeamMember{}).Where("connection_id = ? AND user_id = ?", connectionID, actor).Pluck("team_id", &teams).Error; err != nil {
			return nil, err
		}
	}

	result := make([]model.ReportCollection, 0, len(rows))
	for _, row := range rows {
		row.Owned = row.OwnerID == actor
		if !row.Owned {
			role := collectionRole(row, actor, teams)
			if role != "read" && role != "edit" {
				continue
			}

			row.Grants = map[string]string{actor: role}
		}

		result = append(result, row)
	}

	return result, err
}

// A user override wins. Among named teams edit wins over read. The connection
// default applies only when no named team has a grant.
func collectionRole(row model.ReportCollection, actor string, teams []uint) string {
	if role, exists := row.Grants[actor]; exists {
		return role
	}

	role := ""

	for _, id := range teams {
		grant := row.Grants[teamKey(id)]
		if grant == "edit" {
			return grant
		}

		if grant == "read" {
			role = grant
		}
	}

	if role != "" {
		return role
	}

	return row.Grants["*"]
}

func collectionRoles(db *gorm.DB, connectionID uint, actor string) (map[uint]string, error) {
	rows, err := (DashboardRepoImpl{db: db}).Collections(db.Statement.Context, connectionID)
	roles := make(map[uint]string)

	for _, row := range rows {
		if !row.Owned {
			roles[row.ID] = row.Grants[actor]
		}
	}

	return roles, err
}

func visible(db *gorm.DB, actor string, roles map[uint]string) *gorm.DB {
	ids := make([]uint, 0, len(roles))
	for id := range roles {
		ids = append(ids, id)
	}

	return db.Where("(owner_id = ? OR collection_id IN ?)", actor, ids)
}

func markReport(q *model.Question, actor string, roles map[uint]string) bool {
	q.Shared = q.OwnerID != actor
	q.ReadOnly = q.Shared && roles[q.CollectionID] != "edit"

	return !q.Shared || roles[q.CollectionID] != ""
}

func markBoard(db *gorm.DB, b *model.Dashboard, actor string, roles map[uint]string) bool {
	b.Shared = b.OwnerID != actor

	b.ReadOnly = b.Shared && roles[b.CollectionID] != "edit"
	if b.Shared && roles[b.CollectionID] == "" {
		return false
	}

	for i := range b.Cards {
		c := &b.Cards[i]
		if c.QuestionID == 0 {
			continue
		}

		sourceRoles := roles

		if c.Question.ConnectionID != b.ConnectionID && c.Question.OwnerID != actor {
			var err error

			sourceRoles, err = collectionRoles(db, c.Question.ConnectionID, actor)
			if err != nil {
				return false
			}
		}

		if !markReport(&c.Question, actor, sourceRoles) {
			if b.Shared {
				return false
			}

			// The owner lost access to this report. Keep the board, so the card can still be removed, without its query.
			c.Question = model.Question{
				ID: c.QuestionID, ConnectionID: c.Question.ConnectionID, Name: c.Question.Name,
				Shared: true, ReadOnly: true, ChartJSON: `{"type":"table","y":[]}`,
			}
		}
	}

	return true
}

// published reports whether any of the boards goes out as its owner: by a live link or an active schedule.
func published(db *gorm.DB, boards any) (bool, error) {
	var shares []model.DashboardShare
	if err := db.Where("dashboard_id IN (?) AND revoked_at IS NULL", boards).Find(&shares).Error; err != nil {
		return false, err
	}

	for i := range shares {
		if shares[i].ExpiresAt == nil || shares[i].ExpiresAt.After(time.Now()) {
			return true, nil
		}
	}

	var schedules int64

	err := db.Model(&model.DashboardSubscription{}).Where("dashboard_id IN (?) AND enabled = ?", boards, true).Count(&schedules).Error

	return schedules > 0, err
}

func (r QuestionRepoImpl) Published(ctx context.Context, id uint) (bool, error) {
	db := r.db.WithContext(ctx)

	return published(db, db.Model(&model.DashboardCard{}).Select("dashboard_id").Where("question_id = ?", id))
}

func (r DashboardRepoImpl) Published(ctx context.Context, id uint) (bool, error) {
	return published(r.db.WithContext(ctx), id)
}

func (r QuestionRepoImpl) Visible(ctx context.Context, id uint) (*model.Question, error) {
	var q model.Question

	db := r.db.WithContext(ctx)
	if err := db.First(&q, id).Error; err != nil {
		return nil, err
	}

	actor := helper.CtxOwnerID(ctx)

	roles, err := collectionRoles(db, q.ConnectionID, actor)
	if err != nil {
		return nil, err
	}

	if !markReport(&q, actor, roles) {
		return nil, gorm.ErrRecordNotFound
	}

	return &q, nil
}

func (r DashboardRepoImpl) Visible(ctx context.Context, id uint) (*model.Dashboard, error) {
	var b model.Dashboard

	db := r.db.WithContext(ctx)
	if err := r.withCards(db).First(&b, id).Error; err != nil {
		return nil, err
	}

	actor := helper.CtxOwnerID(ctx)

	roles, err := collectionRoles(db, b.ConnectionID, actor)
	if err != nil {
		return nil, err
	}

	if !markBoard(db, &b, actor, roles) {
		return nil, gorm.ErrRecordNotFound
	}

	return &b, nil
}

func (r DashboardRepoImpl) Organize(ctx context.Context, f model.ReportCollection, action string, id uint) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		scope := func() *gorm.DB { return tx.Where("connection_id = ? AND owner_id = ?", f.ConnectionID, f.OwnerID) }
		// Walk the destination path to enforce ownership and prevent cycles.
		for parent := f.ParentID; parent != 0; {
			if parent == f.ID {
				return errors.New("collection cycle")
			}

			var ancestor model.ReportCollection
			if err := scope().First(&ancestor, parent).Error; err != nil {
				return err
			}

			parent = ancestor.ParentID
		}

		if action == "save" {
			if err := checkCollectionGrants(tx, f); err != nil {
				return err
			}
		}

		switch action {
		case "report", "dashboard":
			var asset any = &model.Question{}
			if action == "dashboard" {
				asset = &model.Dashboard{}
			}

			result := scope().Model(asset).Where("id = ?", id).Update("collection_id", f.ParentID)
			if result.Error != nil {
				return result.Error
			}

			if result.RowsAffected == 0 {
				return gorm.ErrRecordNotFound
			}

			return nil
		case "delete":
			for table, column := range map[string]string{"questions": "collection_id", "dashboards": "collection_id", "report_collections": "parent_id"} {
				var count int64
				if err := tx.Table(table).Where(column+" = ?", f.ID).Count(&count).Error; err != nil {
					return err
				}

				if count != 0 {
					return errors.New("collection is not empty")
				}
			}

			return scope().Delete(&f).Error
		default:
			if f.ID == 0 {
				return tx.Create(&f).Error
			}

			return scope().Model(&f).Select("parent_id", "name", "grants").Updates(&f).Error
		}
	})
}
