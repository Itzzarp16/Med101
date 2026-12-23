// ── FIREBASE SETUP ────────────────────────────────────────────
// Fill these in once you've created the NEW Firebase project.
// Firebase → Project settings → General → "Your apps" → SDK setup
// and configuration → gives you this exact object to copy/paste.
//
// This config is safe to keep in the code (it's not a secret -
// it ships to every browser anyway). Access is actually controlled
// by your Firestore Security Rules, not by hiding this object.

import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// The Firebase backup site signs in on its own domain, so it works without Vercel.
const host = typeof window === 'undefined' ? '' : window.location.hostname;
const isBackupHost = ['abhishekmed101.space', 'www.abhishekmed101.space', 'backup.abhishekmed101.space', 'med101-1.firebaseapp.com'].includes(host);

const firebaseConfig = {
  apiKey: 'AIzaSyD_iSCYOkHdH1DS46dTgBjUnHVJijQa0qs',
  authDomain: isBackupHost ? host : 'auth.med101.space',
  projectId: 'med101-1',
  storageBucket: 'med101-1.firebasestorage.app',
  messagingSenderId: '667349814997',
  appId: '1:667349814997:web:e26623e947854bf4dfdc5c',
  measurementId: 'G-FLR7J9DB61',
  databaseURL: 'https://med101-1-default-rtdb.asia-southeast1.firebasedatabase.app',
};

export const app = initializeApp(firebaseConfig);

// ── App Check (bot protection) ───────────────────────────────
// Proves to Firebase that a request comes from THIS website running in a
// real browser, not from a script calling Firebase's public API directly
// (the usual way mass fake signups are made - the apiKey above is public).
// Uses reCAPTCHA v3, which is invisible: students never see a challenge.
//
// Needs VITE_RECAPTCHA_SITE_KEY (public site key, set in Vercel). Without
// it this does nothing, so the app works exactly as before. Once the key
// is set AND "Enforce" is switched on for Authentication in the Firebase
// console (App Check > APIs), unverified requests are rejected.
//
// It starts a moment after load (see SAFETY below), so the very first
// requests of a page load go out without a token.
//
// SAFETY: once App Check is on, Firebase Auth waits for an App Check token
// before talking to Google - including just restoring a saved login. If
// reCAPTCHA can't load (a privacy browser or ad blocker, a bad site key, a
// blocked network) that wait could hang the whole app on the loading screen.
// So App Check only starts if the reCAPTCHA script actually loads within a
// few seconds; otherwise it is skipped and the app runs as if it were off.
const RECAPTCHA_SITE_KEY = import.meta.env.VITE_RECAPTCHA_SITE_KEY || '';
// Keys made in the Google Cloud reCAPTCHA console are "Enterprise" keys and
// need a different script + App Check provider than classic v3 keys. Set
// VITE_RECAPTCHA_PROVIDER=enterprise in Vercel for those; leave it unset for
// a classic v3 key. (Using the wrong one leaves the key "not protecting" your
// site, which is what Google's "Almost there / finish setup" email is about.)
// Default is Enterprise ("Fraud Defense"): Google's classic reCAPTCHA is
// deprecated and new keys are created as Enterprise keys, which is also how the
// web app is registered in Firebase. Set VITE_RECAPTCHA_PROVIDER=v3 only if you
// ever use an old classic v3 key.
const RECAPTCHA_ENTERPRISE = (import.meta.env.VITE_RECAPTCHA_PROVIDER || 'enterprise').toLowerCase() !== 'v3';

function recaptchaReachable(siteKey, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    const s = document.createElement('script');
    s.src = `https://www.google.com/recaptcha/${RECAPTCHA_ENTERPRISE ? 'enterprise' : 'api'}.js?render=${encodeURIComponent(siteKey)}`;
    s.async = true;
    s.onload = () => finish(true);
    s.onerror = () => finish(false);
    document.head.appendChild(s);
    setTimeout(() => finish(false), timeoutMs);
  });
}

if (RECAPTCHA_SITE_KEY) {
  recaptchaReachable(RECAPTCHA_SITE_KEY).then(async (ok) => {
    if (!ok) {
      console.warn('App Check skipped: reCAPTCHA did not load (blocked or offline).');
      return;
    }
    try {
      // Loaded only now (after the page is up) so the App Check SDK isn't in
      // the first-load download.
      const { initializeAppCheck, ReCaptchaV3Provider, ReCaptchaEnterpriseProvider } = await import('firebase/app-check');
      // Local dev can't pass reCAPTCHA; the SDK prints a debug token in the
      // console that you register under App Check > Apps > Manage debug tokens.
      if (import.meta.env.DEV) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      initializeAppCheck(app, {
        provider: RECAPTCHA_ENTERPRISE
          ? new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY)
          : new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY),
        isTokenAutoRefreshEnabled: true,
      });
    } catch (e) {
      // Never let App Check setup take the whole app down.
      console.warn('App Check could not start:', e);
    }
  });
}

export const auth = getAuth(app);

// Deliberately NOT using persistentLocalCache here - the site is meant
// to require a live connection (no working offline with stale cached
// data), so this uses Firestore's default in-memory-only cache: reads
// and writes fail immediately when there's no connection, rather than
// silently continuing to work from IndexedDB.
export const db = getFirestore(app);

// Storage, Functions and Realtime Database are deliberately not initialised
// here: nothing uses Storage/Functions, and presence.js sets up Realtime
// Database itself so that SDK loads lazily instead of on every first visit.
