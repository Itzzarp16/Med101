import { useState } from 'react';
import { auth } from '../lib/firebase';

export default function AdminRenameCard({ student, onRenamed }) {
  const [name, setName] = useState(student.displayName || '');
  const [username, setUsername] = useState(student.username || '');
  const [lock, setLock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/admin/send-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: 'rename', uid: student.uid, name, username, lock }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      onRenamed({ displayName: data.name, ...(data.username ? { username: data.username } : {}) });
      setMsg({ type: 'success', text: 'Name changed, including on the leaderboard.' });
    } catch (e) {
      setMsg({ type: 'error', text: e.message || String(e) });
    }
    setBusy(false);
  }

  return (
    <div className="aud-card">
      <div className="aud-section-title">✏️ Change name</div>
      <label className="auth-label">Name (shown on leaderboard)</label>
      <input className="auth-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <label className="auth-label">Username</label>
      <input className="auth-input" value={username} maxLength={30} onChange={(e) => setUsername(e.target.value)} />
      <label style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
        <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} />
        Stop this student from changing it back
      </label>
      <button className="btn-glow std-save-btn" onClick={save} disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save name'}</button>
      {msg && <div className={`auth-msg ${msg.type}`} style={{ display: 'block' }}>{msg.text}</div>}
    </div>
  );
}
