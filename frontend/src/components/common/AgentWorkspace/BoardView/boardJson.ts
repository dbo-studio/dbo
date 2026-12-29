import api from '@/api';
import type { CardLayout, DashboardType } from '@/api/dashboard/types';
import { CHART_TYPES } from '@/core/charts/chartSpec';
import { tools } from '@/core/utils';
import * as v from 'valibot';

/** A board as a file: its name and, per card, the report's query and chart. Ids stay out, so it imports anywhere. */
const boardFileSchema = v.object({
  version: v.literal(1),
  tabs: v.optional(
    v.pipe(
      v.array(
        v.object({
          id: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
          name: v.pipe(v.string(), v.minLength(1), v.maxLength(255))
        })
      ),
      v.minLength(1),
      v.maxLength(100)
    )
  ),
  filters: v.optional(
    v.array(
      v.object({
        tabId: v.optional(v.string()),
        name: v.pipe(v.string(), v.regex(/^[a-zA-Z_]\w{0,99}$/)),
        type: v.picklist(['text', 'number', 'boolean', 'date', 'field', 'range']),
        default: v.string(),
        required: v.boolean(),
        targets: v.array(v.object({ card: v.pipe(v.number(), v.integer(), v.minValue(0)), param: v.string() }))
      })
    )
  ),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  cards: v.pipe(
    v.array(
      v.union([
        v.object({
          tabId: v.optional(v.string()),
          width: v.picklist([1, 2]),
          x: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(11))),
          y: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
          w: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(12))),
          h: v.optional(v.pipe(v.number(), v.integer(), v.minValue(2), v.maxValue(24))),

          kind: v.picklist(['heading', 'markdown']),
          content: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(20000))
        }),
        v.object({
          tabId: v.optional(v.string()),
          width: v.picklist([1, 2]),
          x: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(11))),
          y: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
          w: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(12))),
          h: v.optional(v.pipe(v.number(), v.integer(), v.minValue(2), v.maxValue(24))),
          clickAction: v.optional(
            v.object({
              kind: v.picklist(['filter', 'detail']),
              column: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
              param: v.pipe(v.string(), v.regex(/^[A-Za-z_]\w{0,99}$/)),
              card: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)))
            })
          ),
          question: v.object({
            name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
            sql: v.pipe(v.string(), v.minLength(1), v.maxLength(20000)),
            database: v.optional(v.string()),
            schema: v.optional(v.string()),
            chart: v.object({
              type: v.picklist(CHART_TYPES),
              x: v.optional(v.string()),
              y: v.array(v.string()),
              stacked: v.optional(v.boolean()),
              group: v.optional(v.string()),
              size: v.optional(v.string()),
              goal: v.optional(v.number()),
              format: v.optional(v.picklist(['number', 'percent', 'currency'])),
              decimals: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(12))),
              currency: v.optional(v.string()),
              xLabel: v.optional(v.string()),
              yLabel: v.optional(v.string()),
              sort: v.optional(v.picklist(['none', 'x', 'y-asc', 'y-desc'])),
              limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)))
            }),
            params: v.optional(v.record(v.string(), v.string()))
          })
        })
      ])
    ),
    v.maxLength(100)
  )
});

type BoardFile = v.InferOutput<typeof boardFileSchema>;

export function exportBoard(board: DashboardType): void {
  const file: BoardFile = {
    version: 1,
    tabs: board.tabs,
    filters: board.filters?.map((filter) => ({
      ...filter,
      targets: filter.targets.map((target) => ({
        card: board.cards.findIndex((card) => card.id === target.cardId),
        param: target.param
      }))
    })),
    name: board.name,
    cards: board.cards.map((card) => {
      if (card.kind)
        return {
          kind: card.kind,
          content: card.content,
          tabId: card.tabId,
          width: card.width,
          x: card.x,
          y: card.y,
          w: card.w,
          h: card.h
        };
      const { width, question, x, y, w, h, tabId } = card;
      return {
        x,
        y,
        w,
        h,
        tabId,
        width,
        clickAction: card.clickAction && {
          kind: card.clickAction.kind,
          column: card.clickAction.column,
          param: card.clickAction.param,
          card: card.clickAction.cardId
            ? board.cards.findIndex((item) => item.id === card.clickAction?.cardId)
            : undefined
        },
        question: {
          name: question.name,
          sql: question.sql,
          database: question.database,
          schema: question.schema,
          chart: question.chart,
          params: question.params
        }
      };
    })
  };

  tools.fileDownload(
    new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
    `${board.name}.dashboard.json`
  );
}

/** Recreates a board file on a connection: each card's report is saved anew, then pinned in order. */
export async function importBoard(connectionId: number, text: string): Promise<DashboardType> {
  const file = v.parse(boardFileSchema, JSON.parse(text));
  if (file.filters?.some((filter) => filter.targets.some((target) => target.card >= file.cards.length)))
    throw new Error('Unknown filter target');
  const tabIds = new Set(file.tabs?.map((tab) => tab.id) ?? ['main']);
  if (
    (file.tabs && tabIds.size !== file.tabs.length) ||
    file.cards.some((card) => card.tabId && !tabIds.has(card.tabId))
  )
    throw new Error('Invalid dashboard tab');
  for (const item of file.cards) {
    if ('question' in item && item.clickAction?.kind === 'detail') {
      const target = item.clickAction.card;
      if (target === undefined || !file.cards[target] || !('question' in file.cards[target]))
        throw new Error('Invalid detail report');
    }
  }
  const cells = file.cards.map(({ x, y, w, h }) => {
    if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
    if (x + w > 12) throw new Error('Invalid card layout');
    return { x, y, w, h };
  });
  let board = await api.dashboard.createDashboard(connectionId, file.name);
  const layout: CardLayout[] = [];
  let x = 0,
    y = 0,
    bottom = 0;
  for (const [index, card] of file.cards.entries()) {
    let pinned;
    if ('kind' in card) {
      const before = new Set(board.cards.map((item) => item.id));
      board = await api.dashboard.addTextCard(board.id, { kind: card.kind, content: card.content });
      pinned = board.cards.find((item) => !before.has(item.id));
    } else {
      const question = await api.question.createQuestion({ connectionId, ...card.question });
      board = await api.dashboard.pinToDashboard(board.id, question.id);
      pinned = board.cards.find((item) => item.question?.id === question.id);
    }
    if (!pinned) throw new Error('Missing pinned report');
    const w = card.width * 6;
    if (x + w > 12) {
      x = 0;
      y = bottom;
    }
    const cell = cells[index] ?? { x, y, w, h: 4 };
    layout.push({ id: pinned.id, tabId: card.tabId ?? file.tabs?.[0].id ?? 'main', ...cell });
    x = cell.x + cell.w;
    bottom = Math.max(bottom, cell.y + cell.h);
  }
  if (layout.length || file.tabs) board = await api.dashboard.updateLayout(board.id, layout, file.tabs);
  if (file.filters) {
    const filters = file.filters.map((filter) => ({
      ...filter,
      targets: filter.targets.map(({ card, param }) => ({ cardId: layout[card].id, param }))
    }));
    board = await api.dashboard.updateFilters(board.id, filters);
  }
  for (const [index, item] of file.cards.entries()) {
    if (!('question' in item) || !item.clickAction) continue;
    const { card, kind, column, param } = item.clickAction;
    board = await api.dashboard.setCardAction(board.id, layout[index].id, {
      kind,
      column,
      param,
      cardId: kind === 'detail' && card !== undefined ? layout[card].id : undefined
    });
  }
  return board;
}
