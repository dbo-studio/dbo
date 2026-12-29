import type { DashboardType, ReportCardType, DashboardFilter, FilterTarget } from '@/api/dashboard/types';
import { questionParams } from '@/core/charts/chartSpec';

export const filterTargets = (board: DashboardType) =>
  board.cards.flatMap((card) =>
    !card.question
      ? []
      : questionParams(card.question.sql).map((param) => ({
          card,
          param,
          target: { cardId: card.id, param: param.name }
        }))
  );

export const sameTarget = (a: FilterTarget, b: FilterTarget): boolean => a.cardId === b.cardId && a.param === b.param;

// Legacy boards link matching names until the user saves explicit assignments.
export function boardFilters(board: DashboardType): DashboardFilter[] {
  if (board.filters) return board.filters;
  const inferred = new Map<string, DashboardFilter>();
  for (const { card, param, target } of filterTargets(board)) {
    const current = inferred.get(param.name) ?? {
      name: param.name,
      type: param.type || 'text',
      default: '',
      required: param.type !== 'field',
      targets: []
    };
    current.targets.push(target);
    current.default = card.question.params?.[param.name] ?? current.default;
    inferred.set(param.name, current);
  }
  return [...inferred.values()];
}

export function cardFilters(card: ReportCardType, definitions: DashboardFilter[], values: Record<string, string>) {
  const params = { ...card.question.params };
  const required: string[] = [];
  for (const filter of definitions) {
    const value = values[filter.name] ?? filter.default;
    for (const target of filter.targets) {
      if (target.cardId !== card.id) continue;
      if (filter.required && !value) required.push(filter.name);
      if (value || filter.required || filter.type === 'field') params[target.param] = value;
    }
  }
  return { params, required };
}
