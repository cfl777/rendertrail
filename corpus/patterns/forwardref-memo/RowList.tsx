import { useState } from 'react';
import { FancyRow } from './FancyRow';

const LABELS = Array.from({ length: 200 }, (_, i) => `Label ${i + 1}`);

export default function RowList() {
  const [filter, setFilter] = useState('');
  return (
    <div>
      <input aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul>
        {LABELS.map((label) => (
          <FancyRow key={label} label={label} style={{ padding: 2 }} />
        ))}
      </ul>
    </div>
  );
}
