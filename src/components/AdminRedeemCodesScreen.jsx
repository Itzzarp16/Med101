import { useEffect, useState } from 'react';
import { createRedeemCodes, deleteRedeemCode, subscribeToRedeemCodes, SEMESTER_LABELS } from '../lib/subscription';
import { playTapSound } from '../lib/sounds';
import { useAdminAudit, auditFor, adminShortName } from '../lib/adminAudit';

// Admin portal tab: generate Med101 Maxx codes. A student types one into the Premium
// screen ("Have an activation code?") and Maxx turns on for them straight away.
// Codes live in redeemCodes (admin-only); redeeming goes through api/activate-free-semester.py.

const DURATION_PRESETS = [30, 90, 180, 365];
const SEMESTER_OPTIONS = ['y1s1', 'y1s2', 'y2s1', 'y2s2'];

function statusOf(c) {
  const used = c.usedCount || 0;
  const max = c.maxUses || 1;
  const until = c.validUntil?.toDate ? c.validUntil.toDate() : null;
  if (until && until.getTime() < Date.now()) return { label: 'Expired', tone: 'red' };
  if (used >= max) return { label: max > 1 ? `Used up (${used}/${max})` : 'Used', tone: 'red' };
  if (used > 0) return { label: `${used}/${max} used`, tone: 'amber' };
  return { label: 'Unused', tone: 'green' };
}

function fmt(ts) {
  const d = ts?.toDate ? ts.toDate() : null;
  return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export default function AdminRedeemCodesScreen() {
  const { byKey: auditByKey } = useAdminAudit(); // admin portal only
  const [days, setDays] = useState(90);
  const [semester, setSemester] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [maxUses, setMaxUses] = useState(1);
  const [note, setNote] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [fresh, setFresh] = useState([]); // codes from the latest generate, for copying
  const [codes, setCodes] = useState(null);
  const [copied, setCopied] = useState('');

  useEffect(() => subscribeToRedeemCodes(setCodes), []);

  async function copy(text, key) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(''), 1500);
    } catch {
      setMsg({ type: 'error', text: 'Could not copy. Select the text and copy it by hand.' });
    }
  }

  async function handleGenerate(e) {
    e.preventDefault();
    playTapSound();
    setBusy(true);
    setMsg(null);
    try {
      let until = null;
      if (validUntil) {
        until = new Date(`${validUntil}T23:59:59`);
        if (Number.isNaN(until.getTime())) throw new Error('That "valid until" date is not valid.');
      }
      const created = await createRedeemCodes({
        quantity, durationDays: days, yearSemester: semester || null, maxUses, note, validUntil: until,
      });
      setFresh(created);
      setMsg({ type: 'success', text: `${created.length} code${created.length === 1 ? '' : 's'} created. Copy them below and share.` });
    } catch (err) {
      setMsg({ type: 'error', text: err.message || String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(c) {
    if (!window.confirm(`Delete ${c.code}? Students who already used it keep their access, but nobody else can use it.`)) return;
    playTapSound();
    try { await deleteRedeemCode(c.code); } catch (err) { setMsg({ type: 'error', text: `Could not delete: ${err.message || err}` }); }
  }

  const scopeLabel = (s) => (s ? SEMESTER_LABELS[s] || s : 'All semesters');

  return (
    <div className="std-wrap">
      <form className="glass std-card" onSubmit={handleGenerate}>
        <div style={{ fontWeight: 700, fontSize: 17 }}>🎟️ Generate Maxx codes</div>
        <p style={{ margin: '6px 0 12px', fontSize: 13.5, lineHeight: 1.55, opacity: 0.85 }}>
          A student types the code into the Premium screen and Med101 Maxx turns on for them straight away.
        </p>

        <label className="auth-label">Maxx lasts (days)</label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          {DURATION_PRESETS.map((d) => (
            <button key={d} type="button" className={Number(days) === d ? 'btn-glow' : 'btn-ghost'} style={{ padding: '8px 14px' }} onClick={() => setDays(d)}>{d}</button>
          ))}
          <input className="auth-input" type="number" min="1" max="3650" value={days} onChange={(e) => setDays(e.target.value)} style={{ width: 110 }} aria-label="Days" />
        </div>

        <label className="auth-label">Works for</label>
        <select className="auth-input" value={semester} onChange={(e) => setSemester(e.target.value)}>
          <option value="">All semesters</option>
          {SEMESTER_OPTIONS.map((s) => <option key={s} value={s}>{SEMESTER_LABELS[s]} only</option>)}
        </select>

        <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label className="auth-label">How many codes</label>
            <input className="auth-input" type="number" min="1" max="100" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div style={{ flex: 1 }}>
            <label className="auth-label">Students per code</label>
            <input className="auth-input" type="number" min="1" max="10000" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
          </div>
        </div>
        <div style={{ fontSize: 12.5, opacity: 0.75, margin: '6px 2px 0' }}>
          1 student per code = a personal code. A bigger number makes one shared code that many students can each use once.
        </div>

        <label className="auth-label" style={{ marginTop: 12 }}>Code can be used until (optional)</label>
        <input className="auth-input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />

        <label className="auth-label" style={{ marginTop: 12 }}>Note for yourself (optional)</label>
        <input className="auth-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="e.g. Group 29 giveaway" />

        <button className="btn-glow std-save-btn" type="submit" disabled={busy} style={{ marginTop: 14 }}>
          {busy ? 'Generating…' : 'Generate'}
        </button>
        {msg && <div className={`auth-msg ${msg.type}`} style={{ display: 'block', marginTop: 10 }}>{msg.text}</div>}
      </form>

      {fresh.length > 0 && (
        <div className="glass std-card" style={{ marginTop: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>New codes</div>
          <textarea className="auth-input" readOnly rows={Math.min(8, fresh.length + 1)} value={fresh.join('\n')} style={{ fontFamily: 'monospace', resize: 'vertical' }} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn-glow std-save-btn" style={{ marginTop: 8 }} onClick={() => copy(fresh.join('\n'), 'fresh')}>
            {copied === 'fresh' ? 'Copied ✓' : `Copy ${fresh.length === 1 ? 'code' : 'all codes'}`}
          </button>
        </div>
      )}

      <div className="glass std-card" style={{ marginTop: 12 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>All codes{codes ? ` (${codes.length})` : ''}</div>
        {codes === null ? (
          <div className="std-loading">Loading…</div>
        ) : codes.length === 0 ? (
          <div style={{ opacity: 0.75, fontSize: 14 }}>No codes yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {codes.map((c) => {
              const st = statusOf(c);
              return (
                <div key={c.code} style={{ padding: '10px 12px', borderRadius: 14, border: '1px solid var(--border2, rgba(255,255,255,0.12))' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700, letterSpacing: '0.04em' }}>{c.code}</span>
                    <span className={`badge badge-${st.tone === 'green' ? 'green' : st.tone === 'amber' ? 'amber' : 'red'}`}>{st.label}</span>
                  </div>
                  <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4, lineHeight: 1.5 }}>
                    {c.durationDays} days · {scopeLabel(c.yearSemester)} · made {fmt(c.createdAt)}
                    {c.validUntil ? ` · until ${fmt(c.validUntil)}` : ''}
                    {c.note ? ` · ${c.note}` : ''}
                    {(() => {
                      const a = auditFor(auditByKey, c.code, ['redeem-codes-created']);
                      return a ? <> · by <strong title={a.adminEmail}>{adminShortName(a.adminEmail)}</strong></> : null;
                    })()}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <button type="button" className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => copy(c.code, c.code)}>{copied === c.code ? 'Copied ✓' : 'Copy'}</button>
                    <button type="button" className="btn-ghost" style={{ padding: '6px 12px' }} onClick={() => handleDelete(c)}>Delete</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
