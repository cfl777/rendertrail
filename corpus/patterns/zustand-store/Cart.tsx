import { useState } from 'react';
import { useCartStore } from './store';

export default function Cart() {
  const items = useCartStore((s) => s.items);
  const add = useCartStore((s) => s.add);
  const [name, setName] = useState('');
  return (
    <div>
      <input aria-label="Item" value={name} onChange={(e) => setName(e.target.value)} />
      <button onClick={() => add(name)}>Add</button>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{item.name} × {item.qty}</li>
        ))}
      </ul>
    </div>
  );
}
