import { endAt, get, getDatabase, limitToFirst, onValue, onDisconnect, orderByKey, query, ref, serverTimestamp as rtdbServerTimestamp, set, startAt } from 'firebase/database';
import { app } from './firebase';
import { estimateFromSlice, pickSlice, sliceWidth } from './presenceMath';

const rtdb = getDatabase(app);

// True instant presence via Realtime Database's onDisconnect - this is
// the one thing Firestore genuinely can't do: RTDB's server notices the
// socket drop itself (tab closed, phone died, network cut) and removes
// the presence entry server-side, with no heartbeat/timeout guessing.
//
// BUT: onDisconnect only fires on an actual socket drop. A backgrounded
// mobile tab (screen locked, app switched away, but not force-closed)
// can keep its underlying connection alive indefinitely, especially as
// an installed PWA - so it never "disconnects" and stays marked online
// long after anyone actually stopped using it (this is exactly what was
// reported: a device from the previous day still showing online).
//
// The fix is a heartbeat timestamp on top of onDisconnect, refreshed
// only while the tab is actually visible - readers (subscribeToOnlineCount
// /subscribeToOnlineNames) then also require that timestamp to be recent,
// so a backgrounded tab ages out of the count within one missed
// heartbeat interval even though its connection never technically drops.
//
// Heartbeat every minute, stale after 2.5 minutes. Sending is free; what costs
// money is data pushed to phones, so see subscribeToOnlineCount below.
const HEARTBEAT_INTERVAL_MS = 60_000;
const STALE_AFTER_MS = 150_000;

// Split into two separate top-level nodes because RTDB security rules
// can't hide a single field within an otherwise-readable node - once a
// parent path grants read access, that access applies to the whole
// subtree. So:
//   presence/{uid}      -> { ts } - no name, readable by EVERYONE
//                          signed in - this is what powers the public count.
//   presenceNames/{uid} -> { name, ts } - readable by ADMIN ONLY -
//                          this is what powers "who's online".
// Both are written together and removed together on disconnect, so
// presenceNames' keys are always exactly the currently-connected set
// (readers additionally filter both by staleness - see above).
export function startPresenceHeartbeat(uid, displayName) {
  const presenceRef = ref(rtdb, `presence/${uid}`);
  const nameRef = ref(rtdb, `presenceNames/${uid}`);
  const connectedRef = ref(rtdb, '.info/connected');
  let heartbeatId = null;

  function beat() {
    set(presenceRef, { ts: rtdbServerTimestamp() });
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
    unsubConnected();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopHeartbeat();
    set(presenceRef, null); // leave immediately on a clean sign-out too
    set(nameRef, null);
  };
}

function isFresh(entryTs) {
  if (!entryTs) return false;
  return Date.now() - entryTs < STALE_AFTER_MS;
}

// Public - anyone signed in can see the headcount.
//
// Two modes, chosen automatically so the Realtime Database bill stays near $0
// from a handful of students to thousands (what costs money is data sent TO
// phones; a live feed to everyone grows with the square of the crowd):
//   - small crowd (up to LIVE_MAX online): live and exact, updates instantly;
//   - big crowd: every ~90 seconds the app reads a small random slice of the
//     presence list and scales it up (about +/-5%, shown as "~N"). The slice is
//     sized to ~60 entries (a few KB) however many students are online, and the
//     refresh slows down a little above 600 so the total stays flat.
// It flips between the two with some slack so it doesn't flicker at the edge.
// callback(count, approximate)
const LIVE_MAX = 60;           // probe: this many or fewer -> small crowd
const LEAVE_LIVE_ABOVE = 80;   // live -> sampled when the fresh count passes this
const BACK_TO_LIVE_BELOW = 40; // sampled -> live when the estimate falls under this
const SAMPLE_TARGET = 60;      // expected entries per sampled read
const CROWD_POLL_MS = 90_000;

export function subscribeToOnlineCount(callback) {
  const presenceRef = ref(rtdb, 'presence');
  let stopped = false;
  let unsubLive = null;
  let timer = null;
  let estimate = 0;
  let haveSample = false; // the first real sample replaces the rough starting guess

  const freshIn = (val) => Object.values(val || {}).filter((e) => isFresh(e?.ts)).length;
  // Show "~640", rounded to tens once it is a crowd.
  const shown = (n) => (n >= 100 ? Math.round(n / 10) * 10 : Math.round(n));

  function startLive() {
    if (unsubLive || stopped) return;
    unsubLive = onValue(presenceRef, (snap) => {
      const n = freshIn(snap.val());
      if (n > LEAVE_LIVE_ABOVE) {
        stopLive();
        estimate = n;
        haveSample = true;
        startCrowd();
        return;
      }
      callback(n, false);
    }, () => {});
  }
  function stopLive() {
    if (unsubLive) { unsubLive(); unsubLive = null; }
  }

  async function crowdPoll() {
    if (stopped) return;
    if (document.visibilityState === 'visible') {
      try {
        const width = sliceWidth(estimate, SAMPLE_TARGET);
        const { lo, hi } = pickSlice(width);
        const snap = await get(query(presenceRef, orderByKey(), startAt(lo), endAt(hi)));
        const raw = estimateFromSlice(freshIn(snap.val()), width);
        estimate = haveSample ? 0.6 * estimate + 0.4 * raw : raw; // smooth the sampling noise
        haveSample = true;
        if (stopped) return;
        if (estimate < BACK_TO_LIVE_BELOW) { startLive(); return; }
        callback(shown(estimate), true);
      } catch { /* offline or no access: try again next round */ }
    }
    timer = setTimeout(crowdPoll, CROWD_POLL_MS * Math.max(1, estimate / 600) + Math.random() * 15_000);
  }
  function startCrowd() {
    clearTimeout(timer);
    crowdPoll();
  }
  function onVis() {
    if (!unsubLive && document.visibilityState === 'visible') startCrowd();
  }

  // First look: read up to LIVE_MAX+1 entries. Fewer than that = small crowd.
  get(query(presenceRef, orderByKey(), limitToFirst(LIVE_MAX + 1)))
    .then((snap) => {
      if (stopped) return;
      if (Object.keys(snap.val() || {}).length <= LIVE_MAX) {
        startLive();
      } else {
        estimate = 300; // rough guess for sizing the first slice only
        haveSample = false;
        startCrowd();
      }
    })
    .catch(() => startLive());

  document.addEventListener('visibilitychange', onVis);
  return () => {
    stopped = true;
    stopLive();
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
