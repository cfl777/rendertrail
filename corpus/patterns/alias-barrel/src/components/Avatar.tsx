import { memo } from 'react';
import { initials } from '@/lib/format';

export type User = { name: string; color: string };

export const Avatar = memo(function Avatar({ user }: { user: User }) {
  return (
    <span className="avatar" style={{ background: user.color }}>
      {expensive(initials(user.name))}
    </span>
  );
});


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
