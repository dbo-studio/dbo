package databaseMysql

import (
	"context"
	"fmt"
	"strings"

	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/samber/lo"
)

func (r *MySQLRepository) Tree(ctx context.Context, parentID string) (*contract.TreeNode, error) {
	if parentID == "" {
		return buildRoot(ctx, r)
	}

	parts := strings.Split(parentID, ".")
	switch len(parts) {
	case 1:
		return buildDatabase(ctx, r, parts[0])
	case 2:
		return buildContainer(ctx, r, parts[0], contract.TreeNodeType(parts[1]))
	default:
		return nil, fmt.Errorf("unsupported parent_id: %s", parentID)
	}
}

func buildRoot(ctx context.Context, r *MySQLRepository) (*contract.TreeNode, error) {
	root := &contract.TreeNode{
		ID:          fmt.Sprintf("%d@database", r.base.Connection().ID),
		Name:        r.base.Connection().Name,
		Icon:        lo.ToPtr(contract.TreeIcon(r.base.Connection().ConnectionType)),
		Type:        contract.DatabaseContainerNodeType,
		HasChildren: true,
		ContextMenu: r.ContextMenu(contract.DatabaseContainerNodeType),
		Children:    make([]contract.TreeNode, 0),
	}

	databases, err := r.databases(ctx, true)
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	names := make([]string, 0, len(databases))
	for _, db := range databases {
		if isMySQLSystemSchema(db.Name) {
			continue
		}

		names = append(names, db.Name)
	}

	visible, err := databaseCore.VisibleDatabaseNames(ctx, r.base.Cache(), r.base.Connection().ID, databaseConnection.DefaultMysqlDatabase(r.base.Connection()), names)
	if err != nil {
		return nil, err
	}

	for _, name := range visible {
		root.Children = append(root.Children, databaseTreeNode(r, name))
	}

	return root, nil
}

func databaseTreeNode(r *MySQLRepository, name string) contract.TreeNode {
	return contract.TreeNode{
		ID:          name,
		Name:        name,
		Type:        contract.DatabaseNodeType,
		HasChildren: true,
		Icon:        lo.ToPtr("database"),
		ContextMenu: r.ContextMenu(contract.DatabaseNodeType),
		Children:    make([]contract.TreeNode, 0),
	}
}

func buildDatabase(_ context.Context, r *MySQLRepository, dbName string) (*contract.TreeNode, error) {
	dbNode := &contract.TreeNode{
		ID:          dbName,
		Name:        dbName,
		Type:        contract.DatabaseNodeType,
		HasChildren: true,
		ContextMenu: r.ContextMenu(contract.DatabaseNodeType),
		Children:    make([]contract.TreeNode, 0),
	}

	containers := []struct {
		name        string
		id          contract.TreeNodeType
		contextMenu []contract.TreeNodeAction
	}{
		{
			"Tables",
			contract.TableContainerNodeType,
			r.ContextMenu(contract.TableContainerNodeType),
		},
		{
			"Views",
			contract.ViewContainerNodeType,
			r.ContextMenu(contract.ViewContainerNodeType),
		},
		{
			"Functions",
			contract.FunctionContainerNodeType,
			r.ContextMenu(contract.FunctionContainerNodeType),
		},
		{
			"Procedures",
			contract.ProcedureContainerNodeType,
			r.ContextMenu(contract.ProcedureContainerNodeType),
		},
		{
			"Events",
			contract.EventContainerNodeType,
			r.ContextMenu(contract.EventContainerNodeType),
		},
	}

	for _, c := range containers {
		dbNode.Children = append(dbNode.Children, contract.TreeNode{
			ID:          fmt.Sprintf("%s.%s", dbName, c.id),
			Name:        c.name,
			Type:        c.id,
			HasChildren: true,
			ContextMenu: c.contextMenu,
			Children:    make([]contract.TreeNode, 0),
		})
	}

	return dbNode, nil
}

func newContainerNode(r *MySQLRepository, dbName string, container contract.TreeNodeType) *contract.TreeNode {
	return &contract.TreeNode{
		ID:          fmt.Sprintf("%s.%s", dbName, container),
		Name:        string(container),
		Type:        container,
		HasChildren: true,
		ContextMenu: r.ContextMenu(container),
		Children:    make([]contract.TreeNode, 0),
	}
}

func buildContainer(ctx context.Context, r *MySQLRepository, dbName string, container contract.TreeNodeType) (*contract.TreeNode, error) {
	containerNode := newContainerNode(r, dbName, container)

	add := func(name string) {
		containerNode.Children = append(containerNode.Children, objectNode(r, dbName, container, name))
	}

	switch container {
	case contract.TableContainerNodeType:
		tables, err := r.tables(ctx, &dbName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, table := range tables {
			add(table.Name)
		}
	case contract.ViewContainerNodeType:
		views, err := r.views(ctx, &dbName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, view := range views {
			add(view.Name)
		}
	case contract.FunctionContainerNodeType, contract.ProcedureContainerNodeType:
		routines, err := r.routines(ctx, dbName, container == contract.ProcedureContainerNodeType)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, routine := range routines {
			add(routine.Name)
		}
	case contract.EventContainerNodeType:
		events, err := r.events(ctx, dbName)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, event := range events {
			add(event.Name)
		}
	default:
		return nil, fmt.Errorf("unsupported container type: %s", container)
	}

	return containerNode, nil
}

func objectNode(r *MySQLRepository, dbName string, container contract.TreeNodeType, name string) contract.TreeNode {
	node := contract.TreeNode{
		ID:       fmt.Sprintf("%s.%s", dbName, name),
		Name:     name,
		Children: make([]contract.TreeNode, 0),
	}

	switch container {
	case contract.TableContainerNodeType:
		node.Type = contract.TableNodeType
	case contract.ViewContainerNodeType:
		node.Type = contract.ViewNodeType
	case contract.FunctionContainerNodeType:
		node.Type = contract.FunctionNodeType
	case contract.ProcedureContainerNodeType:
		node.Type = contract.ProcedureNodeType
	case contract.EventContainerNodeType:
		node.Type = contract.EventNodeType
	}

	node.ContextMenu = r.ContextMenu(node.Type)

	switch container {
	case contract.TableContainerNodeType, contract.ViewContainerNodeType:
		node.Icon = lo.ToPtr("sheet")
		node.Action = &contract.TreeNodeAction{
			Type: contract.TreeNodeActionTypeTab,
			Params: map[string]any{
				"path":     "data",
				"table":    name,
				"editable": container == contract.TableContainerNodeType,
			},
		}
	default:
		node.Action = editAction(node.ContextMenu)
	}

	return node
}

// editAction makes double-click open the node's Edit form (first menu entry).
func editAction(menu []contract.TreeNodeAction) *contract.TreeNodeAction {
	return lo.ToPtr(menu[0])
}
