import { forwardRef, memo } from 'react';

type Props = { label: string; style: { padding: number } };

export const FancyRow = memo(
  forwardRef<HTMLLIElement, Props>(function FancyRow({ label, style }, ref) {
    return (
      <li ref={ref} style={style}>
        <span>{expensive(label)}</span>
        <small>row</small>
      </li>
    );
  }),
);


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
