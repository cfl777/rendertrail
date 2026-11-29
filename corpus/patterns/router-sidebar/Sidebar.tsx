import { memo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PAGES, type Page } from './pages';

const NavItem = memo(function NavItem({ page, style }: { page: Page; style: { padding: number } }) {
  return (
    <li style={style}>
      <Link to={page.path}>
        <span className="title">{expensive(page.title)}</span>
        <span className="section">{page.section}</span>
      </Link>
    </li>
  );
});

export default function Sidebar() {
  const [filter, setFilter] = useState('');
  const navigate = useNavigate();
  return (
    <nav>
      <input aria-label="Filter pages" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <button onClick={() => navigate('/')}>Home</button>
      <ul>
        {PAGES.map((page) => (
          <NavItem key={page.path} page={page} style={{ padding: 4 }} />
        ))}
      </ul>
      <p>{filter ? `Filter: ${filter}` : 'All pages'}</p>
    </nav>
  );
}


// Stands in for real per-item work (formatting, layout math): some tens of microseconds.
function expensive(text: string): string {
  let hash = 0;
  for (let i = 0; i < 20_000; i += 1) hash = (hash * 31 + text.charCodeAt(i % text.length)) | 0;
  return hash === 42 ? `${text}!` : text;
}
