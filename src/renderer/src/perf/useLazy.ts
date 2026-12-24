import { useEffect, useRef, useState } from 'react';

// Ленивая загрузка тяжёлых данных (предпросмотры, модели, вложения) по мере видимости (T005-05).
export function useLazy<T>(load: () => Promise<T>): { data: T | null; loading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;
    setLoading(true);
    load().then((result) => {
      if (!cancelled) {
        setData(result);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  return { data, loading };
}
