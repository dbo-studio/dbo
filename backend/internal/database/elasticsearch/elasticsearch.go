// Package databaseElasticsearch is the NoSQLRepository for Elasticsearch 6-9 and OpenSearch 1-3 over plain HTTP.
// Containers are index, data stream or alias names; items are documents, given as JSON text with their _id.
package databaseElasticsearch

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
	"github.com/tidwall/gjson"
)

var (
	_ contract.NoSQLRepository = (*Repository)(nil)
	_ contract.BulkDeleter     = (*Repository)(nil)
	_ contract.CommandRunner   = (*Repository)(nil)
	_ contract.StatsProvider   = (*Repository)(nil)
	_ contract.DocTree         = (*Repository)(nil)
	_ contract.DataTransfer    = (*Repository)(nil)
	_ contract.ModeImporter    = (*Repository)(nil)
	_ contract.StatementWriter = (*Repository)(nil)
	_ contract.CursorCloser    = (*Repository)(nil)
)

type Repository struct {
	conn  *model.Connection
	owner string
	opts  dto.ElasticConnectionParams
}

func New(ctx context.Context, connection *model.Connection, cm *databaseConnection.ConnectionManager) (*Repository, error) {
	// A not-yet-saved connection (ping) carries its secret inline and has nothing stored.
	if connection.ID != 0 {
		if err := cm.HydratePassword(ctx, connection); err != nil {
			return nil, err
		}
	}

	opts, err := parseOptions(connection.Options)
	if err != nil {
		return nil, err
	}

	return &Repository{conn: connection, owner: helper.CtxOwnerID(ctx), opts: opts}, nil
}

func parseOptions(raw string) (dto.ElasticConnectionParams, error) {
	opts, err := helper.RawJSONToStruct[dto.ElasticConnectionParams](json.RawMessage(raw))
	if err != nil {
		return opts, fmt.Errorf("invalid elasticsearch options: %w", err)
	}

	// A password typed inside the address wins only when the password field is empty.
	if uri, password, err := databaseConnection.StripURIPassword(opts.URI); err == nil {
		opts.URI = uri
		opts.Password = lo.CoalesceOrEmpty(opts.Password, password)
	}

	return opts, nil
}

func (r *Repository) pattern() string {
	return lo.CoalesceOrEmpty(strings.TrimSpace(r.opts.IndexPattern), "*")
}

// Version reports the version, flavor and cluster name. It also checks the account may search, so a connection that
// can only answer GET / is not saved as working.
func (r *Repository) Version(ctx context.Context) (string, error) {
	c, err := r.client(ctx)
	if err != nil {
		return "", err
	}
	defer r.release(c)

	info, err := c.cluster(ctx)
	if err != nil {
		return "", err
	}

	probe := url.Values{"size": {"0"}, "ignore_unavailable": {"true"}, "allow_no_indices": {"true"}, "terminate_after": {"1"}}
	if _, err := c.get(ctx, probe, r.pattern(), "_search"); err != nil {
		return "", err
	}

	return fmt.Sprintf("%s (%s, %s)", info.version, info.flavor(), info.cluster), nil
}

const (
	// Group nodes start with '#', which no index name can contain.
	indicesNode = "#indices"
	systemNode  = "#system"
	streamsNode = "#streams"
	aliasesNode = "#aliases"

	treePage = 500
)

var (
	refreshAction  = contract.TreeNodeAction{Title: "Refresh", Name: contract.RefreshAction, Type: contract.TreeNodeActionTypeCommand}
	copyNameAction = contract.TreeNodeAction{Title: "Copy name", Name: contract.CopyNameAction, Type: contract.TreeNodeActionTypeCommand}
)

func tool(title, name string) contract.TreeNodeAction {
	return contract.TreeNodeAction{
		Title: title, Name: contract.OpenToolAction, Type: contract.TreeNodeActionTypeTab, Params: map[string]any{"path": "tool", "tool": name},
	}
}

// Tree lists the cluster's groups at the root, and a group's members when it is expanded. A group with more than
// treePage members ends in a "more" node that holds the next page.
func (r *Repository) Tree(ctx context.Context, parentID string) (*contract.TreeNode, error) {
	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	if parentID == "" {
		return r.rootNode(ctx, c), nil
	}

	group, page, _ := strings.Cut(parentID, ":")
	offset, _ := strconv.Atoi(page)

	var members []contract.TreeNode

	switch group {
	case indicesNode, systemNode:
		members, err = r.indexNodes(ctx, c, group == systemNode)
	case streamsNode:
		members, err = r.streamNodes(ctx, c)
	case aliasesNode:
		members, err = r.aliasNodes(ctx, c)
	default:
		return nil, contract.Invalid("unknown tree node %q", parentID)
	}

	if err != nil {
		return nil, err
	}

	node := groupNode(parentID)
	offset = min(max(offset, 0), len(members))
	end := min(offset+treePage, len(members))
	node.Children = members[offset:end]

	if left := len(members) - end; left > 0 {
		more := groupNode(group + ":" + strconv.Itoa(end))
		more.Name = fmt.Sprintf("%d more", left)
		node.Children = append(node.Children, more)
	}

	return &node, nil
}

func (r *Repository) rootNode(ctx context.Context, c *client) *contract.TreeNode {
	root := &contract.TreeNode{
		ID: fmt.Sprintf("%d@elasticsearch", r.conn.ID), Name: r.conn.Name, Type: contract.DatabaseContainerNodeType, HasChildren: true,
		ContextMenu: []contract.TreeNodeAction{
			tool("Create index", "es-create-index"), refreshAction,
		},
	}

	// Health is a hint on the node; an account without the monitor privilege still gets its tree.
	if res, err := c.get(ctx, nil, "_cluster", "health"); err == nil {
		root.Metadata = map[string]any{"health": gjson.GetBytes(res.body, "status").String()}
	}

	server := "hardDrive"
	page := func(key, title, icon string) contract.TreeNode {
		action := tool(title, key)

		return contract.TreeNode{
			ID: "#tool:" + key, Name: title, Icon: &icon, Type: contract.ServerPanelNodeType,
			Children: []contract.TreeNode{}, ContextMenu: []contract.TreeNodeAction{}, Action: &action,
		}
	}

	pages := []contract.TreeNode{
		page("es-cluster", "Health", "chart"),
		page("es-tasks", "Tasks", "wrench"),
		page("es-templates", "Templates", "code"),
		page("es-snapshots", "Snapshots", "history"),
	}
	root.Children = []contract.TreeNode{
		{
			ID: "#server", Name: "Cluster", Icon: &server, Type: contract.ServerContainerNodeType, HasChildren: true,
			ContextMenu: []contract.TreeNodeAction{}, Children: pages,
		},
		groupNode(indicesNode), groupNode(streamsNode), groupNode(aliasesNode), groupNode(systemNode),
	}

	return root
}

func groupNode(id string) contract.TreeNode {
	group, _, _ := strings.Cut(id, ":")

	menu := []contract.TreeNodeAction{refreshAction}
	if group == indicesNode {
		menu = []contract.TreeNodeAction{tool("Create index", "es-create-index"), refreshAction}
	}

	return contract.TreeNode{
		ID: id, Type: contract.TableContainerNodeType, HasChildren: true, Children: []contract.TreeNode{}, ContextMenu: menu,
		Name: map[string]string{indicesNode: "Indices", systemNode: "System indices", streamsNode: "Data streams", aliasesNode: "Aliases"}[group],
	}
}

func containerNode(name string, metadata map[string]any, index bool) contract.TreeNode {
	panel := func(key, title string) contract.TreeNodeAction {
		return contract.TreeNodeAction{
			Title: title, Name: contract.BrowseContainerAction, Type: contract.TreeNodeActionTypeTab,
			Params: map[string]any{"path": "browse", "panel": key, "containerId": name},
		}
	}

	menu := []contract.TreeNodeAction{panel("es-mapping", "Mapping")}
	if index {
		menu = append(menu, panel("es-settings", "Settings"), panel("es-aliases", "Aliases"), panel("es-stats", "Stats"))
	}

	if metadata["stream"] == true {
		menu = append(menu, panel("es-stream", "Data stream"))
	}

	menu = append(menu, panel("es-aggregate", "Aggregate"), panel("es-query", "Query tools"), copyNameAction, refreshAction)

	return contract.TreeNode{
		ID: name, Name: name, Type: contract.TableNodeType, Children: []contract.TreeNode{}, Metadata: metadata, ContextMenu: menu,
		Action: &contract.TreeNodeAction{
			Title: "Browse", Name: contract.BrowseContainerAction, Type: contract.TreeNodeActionTypeTab, Params: map[string]any{"path": "browse"},
		},
	}
}

func (r *Repository) indexNodes(ctx context.Context, c *client, system bool) ([]contract.TreeNode, error) {
	info, err := c.cluster(ctx)
	if err != nil {
		return nil, err
	}

	query := url.Values{"format": {"json"}, "bytes": {"b"}, "h": {"index,health,status,docs.count,store.size"}, "s": {"index"}}
	if info.opensearch || info.atLeast(7, 7) {
		query.Set("expand_wildcards", "all")
	}

	res, err := c.get(ctx, query, "_cat", "indices", r.pattern())
	if err != nil {
		return nil, err
	}

	nodes := []contract.TreeNode{}

	for _, row := range gjson.ParseBytes(res.body).Array() {
		name := row.Get("index").String()
		if strings.HasPrefix(name, ".") != system {
			continue
		}

		nodes = append(nodes, containerNode(name, map[string]any{
			"health": row.Get("health").String(), "status": row.Get("status").String(),
			"docs": row.Get(`docs\.count`).Int(), "size": row.Get(`store\.size`).Int(),
		}, true))
	}

	return nodes, nil
}

func (r *Repository) streamNodes(ctx context.Context, c *client) ([]contract.TreeNode, error) {
	info, err := c.cluster(ctx)
	if err != nil {
		return nil, err
	}

	if !info.opensearch && !info.atLeast(7, 9) {
		return []contract.TreeNode{}, nil
	}

	res, err := c.get(ctx, nil, "_data_stream", r.pattern())
	// A build without data streams (or without a match) answers 4xx; that is an empty group.
	if hasStatus(err, http.StatusNotFound) || hasStatus(err, http.StatusBadRequest) {
		return []contract.TreeNode{}, nil
	}

	if err != nil {
		return nil, err
	}

	nodes := []contract.TreeNode{}
	for _, row := range gjson.GetBytes(res.body, "data_streams").Array() {
		nodes = append(nodes, containerNode(row.Get("name").String(), map[string]any{
			"health": strings.ToLower(row.Get("status").String()), "stream": true,
		}, false))
	}

	return nodes, nil
}

func (r *Repository) aliasNodes(ctx context.Context, c *client) ([]contract.TreeNode, error) {
	res, err := c.get(ctx, url.Values{"format": {"json"}, "h": {"alias,index"}, "s": {"alias"}}, "_cat", "aliases")
	if err != nil {
		return nil, err
	}

	names := []string{}
	for _, row := range gjson.ParseBytes(res.body).Array() {
		names = append(names, row.Get("alias").String())
	}

	names = lo.Filter(lo.Uniq(names), func(n string, _ int) bool { return !strings.HasPrefix(n, ".") })

	return lo.Map(names, func(n string, _ int) contract.TreeNode {
		return containerNode(n, map[string]any{"alias": true}, false)
	}), nil
}

// container checks a container id names one index, alias or data stream. Patterns and lists are for the console.
func container(id string) (string, error) {
	if id == "" || id == "_all" || strings.ContainsAny(id, "*?,/#\\ \"<>|") || strings.HasPrefix(id, "_") || strings.HasPrefix(id, "-") {
		return "", contract.Invalid("invalid index %q", id)
	}

	return id, nil
}

// maxFields bounds the field list of one container; a mapping can hold thousands.
const maxFields = 2000

// Describe flattens the mapping into dotted field names, merged over every index behind an alias or data stream.
func (r *Repository) Describe(ctx context.Context, containerID string) (*contract.ContainerSpec, error) {
	name, err := container(containerID)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	res, err := c.get(ctx, nil, name, "_mapping")
	if err != nil {
		return nil, err
	}

	types := map[string][]string{}
	hasSource := true

	gjson.ParseBytes(res.body).ForEach(func(_, index gjson.Result) bool {
		mapping := index.Get("mappings")
		// 6.x puts the document type between "mappings" and its properties.
		if !mapping.Get("properties").Exists() && !mapping.Get("_source").Exists() && !mapping.Get("dynamic").Exists() {
			mapping.ForEach(func(_, typed gjson.Result) bool {
				if typed.Get("properties").Exists() {
					mapping = typed
				}

				return false
			})
		}

		if enabled := mapping.Get("_source.enabled"); enabled.Exists() && !enabled.Bool() {
			hasSource = false
		}

		flatten("", mapping.Get("properties"), types)

		return true
	})

	names := lo.Keys(types)
	slices.Sort(names)

	if len(names) > maxFields {
		names = names[:maxFields]
	}

	caps := []contract.Capability{
		contract.CapInsert, contract.CapDelete, contract.CapBulkDelete, contract.CapBulkDeletePattern, contract.CapStats,
	}
	// Without _source the stored document is gone: it can be found, but not shown, edited or copied out.
	if hasSource {
		caps = append(caps, contract.CapEdit, contract.CapDocTree, contract.CapTransfer)
	}

	return &contract.ContainerSpec{
		Fields: lo.Map(names, func(n string, _ int) contract.FieldInfo {
			return contract.FieldInfo{Name: n, Types: types[n]}
		}),
		Filter:       contract.FilterQuery,
		ListStyle:    contract.ListFlat,
		Capabilities: caps,
		Tools:        []contract.ToolID{},
		CreateKinds:  []contract.CreateKind{{ID: "document", Label: "Document", View: contract.ViewDocument}},
	}, nil
}

func flatten(prefix string, properties gjson.Result, out map[string][]string) {
	properties.ForEach(func(key, field gjson.Result) bool {
		name := prefix + key.String()

		if kind := field.Get("type").String(); kind != "" && !slices.Contains(out[name], kind) {
			out[name] = append(out[name], kind)
		}

		flatten(name+".", field.Get("properties"), out)
		flatten(name+".", field.Get("fields"), out)

		return true
	})
}

// Stats reports the documents and size of one container, over all of its indices.
func (r *Repository) Stats(ctx context.Context, containerID string) (*contract.ContainerStats, error) {
	name, err := container(containerID)
	if err != nil {
		return nil, err
	}

	c, err := r.client(ctx)
	if err != nil {
		return nil, err
	}
	defer r.release(c)

	res, err := c.get(ctx, nil, name, "_stats", "docs,store")
	if err != nil {
		return nil, err
	}

	// _stats counts every nested object as a document of its own; _count gives the number the user knows.
	count, err := c.get(ctx, nil, name, "_count")
	if err != nil {
		return nil, err
	}

	all := gjson.GetBytes(res.body, "_all")
	out := &contract.ContainerStats{
		Count: gjson.GetBytes(count.body, "count").Int(), Size: all.Get("primaries.store.size_in_bytes").Int(),
		StorageSize: all.Get("total.store.size_in_bytes").Int(), Indexes: []contract.IndexInfo{},
	}

	if out.Count > 0 {
		out.AvgObjSize = out.Size / out.Count
	}

	return out, nil
}
