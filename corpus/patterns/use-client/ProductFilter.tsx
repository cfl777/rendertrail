'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { PRODUCTS } from './products';

export default function ProductFilter() {
  const [query, setQuery] = useState('');
  const [summary, setSummary] = useState('');
  const visible = PRODUCTS.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));

  useEffect(() => {
    setSummary(`${visible.length} products matching "${query}"`);
  }, [query, visible.length]);

  return (
    <section>
      <Image src="/logo.png" alt="Shop" width={40} height={40} />
      <input aria-label="Filter products" value={query} onChange={(e) => setQuery(e.target.value)} />
      <p>{summary}</p>
      <ul>
        {visible.map((p) => (
          <li key={p.id}>
            <Link href={`/products/${p.id}`}>{p.name}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
