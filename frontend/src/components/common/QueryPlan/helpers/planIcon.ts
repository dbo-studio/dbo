import type { IconProps } from '@/components/base/CustomIcon/types';
import type { PlanKind } from '@/types';

const ICONS: Record<PlanKind, IconProps['type']> = {
  fullScan: 'grid',
  indexScan: 'key',
  join: 'link',
  loopJoin: 'refresh',
  sort: 'sort',
  aggregate: 'chart',
  filter: 'filter',
  limit: 'minus',
  write: 'edit',
  store: 'database',
  other: 'chevronRight'
};

export const planIcon = (kind: PlanKind): IconProps['type'] => ICONS[kind];
