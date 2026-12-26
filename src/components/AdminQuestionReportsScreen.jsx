import { useEffect, useState } from 'react';
import { auth } from '../lib/firebase';
import { fetchFixedReportGroups, fetchOpenReportGroups, reasonLabel, resolveReports } from '../lib/questionReports';
import QuestionEditor from './QuestionEditor';
import QuestionSearch from './QuestionSearch';
import { playTapSound } from '../lib/sounds';
import './ReportQuestion.css';

const LABELS = 'ABCDEFGH';

function ReportedQuestion({ g }) {
  const reasonCounts = {};
  g.reports.forEach((r) => { reasonCounts[r.reason] = (reasonCounts[r.reason] || 0) + 1; });
  const notes = g.reports.filter((r) => r.note).slice(0, 5);
  return (
    <>
      <div className="rpt-head">
        <span className="rpt-sub">{g.mainSubject}{g.s ? ` · ${g.s}` : ''}</span>
        <span className="rpt-count">{g.reports.length} report{g.reports.length === 1 ? '' : 's'}</span>
      </div>
      <p className="rpt-q">{g.q}</p>
      {(g.o || []).map((opt, i) => (
        <div key={i} className={i === g.c ? 'rpt-opt correct' : 'rpt-opt'}>
          {LABELS[i]}. {opt}{i === g.c ? ' ✅' : ''}
        </div>
      ))}
      <div className="rpt-reasons">
        {Object.entries(reasonCounts).map(([k, n]) => <span className="rpt-reason" key={k}>{reasonLabel(k)} ×{n}</span>)}
      </div>
      <div className="rpt-by">Reported by {g.reports.map((r) => r.name).join(', ')}</div>
      {notes.map((r) => <div className="rpt-note" key={r.id}>“{r.note}” — {r.name}</div>)}
    </>
  );
}

// Collapsible list of reports already marked fixed. Loaded only when first
// opened, so it costs no reads otherwise.
function FixedHistory({ version }) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let stale = false;
    setError('');
    fetchFixedReportGroups()
      .then((g) => { if (!stale) setGroups(g); })
      .catch((e) => { if (!stale) setError(e.message || String(e)); });
    return () => { stale = true; };
  }, [open, version]);

  return (
    <div className="rpt-history">
      <button className="rpt-pill" aria-expanded={open} onClick={() => { playTapSound(); setOpen((v) => !v); }}>
        <span>✅ Fixed history{groups ? ` (${groups.length})` : ''}</span>
        <span className="rpt-chevron" aria-hidden="true">▾</span>
      </button>
      {open && error && <div className="auth-msg error" style={{ display: 'block', marginTop: 12 }}>{error}</div>}
      {open && !error && groups === null && <div className="std-loading">Loading…</div>}
      {open && !error && groups?.length === 0 && <div className="rpt-empty">Nothing marked fixed yet.</div>}
      {open && groups?.map((g) => (
        <div className="glass std-card rpt-group" key={g.key}>
          <ReportedQuestion g={g} />
          <div className="rpt-fixed">
            Fixed{g.fixedAt ? ` on ${new Date(g.fixedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
            {g.fixedBy ? ` by ${g.fixedBy}` : ''}. Shown as it was when reported.
          </div>
        </div>
      ))}
    </div>
  );
}

// Questions students have reported, most-reported first. "Fix" the question
// itself where you keep your question files / the upload screen, then mark
// the reports fixed here (or dismiss them if the question was fine).
export default function AdminQuestionReportsScreen({ onBack, hideBack = false, questions = [], subjectGroup = {} }) {
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState(null);
  const [editingKey, setEditingKey] = useState(null);
  // Bumped to make an open history list reload.
  const [historyVersion, setHistoryVersion] = useState(0);

  function load() {
    setError('');
    fetchOpenReportGroups().then(setGroups).catch((e) => { setError(e.message || String(e)); setGroups([]); });
  }
  useEffect(() => { load(); }, []);

  async function resolve(group, status) {
    playTapSound();
    setBusyKey(group.key);
    try {
      await resolveReports(group.reports.map((r) => r.id), status, auth.currentUser?.email);
      setGroups((g) => g.filter((x) => x.key !== group.key));
      if (status === 'fixed') setHistoryVersion((v) => v + 1);
    } catch (e) {
      setError(e.message || String(e));
    } finally { setBusyKey(null); }
  }

  return (
    <div className="std-screen">
      {!hideBack && (
        <button className="btn-ghost std-back" onClick={() => { playTapSound(); onBack(); }}>← Back</button>
      )}
      <div className="std-header">
        <h1 className="std-title">🚩 Question Reports</h1>
        <p className="std-sub">Questions students flagged as wrong or unclear. The ✅ shows the answer currently marked correct.</p>
      </div>
      <button className="btn-ghost" onClick={() => { playTapSound(); setGroups(null); load(); setHistoryVersion((v) => v + 1); }}>↻ Refresh</button>
      {error && <div className="auth-msg error" style={{ display: 'block', marginTop: 12 }}>{error}</div>}
      {groups === null && <div className="std-loading">Loading…</div>}
      {groups && groups.length === 0 && !error && <div style={{ margin: '16px 4px', opacity: 0.7 }}>No open reports. 🎉</div>}

      {groups && groups.map((g, gi) => (
          <div className="glass std-card rpt-group stagger-in" style={{ '--stagger-i': Math.min(gi, 8) }} key={g.key}>
            <ReportedQuestion g={g} />
            {editingKey === g.key ? (
              <QuestionEditor
                mainSubject={g.mainSubject}
                question={questions.find((x) => x.q === g.q && (x.s || '') === g.s && subjectGroup[x.s] === g.mainSubject) || g}
                saveLabel="Save & mark fixed"
                onCancel={() => setEditingKey(null)}
                onSaved={async () => { setEditingKey(null); await resolve(g, 'fixed'); }}
              />
            ) : (
              <button className="std-btn ghost" disabled={busyKey === g.key} onClick={() => { playTapSound(); setEditingKey(g.key); }}>✏️ Change answer</button>
            )}
            <div className="rpt-actions">
              <button className="btn-glow" disabled={busyKey === g.key} onClick={() => resolve(g, 'fixed')}>Mark fixed</button>
              <button className="btn-ghost" disabled={busyKey === g.key} onClick={() => resolve(g, 'dismissed')}>Dismiss</button>
            </div>
          </div>
      ))}

      <QuestionSearch questions={questions} subjectGroup={subjectGroup} />
      <FixedHistory version={historyVersion} />
    </div>
  );
}
