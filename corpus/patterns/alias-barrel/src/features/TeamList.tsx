import { useState } from 'react';
import { Avatar, Button } from '@/components';

const PEOPLE = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, name: `Person Number${i + 1}` }));

export default function TeamList() {
  const [note, setNote] = useState('');
  return (
    <div>
      <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button onClick={() => setNote('')}>Clear</Button>
      <ul>
        {PEOPLE.map((person) => (
          <li key={person.id}>
            <Avatar user={{ name: person.name, color: 'teal' }} />
          </li>
        ))}
      </ul>
    </div>
  );
}
