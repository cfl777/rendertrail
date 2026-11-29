import { useState } from 'react';
import { useTheme } from './ThemeContext';

export default function SettingsPanel() {
  const { dark, toggle } = useTheme();
  const [name, setName] = useState('');
  return (
    <section className={dark ? 'dark' : 'light'}>
      <input aria-label="Display name" value={name} onChange={(e) => setName(e.target.value)} />
      <button onClick={toggle}>Toggle theme</button>
    </section>
  );
}
