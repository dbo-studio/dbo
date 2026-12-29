package serviceAiChangeset

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	serviceSchema "github.com/dbo-studio/dbo/internal/service/schema"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

func decodeOps(rows []*model.AiChangesetOp) ([]dto.SchemaChangeOp, error) {
	ops := make([]dto.SchemaChangeOp, len(rows))

	for i, row := range rows {
		if err := json.Unmarshal([]byte(row.OpJSON), &ops[i]); err != nil {
			return nil, err
		}
	}

	return ops, nil
}

// changesetToResponse maps a stored changeset. The diagram overlay only shows
// ops that still wait for the user: rejected ones never happen and applied ones
// are already part of the live schema.
func changesetToResponse(changeset *model.AiChangeset, connectionType string) (*dto.AiChangesetResponse, error) {
	rows := lo.Map(changeset.Ops, func(_ model.AiChangesetOp, i int) *model.AiChangesetOp { return &changeset.Ops[i] })

	ops, err := decodeOps(rows)
	if err != nil {
		return nil, err
	}

	var open, applied []dto.SchemaChangeOp

	for i, row := range rows {
		switch row.Status {
		case model.AiChangesetOpApplied:
			applied = append(applied, ops[i])
		case model.AiChangesetOpRejected:
		default:
			open = append(open, ops[i])
		}
	}

	// A MongoDB or Redis change is statements: no tables, no diagram, and the undo is what each write captured.
	if contract.IsNoSQL(connectionType) {
		undo := nosqlUndoStatements(changeset)

		return &dto.AiChangesetResponse{
			ID:           changeset.ID,
			ChatID:       changeset.ChatID,
			ConnectionID: int32(changeset.ConnectionID),
			Database:     changeset.Database,
			Schema:       changeset.Schema,
			Version:      openVersion(changeset),
			Ops: lo.Map(rows, func(row *model.AiChangesetOp, i int) dto.AiChangesetOp {
				return dto.AiChangesetOp{
					Position:       row.Position,
					Status:         string(row.Status),
					Error:          row.Error,
					UndoNote:       row.UndoNote,
					SchemaChangeOp: ops[i],
				}
			}),
			// The client reads these as lists, so they are empty lists, never null.
			DiagramOps: []dto.DiagramOp{},
			UndoSQL:    lo.Ternary(len(undo) > 0, undo, []string{}),
		}, nil
	}

	return &dto.AiChangesetResponse{
		ID:           changeset.ID,
		ChatID:       changeset.ChatID,
		ConnectionID: int32(changeset.ConnectionID),
		Database:     changeset.Database,
		Schema:       changeset.Schema,
		Version:      openVersion(changeset),
		Ops: lo.Map(rows, func(row *model.AiChangesetOp, i int) dto.AiChangesetOp {
			return dto.AiChangesetOp{
				Position:       row.Position,
				Status:         string(row.Status),
				Error:          row.Error,
				TableID:        serviceSchema.TableNodeID(connectionType, changeset.Database, changeset.Schema, ops[i].Table),
				UndoNote:       lo.Ternary(slices.Contains(dto.SchemaChangeLossyOps, ops[i].Op), lossyNote, row.UndoNote),
				SchemaChangeOp: ops[i],
			}
		}),
		DiagramOps: serviceSchema.ChangeDiagramOps(connectionType, changeset.Database, changeset.Schema, open),
		UndoSQL:    undoStatements(changeset, connectionType, applied),
	}, nil
}

// lossyNote says why an op that drops or retypes something cannot be undone.
const lossyNote = "it loses what was there before"

// opLabel is a short description of an op for the agent prompt.
func opLabel(op dto.SchemaChangeOp) string {
	switch op.Op {
	case dto.SchemaChangeWrite, dto.SchemaChangeUndo:
		return op.Op + " " + strings.TrimSpace(op.SQL)
	case dto.SchemaChangeCreateDatabase, dto.SchemaChangeCreateSchema:
		return op.Op + " " + op.Name
	case dto.SchemaChangeAddColumn, dto.SchemaChangeAlterColumn:
		return op.Op + " " + op.Table + "." + op.Column.Name
	case dto.SchemaChangeDropColumn:
		return op.Op + " " + op.Table + "." + op.ColumnName
	case dto.SchemaChangeRenameColumn:
		return op.Op + " " + op.Table + "." + op.ColumnName + " to " + op.Name
	case dto.SchemaChangeRenameTable:
		return op.Op + " " + op.Table + " to " + op.Name
	case dto.SchemaChangeCreateView, dto.SchemaChangeDropView:
		return op.Op + " " + op.Name
	case dto.SchemaChangeAddCheck, dto.SchemaChangeDropConstraint:
		return op.Op + " " + op.Table + "." + op.Name
	case dto.SchemaChangeAddIndex:
		return op.Op + " " + op.Table + "(" + strings.Join(op.IndexColumns, ", ") + ")"
	default:
		return op.Op + " " + op.Table
	}
}

// openVersion hashes the ops an apply would run now.
func openVersion(changeset *model.AiChangeset) string {
	hash := sha256.New()

	for _, op := range changeset.Ops {
		if isOpenStatus(op.Status) {
			fmt.Fprintf(hash, "%d:%s\n", op.Position, op.OpJSON)
		}
	}

	return hex.EncodeToString(hash.Sum(nil))[:16]
}

// isOpenStatus reports whether an op still waits for the user: not rejected, not applied.
func isOpenStatus(status model.AiChangesetOpStatus) bool {
	return status != model.AiChangesetOpRejected && status != model.AiChangesetOpApplied
}

// undoStatements takes back what a changeset applied: its data changes first, newest first
// (they ran last), then its schema changes.
func undoStatements(changeset *model.AiChangeset, connectionType string, applied []dto.SchemaChangeOp) []string {
	data := lo.FilterMap(changeset.Ops, func(op model.AiChangesetOp, _ int) (string, bool) {
		return op.UndoSQL, op.Status == model.AiChangesetOpApplied && op.UndoSQL != ""
	})
	slices.Reverse(data)

	return append(data, serviceSchema.CompensatingSQL(connectionType, changeset.Database, changeset.Schema, applied)...)
}
