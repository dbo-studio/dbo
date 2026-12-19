import type { EventFor } from '@/types';
import { useLatestRef } from '@/hooks/useLatestRef';
import { type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ResizableXBoxStyled } from './ResizableXBox.styled';
import ResizableToggle from './ResizableToggle';
import type { ResizableBoxXProps } from './types';

const MIN_WIDTH = 50;

export default function ResizableXBox({
  direction,
  width,
  maxWidth,
  defaultWidth,
  widthOverride,
  sx,
  children,
  onChange
}: ResizableBoxXProps): JSX.Element {
  const [boxWidth, setBoxWidth] = useState(width);
  const [isResizing, setIsResizing] = useState(false);
  const [prevWidth, setPrevWidth] = useState(width);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const boxWidthRef = useLatestRef(boxWidth);
  const maxWidthRef = useLatestRef(maxWidth);
  const onChangeRef = useLatestRef(onChange);

  // Follow the prop (reset, restored setting) unless the user is dragging.
  if (prevWidth !== width) {
    setPrevWidth(width);
    if (!isResizing) setBoxWidth(width);
  }

  // The drag writes width straight to the element (no React render, no new CSS class per pixel).
  // Once the drag ends and the committed width renders, drop the inline override.
  useLayoutEffect(() => {
    if (!isResizing) boxRef.current?.style.removeProperty('width');
  }, [isResizing, boxWidth]);

  useEffect(() => (): void => cleanupRef.current?.(), []);

  const handleMouseDown = (event: EventFor<'div', 'onMouseDown'>): void => {
    event.preventDefault();
    cleanupRef.current?.();

    const startX = event.clientX;
    const startWidth = boxWidthRef.current;
    let currentWidth = startWidth;
    let frame = 0;

    const apply = (): void => {
      frame = 0;
      boxRef.current?.style.setProperty('width', `${currentWidth}px`);
    };

    const handleMouseMove = (moveEvent: MouseEvent): void => {
      const delta = moveEvent.clientX - startX;
      const newWidth = Math.max(direction === 'ltr' ? startWidth - delta : startWidth + delta, MIN_WIDTH);
      const max = maxWidthRef.current;
      if (max && newWidth > max) return;

      currentWidth = newWidth;
      if (!frame) frame = requestAnimationFrame(apply);
    };

    const stop = (): void => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      if (frame) cancelAnimationFrame(frame);
      cleanupRef.current = null;
    };

    const handleMouseUp = (): void => {
      stop();
      const max = maxWidthRef.current;
      const finalWidth = max && currentWidth > max ? max : currentWidth;
      setBoxWidth(finalWidth);
      setIsResizing(false);
      onChangeRef.current?.(finalWidth);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    cleanupRef.current = stop;
    setIsResizing(true);
  };

  return (
    <ResizableXBoxStyled ref={boxRef} boxWidth={widthOverride ?? boxWidth} animate={!isResizing} sx={sx}>
      <ResizableToggle
        onMouseDown={handleMouseDown}
        onDoubleClick={
          defaultWidth === undefined
            ? undefined
            : (): void => {
                setBoxWidth(defaultWidth);
                onChange?.(defaultWidth);
              }
        }
        direction={direction}
      />
      {children}
    </ResizableXBoxStyled>
  );
}
