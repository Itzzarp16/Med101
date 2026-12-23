import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import LiveQrCode from './LiveQrCode';

export function DonationView({ upiId, message }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(upiId); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* blocked */ }
  }
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'center', maxWidth: 560, margin: '12px auto', padding: 14, borderRadius: 16, background: '#0b1014', color: '#fff', textAlign: 'left' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 18 }}>Support Med101</div>
        <div style={{ fontSize: 13, color: '#aab8c2', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{message?.trim() || 'Optional donations help keep the site running.'}</div>
        <div style={{ margin: '8px 0', color: '#25d366', fontWeight: 600, fontSize: 13, wordBreak: 'break-all' }}>{upiId}</div>
        <button type="button" className="btn-ghost" style={{ color: '#fff' }} onClick={copy}>{copied ? 'Copied' : 'Copy UPI ID'}</button>
      </div>
      <div style={{ width: 110, flexShrink: 0, background: '#fff', borderRadius: 10, overflow: 'hidden', color: '#000' }}>
        <LiveQrCode upiId={upiId} note="Med101 donation" />
      </div>
    </div>
  );
}

export default function DonationBanner() {
  const [d, setD] = useState(null);
  useEffect(() => {
    // Live: an admin's save shows or hides the banner without a page reload.
    return onSnapshot(doc(db, 'config', 'donation'), (s) => setD(s.exists() ? s.data() : null), () => {});
  }, []);
  return d?.enabled && d.upiId ? <DonationView upiId={d.upiId} message={d.message} /> : null;
}
