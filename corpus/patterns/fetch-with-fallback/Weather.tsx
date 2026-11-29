import { useEffect, useState } from 'react';

export default function Weather() {
  const [city, setCity] = useState('');
  const [forecast, setForecast] = useState<string | null>(null);

  useEffect(() => {
    fetch('https://api.example.com/forecast?city=berlin')
      .then((response) => response.json())
      .then((data: { summary: string }) => setForecast(data.summary))
      .catch(() => setForecast('unavailable'));
  }, []);

  return (
    <div>
      <input aria-label="City" value={city} onChange={(e) => setCity(e.target.value)} />
      <p>Forecast: {forecast ?? 'loading'}</p>
    </div>
  );
}
