import { memo, useState } from 'react';
import './Gallery.css';
import styles from './Gallery.module.css';
import logo from './logo.svg';
import placeholder from './placeholder.png';

type Photo = { id: number; title: string };

const PHOTOS: Photo[] = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, title: `Photo ${i + 1}` }));

const Card = memo(function Card({ photo, onSelect }: { photo: Photo; onSelect: (id: number) => void }) {
  return (
    <li className={styles.card}>
      <img src={placeholder} alt="" width={32} height={32} />
      <button className={styles.title} onClick={() => onSelect(photo.id)}>
        {expensive(photo.title)}
      </button>
    </li>
  );
});

export default function Gallery() {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <main className={styles.gallery}>
      <img src={logo} alt="Logo" className={styles.logo} />
      <input aria-label="Search photos" value={query} onChange={(e) => setQuery(e.target.value)} />
      <p>{selected ? `Selected ${selected}` : 'Nothing selected'}</p>
      <ul>
        {PHOTOS.map((photo) => (
          <Card key={photo.id} photo={photo} onSelect={(id) => setSelected(id)} />
        ))}
      </ul>
    </main>
  );
}


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
