import type { EventFor } from '@/types';
import { useLatestRef } from '@/hooks/useLatestRef';
import { type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ResizableYBoxStyled } from './ResizableYBox.styled';
import ResizableToggle from './ResizableToggle';
import type { ResizableBoxYProps } from './types';

const MIN_HEIGHT = 50;

export default function ResizableYBox({
  direction,
  height,
  maxHeight,
  children,
  onChange
}: ResizableBoxYProps): JSX.Element {
  const [boxHeight, setBoxHeight] = useState(height);
  const [isResizing, setIsResizing] = useState(false);
  const [prevHeight, setPrevHeight] = useState(height);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const boxHeightRef = useLatestRef(boxHeight);
  const maxHeightRef = useLatestRef(maxHeight);
  const onChangeRef = useLatestRef(onChange);

  // Follow the prop (maximize, restore) unless the user is dragging.
  if (prevHeight !== height) {
    setPrevHeight(height);
    if (!isResizing) setBoxHeight(height);
  }

  // The drag writes height straight to the element (no React render, no new CSS class per pixel).
  // Once the drag ends and the committed height renders, drop the inline override.
  useLayoutEffect(() => {
    if (!isResizing) boxRef.current?.style.removeProperty('height');
  }, [isResizing, boxHeight]);

  useEffect(() => (): void => cleanupRef.current?.(), []);

  const handleMouseDown = (event: EventFor<'div', 'onMouseDown'>): void => {
    event.preventDefault();
    cleanupRef.current?.();

    const startY = event.clientY;
    const startHeight = boxHeightRef.current;
    let currentHeight = startHeight;
    let frame = 0;

    const apply = (): void => {
      frame = 0;
      boxRef.current?.style.setProperty('height', `${currentHeight}px`);
    };

    const handleMouseMove = (moveEvent: MouseEvent): void => {
      const delta = moveEvent.clientY - startY;
      const newHeight = Math.max(direction === 'ttb' ? startHeight + delta : startHeight - delta, MIN_HEIGHT);
      const max = maxHeightRef.current;
      if (max && newHeight > max) return;

      currentHeight = newHeight;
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
      const max = maxHeightRef.current;
      const finalHeight = max && currentHeight > max ? max : currentHeight;
      setBoxHeight(finalHeight);
      setIsResizing(false);
      onChangeRef.current?.(finalHeight);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    cleanupRef.current = stop;
    setIsResizing(true);
  };

  return (
    <ResizableYBoxStyled ref={boxRef} boxHeight={boxHeight}>
      <ResizableToggle onMouseDown={handleMouseDown} direction={direction} />
      {children}
    </ResizableYBoxStyled>
  );
}
