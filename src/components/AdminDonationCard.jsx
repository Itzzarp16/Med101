import { useEffect, useState } from 'react';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import LiquidSwitch from './LiquidSwitch';
import { DonationView } from './DonationBanner';

export default function AdminDonationCard() {
  const [upiId, setUpiId] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [msg, setMsg] = useState('');
  const id = upiId.trim();
  const valid = /^[\w.-]{2,}@[a-zA-Z][a-zA-Z0-9]+$/.test(id);

  useEffect(() => {
    getDoc(doc(db, 'config', 'donation'))
      .then((s) => { if (s.exists()) { setUpiId(s.data().upiId || ''); setEnabled(!!s.data().enabled); setMessage(s.data().message || ''); } })
      .catch(() => setMsg('Could not load the donation settings.'))
      .finally(() => setBusy(false));
  }, []);

  async function save() {
    if (enabled && !valid) return setMsg('Enter a valid UPI ID, like name@bank.');
    setBusy(true);
    try {
      await setDoc(doc(db, 'config', 'donation'), { upiId: id, enabled, message: message.trim(), updatedAt: serverTimestamp() });
      setMsg('Saved.');
    } catch (e) { setMsg('Failed to save: ' + (e.message || e)); }
    setBusy(false);
  }

  return (
    <>
      <div className="std-header" style={{ marginTop: 28 }}>
        <h2 className="std-title">🤝 Donation Banner</h2>
        <p className="std-sub">Type your UPI ID. The banner and QR code are made automatically.</p>
      </div>
      <div className="glass std-card">
        <label className="qmode-toggle-row">
          <div className="qmode-toggle-title">Show donation banner</div>
          <LiquidSwitch on={enabled} onClick={() => { setEnabled((v) => !v); setMsg(''); }} label="Show donation banner" />
        </label>
        <label className="auth-label">UPI ID</label>
        <input className="auth-input" value={upiId} placeholder="name@bank" autoCapitalize="none" onChange={(e) => { setUpiId(e.target.value); setMsg(''); }} />
        <label className="auth-label">Message (optional)</label>
        <textarea className="auth-input" rows={3} maxLength={200} value={message} placeholder="Optional donations help keep the site running." onChange={(e) => { setMessage(e.target.value); setMsg(''); }} style={{ resize: 'vertical', fontFamily: 'inherit' }} />
        {valid && <DonationView upiId={id} message={message} />}
        <button className="btn-glow std-save-btn" onClick={save} disabled={busy}>Save</button>
        {msg && <div className="std-sub">{msg}</div>}
      </div>
    </>
  );
}
