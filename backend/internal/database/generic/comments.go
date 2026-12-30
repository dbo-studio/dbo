package databaseGeneric

import (
	"context"

	"gorm.io/gorm"
)

// ScanComments runs a query that returns column_name ("" for the table itself) and comment.
func ScanComments(ctx context.Context, db *gorm.DB, query string, args ...any) (map[string]string, error) {
	var rows []struct {
		ColumnName string
		Comment    string
	}

	if err := db.WithContext(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}

	comments := make(map[string]string, len(rows))
	for _, row := range rows {
		comments[row.ColumnName] = row.Comment
	}

	return comments, nil
}
