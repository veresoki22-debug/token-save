// Пакетирование streaming-обновлений: не чаще одного вызова на кадр (T005-04).
// Полный render диалога на каждый токен запрещён.

export interface UpdateBatcher<T> {
  push: (item: T) => void;
  /** Немедленно сбрасывает накопленное — обязательно вызывать перед завершением потока. */
  flush: () => void;
}

export function createUpdateBatcher<T>(flush: (items: T[]) => void): UpdateBatcher<T> {
  let pending: T[] = [];
  let scheduled = false;

  const doFlush = () => {
    scheduled = false;
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    flush(batch);
  };

  return {
    push(item: T) {
      pending.push(item);
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(doFlush);
    },
    flush: doFlush
  };
}
