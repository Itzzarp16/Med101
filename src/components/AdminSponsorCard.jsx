import { useEffect, useState } from 'react';
import { ensureSponsorStats, fetchSponsor, fetchSponsorStats, resetSponsorStats, saveSponsor } from '../lib/sponsor';
import LiquidSwitch from './LiquidSwitch';

// Shrinks the picture so it fits comfortably inside one Firestore document.
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const w = Math.min(1000, bmp.width);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.round((bmp.height * w) / bmp.width);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

export default function AdminSponsorCard() {
  const [f, setF] = useState({ enabled: false, image: '', link: '', endDate: '' });
  const [stats, setStats] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(true);
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setMsg(''); };

  useEffect(() => {
    fetchSponsor().then((d) => d && setF((p) => ({ ...p, ...d }))).catch(() => setMsg('Could not load the banner.')).finally(() => setBusy(false));
    fetchSponsorStats().then(setStats).catch(() => {});
  }, []);

  async function pick(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const image = await shrink(file);
      if (image.length > 700000) setMsg('That picture is too large. Use a wider, shorter one.');
      else set('image', image);
    } catch { setMsg('Could not read that picture.'); }
  }

  async function save() {
    const link = f.link.trim();
    if (link && !link.startsWith('https://')) return setMsg('The link must start with https://');
    if (f.enabled && !f.image) return setMsg('Choose a picture first.');
    setBusy(true);
    try {
      await saveSponsor({ enabled: f.enabled, image: f.image, link, endDate: f.endDate });
      try { await ensureSponsorStats(); setMsg('Saved.'); }
      catch { setMsg('Saved. Counting is off until the new Firestore rule is published.'); }
    } catch (e) { setMsg('Failed to save: ' + (e.message || e)); }
    setBusy(false);
  }

  return (
    <>
      <div className="std-header" style={{ marginTop: 28 }}>
        <h2 className="std-title">💼 Sponsor Banner</h2>
        <p className="std-sub">One banner on the student home screen, marked “Sponsored”. A wide picture (about 3:1) looks best.</p>
      </div>
      <div className="glass std-card">
        <label className="qmode-toggle-row">
          <div className="qmode-toggle-title">Show banner</div>
          <LiquidSwitch on={f.enabled} onClick={() => set('enabled', !f.enabled)} label="Show banner" />
        </label>
        <label className="auth-label">Picture</label>
        <input className="auth-input" type="file" accept="image/*" onChange={pick} />
        {f.image && <img src={f.image} alt="Banner preview" style={{ width: '100%', borderRadius: 12 }} />}
        <label className="auth-label">Link (WhatsApp, Instagram…)</label>
        <input className="auth-input" value={f.link} placeholder="https://wa.me/996…" onChange={(e) => set('link', e.target.value)} />
        <label className="auth-label">Last day (optional)</label>
        <input className="auth-input" type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
        <button className="btn-glow std-save-btn" onClick={save} disabled={busy}>Save Banner</button>
        {msg && <div className="std-sub">{msg}</div>}
        {stats && (
          <>
            <div className="std-sub">Views: {stats.views || 0} · Taps: {stats.taps || 0}</div>
            <button className="btn-ghost" onClick={() => resetSponsorStats().then(() => setStats({ views: 0, taps: 0 }))}>Reset counts for a new sponsor</button>
          </>
        )}
      </div>
    </>
  );
}
