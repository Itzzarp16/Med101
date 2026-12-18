import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { todayStr } from '../lib/streak';
import { playTapSound } from '../lib/sounds';
import './AdminAnalytics.css';
import './AdminInsights.css';

const FEATURES = {
  leaderboard: { icon: '🏆', label: 'Leaderboard' },
  challenge: { icon: '⚔️', label: 'Challenge a Friend (screen)' },
  'room-lobby': { icon: '🚪', label: 'Opened a challenge room' },
  'room-results': { icon: '🏁', label: 'Challenge room results' },
  friends: { icon: '👥', label: 'Friends' },
  'wrong-flagged': { icon: '❌', label: 'Wrong Questions' },
  'important-marked': { icon: '⭐', label: 'Important Marked' },
  history: { icon: '🕘', label: 'Quiz History' },
  'weak-topics': { icon: '🎯', label: 'Weak Topics' },
  search: { icon: '🔎', label: 'Search Questions' },
  'answer-key': { icon: '📄', label: 'Answer Keys' },
  profile: { icon: '🙍', label: 'Profile' },
  settings: { icon: '⚙️', label: 'Settings' },
  notifications: { icon: '🔔', label: 'Notifications' },
  premium: { icon: '💎', label: 'Premium / Maxx page' },
  mode: { icon: '🧩', label: 'Quiz Mode screen' },
  quiz: { icon: '📝', label: 'Quiz opened (any way)' },
};

const MODES = {
  rand25: 'Random 25',
  rand50: 'Random 50',
  'all-seq': 'All questions · in order',
  'all-rand': 'All questions · shuffled',
  custom: 'Custom range',
  topic: 'Specific topics',
  mock: 'Mock exam',
  'free-preview': 'Free preview (first 25)',
};

const OPTS = {
  'unseen-only': 'Unseen Only filter',
  'auto-advance': 'Auto-advance',
  'question-timer': 'Question timer',
};

const RANGES = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
];

function dateMinus(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function addTo(target, group) {
  if (!group) return;
  for (const [k, v] of Object.entries(group)) target[k] = (target[k] || 0) + (Number(v) || 0);
}

function Bars({ rows, active, usersLabel, showPct }) {
  const max = Math.max(1, ...rows.map((r) => r.users));
  if (!rows.length) return <div className="in-empty">Nothing recorded yet for this period.</div>;
  return (
    <div className="in-rows">
      {rows.map((r) => (
        <div className="in-row" key={r.id}>
          <div className="in-name">{r.icon ? <span className="in-ico">{r.icon}</span> : null}{r.label}</div>
          <div className="in-bar"><span style={{ width: `${(r.users / max) * 100}%` }} /></div>
          <div className="in-num">
            <b>{r.users.toLocaleString()}</b>
            <span>{usersLabel}{showPct && active > 0 ? ` · ${Math.min(100, Math.round((r.users / active) * 100))}%` : ''}</span>
          </div>
          <div className="in-num in-num-2"><b>{r.count.toLocaleString()}</b><span>{r.countLabel}</span></div>
        </div>
      ))}
    </div>
  );
}

export default function AdminInsightsScreen({ onBack, hideBack = false }) {
  const [range, setRange] = useState('today');
  const [agg, setAgg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async (rangeId) => {
    setLoading(true);
    setError(null);
    try {
      const days = RANGES.find((r) => r.id === rangeId)?.days || 1;
      const from = dateMinus(days - 1);
      const to = todayStr();
      // Counters are spread over a few shard docs per day; one range query reads them all.
      const snap = await getDocs(query(collection(db, 'featureStats'), where('date', '>=', from), where('date', '<=', to)));
      const out = { active: 0, views: {}, users: {}, modes: {}, modeUsers: {}, opts: {}, docs: snap.size, from, to };
      snap.forEach((d) => {
        const x = d.data();
        out.active += Number(x.active) || 0;
        addTo(out.views, x.views);
        addTo(out.users, x.users);
        addTo(out.modes, x.modes);
        addTo(out.modeUsers, x.modeUsers);
        addTo(out.opts, x.opts);
      });
      setAgg(out);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(range); }, [range, load]);

  const multiDay = range !== 'today';
  const usersLabel = multiDay ? 'student-days' : 'students';

  const featureRows = useMemo(() => {
    if (!agg) return [];
    const ids = new Set([...Object.keys(agg.users), ...Object.keys(agg.views)]);
    return [...ids]
      .map((id) => ({
        id,
        icon: FEATURES[id]?.icon,
        label: FEATURES[id]?.label || id,
        users: agg.users[id] || 0,
        count: agg.views[id] || 0,
        countLabel: 'opens',
      }))
      .sort((a, b) => b.users - a.users || b.count - a.count);
  }, [agg]);

  const modeRows = useMemo(() => {
    if (!agg) return [];
    const ids = new Set([...Object.keys(agg.modes), ...Object.keys(agg.modeUsers)]);
    return [...ids]
      .map((id) => ({
        id,
        label: MODES[id] || id,
        users: agg.modeUsers[id] || 0,
        count: agg.modes[id] || 0,
        countLabel: 'starts',
      }))
      .sort((a, b) => b.count - a.count);
  }, [agg]);

  const optRows = useMemo(() => {
    if (!agg) return [];
    return Object.keys(agg.opts)
      .map((id) => ({ id, label: OPTS[id] || id, users: agg.opts[id], count: agg.opts[id], countLabel: 'quizzes' }))
      .sort((a, b) => b.count - a.count);
  }, [agg]);

  const totalStarts = modeRows.reduce((n, r) => n + r.count, 0);
  const empty = agg && agg.docs === 0;

  return (
    <div className="std-screen">
      {!hideBack && (
        <button className="btn-ghost std-back" onClick={() => { playTapSound(); onBack(); }}>← Back</button>
      )}

      <div className="an-toolbar">
        <p className="std-sub">Which features and quiz modes students actually use.</p>
        <button className="btn-ghost an-refresh" onClick={() => { playTapSound(); load(range); }} disabled={loading}>
          {loading ? 'Refreshing…' : '↻ Refresh'}
        </button>
      </div>

      <div className="in-ranges" role="tablist">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            role="tab"
            aria-selected={range === r.id}
            className={`in-range${range === r.id ? ' on' : ''}`}
            onClick={() => { playTapSound(); setRange(r.id); }}
          >
            {r.label}
          </button>
        ))}
      </div>

      {error && <div className="auth-msg error" style={{ display: 'block' }}>{error}</div>}
      {loading && !agg && <div className="std-loading">Loading…</div>}

      {agg && (
        <>
          <div className="an-kpis in-kpis">
            <div className="an-kpi"><div className="an-kpi-label">Active students</div><div className="an-kpi-value" style={{ color: 'var(--green)' }}>{agg.active.toLocaleString()}</div><div className="an-kpi-sub">{multiDay ? 'student-days (a student counts once per day)' : 'opened the site today'}</div></div>
            <div className="an-kpi"><div className="an-kpi-label">Quizzes started</div><div className="an-kpi-value">{totalStarts.toLocaleString()}</div><div className="an-kpi-sub">from the Quiz Mode screen</div></div>
          </div>

          {empty && (
            <div className="glass std-card in-note">
              No usage recorded for this period yet. Tracking began when this update went live, and
              students' numbers appear here as they use the site (updates arrive within a minute of activity).
            </div>
          )}

          <div className="glass std-card">
            <div className="auth-label">Features students open</div>
            <div className="in-head"><span /><span /><span>{usersLabel}{agg.active > 0 ? ' · % of active' : ''}</span><span>total opens</span></div>
            <Bars rows={featureRows} active={agg.active} usersLabel={usersLabel} showPct />
          </div>

          <div className="glass std-card">
            <div className="auth-label">Quiz modes</div>
            <div className="in-head"><span /><span /><span>{usersLabel}</span><span>quiz starts</span></div>
            <Bars rows={modeRows} active={agg.active} usersLabel={usersLabel} />
          </div>

          <div className="glass std-card">
            <div className="auth-label">Quiz options switched on</div>
            <Bars rows={optRows} active={agg.active} usersLabel="" />
          </div>

          <p className="in-foot">
            {multiDay
              ? '“Student-days” counts a student once for each day they used a feature, so 3 students over 2 days can show up to 6.'
              : 'A student is counted once per feature per day (per device). “Opens” counts every time the screen was opened.'}
            {' '}Admin accounts are never counted.
          </p>
        </>
      )}
    </div>
  );
}
