package databaseMysql

import (
	"context"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/pkg/apperror"
)

// Catalog reads the object names of one database. Three queries rather than one UNION, because
// information_schema columns differ in collation between server versions.
func (r *MySQLRepository) Catalog(ctx context.Context, database string) ([]contract.TreeLevel, error) {
	dbNode, err := buildDatabase(ctx, r, database)
	if err != nil {
		return nil, err
	}

	names := map[contract.TreeNodeType][]string{}

	for _, q := range []struct {
		sql   string
		kinds map[string]contract.TreeNodeType
	}{
		{
			`SELECT TABLE_TYPE AS kind, TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
			map[string]contract.TreeNodeType{"BASE TABLE": contract.TableContainerNodeType, "VIEW": contract.ViewContainerNodeType},
		},
		{
			`SELECT ROUTINE_TYPE AS kind, ROUTINE_NAME AS name FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME`,
			map[string]contract.TreeNodeType{"FUNCTION": contract.FunctionContainerNodeType, "PROCEDURE": contract.ProcedureContainerNodeType},
		},
		{
			`SELECT 'EVENT' AS kind, EVENT_NAME AS name FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME`,
			map[string]contract.TreeNodeType{"EVENT": contract.EventContainerNodeType},
		},
	} {
		var rows []struct {
			Kind string `gorm:"column:kind"`
			Name string `gorm:"column:name"`
		}

		if err := r.base.DB().WithContext(ctx).Raw(q.sql, database).Scan(&rows).Error; err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, row := range rows {
			if container, ok := q.kinds[row.Kind]; ok {
				names[container] = append(names[container], row.Name)
			}
		}
	}

	levels := []contract.TreeLevel{{ParentID: dbNode.ID, Node: dbNode}}

	for _, container := range dbNode.Children {
		node := newContainerNode(r, database, container.Type)
		for _, name := range names[container.Type] {
			node.Children = append(node.Children, objectNode(r, database, container.Type, name))
		}

		levels = append(levels, contract.TreeLevel{ParentID: node.ID, Node: node})
	}

	return levels, nil
}
