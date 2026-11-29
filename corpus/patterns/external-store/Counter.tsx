import { memo, useSyncExternalStore } from 'react';
import { counterStore } from './counterStore';

const ITEMS = Array.from({ length: 100 }, (_, i) => i + 1);

const StaticList = memo(function StaticList() {
  return (
    <ul>
      {ITEMS.map((i) => (
        <li key={i}>Item {i}</li>
      ))}
    </ul>
  );
});

export default function Counter() {
  const count = useSyncExternalStore(counterStore.subscribe, counterStore.getSnapshot);
  return (
    <div>
      <button onClick={() => counterStore.increment()}>Clicked {count} times</button>
      <StaticList />
    </div>
  );
}
