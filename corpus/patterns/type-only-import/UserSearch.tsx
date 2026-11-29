import { useEffect, useState } from 'react';
import type { User } from './types';
import { type Row, USERS, toRow } from './rows';

export default function UserSearch() {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const matching: User[] = USERS.filter((u) => u.name.toLowerCase().includes(query.toLowerCase()));
    setRows(matching.map(toRow));
  }, [query]);

  return (
    <div>
      <input aria-label="Search users" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul>
        {rows.map((row) => (
          <li key={row.id}>{row.label}</li>
        ))}
      </ul>
    </div>
  );
}
