import { memo, useState } from 'react';
import { createPortal } from 'react-dom';

const HINTS = Array.from({ length: 200 }, (_, i) => `Hint ${i + 1}`);

const HintList = memo(function HintList({ labels }: { labels: { title: string } }) {
  return (
    <div>
      <h3>{labels.title}</h3>
      <ul>
        {HINTS.map((hint) => (
          <li key={hint}>{expensive(hint)}</li>
        ))}
      </ul>
    </div>
  );
});

export default function RenameDialog() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <div>
      <button onClick={() => setOpen(true)}>Rename</button>
      {open &&
        createPortal(
          <div role="dialog">
            <input aria-label="New name" value={name} onChange={(e) => setName(e.target.value)} />
            <HintList labels={{ title: 'Naming hints' }} />
          </div>,
          document.body,
        )}
    </div>
  );
}


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
