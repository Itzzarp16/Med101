import { doc, increment, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { todayStr } from './streak';

// Lightweight feature-usage tracking for the admin "Feature Insights" tab.
//
// Cost-conscious by design: nothing is written per tap. Counts are kept in
// memory, merged, and flushed as ONE write (to one of a few shard docs,
// featureStats/{date}_{0..4}) every ~45s while the student is active and
// whenever the tab is hidden. "Unique students per day" is deduped on the
// device (localStorage), so each feature costs at most one counted student
// per device per day. Admin accounts are never tracked. Best-effort: a
// failed write never affects the student.
const SHARDS = 5;
const FLUSH_MS = 45000;
const ALLOWED = /^[a-z0-9-]{1,60}$/;
const GROUPS = ['views', 'users', 'modes', 'modeUsers', 'opts', 'subjQuizzes', 'subjAnswered', 'subjUsers'];

// Subject names become short stable keys (the admin screen maps them back).
export function subjectSlug(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
}

let uid = null;
let enabled = false;
let timer = null;
let hooked = false;
let pending = fresh(todayStr());

function fresh(date) {
  return { date, active: 0, views: {}, users: {}, modes: {}, modeUsers: {}, opts: {}, subjQuizzes: {}, subjAnswered: {}, subjUsers: {} };
}

function seenKey(date) { return `med101-ft-${date}`; }

function loadSeen(date) {
  try {
    const raw = JSON.parse(localStorage.getItem(seenKey(date)) || 'null');
    if (raw && raw.uid === uid && Array.isArray(raw.seen)) return new Set(raw.seen);
  } catch { /* ignore */ }
  return new Set();
}

function saveSeen(date, set) {
  try {
    localStorage.setItem(seenKey(date), JSON.stringify({ uid, seen: [...set] }));
    // drop older days' markers
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('med101-ft-') && k !== seenKey(date)) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

function bump(group, key, n = 1) {
  pending[group][key] = (pending[group][key] || 0) + n;
}

// first time today (on this device, for this account) -> true
function firstToday(tag) {
  const seen = loadSeen(pending.date);
  if (seen.has(tag)) return false;
  seen.add(tag);
  saveSeen(pending.date, seen);
  return true;
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, FLUSH_MS);
}

function ensureHooks() {
  if (hooked || typeof window === 'undefined') return;
  hooked = true;
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', () => flush());
}

export function initFeatureTracking(userId, shouldTrack) {
  if (uid && uid !== userId) flush(); // account switch: send the old account's counts first
  uid = userId || null;
  enabled = !!userId && !!shouldTrack;
  if (enabled) ensureHooks();
}

function touch() {
  const today = todayStr();
  if (pending.date !== today) {
    flush(); // sends the old day's counts under the old date
    pending = fresh(today);
  }
  if (firstToday('__active')) pending.active += 1;
}

export function trackFeature(key) {
  if (!enabled || !ALLOWED.test(key)) return;
  touch();
  bump('views', key);
  if (firstToday(`f:${key}`)) bump('users', key);
  schedule();
}

export function trackQuizStart({ mode, unseenOnly, autoAdvance, timer: timerOn } = {}) {
  if (!enabled) return;
  touch();
  if (mode && ALLOWED.test(mode)) {
    bump('modes', mode);
    if (firstToday(`m:${mode}`)) bump('modeUsers', mode);
  }
  if (unseenOnly) bump('opts', 'unseen-only');
  if (autoAdvance) bump('opts', 'auto-advance');
  if (timerOn) bump('opts', 'question-timer');
  schedule();
}

// Called when a quiz is finished: which subject, how many questions were answered.
export function trackQuizFinish({ subject, answered } = {}) {
  if (!enabled || !answered) return;
  const slug = subjectSlug(subject);
  if (!slug || !ALLOWED.test(slug)) return;
  touch();
  bump('subjQuizzes', slug);
  bump('subjAnswered', slug, answered);
  if (firstToday(`s:${slug}`)) bump('subjUsers', slug);
  schedule();
}

export async function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  const p = pending;
  const empty = !p.active && !GROUPS.some((g) => Object.keys(p[g]).length);
  if (!enabled || empty) return;
  pending = fresh(p.date);

  const payload = { date: p.date };
  if (p.active) payload.active = increment(p.active);
  for (const g of GROUPS) {
    const keys = Object.keys(p[g]);
    if (!keys.length) continue;
    payload[g] = {};
    keys.forEach((k) => { payload[g][k] = increment(p[g][k]); });
  }
  try {
    const shard = Math.floor(Math.random() * SHARDS);
    await setDoc(doc(db, 'featureStats', `${p.date}_${shard}`), payload, { merge: true });
  } catch (e) {
    // Put the counts back once so a brief offline blip doesn't lose them.
    if (pending.date === p.date) {
      pending.active += p.active;
      for (const g of GROUPS) {
        for (const [k, v] of Object.entries(p[g])) bump(g, k, v);
      }
    }
    console.warn('Feature stats write skipped:', e?.code || e);
  }
}

// Screen ids worth counting (admin screens and plumbing screens are not).
const TRACKED_SCREENS = new Set([
  'leaderboard', 'challenge', 'room-lobby', 'room-results', 'friends', 'weak-topics',
  'wrong-flagged', 'important-marked', 'history', 'search', 'answer-key', 'profile',
  'settings', 'notifications', 'premium', 'mode', 'quiz',
]);
export function trackScreen(screen) {
  if (TRACKED_SCREENS.has(screen)) trackFeature(screen);
}
