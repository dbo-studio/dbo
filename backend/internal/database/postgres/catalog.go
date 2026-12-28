package databasePostgres

import (
	"context"

	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/samber/lo"
)

type catalogObject struct {
	Schema string `gorm:"column:schema"`
	Kind   string `gorm:"column:kind"`
	Name   string `gorm:"column:name"`
	OID    int64  `gorm:"column:oid"`
	Args   string `gorm:"column:args"`
}

var catalogContainers = map[string]contract.TreeNodeType{
	"r": contract.TableContainerNodeType,
	"v": contract.ViewContainerNodeType,
	"m": contract.MaterializedViewContainerNodeType,
	"S": contract.SequenceContainerNodeType,
	"f": contract.FunctionContainerNodeType,
	"p": contract.ProcedureContainerNodeType,
	"e": contract.TypeContainerNodeType,
}

// Catalog reads every object name of one database with one query, instead of seven per schema.
// The filters match the ones the tree's own queries use.
func (r *PostgresRepository) Catalog(ctx context.Context, database string) ([]contract.TreeLevel, error) {
	// template0 is listed in the tree but takes no connections: there is nothing to read, and that is no failure.
	var closed bool
	if err := r.base.DB().WithContext(ctx).Raw("SELECT NOT datallowconn FROM pg_database WHERE datname = ?", database).Scan(&closed).Error; err != nil {
		return nil, apperror.DriverError(err)
	}

	if closed {
		return nil, nil
	}

	conn, err := r.db(ctx, &database)
	if err != nil {
		return nil, err
	}

	// Each database needs a pool of its own. Give the idle connections back, so that indexing a server
	// with many databases does not hold one open on each.
	if pool, err := conn.DB(); err == nil && conn != r.base.DB() {
		defer func() {
			pool.SetMaxIdleConns(0)
			pool.SetMaxIdleConns(5)
		}()
	}

	dbNode, err := buildDatabase(ctx, r, database)
	if err != nil {
		return nil, err
	}

	var objects []catalogObject

	err = conn.WithContext(ctx).Raw(`
		SELECT n.nspname AS schema, c.relkind::text AS kind, c.relname AS name, 0::bigint AS oid, '' AS args
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind IN ('r', 'v', 'm', 'S')
			AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend i WHERE i.objid = c.oid AND i.deptype = 'i'))
		UNION ALL
		SELECT n.nspname, p.prokind::text, p.proname, p.oid::bigint, pg_get_function_identity_arguments(p.oid)
		FROM pg_proc p
		JOIN pg_namespace n ON n.oid = p.pronamespace
		JOIN pg_language l ON l.oid = p.prolang
		WHERE p.prokind IN ('f', 'p') AND l.lanname NOT IN ('internal', 'c')
			AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
		UNION ALL
		SELECT n.nspname, 'e', t.typname, 0, ''
		FROM pg_type t
		JOIN pg_namespace n ON n.oid = t.typnamespace
		WHERE t.typtype = 'e'
		ORDER BY 3, 4
	`).Scan(&objects).Error
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	bySchema := lo.GroupBy(objects, func(o catalogObject) string { return o.Schema })
	levels := []contract.TreeLevel{{ParentID: dbNode.ID, Node: dbNode}}

	for _, child := range dbNode.Children {
		schemaNode, err := buildSchema(ctx, r, database, child.Name)
		if err != nil {
			return nil, err
		}

		levels = append(levels, contract.TreeLevel{ParentID: schemaNode.ID, Node: schemaNode})
		byContainer := lo.GroupBy(bySchema[child.Name], func(o catalogObject) contract.TreeNodeType { return catalogContainers[o.Kind] })

		for _, container := range schemaNode.Children {
			node := newContainerNode(r, database, child.Name, container.Type)

			for _, o := range byContainer[container.Type] {
				name, label := o.Name, o.Name
				if o.OID != 0 {
					routine := Routine{Name: o.Name, OID: o.OID}
					name, label = routineNodeName(routine), o.Name+"("+o.Args+")"
				}

				node.Children = append(node.Children, objectNode(r, database, child.Name, container.Type, name, label))
			}

			levels = append(levels, contract.TreeLevel{ParentID: node.ID, Node: node})
		}
	}

	return levels, nil
}
