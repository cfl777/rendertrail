import { StrictMode, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

export function App() {
  const [text, setText] = useState('');
  const [upper, setUpper] = useState('');

  useEffect(() => {
    setUpper(text.toUpperCase());
  }, [text]);

  return (
    <div>
      <input aria-label="Text" value={text} onChange={(e) => setText(e.target.value)} />
      <p>{upper}</p>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
