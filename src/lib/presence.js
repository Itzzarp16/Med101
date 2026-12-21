import { get, getDatabase, onValue, onDisconnect, ref, serverTimestamp as rtdbServerTimestamp, set } from 'firebase/database';
import { app } from './firebase';

const rtdb = getDatabase(app);

// Presence on the Realtime Database, built so the bill stays tiny even with
// hundreds of students online together.
//
// What costs money here is data SENT to students' phones. The first version
// pushed every student's "I'm still here" signal live to every other student
// (cost grows with the square of the students online: ~6 GB/hour at 600). Now:
//   - each student still WRITES a small presence entry (writes are free), but
//     only every 2.5 minutes, and the entry is removed the moment the app goes
//     to the background;
//   - nobody listens live. The online count and the "practicing now" numbers
//     are read with one occasional get(), shared by the top bar and the
//     dashboard, never while a quiz is open, never while the app is hidden,
//     and less often the more students are online;
//   - only admins keep a live listener (the admin screens).
// Result: bandwidth grows roughly in step with the number of students, not
// with its square.
//
// onDisconnect still removes an entry when the connection drops (tab closed,
// phone died). A backgrounded phone can keep a connection alive, which is why
// the entry is also removed on "hidden" and ages out after STALE_AFTER_MS.
const HEARTBEAT_INTERVAL_MS = 150_000;   // 2.5 min
const STALE_AFTER_MS = 420_000;          // ~3 missed heartbeats

// presence/{uid}      -> { ts, s? } - ts = last seen, s = subject slug while in a quiz.
//                        Readable by everyone signed in (powers the public counts).
// presenceNames/{uid} -> { name, ts } - readable by ADMIN ONLY ("who's online").
// (RTDB rules can't hide one field of a readable node, hence two nodes.)

function slugOf(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
}

let currentSlug = null;   // subject of the quiz the student has open, if any
let beatNow = null;       // lets startStudying publish the change right away

export function startPresenceHeartbeat(uid, displayName) {
  const presenceRef = ref(rtdb, `presence/${uid}`);
  const nameRef = ref(rtdb, `presenceNames/${uid}`);
  const connectedRef = ref(rtdb, '.info/connected');
  let heartbeatId = null;

  function beat() {
    set(presenceRef, currentSlug ? { ts: rtdbServerTimestamp(), s: currentSlug } : { ts: rtdbServerTimestamp() });
    set(nameRef, { name: displayName, ts: rtdbServerTimestamp() });
  }
  function startHeartbeat() {
    if (heartbeatId) return;
    beat();
    heartbeatId = setInterval(beat, HEARTBEAT_INTERVAL_MS);
  }
  function stopHeartbeat() {
    if (heartbeatId) { clearInterval(heartbeatId); heartbeatId = null; }
  }
  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      startHeartbeat();
    } else {
      stopHeartbeat();
      set(presenceRef, null); // leave right away instead of waiting to go stale
      set(nameRef, null);
    }
  }

  beatNow = () => { if (heartbeatId) beat(); };

  const unsubConnected = onValue(connectedRef, (snap) => {
    if (snap.val() === false) return;
    Promise.all([
      onDisconnect(presenceRef).remove(),
      onDisconnect(nameRef).remove(),
    ]).then(() => {
      if (document.visibilityState === 'visible') startHeartbeat();
    });
  });
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    beatNow = null;
    unsubConnected();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopHeartbeat();
    set(presenceRef, null);
    set(nameRef, null);
  };
}

// Call while a quiz is open: marks this student as practicing that subject
// (shown as "N students practicing now" on the dashboard) and pauses this
// phone's own count refresh until the quiz closes.
export function startStudying(uid, subjectName) {
  const slug = slugOf(subjectName);
  if (!uid || !slug) return () => {};
  currentSlug = slug;
  beatNow?.();
  return () => {
    if (currentSlug === slug) currentSlug = null;
    beatNow?.();
  };
}

function isFresh(entryTs) {
  if (!entryTs) return false;
  return Date.now() - entryTs < STALE_AFTER_MS;
}

// ── Public counts, read occasionally (no live listener) ──────────────────
const POLL_MS = 180_000;    // base gap between refreshes
const CACHE_MS = 120_000;   // top bar + dashboard share one read inside this window
let cached = null;          // { at, counts }
let inflight = null;

function computeCounts(tree) {
  let online = 0;
  const bySubject = {};
  Object.values(tree || {}).forEach((e) => {
    if (!isFresh(e?.ts)) return;
    online += 1;
    if (e.s) bySubject[e.s] = (bySubject[e.s] || 0) + 1;
  });
  return { online, bySubject };
}

function fetchCounts() {
  if (cached && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached.counts);
  if (inflight) return inflight;
  inflight = get(ref(rtdb, 'presence'))
    .then((snap) => {
      const counts = computeCounts(snap.val());
      cached = { at: Date.now(), counts };
      return counts;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

// callback({ online, bySubject: { [subjectSlug]: n } }). Refreshes only while
// the app is visible and no quiz is open; the busier it is, the slower it
// refreshes (so total traffic stays about proportional to the student count).
export function subscribeToLiveCounts(callback) {
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;
    if (document.visibilityState === 'visible' && !currentSlug) {
      try { callback(await fetchCounts()); } catch { /* offline or no access: try again later */ }
    }
    const crowd = Math.min(8, Math.max(1, Math.ceil((cached?.counts.online || 0) / 200)));
    timer = setTimeout(tick, POLL_MS * crowd + Math.random() * 30_000);
  }
  function onVis() {
    if (document.visibilityState === 'visible') { clearTimeout(timer); tick(); }
  }

  document.addEventListener('visibilitychange', onVis);
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVis);
  };
}

// Admin-only - the actual list of who's online right now. Will fail
// with a permission error for non-admin callers, so only invoke this
// when isAdmin is true.
export function subscribeToOnlineNames(callback) {
  return onValue(ref(rtdb, 'presenceNames'), (snap) => {
    const val = snap.val() || {};
    const fresh = Object.entries(val)
      .filter(([, entry]) => isFresh(entry?.ts))
      .map(([uid, entry]) => ({ uid, name: entry.name }));
    callback(fresh);
  });
}

// Admin-only live view: raw names + presence trees so the screen can drop stale
// entries itself on a timer. callback({ names, presence })
export function subscribeToLiveDetail(callback) {
  let names = {};
  let presence = {};
  const emit = () => callback({ names, presence });
  const u1 = onValue(ref(rtdb, 'presenceNames'), (s) => { names = s.val() || {}; emit(); }, () => { names = {}; emit(); });
  const u2 = onValue(ref(rtdb, 'presence'), (s) => { presence = s.val() || {}; emit(); }, () => { presence = {}; emit(); });
  return () => { u1(); u2(); };
}
