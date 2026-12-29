import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import type { TreeNodeType } from '@/types/Tree';
import locales from '@/locales';
import { Box, CircularProgress } from '@mui/material';
import { type JSX, memo } from 'react';
import HighlightedName from '../HighlightedName/HighlightedName';
import { NodeLabel, NodeName, NodeRowContent, NodeToggleSlot, TreeSpinnerStyled } from '../ObjectTreeView.styled';
import RenameField from '../RenameField/RenameField';
import { TreeRowPosition } from './TreeRow.styled';

export type TreeRowProps = {
  node: TreeNodeType;
  level: number;
  posInSet: number;
  setSize: number;
  top: number;
  isExpanded: boolean;
  isSelected: boolean;
  isActive: boolean;
  isTabStop: boolean;
  isFocused: boolean;
  isRefreshing: boolean;
  isRenaming: boolean;
  reveal: boolean;
  searchTerm: string;
  rowRef: (id: string, element: HTMLDivElement | null) => void;
  onClick: (event: React.MouseEvent, node: TreeNodeType) => void;
  onDoubleClick: (event: React.MouseEvent, node: TreeNodeType) => void;
  onContextMenu: (event: React.MouseEvent, node: TreeNodeType) => void;
  onToggle: (node: TreeNodeType) => void;
  onRenameCommit: (node: TreeNodeType, name: string) => void;
  onRenameCancel: () => void;
};

const HEALTH_COLOR: Record<string, string | undefined> = {
  green: 'success.main',
  yellow: 'warning.main',
  red: 'error.main'
};

const slug = (name: string): string => name.toLowerCase().replace(/\s+/g, '-');

function TreeRow({
  node,
  level,
  posInSet,
  setSize,
  top,
  isExpanded,
  isSelected,
  isActive,
  isTabStop,
  isFocused,
  isRefreshing,
  isRenaming,
  reveal,
  searchTerm,
  rowRef,
  onClick,
  onDoubleClick,
  onContextMenu,
  onToggle,
  onRenameCommit,
  onRenameCancel
}: TreeRowProps): JSX.Element {
  const hasChildren = Boolean(node.hasChildren);
  const health = HEALTH_COLOR[String(node.metadata?.health)];

  return (
    <TreeRowPosition top={top}>
      <NodeLabel
        ref={(element: HTMLDivElement | null): void => rowRef(node.id, element)}
        role='treeitem'
        tabIndex={isTabStop ? 0 : -1}
        aria-level={level + 1}
        aria-setsize={setSize}
        aria-posinset={posInSet}
        aria-expanded={hasChildren ? isExpanded : undefined}
        aria-selected={isSelected}
        aria-label={`${node.name} (${node.type})`}
        data-testid={`tree-node-${slug(node.name)}`}
        data-node-id={node.id}
        data-level={level}
        data-depth={level}
        data-state={hasChildren ? (isExpanded ? 'open' : 'closed') : undefined}
        data-selected={isSelected || undefined}
        data-active={isActive || undefined}
        level={level}
        isSelected={isSelected}
        isFocused={isActive && isFocused}
        reveal={reveal}
        style={reveal ? { animationDelay: `${Math.min(posInSet, 12) * 12}ms` } : undefined}
        onClick={(event): void => onClick(event, node)}
        onDoubleClick={(event): void => onDoubleClick(event, node)}
        onContextMenu={(event): void => onContextMenu(event, node)}
      >
        <NodeRowContent>
          <NodeToggleSlot
            expanded={isExpanded}
            onClick={
              hasChildren
                ? (event): void => {
                    event.stopPropagation();
                    onToggle(node);
                  }
                : undefined
            }
          >
            {hasChildren && <CustomIcon type='chevronRight' size='s' />}
          </NodeToggleSlot>
          {node.icon && <CustomIcon type={node.icon as keyof typeof IconTypes} size='s' />}
          {isRenaming ? (
            <RenameField node={node} onCommit={onRenameCommit} onCancel={onRenameCancel} />
          ) : (
            <NodeName>
              <HighlightedName name={node.name} term={searchTerm.trim()} />
            </NodeName>
          )}
          {health && (
            <Box
              component='span'
              role='img'
              aria-label={`${locales.es_health}: ${String(node.metadata?.health)}`}
              title={String(node.metadata?.health)}
              data-testid='tree-health'
              data-health={String(node.metadata?.health)}
              sx={{ width: 8, height: 8, ml: 0.75, flexShrink: 0, borderRadius: '50%', bgcolor: health }}
            />
          )}
          {isRefreshing && (
            <TreeSpinnerStyled>
              <CircularProgress size={10} aria-label={locales.tree_loading} />
            </TreeSpinnerStyled>
          )}
        </NodeRowContent>
      </NodeLabel>
    </TreeRowPosition>
  );
}

export default memo(TreeRow);
