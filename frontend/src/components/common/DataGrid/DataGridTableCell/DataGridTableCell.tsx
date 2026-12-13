import clsx from 'clsx';
import { JSX, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import DateTimePicker from '@/components/base/DateTimePicker/DateTimePicker';
import { nextBooleanCellValue, parseBooleanCellValue } from '@/core/utils/dataGrid';
import { formatCellDisplayValue, isComplexMappedType, valueToEditorString } from '@/core/utils/dataValue';
import locales from '@/locales';
import {
  CellContainer,
  CellContent,
  CellInput,
  CellNullStyled,
  CellNumberStyled,
  CellSelect,
  FkCellView,
  FkLookupButton,
  HighlightedTextMatch
} from '../DataGrid.styled';
import { FkCellEditor } from '../FkCellEditor/FkCellEditor';
import GridCheckbox from '../GridCheckbox';
import { isForeignKeyPickerColumn } from '../hooks/fkColumn';
import { useCellEditing } from '../hooks/useCellEditing';
import { useCellSelection } from '../hooks/useCellSelection';
import type { DataGridTableCellProps } from '../types';
import { isEnter } from '@/core/utils/keyboard';

export const DataGridTableCell = memo(
  function DataGridTableCell({
    row,
    rowIndex,
    columnId,
    column,
    value,
    editable,
    searchTerm,
    isSearchMatch,
    isCurrentMatch,
    displayTimeZone = 'stored'
  }: DataGridTableCellProps): JSX.Element {
    const mappedType = column?.mappedType ?? 'string';
    const isNull = value === null || value === undefined;
    const isComplex =
      isComplexMappedType(mappedType) ||
      (typeof value === 'object' && value !== null && !Array.isArray(value) && '__dbo' in value);
    const displayValue = formatCellDisplayValue(value, column, displayTimeZone);
    const editorString = valueToEditorString(value);
    const title = isComplex
      ? displayValue
      : displayValue === editorString
        ? editorString
        : locales.grid_time_zone_stored_value.replace('{value}', editorString);
    const isFkPicker = isForeignKeyPickerColumn(column);
    const cellTestId = isFkPicker ? 'grid-cell-fk-value' : 'grid-cell';
    const [fkLookupOpen, setFkLookupOpen] = useState(false);
    const skipFkInputBlurRef = useRef(false);

    const { inputRef, handleRowChange, commitValue, commitFields } = useCellEditing(row, columnId);
    const { handleClick, isEditing, setIsEditing } = useCellSelection(row, rowIndex, columnId, editable);

    const handleCellClick = useCallback(
      (event: React.MouseEvent): void => {
        handleClick(event);
      },
      [handleClick]
    );

    const highlightedContent = useMemo(() => {
      if (!searchTerm || !isSearchMatch) {
        if (isNull) {
          return <CellNullStyled>NULL</CellNullStyled>;
        }
        return <span>{displayValue}</span>;
      }

      const searchLower = searchTerm.toLowerCase();
      const valueLower = displayValue.toLowerCase();
      const parts: Array<{ text: string; isMatch: boolean; start: number }> = [];
      let lastIndex = 0;
      let index = valueLower.indexOf(searchLower, lastIndex);

      while (index !== -1) {
        if (index > lastIndex) {
          parts.push({ text: displayValue.substring(lastIndex, index), isMatch: false, start: lastIndex });
        }
        parts.push({
          text: displayValue.substring(index, index + searchTerm.length),
          isMatch: true,
          start: index
        });
        lastIndex = index + searchTerm.length;
        index = valueLower.indexOf(searchLower, lastIndex);
      }

      if (lastIndex < displayValue.length) {
        parts.push({ text: displayValue.substring(lastIndex), isMatch: false, start: lastIndex });
      }

      return (
        <span>
          {parts.map((part) => (
            <HighlightedTextMatch
              key={`${rowIndex}-${columnId}-${part.start}`}
              className={clsx({
                'is-match': part.isMatch,
                'is-current-match': part.isMatch && isCurrentMatch
              })}
            >
              {part.text}
            </HighlightedTextMatch>
          ))}
        </span>
      );
    }, [searchTerm, displayValue, isSearchMatch, isCurrentMatch, rowIndex, columnId, isNull]);

    useEffect(() => {
      if (isEditing && inputRef.current && !(isFkPicker && fkLookupOpen)) {
        requestAnimationFrame(() => {
          inputRef.current?.focus({ preventScroll: true });
          inputRef.current?.select();
        });
      }
    }, [isEditing, inputRef, isFkPicker, fkLookupOpen]);

    const handleInputBlur = useCallback(
      (e: React.FocusEvent<HTMLInputElement | HTMLSelectElement>): void => {
        if (skipFkInputBlurRef.current) {
          skipFkInputBlurRef.current = false;
          return;
        }
        setIsEditing(false);
        setFkLookupOpen(false);
        if (mappedType === 'number') {
          const trimmed = e.target.value.trim();
          if (trimmed === '') {
            commitValue(null);
            return;
          }
          commitValue(trimmed);
          return;
        }
        if (mappedType === 'boolean') {
          return;
        }
        handleRowChange(e);
      },
      [setIsEditing, handleRowChange, mappedType, commitValue]
    );

    const openFkLookup = useCallback(
      (event: React.MouseEvent): void => {
        event.stopPropagation();
        event.preventDefault();
        if (!editable) {
          return;
        }
        skipFkInputBlurRef.current = true;
        setFkLookupOpen(true);
        setIsEditing(true);
      },
      [editable, setIsEditing]
    );

    const cellClassName = useMemo(
      () =>
        clsx({
          'is-current-match': isCurrentMatch,
          'is-number': mappedType === 'number',
          'is-null': isNull
        }),
      [isCurrentMatch, mappedType, isNull]
    );

    if (mappedType === 'boolean' && editable) {
      const boolState = parseBooleanCellValue(value);
      return (
        <CellContainer onClick={handleCellClick} className={cellClassName} data-testid='grid-cell-boolean'>
          <GridCheckbox
            checked={boolState === true}
            indeterminate={boolState === null}
            aria-label={columnId}
            aria-checked={boolState === null ? 'mixed' : boolState === true}
            onChange={(): void => {
              commitValue(nextBooleanCellValue(value));
            }}
          />
        </CellContainer>
      );
    }

    if (isEditing && editable && !isComplex) {
      if (isFkPicker && column && fkLookupOpen) {
        return (
          <CellContainer className={cellClassName}>
            <FkCellEditor
              column={column}
              value={value}
              onCommitFields={(updates): void => {
                commitFields(updates);
                setFkLookupOpen(false);
                setIsEditing(false);
              }}
              onCancel={(): void => {
                setFkLookupOpen(false);
                setIsEditing(false);
              }}
            />
          </CellContainer>
        );
      }

      if (isFkPicker) {
        return (
          <CellContainer className={cellClassName} data-testid={cellTestId}>
            <FkCellView>
              <CellInput
                ref={inputRef}
                type={mappedType === 'number' ? 'number' : 'text'}
                defaultValue={editorString}
                onBlur={handleInputBlur}
                onKeyDown={(e): void => {
                  if (isEnter(e) || e.key === 'Escape') {
                    e.currentTarget.blur();
                  }
                }}
                style={{ flex: 1, minWidth: 0, ...(mappedType === 'number' ? { textAlign: 'right' } : {}) }}
              />
              <FkLookupButton
                type='button'
                title='Look up foreign key'
                aria-label='Look up foreign key'
                data-testid='grid-fk-lookup-button'
                onClick={openFkLookup}
                onMouseDown={(event): void => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
              >
                <CustomIcon type='search' size='xs' />
              </FkLookupButton>
            </FkCellView>
          </CellContainer>
        );
      }

      if (mappedType === 'enum' && column?.enumValues && column.enumValues.length > 0) {
        return (
          <CellSelect
            autoFocus
            defaultValue={editorString}
            onBlur={handleInputBlur}
            onChange={(e): void => {
              commitValue(e.target.value === '' ? null : e.target.value);
              setIsEditing(false);
            }}
            data-testid='grid-cell-enum'
          >
            {!column.notNull && <option value=''>NULL</option>}
            {column.enumValues.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </CellSelect>
        );
      }

      if (mappedType === 'date' || mappedType === 'time' || mappedType === 'datetime') {
        return (
          <DateTimePicker
            variant='cell'
            mode={mappedType}
            value={value}
            inputRef={inputRef}
            onCommit={(next): void => {
              commitValue(next);
            }}
            onCancelEdit={(): void => {
              setIsEditing(false);
            }}
          />
        );
      }

      return (
        <CellInput
          ref={inputRef}
          type={mappedType === 'number' ? 'number' : 'text'}
          defaultValue={editorString}
          onBlur={handleInputBlur}
          onKeyDown={(e): void => {
            if (isEnter(e) || e.key === 'Escape') {
              e.currentTarget.blur();
            } else if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
              // Keep caret keys inside the input; the scroll container must not see them.
              e.stopPropagation();
            }
          }}
          style={mappedType === 'number' ? { textAlign: 'right' } : undefined}
          data-testid={mappedType === 'json' ? 'grid-cell-json' : undefined}
        />
      );
    }

    const content =
      mappedType === 'number' && !isNull ? (
        <CellNumberStyled>{highlightedContent}</CellNumberStyled>
      ) : (
        highlightedContent
      );

    return (
      <CellContainer onClick={handleCellClick} className={cellClassName} data-testid={cellTestId} title={title}>
        <CellContent>{content}</CellContent>
      </CellContainer>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.value === nextProps.value &&
      prevProps.rowIndex === nextProps.rowIndex &&
      prevProps.columnId === nextProps.columnId &&
      prevProps.column?.mappedType === nextProps.column?.mappedType &&
      prevProps.column?.editable === nextProps.column?.editable &&
      prevProps.column?.notNull === nextProps.column?.notNull &&
      prevProps.column?.enumValues === nextProps.column?.enumValues &&
      prevProps.column?.isForeignKey === nextProps.column?.isForeignKey &&
      prevProps.column?.referencedSchema === nextProps.column?.referencedSchema &&
      prevProps.column?.referencedTable === nextProps.column?.referencedTable &&
      prevProps.column?.referencedColumns === nextProps.column?.referencedColumns &&
      prevProps.column?.localColumns === nextProps.column?.localColumns &&
      prevProps.editable === nextProps.editable &&
      prevProps.searchTerm === nextProps.searchTerm &&
      prevProps.isSearchMatch === nextProps.isSearchMatch &&
      prevProps.isCurrentMatch === nextProps.isCurrentMatch &&
      prevProps.displayTimeZone === nextProps.displayTimeZone &&
      prevProps.column?.type === nextProps.column?.type
    );
  }
);
