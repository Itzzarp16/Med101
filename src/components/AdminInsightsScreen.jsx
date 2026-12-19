import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { todayStr, dateDaysAgo } from '../lib/streak';
import { subjectSlug } from '../lib/featureTracking';
import { playTapSound } from '../lib/sounds';
import './AdminAnalytics.css';
import './AdminInsights.css';

const FEATURES = {
  leaderboard: { icon: '🏆', label: 'Leaderboard' },
  challenge: { icon: '⚔️', label: 'Challenge a Friend (screen)' },
  'room-lobby': { icon: '🚪', label: 'Opened a challenge room' },
  'room-results': { icon: '🏁', label: 'Challenge room results' },
  friends: { icon: '👥', label: 'Friends' },
  'wrong-flagged': { icon: '❌', label: 'Review Mistakes' },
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

// Days roll over at midnight UTC+6 (see streak.js).
const dateMinus = dateDaysAgo;

function addTo(target, group) {
  if (!group) return;
  for (const [k, v] of Object.entries(group)) target[k] = (target[k] || 0) + (Number(v) || 0);
}

const DAY_FMT = { month: 'short', day: 'numeric', timeZone: 'UTC' };
function dayLabel(d) { return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', DAY_FMT); }
function prettySlug(slug) {
  const small = new Set(['and', 'of', 'the', 'in', 'for', 'to']);
  return slug.split('-').map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
const sumOf = (o) => Object.values(o || {}).reduce((n, v) => n + (Number(v) || 0), 0);

const METRICS = [
  { id: 'active', label: 'Active students', color: 'var(--green)' },
  { id: 'starts', label: 'Quizzes started', color: 'var(--cyan)' },
  { id: 'answered', label: 'Questions practised', color: 'var(--amber)' },
];

function TrendChart({ days, metric }) {
  const m = METRICS.find((x) => x.id === metric) || METRICS[0];
  const W = 640;
  const H = 190;
  const padL = 34;
  const padB = 24;
  const padT = 14;
  const innerW = W - padL - 8;
  const innerH = H - padB - padT;
  const values = days.map((d) => d[metric] || 0);
  const max = Math.max(1, ...values);
  const niceMax = max <= 5 ? max : Math.ceil(max / 5) * 5;
  const slot = innerW / Math.max(1, days.length);
  const bw = Math.max(3, Math.min(34, slot * 0.64));
  const labelEvery = days.length > 16 ? 5 : days.length > 9 ? 2 : 1;
  const ticks = [0, 0.5, 1];
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <div className="in-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${m.label} per day, total ${total}`}>
        {ticks.map((t) => {
          const y = padT + innerH - t * innerH;
          return (
            <g key={t}>
              <line x1={padL} x2={W - 8} y1={y} y2={y} className="in-grid" />
              <text x={padL - 6} y={y + 4} textAnchor="end" className="in-axis">{Math.round(niceMax * t).toLocaleString()}</text>
            </g>
          );
        })}
        {days.map((d, i) => {
          const v = d[metric] || 0;
          const h = (v / niceMax) * innerH;
          const x = padL + i * slot + (slot - bw) / 2;
          const y = padT + innerH - h;
          return (
            <g key={d.date}>
              <title>{`${dayLabel(d.date)}: ${v.toLocaleString()} ${m.label.toLowerCase()}`}</title>
              <rect x={x} y={v > 0 ? y : padT + innerH - 1.5} width={bw} height={v > 0 ? Math.max(2, h) : 1.5} rx="3" fill={m.color} opacity={v > 0 ? 0.9 : 0.25} />
              {i % labelEvery === 0 || i === days.length - 1 ? (
                <text x={x + bw / 2} y={H - 7} textAnchor="middle" className="in-axis">{dayLabel(d.date)}</text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <div className="in-chart-total"><b style={{ color: m.color }}>{total.toLocaleString()}</b> {m.label.toLowerCase()} in this period</div>
    </div>
  );
}

function Bars({ rows, active, usersLabel, showPct }) {
  const max = Math.max(1, ...rows.map((r) => (r.bar ?? r.users)));
  if (!rows.length) return <div className="in-empty">Nothing recorded yet for this period.</div>;
  return (
    <div className="in-rows">
      {rows.map((r) => (
        <div className="in-row" key={r.id}>
          <div className="in-name">{r.icon ? <span className="in-ico">{r.icon}</span> : null}{r.label}</div>
          <div className="in-bar"><span style={{ width: `${((r.bar ?? r.users) / max) * 100}%` }} /></div>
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

export default function AdminInsightsScreen({ onBack, hideBack = false, semesterMainSubjects = {} }) {
  const [range, setRange] = useState('today');
  const [raw, setRaw] = useState(null); // every shard doc loaded: [{date, ...counters}]
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [metric, setMetric] = useState('active');

  const rangeDays = RANGES.find((r) => r.id === range)?.days || 1;
  // The trend chart always shows at least a week, even on "Today".
  const trendDays = Math.max(rangeDays, 7);

  const load = useCallback(async (rangeId) => {
    setLoading(true);
    setError(null);
    try {
      const days = Math.max(RANGES.find((r) => r.id === rangeId)?.days || 1, 7);
      const from = dateMinus(days - 1);
      const to = todayStr();
      // Counters are spread over a few shard docs per day; one range query reads them all.
      const snap = await getDocs(query(collection(db, 'featureStats'), where('date', '>=', from), where('date', '<=', to)));
      setRaw(snap.docs.map((d) => d.data()));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(range); }, [range, load]);

  // Totals for the selected period.
  const agg = useMemo(() => {
    if (!raw) return null;
    const from = dateMinus(rangeDays - 1);
    const out = { active: 0, views: {}, users: {}, modes: {}, modeUsers: {}, opts: {}, subjQuizzes: {}, subjAnswered: {}, subjUsers: {}, docs: 0 };
    raw.forEach((x) => {
      if (!x.date || x.date < from) return;
      out.docs += 1;
      out.active += Number(x.active) || 0;
      addTo(out.views, x.views);
      addTo(out.users, x.users);
      addTo(out.modes, x.modes);
      addTo(out.modeUsers, x.modeUsers);
      addTo(out.opts, x.opts);
      addTo(out.subjQuizzes, x.subjQuizzes);
      addTo(out.subjAnswered, x.subjAnswered);
      addTo(out.subjUsers, x.subjUsers);
    });
    return out;
  }, [raw, rangeDays]);

  // One entry per calendar day (zeros included) for the trend chart.
  const trend = useMemo(() => {
    if (!raw) return [];
    const byDate = {};
    raw.forEach((x) => {
      if (!x.date) return;
      const d = byDate[x.date] || (byDate[x.date] = { date: x.date, active: 0, starts: 0, answered: 0 });
      d.active += Number(x.active) || 0;
      d.starts += sumOf(x.modes);
      d.answered += sumOf(x.subjAnswered);
    });
    const list = [];
    for (let i = trendDays - 1; i >= 0; i--) {
      const date = dateMinus(i);
      list.push(byDate[date] || { date, active: 0, starts: 0, answered: 0 });
    }
    return list;
  }, [raw, trendDays]);

  // slug -> real subject name, when the admin portal passes the subject lists.
  const subjectNames = useMemo(() => {
    const map = {};
    Object.values(semesterMainSubjects || {}).forEach((names) => (names || []).forEach((n) => { map[subjectSlug(n)] = n; }));
    return map;
  }, [semesterMainSubjects]);

  const subjectRows = useMemo(() => {
    if (!agg) return [];
    const ids = new Set([...Object.keys(agg.subjAnswered), ...Object.keys(agg.subjQuizzes)]);
    const medals = ['🥇', '🥈', '🥉'];
    return [...ids]
      .map((id) => ({
        id,
        label: subjectNames[id] || prettySlug(id),
        users: agg.subjUsers[id] || 0,
        count: agg.subjAnswered[id] || 0,
        bar: agg.subjAnswered[id] || 0,
        quizzes: agg.subjQuizzes[id] || 0,
        countLabel: 'questions',
      }))
      .sort((x, y) => y.count - x.count)
      .map((r, i) => ({ ...r, icon: medals[i] || `${i + 1}.` }));
  }, [agg, subjectNames]);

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
            <div className="in-trend-head">
              <div className="auth-label" style={{ margin: 0 }}>Daily trend{range === 'today' ? ' · last 7 days' : ''}</div>
              <div className="in-metrics">
                {METRICS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`in-metric${metric === m.id ? ' on' : ''}`}
                    onClick={() => { playTapSound(); setMetric(m.id); }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <TrendChart days={trend} metric={metric} />
          </div>

          <div className="glass std-card">
            <div className="auth-label">Most practised subjects</div>
            <div className="in-head"><span /><span /><span>{usersLabel}</span><span>questions answered</span></div>
            <Bars rows={subjectRows} active={agg.active} usersLabel={usersLabel} />
            {subjectRows.length > 0 && (
              <div className="in-sub-note">
                {subjectRows.slice(0, 3).map((r) => `${r.label}: ${r.quizzes.toLocaleString()} quizzes`).join(' · ')}
              </div>
            )}
          </div>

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
            {' '}Days run midnight to midnight, UTC+6. Admin accounts are never counted.
          </p>
        </>
      )}
    </div>
  );
}
