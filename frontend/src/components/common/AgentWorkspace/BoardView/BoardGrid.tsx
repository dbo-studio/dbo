import type { CardLayout } from '@/api/dashboard/types';
import { type JSX, type ReactNode } from 'react';
import GridLayout, { useContainerWidth, noCompactor, type Layout } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';

const ROW_HEIGHT = 56;
const GAP = 8;
export const plotHeight = (rows: number): number => rows * (ROW_HEIGHT + GAP) - GAP - 48;

type Props<T extends CardLayout> = {
  cards: T[];
  onCommit?: (cards: CardLayout[]) => void;
  children: (card: T) => ReactNode;
};

/** Shared and editable boards use the same coordinates, including intentional gaps. */
export default function BoardGrid<T extends CardLayout>({ cards, onCommit, children }: Props<T>): JSX.Element {
  const { width, containerRef, mounted } = useContainerWidth();
  const layout = cards.map(({ id, x, y, w, h }) => ({ i: String(id), x, y, w, h, minW: 2, minH: 2, maxH: 24 }));
  const commit = (next: Layout): void => onCommit?.(next.map(({ i, x, y, w, h }) => ({ id: Number(i), x, y, w, h })));
  return (
    <div ref={containerRef} style={{ width: '100%', flexShrink: 0 }} data-testid='dashboard-grid'>
      {mounted && (
        <GridLayout
          width={width}
          layout={layout}
          gridConfig={{ cols: 12, rowHeight: ROW_HEIGHT, margin: [GAP, GAP], containerPadding: [0, 0] }}
          compactor={noCompactor}
          dragConfig={{ enabled: !!onCommit, handle: '.board-drag' }}
          resizeConfig={{ enabled: !!onCommit, handles: onCommit ? ['se'] : [] }}
          onDragStop={commit}
          onResizeStop={commit}
        >
          {cards.map((card) => (
            <div key={card.id} data-grid-id={card.id}>
              {children(card)}
            </div>
          ))}
        </GridLayout>
      )}
    </div>
  );
}
