import { lazy, Suspense, useState } from 'react';

const Chart = lazy(() => import('./Chart'));

const RAW = Array.from({ length: 300 }, (_, i) => i);

export default function Dashboard() {
  const [label, setLabel] = useState('');
  const series = RAW.map((x) => ({ x, y: (x * 7) % 13 }));
  return (
    <div>
      <input aria-label="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
      <Suspense fallback={<p>Loading chart…</p>}>
        <Chart series={series} />
      </Suspense>
    </div>
  );
}
