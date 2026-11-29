import { memo } from 'react';

export type Point = { x: number; y: number };

const Chart = memo(function Chart({ series }: { series: Point[] }) {
  return (
    <ol>
      {series.map((p) => (
        <li key={p.x}>
          <span>{expensive(String(p.x))}</span>
          <b>{p.y}</b>
        </li>
      ))}
    </ol>
  );
});

export default Chart;


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
