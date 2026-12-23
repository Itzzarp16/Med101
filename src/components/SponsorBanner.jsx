import { useEffect, useState } from 'react';
import { countSponsor, fetchSponsor, isLive } from '../lib/sponsor';

const box = { position: 'relative', display: 'block', width: '100%', maxWidth: 560, margin: '12px auto', borderRadius: 16, overflow: 'hidden' };

export default function SponsorBanner() {
  const [s, setS] = useState(null);

  useEffect(() => {
    let alive = true;
    fetchSponsor().then((d) => {
      if (!alive || !isLive(d)) return;
      setS(d);
      // One view per browser session.
      try {
        if (sessionStorage.getItem('med101_sponsor_seen')) return;
        sessionStorage.setItem('med101_sponsor_seen', '1');
      } catch { /* private mode */ }
      countSponsor('views');
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!s) return null;
  const inner = (
    <>
      <img src={s.image} alt="Banner" style={{ display: 'block', width: '100%', height: 'auto', maxHeight: 180, objectFit: 'contain' }} />
    </>
  );
  return s.link ? (
    <a href={s.link} target="_blank" rel="noopener noreferrer sponsored" style={box} onClick={() => countSponsor('taps')}>{inner}</a>
  ) : (
    <div style={box}>{inner}</div>
  );
}
