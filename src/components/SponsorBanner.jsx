import { useEffect, useState } from 'react';
import { countSponsor, fetchSponsor, isLive } from '../lib/sponsor';

const box = { position: 'relative', display: 'block', width: '100%', maxWidth: 560, margin: '12px auto', borderRadius: 16, overflow: 'hidden' };
const tag = { position: 'absolute', top: 8, right: 8, fontSize: 10, padding: '2px 8px', borderRadius: 99, background: 'rgba(0,0,0,.65)', color: '#fff' };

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
      <img src={s.image} alt="Sponsor" style={{ display: 'block', width: '100%', height: 'auto', maxHeight: 180, objectFit: 'contain' }} />
      <span style={tag}>Sponsored</span>
    </>
  );
  return s.link ? (
    <a href={s.link} target="_blank" rel="noopener noreferrer sponsored" style={box} onClick={() => countSponsor('taps')}>{inner}</a>
  ) : (
    <div style={box}>{inner}</div>
  );
}
