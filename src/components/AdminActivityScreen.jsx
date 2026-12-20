import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { fmtDate, SEMESTER_LABELS } from '../lib/subscription';
import { useAdminAudit, AUDIT_LABELS, adminShortName } from '../lib/adminAudit';
import { useAdminLogins } from '../lib/adminSession';
import './AdminTheme.css';

// Admin portal tab: who did what with money and access - payment approvals and
// rejections, Maxx grants and revokes, Maxx code generation. Admin-only.
const FILTERS = [
  { id: 'all', label: 'All', actions: null },
  { id: 'pay', label: 'Payments', actions: ['payment-approved', 'payment-rejected'] },
  { id: 'grant', label: 'Grants', actions: ['maxx-granted', 'code-revoked'] },
  { id: 'codes', label: 'Maxx codes', actions: ['redeem-codes-created', 'redeem-code-deleted', 'backup-auto-changed'] },
  { id: 'logins', label: 'Sign-ins (7 days)', actions: [] },
];

function describe(e) {
  const sem = e.yearSemester ? SEMESTER_LABELS[e.yearSemester] || e.yearSemester : 'all semesters';
  switch (e.action) {
    case 'payment-approved': return `${e.durationDays || '?'} days · ${sem} · UTR ${e.utr}${e.method === 'code' ? ' · sent as a code' : ''}`;
    case 'payment-rejected': return `UTR ${e.utr}${e.reason ? ` · ${e.reason}` : ''}`;
    case 'maxx-granted': return `${e.durationDays || '?'} days · ${sem}`;
    case 'code-revoked': return `Code ${e.code}${e.reason ? ` · ${e.reason}` : ''}`;
    case 'redeem-codes-created': return `${e.quantity || (e.codes || []).length} code(s) · ${e.durationDays} days · ${sem} · ${e.maxUses || 1} use(s) each${e.note ? ` · ${e.note}` : ''}`;
    case 'redeem-code-deleted': return `Code ${e.code}`;
    case 'backup-auto-changed': return e.enabled ? 'Automatic daily backup switched ON' : 'Automatic daily backup switched OFF';
    default: return '';
  }
}

export default function AdminActivityScreen() {
  const { entries } = useAdminAudit();
  const [filter, setFilter] = useState('all');
  const logins = useAdminLogins(filter === 'logins'); // only read while that chip is open
  const [q, setQ] = useState('');
  const [names, setNames] = useState({}); // uid -> name, for entries that only carry a uid

  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter);
    const needle = q.trim().toLowerCase();
    if (f.id === 'logins') return [];
    return (entries || []).filter((e) => {
      if (f.actions && !f.actions.includes(e.action)) return false;
      if (!needle) return true;
      return [e.adminEmail, e.targetName, e.targetEmail, e.targetUid, e.utr, e.code, ...(e.codes || []), e.note, e.reason]
        .some((v) => String(v || '').toLowerCase().includes(needle));
    });
  }, [entries, filter, q]);

  // Entries written with only a uid: look the student up once.
  useEffect(() => {
    const need = [...new Set(shown.slice(0, 60).filter((e) => !e.targetName && e.targetUid && !names[e.targetUid]).map((e) => e.targetUid))];
    need.forEach((uid) => {
      getDoc(doc(db, 'users', uid)).then((s) => {
        const d = s.data() || {};
        setNames((n) => ({ ...n, [uid]: d.displayName || d.username || d.email || uid }));
      }).catch(() => setNames((n) => ({ ...n, [uid]: uid })));
    });
  }, [shown, names]);

  return (
    <div>
      <h1 className="std-title">📜 Admin Activity</h1>
      <p style={{ color: 'var(--text3)', fontSize: 13.5, marginTop: 4 }}>
        Which admin approved or rejected a payment, granted or revoked Maxx, or generated codes. Only admins can see this; it starts from when this was switched on, so older actions show no admin.
      </p>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '14px 0 10px' }}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={filter === f.id ? 'btn-glow' : 'btn-ghost'} style={{ padding: '6px 14px' }} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      <input
        className="auth-input"
        placeholder="Search admin, student, UTR or code"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ width: '100%', marginBottom: 12 }}
      />

      {filter === 'logins' ? (
        logins == null ? (
          <div className="glass std-card" style={{ textAlign: 'center', color: 'var(--text3)' }}>Loading…</div>
        ) : (() => {
          const needle = q.trim().toLowerCase();
          const rows = logins.filter((r) => !needle || String(r.adminEmail || '').toLowerCase().includes(needle));
          return rows.length === 0 ? (
            <div className="glass std-card" style={{ textAlign: 'center', color: 'var(--text3)' }}>
              No sign-ins recorded in the last 7 days. They are logged from now on and removed after 7 days.
            </div>
          ) : rows.map((r) => (
            <div key={r.id} className="glass std-card" style={{ marginTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <strong>🔑 Signed in · <span title={r.adminEmail}>{adminShortName(r.adminEmail)}</span></strong>
                <span style={{ fontSize: 12.5, color: 'var(--text3)' }}>{fmtDate(r.at)}</span>
              </div>
              {r.device && <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 4, wordBreak: 'break-word' }}>{r.device}</div>}
            </div>
          ));
        })()
      ) : entries == null ? (
        <div className="glass std-card" style={{ textAlign: 'center', color: 'var(--text3)' }}>Loading…</div>
      ) : shown.length === 0 ? (
        <div className="glass std-card" style={{ textAlign: 'center', color: 'var(--text3)' }}>
          {entries.length === 0 ? 'Nothing logged yet. New approvals, grants and codes will show up here.' : 'No matches.'}
        </div>
      ) : (
        shown.map((e) => {
          const meta = AUDIT_LABELS[e.action] || { icon: '•', label: e.action, verb: 'By' };
          const student = e.targetName || e.targetEmail || names[e.targetUid] || '';
          return (
            <div key={e.id} className="glass std-card" style={{ marginTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <strong>{meta.icon} {meta.label}{student ? ` · ${student}` : ''}</strong>
                <span style={{ fontSize: 12.5, color: 'var(--text3)' }}>{fmtDate(e.at)}</span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 4 }}>
                {meta.verb} <strong title={e.adminEmail}>{adminShortName(e.adminEmail)}</strong>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text3)', marginTop: 4, wordBreak: 'break-word' }}>{describe(e)}</div>
              {e.action === 'redeem-codes-created' && (e.codes || []).length > 0 && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, marginTop: 6, wordBreak: 'break-word' }}>{e.codes.join('  ')}</div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
