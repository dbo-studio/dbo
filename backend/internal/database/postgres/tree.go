package databasePostgres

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

func (r *PostgresRepository) Tree(ctx context.Context, parentID string) (*contract.TreeNode, error) {
	if parentID == "" {
		return buildRoot(ctx, r)
	}

	parts := strings.Split(parentID, ".")
	switch len(parts) {
	case 1:
		return buildDatabase(ctx, r, parts[0])
	case 2:
		return buildSchema(ctx, r, parts[0], parts[1])
	case 3:
		return buildContainer(ctx, r, parts[0], parts[1], contract.TreeNodeType(parts[2]))
	default:
		return nil, fmt.Errorf("unsupported parent_id: %s", parentID)
	}
}

func buildRoot(ctx context.Context, r *PostgresRepository) (*contract.TreeNode, error) {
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

	names := make([]string, len(databases))
	for i, db := range databases {
		names[i] = db.Name
	}

	visible, err := databaseCore.VisibleDatabaseNames(ctx, r.base.Cache(), r.base.Connection().ID, databaseConnection.DefaultPostgresqlDatabase(r.base.Connection()), names)
	if err != nil {
		return nil, err
	}

	for _, name := range visible {
		root.Children = append(root.Children, databaseTreeNode(r, name))
	}

	return root, nil
}

func databaseTreeNode(r *PostgresRepository, name string) contract.TreeNode {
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

func buildDatabase(ctx context.Context, r *PostgresRepository, dbName string) (*contract.TreeNode, error) {
	dbNode := &contract.TreeNode{
		ID:          dbName,
		Name:        dbName,
		Type:        contract.DatabaseNodeType,
		HasChildren: true,
		ContextMenu: r.ContextMenu(contract.DatabaseNodeType),
		Children:    make([]contract.TreeNode, 0),
	}

	schemas, err := r.schemas(ctx, &dbName, true)
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	for _, schema := range schemas {
		if isPostgresSystemSchema(schema.Name) {
			continue
		}

		dbNode.Children = append(dbNode.Children, contract.TreeNode{
			ID:          fmt.Sprintf("%s.%s", dbName, schema.Name),
			Name:        schema.Name,
			Type:        contract.SchemaNodeType,
			HasChildren: true,
			Icon:        lo.ToPtr("network"),
			ContextMenu: r.ContextMenu(contract.SchemaNodeType),
			Children:    make([]contract.TreeNode, 0),
		})
	}

	return dbNode, nil
}

func buildSchema(_ context.Context, r *PostgresRepository, dbName, schemaName string) (*contract.TreeNode, error) {
	schemaNode := &contract.TreeNode{
		ID:          fmt.Sprintf("%s.%s", dbName, schemaName),
		Name:        schemaName,
		Type:        contract.SchemaNodeType,
		HasChildren: true,
		ContextMenu: r.ContextMenu(contract.SchemaNodeType),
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
			"Materialized Views",
			contract.MaterializedViewContainerNodeType,
			r.ContextMenu(contract.MaterializedViewContainerNodeType),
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
			"Sequences",
			contract.SequenceContainerNodeType,
			r.ContextMenu(contract.SequenceContainerNodeType),
		},
		{
			"Types",
			contract.TypeContainerNodeType,
			r.ContextMenu(contract.TypeContainerNodeType),
		},
	}
	for _, c := range containers {
		schemaNode.Children = append(schemaNode.Children, contract.TreeNode{
			ID:          fmt.Sprintf("%s.%s.%s", dbName, schemaName, c.id),
			Name:        c.name,
			Type:        c.id,
			HasChildren: true,
			ContextMenu: c.contextMenu,
			Children:    make([]contract.TreeNode, 0),
		})
	}

	return schemaNode, nil
}

func newContainerNode(r *PostgresRepository, dbName, schemaName string, container contract.TreeNodeType) *contract.TreeNode {
	return &contract.TreeNode{
		ID:          fmt.Sprintf("%s.%s.%s", dbName, schemaName, container),
		Name:        string(container),
		Type:        container,
		HasChildren: true,
		ContextMenu: r.ContextMenu(container),
		Children:    make([]contract.TreeNode, 0),
	}
}

func buildContainer(ctx context.Context, r *PostgresRepository, dbName, schemaName string, container contract.TreeNodeType) (*contract.TreeNode, error) {
	containerNode := newContainerNode(r, dbName, schemaName, container)
	add := func(name, label string) {
		containerNode.Children = append(containerNode.Children, objectNode(r, dbName, schemaName, container, name, label))
	}

	switch container {
	case contract.TableContainerNodeType:
		tables, err := r.tables(ctx, &dbName, &schemaName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, table := range tables {
			add(table.Name, table.Name)
		}
	case contract.ViewContainerNodeType:
		views, err := r.views(ctx, &dbName, &schemaName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, view := range views {
			add(view.Name, view.Name)
		}
	case contract.MaterializedViewContainerNodeType:
		mvs, err := r.materializedViews(ctx, &dbName, &schemaName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, mv := range mvs {
			add(mv.Name, mv.Name)
		}
	case contract.FunctionContainerNodeType, contract.ProcedureContainerNodeType:
		routines, err := r.routines(ctx, &dbName, &schemaName, container == contract.ProcedureContainerNodeType)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, routine := range routines {
			add(routineNodeName(routine), routine.Name+"("+routine.IdentityArgs+")")
		}
	case contract.SequenceContainerNodeType:
		sequences, err := r.sequences(ctx, &dbName, &schemaName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, sequence := range sequences {
			add(sequence.Name, sequence.Name)
		}
	case contract.TypeContainerNodeType:
		enums, err := r.enumTypes(ctx, &dbName, &schemaName, true)
		if err != nil {
			return nil, apperror.DriverError(err)
		}

		for _, enum := range enums {
			add(enum.Name, enum.Name)
		}
	default:
		return nil, fmt.Errorf("unsupported container type: %s", container)
	}

	return containerNode, nil
}

// objectNode is one object of a container. name ends the node id; label is what the tree shows.
func objectNode(r *PostgresRepository, dbName, schemaName string, container contract.TreeNodeType, name, label string) contract.TreeNode {
	node := contract.TreeNode{
		ID:       fmt.Sprintf("%s.%s.%s", dbName, schemaName, name),
		Name:     label,
		Children: make([]contract.TreeNode, 0),
	}

	switch container {
	case contract.TableContainerNodeType:
		node.Type = contract.TableNodeType
		node.Icon = lo.ToPtr("sheet")
	case contract.ViewContainerNodeType:
		node.Type = contract.ViewNodeType
		node.Icon = lo.ToPtr("sheet")
	case contract.MaterializedViewContainerNodeType:
		node.Type = contract.MaterializedViewNodeType
	case contract.FunctionContainerNodeType:
		node.Type = contract.FunctionNodeType
	case contract.ProcedureContainerNodeType:
		node.Type = contract.ProcedureNodeType
	case contract.SequenceContainerNodeType:
		node.Type = contract.SequenceNodeType
	case contract.TypeContainerNodeType:
		node.Type = contract.TypeNodeType
	}

	node.ContextMenu = r.ContextMenu(node.Type)

	switch container {
	case contract.TableContainerNodeType, contract.ViewContainerNodeType, contract.MaterializedViewContainerNodeType:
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
