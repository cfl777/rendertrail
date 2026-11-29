import { useEffect, useState } from 'react';

type User = { id: number; name: string };

export default function UserDirectory() {
  const [users, setUsers] = useState<User[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    fetch('/api/users')
      .then((response) => response.json())
      .then((data: User[]) => setUsers(data))
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p>Couldn't load users.</p>;
  if (!users) return <p>Loading…</p>;

  const visible = users.filter((u) => u.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div>
      <input aria-label="Search users" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul>
        {visible.map((u) => (
          <li key={u.id}>{u.name}</li>
        ))}
      </ul>
    </div>
  );
}
