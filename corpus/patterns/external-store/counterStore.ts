let count = 0;
const listeners = new Set<() => void>();

export const counterStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot() {
    return count;
  },
  increment() {
    count += 1;
    for (const listener of listeners) listener();
  },
};
