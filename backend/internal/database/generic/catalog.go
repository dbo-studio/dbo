package databaseGeneric

import (
	"context"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"gorm.io/gorm"
)

// Catalog reads every object name of one namespace with one query.
func (r *Repository) Catalog(ctx context.Context, namespace string) ([]contract.TreeLevel, error) {
	root := r.namespaceNode(namespace, true)
	levels := []contract.TreeLevel{{ParentID: root.ID, Node: root}}

	names, err := r.d.Objects(ctx, r.base.DB().WithContext(ctx), namespace)
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	for _, container := range root.Children {
		node := r.containerNode(namespace, container.Type)
		for _, name := range names[container.Type] {
			node.Children = append(node.Children, r.objectNode(namespace, container.Type, name))
		}

		levels = append(levels, contract.TreeLevel{ParentID: node.ID, Node: node})
	}

	return levels, nil
}

// GroupObjects runs a query that returns kind and name, and groups the names by container.
func GroupObjects(db *gorm.DB, container func(kind string) contract.TreeNodeType, sql string, args ...any) (map[contract.TreeNodeType][]string, error) {
	var rows []struct {
		Kind string `gorm:"column:kind"`
		Name string `gorm:"column:name"`
	}

	if err := db.Raw(sql, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}

	names := map[contract.TreeNodeType][]string{}

	for _, row := range rows {
		c := container(row.Kind)
		names[c] = append(names[c], row.Name)
	}

	return names, nil
}
