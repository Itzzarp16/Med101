import { useEffect, useRef, useState } from 'react';
import {
  Timestamp, addDoc, collection, deleteDoc, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, where,
} from 'firebase/firestore';
import { db } from './firebase';

// Admin-portal session guard + sign-in log.
//
// 1) While the portal is open it writes a "last seen" time to localStorage
//    every few seconds. Closing the tab stops that. If the portal is opened (or
//    comes back to the foreground) and the last-seen time is more than 5
//    minutes old, the admin is signed out and must log in again.
// 2) Each admin sign-in is recorded in adminLogins and kept for 7 days.
//
// Note: this is enforced in the browser. It stops the realistic cases (a
// forgotten closed tab / unattended device) but is not a server-side lock.
export const ADMIN_IDLE_LIMIT_MS = 5 * 60 * 1000;
export const LOGIN_KEEP_DAYS = 7;
const KEY = 'med101_admin_seen';
const EXPIRED_FLAG = 'med101_admin_expired';
const BEAT_MS = 15 * 1000;

function readMarker() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
function writeMarker(m) {
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* private mode */ }
}
function clearMarker() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}
function isStale(m) {
  return !!m && typeof m.t === 'number' && Date.now() - m.t > ADMIN_IDLE_LIMIT_MS;
}

export function wasSignedOutForIdle() {
  try { return sessionStorage.getItem(EXPIRED_FLAG) === '1'; } catch { return false; }
}
export function clearIdleNotice() {
  try { sessionStorage.removeItem(EXPIRED_FLAG); } catch { /* private mode */ }
}

async function recordLoginAndPrune(user) {
  try {
    const expireAt = Timestamp.fromMillis(Date.now() + LOGIN_KEEP_DAYS * 24 * 3600 * 1000);
    await addDoc(collection(db, 'adminLogins'), {
      adminUid: user.uid,
      adminEmail: user.email || '',
      at: serverTimestamp(),
      expireAt,
      device: String(navigator.userAgent || '').slice(0, 140),
    });
    // Drop entries older than 7 days (a Firestore TTL policy on expireAt can
    // also do this automatically; this keeps it tidy either way).
    const old = await getDocs(query(collection(db, 'adminLogins'), where('expireAt', '<', Timestamp.now()), limit(50)));
    await Promise.all(old.docs.map((d) => deleteDoc(doc(db, 'adminLogins', d.id)).catch(() => {})));
  } catch (e) {
    console.warn('Could not record admin sign-in:', e);
  }
}

// Use once in AdminPortal. Returns { idleLogout } - true while an idle
// sign-out is in progress (render a blank "Loading…" instead of the portal).
export function useAdminSession({ user, loading, isAdmin, isAdminAccount, logOut }) {
  const logOutRef = useRef(logOut);
  logOutRef.current = logOut;
  // Decided before the first paint, so stale admin content never flashes.
  const [stale] = useState(() => isStale(readMarker()));

  // Came back after >5 min: sign out and leave a note on the login screen.
  useEffect(() => {
    if (loading || !user || !stale) return;
    try { sessionStorage.setItem(EXPIRED_FLAG, '1'); } catch { /* private mode */ }
    clearMarker();
    logOutRef.current();
  }, [loading, user, stale]);

  // Signed out (manually or by the above): forget the session.
  useEffect(() => {
    if (!loading && !user) clearMarker();
  }, [loading, user]);

  // Heartbeat while an admin account is signed in and the session is fresh.
  useEffect(() => {
    if (loading || !user || !isAdminAccount || stale) return undefined;
    const beat = () => {
      const m = readMarker() || { uid: user.uid, logged: false };
      writeMarker({ ...m, uid: user.uid, t: Date.now() });
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        // Phones freeze a hidden tab; if it was frozen > 5 min, that counts as closed.
        if (isStale(readMarker())) {
          try { sessionStorage.setItem(EXPIRED_FLAG, '1'); } catch { /* private mode */ }
          clearMarker();
          logOutRef.current();
          return;
        }
      }
      beat();
    };
    beat();
    const id = setInterval(beat, BEAT_MS);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', beat);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', beat);
    };
  }, [loading, user, isAdminAccount, stale]);

  // Record the sign-in once per session, after the two-step check passed.
  useEffect(() => {
    if (loading || !user || !isAdmin || stale) return;
    const m = readMarker();
    if (m && m.logged && m.uid === user.uid) return;
    writeMarker({ uid: user.uid, t: Date.now(), logged: true });
    recordLoginAndPrune(user);
  }, [loading, user, isAdmin, stale]);

  return { idleLogout: stale && !!user };
}

// Last 7 days of admin sign-ins, newest first (admin-only collection).
export function useAdminLogins(enabled = true) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const q = query(collection(db, 'adminLogins'), orderBy('at', 'desc'), limit(300));
    return onSnapshot(
      q,
      (snap) => {
        const cutoff = Date.now() - LOGIN_KEEP_DAYS * 24 * 3600 * 1000;
        setRows(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((r) => !r.at || (r.at.toMillis ? r.at.toMillis() : r.at.seconds * 1000) >= cutoff),
        );
      },
      (e) => { console.warn('Could not read admin sign-ins:', e); setRows([]); },
    );
  }, [enabled]);
  return rows;
}
