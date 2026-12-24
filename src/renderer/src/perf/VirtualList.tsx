import { useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react';

interface VirtualListProps<T> {
  items: T[];
  itemHeight: number;
  viewportHeight: number;
  overscan?: number;
  renderItem: (item: T, index: number) => ReactNode;
  onScroll?: (event: UIEvent<HTMLDivElement>) => void;
}

// Окно рендеринга для длинных списков (T005-03): в DOM только видимые элементы + overscan.
export function VirtualList<T>({
  items,
  itemHeight,
  viewportHeight,
  overscan = 5,
  renderItem,
  onScroll
}: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const { start, end } = useMemo(() => {
    const first = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
    const visible = Math.ceil(viewportHeight / itemHeight);
    return { start: first, end: Math.min(items.length, first + visible + overscan * 2) };
  }, [scrollTop, itemHeight, viewportHeight, overscan, items.length]);

  return (
    <div
      ref={ref}
      style={{ height: viewportHeight, overflowY: 'auto', position: 'relative' }}
      onScroll={(e) => {
        setScrollTop(e.currentTarget.scrollTop);
        onScroll?.(e);
      }}
    >
      <div style={{ height: items.length * itemHeight, position: 'relative' }}>
        {items.slice(start, end).map((item, i) => (
          <div
            key={start + i}
            style={{
              position: 'absolute',
              top: (start + i) * itemHeight,
              height: itemHeight,
              width: '100%'
            }}
          >
            {renderItem(item, start + i)}
          </div>
        ))}
      </div>
    </div>
  );
}
