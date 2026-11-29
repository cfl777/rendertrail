import { useState } from 'react';

const ROWS = Array.from({ length: 10_000 }, (_, i) => ({ id: i + 1, label: `Row ${i + 1}` }));

function Row({ label, highlight }: { label: string; highlight: string }) {
  const match = highlight !== '' && label.includes(highlight);
  return <li className={match ? 'match' : undefined}>{label}</li>;
}

export default function HugeList() {
  const [highlight, setHighlight] = useState('');
  return (
    <div>
      <input aria-label="Highlight" value={highlight} onChange={(e) => setHighlight(e.target.value)} />
      <ul>
        {ROWS.map((row) => (
          <Row key={row.id} label={row.label} highlight={highlight} />
        ))}
      </ul>
    </div>
  );
}
