import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithRedirect,
  signInWithCustomToken,
  getRedirectResult,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { startTimeTracking } from './timeTracking';
import { claimUsername, importGooglePhoto } from './profile';
import { getDeviceId } from './deviceId';
import { takeHandoffFromUrl } from './authHandoff';

// A student who just signed in on auth.med101.space arrives with a one-time pass in
// the address bar. Picked up once at load (and erased from the URL straight away).
const HANDOFF = takeHandoffFromUrl();
let handoffStarted = false;
import { completeMfaChallenge, isMfaRequiredError, resolverFromError } from './mfa';
import MfaPrompt from '../components/MfaPrompt';

// Must exactly match the emails your Firestore isAdmin() security rule checks.
const ADMIN_EMAILS = ['admin.med101@gmail.com', 'admin1.med101@gmail.com', 'admin2.med101@gmail.com', 'admin3.med101@gmail.com'];

export function isAdminEmail(email) {
  return ADMIN_EMAILS.includes(email);
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const AuthContext = createContext(null);

// ── SINGLE-DEVICE SESSION LOCK ──────────────────────────────────────
// Ported from the old site: a fresh sign-in on any device writes this
// browser's random ID to users/{uid}.activeDeviceId. Every other signed-in
// device is listening (onSnapshot) for that field changing away from its
// own ID, and signs itself out the moment it does. Admin is exempt.

async function claimDevice(uid) {
  try {
    await setDoc(
      doc(db, 'users', uid),
      { activeDeviceId: getDeviceId(), activeDeviceAt: serverTimestamp() },
      { merge: true }
    );
  } catch (e) {
    console.warn('claimDevice failed (check Firestore rules):', e);
  }
}

// Runs for a resumed/persisted sign-in - never for a fresh login (which
// claims unconditionally instead). Fails OPEN on read errors so a network
// hiccup never locks a legitimate student out of studying.
async function verifyDevice(uid) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    const active = snap.exists() ? snap.data().activeDeviceId : null;
    if (!active) {
      await claimDevice(uid);
      return true;
    }
    if (active === getDeviceId()) return true;
    return false;
  } catch (e) {
    console.warn('verifyDevice failed, allowing access:', e);
    return true;
  }
}

// Fire-and-forget - a slow/failed email send should never hold up or
// break account creation. The endpoint itself is idempotent (checks
// users/{uid}.welcomeEmailSent) so a retry or double-call is harmless.
async function sendWelcomeEmail(user) {
  try {
    const idToken = await user.getIdToken();
    await fetch('/api/send-welcome-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: '{}',
    });
  } catch (e) {
    console.warn('Welcome email failed to send:', e);
  }
}

// Fire-and-forget account creation Telegram notification.
// Telegram credentials remain safely on the Vercel server.
async function sendAccountCreatedTelegram(
  user,
  name,
  yearSemester,
  username
) {
  try {
    const idToken = await user.getIdToken();

    await fetch('/api/telegram/account-created', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        name,
        yearSemester,
        username,
      }),
    });
  } catch (e) {
    // Telegram failure must never break account creation.
    console.warn(
      'Account creation Telegram notification failed:',
      e
    );
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // Two-step login: when an account (an admin) has an authenticator app
  // enrolled, sign-in stops with auth/multi-factor-auth-required. The
  // resolver is parked here and <MfaPrompt/> asks for the 6-digit code.
  const [mfaChallenge, setMfaChallenge] = useState(null);

  // Whether THIS session signed in with the authenticator-app second step
  // (the ID token carries firebase.sign_in_second_factor === 'totp'). Only
  // looked up for admin accounts. Keyed by uid so a stale answer from a
  // previous account is never used.
  const [secondFactor, setSecondFactor] = useState({ uid: null, ok: false });

  const [profile, setProfile] = useState(null);
  const [authLoading, setLoading] = useState(true);
  // Stay on the loading screen while the hand-off pass is being exchanged, so the
  // student never sees a flash of the signed-out dashboard.
  const [handoffBusy, setHandoffBusy] = useState(!!HANDOFF);
  const loading = authLoading || handoffBusy;

  // updateProfile() mutates auth.currentUser in place rather than
  // replacing it, so setUser(auth.currentUser) after a photo/name
  // change would be setting state to the exact same reference React
  // already has - a same-reference setState is a no-op bail-out.
  const [, bumpUserTick] = useState(0);

  const [kickedMessage, setKickedMessage] = useState(null);

  // Surfaced when signup succeeds but the username claim didn't.
  const [signupNotice, setSignupNotice] = useState(null);

  // Shown once right after a successful sign-in or signup.
  const [showWhatsAppPrompt, setShowWhatsAppPrompt] = useState(false);

  // Only set on signUp() (new accounts), never signIn().
  const [showOnboardingTour, setShowOnboardingTour] = useState(false);

  // Message shown on the login screen for Google redirect errors or
  // Google accounts that do not have a MED101 profile yet.
  const [authMessage, setAuthMessage] = useState(null);

  // True while a Google account is signed in to Firebase Auth but still
  // needs its MED101 Firestore profile finished (username + year/semester -
  // name and email already came from the Google account). App.jsx keeps
  // showing AuthScreen while this is true, and AuthScreen renders the
  // short "finish setting up" form instead of the normal login/signup UI.
  const [needsGoogleProfileSetup, setNeedsGoogleProfileSetup] = useState(false);

  // Finish a sign-in that started on auth.med101.space. The device lock was already
  // claimed there with this browser's own device ID (passed along when the student
  // left this site), so nothing else has to be claimed here.
  useEffect(() => {
    if (!HANDOFF || handoffStarted) return;
    handoffStarted = true;
    (async () => {
      try {
        await signInWithCustomToken(auth, HANDOFF.token);
        if (HANDOFF.isNew) setShowOnboardingTour(true);
        else setShowWhatsAppPrompt(true);
      } catch (e) {
        console.warn('Hand-off sign-in failed:', e);
        setKickedMessage('We could not finish signing you in. Please try again.');
      } finally {
        setHandoffBusy(false);
      }
    })();
  }, []);

  const deviceUnsubRef = useRef(null);
  const deviceClaimPendingRef = useRef(null);
  const signupGateRef = useRef(null);
  // Set just before an email sign-in: onAuthStateChanged fires before signIn()
  // has claimed the device, so it must know this is a fresh login.
  const freshEmailRef = useRef(false);

  // Builds the MED101 Firestore profile for a Google account - either
  // right after Google sign-in (see the onAuthStateChanged effect below,
  // which is only reachable this way for a first-time Google user with a
  // pending signup intent) or once completeGoogleProfileSetup below has
  // collected the username/year+semester. name/email come straight off
  // the Google account, never asked for again.
  async function completeGoogleSignup(user, yearSemester, username) {
    if (!ADMIN_EMAILS.includes(user.email)) {
      setShowOnboardingTour(true);
    }

    const name = user.displayName || '';

    await setDoc(
      doc(db, 'users', user.uid),
      {
        displayName: name,
        email: user.email,
        enrolledYearSemester: yearSemester,
        enrolledAt: serverTimestamp(),
      },
      { merge: true }
    );

    let usernameClaimError = null;

    if (username) {
      try {
        await user.getIdToken(true);

        let attempt = 0;

        for (;;) {
          try {
            await claimUsername(user, username);
            break;
          } catch (e) {
            const isPermissionIssue =
              e.code === 'permission-denied' ||
              /permission/i.test(e.message || '');

            attempt += 1;

            if (!isPermissionIssue || attempt >= 4) {
              throw e;
            }

            await new Promise((r) => setTimeout(r, 300 * attempt));
            await user.getIdToken(true);
          }
        }
      } catch (e) {
        usernameClaimError = e.message || String(e);

        setSignupNotice(
          `Account created, but the username "${username}" couldn't be set (${usernameClaimError}). You can set one from Settings.`
        );
      }
    }

    // Copy their Google account photo in (best-effort, never blocks signup).
    importGooglePhoto(user);

    // Fire-and-forget, same as email/password signup - never block on these.
    sendWelcomeEmail(user);
    sendAccountCreatedTelegram(user, name, yearSemester, username);

    return { usernameClaimError };
  }

  // Runs the same device-claim + live profile listener that a normal
  // sign-in gets, for a uid whose Firestore profile is known to exist
  // (or was just created). Shared by onAuthStateChanged below and by
  // completeGoogleProfileSetup, which needs to attach this manually
  // since Firebase auth state itself doesn't change again just because
  // the Firestore doc was created after the fact.
  // Returns false if the device check signed the user out.
  async function attachProfileSession(u) {
    // A Google sign-in this tab just started (see signInWithGoogle) is a fresh login: it
    // takes over the device lock exactly like an email sign-in does. Without this the
    // check below treated it as a resumed session and signed the student straight out
    // whenever another browser/device held the lock.
    const freshGoogle = sessionStorage.getItem('med101GoogleFresh') === '1';
    sessionStorage.removeItem('med101GoogleFresh');
    const freshEmail = freshEmailRef.current;
    freshEmailRef.current = false;

    if (!ADMIN_EMAILS.includes(u.email)) {
      if (deviceClaimPendingRef.current === u.uid) {
        deviceClaimPendingRef.current = null;
      } else if (freshGoogle || freshEmail) {
        await claimDevice(u.uid);
      } else {
        const ok = await verifyDevice(u.uid);

        if (!ok) {
          setKickedMessage(
            "You've been signed out because this account was signed in on another device."
          );

          await signOut(auth);
          return false;
        }
      }

      if (deviceUnsubRef.current) {
        deviceUnsubRef.current();
      }

      deviceUnsubRef.current = onSnapshot(
        doc(db, 'users', u.uid),
        (snap) => {
          const data = snap.exists() ? snap.data() : {};

          setProfile(data);

          if (data.disabled) {
            setKickedMessage(
              'This account has been disabled. Contact an admin if you think this is a mistake.'
            );

            signOut(auth);
            return;
          }

          const active = data.activeDeviceId || null;

          if (active && active !== getDeviceId()) {
            setKickedMessage(
              "You've been signed out because this account was signed in on another device."
            );

            signOut(auth);
          }
        },
        (err) => {
          console.warn('Profile listener failed:', err);
          setProfile({});
        }
      );
    } else {
      if (deviceUnsubRef.current) {
        deviceUnsubRef.current();
      }

      deviceUnsubRef.current = onSnapshot(
        doc(db, 'users', u.uid),
        (snap) => {
          setProfile(snap.exists() ? snap.data() : {});
        },
        (err) => {
          console.warn('Admin profile listener failed:', err);
          setProfile({});
        }
      );
    }

    return true;
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (u) {
        setAuthMessage(null);

        // A Google account with no MED101 profile yet always continues to the
        // "finish setting up" step (username + year/semester), whether the
        // student pressed Continue with Google on Login or on Create Account:
        // AuthScreen shows that form, with a way back for anyone who picked the
        // wrong Google account. Admin addresses never get a student profile
        // this way - they still sign in with their two-step login.
        const isGoogleUser = u.providerData?.some(
          (provider) => provider.providerId === 'google.com'
        );

        if (isGoogleUser) {
          const googleProfileSnap = await getDoc(
            doc(db, 'users', u.uid)
          );

          if (!googleProfileSnap.exists()) {
            if (ADMIN_EMAILS.includes(u.email)) {
              sessionStorage.removeItem('med101GoogleIntent');
              await signOut(auth);
              setAuthMessage(
                'Admin accounts sign in with email, password and the two-step code.'
              );
              return;
            }

            sessionStorage.setItem('med101GoogleIntent', 'signup');
            setNeedsGoogleProfileSetup(true);
            setUser(u);
            setLoading(false);
            return;
          }

          sessionStorage.removeItem('med101GoogleIntent');
          setNeedsGoogleProfileSetup(false);
        }

        // If this uid just came from signUp(), wait for it to fully
        // finish before doing anything else.
        if (
          signupGateRef.current &&
          signupGateRef.current.uid === u.uid
        ) {
          await signupGateRef.current.promise;

          // Give AuthScreen a moment to receive the signup result.
          await new Promise((r) => setTimeout(r, 1200));
        }

        const ok = await attachProfileSession(u);
        if (!ok) return;

        // Existing Google students without a photo get their Google photo too
        // (skips anyone who already has one; no-op for email/password users).
        if (isGoogleUser) importGooglePhoto(u);

        setUser(u);
      } else {
        if (deviceUnsubRef.current) {
          deviceUnsubRef.current();
          deviceUnsubRef.current = null;
        }

        deviceClaimPendingRef.current = null;

        setUser(null);
        setProfile(null);
      }

      setLoading(false);
    });

    return () => unsub();
  }, []);

  // Google sign-in uses Firebase's redirect flow instead of a popup.
  // This is much more reliable on mobile browsers. After Google returns,
  // onAuthStateChanged above performs the normal MED101 profile/device checks.
  //
  // getRedirectResult() resolves to a real UserCredential only on the
  // page load that's the direct return from signInWithRedirect() - a
  // normal page load with an already-signed-in persisted session
  // resolves to null. That's what makes this (not onAuthStateChanged)
  // the right place to fire the WhatsApp prompt: it's the only signal
  // that distinguishes "just finished a fresh Google sign-in" from
  // "resumed an existing session", same distinction signIn()/signUp()
  // get for free by only running on an actual button click.
  useEffect(() => {
    let active = true;

    getRedirectResult(auth)
      .then(async (result) => {
        if (!active) return;

        const wasPending = sessionStorage.getItem('med101PendingGoogleRedirect') === '1';
        sessionStorage.removeItem('med101PendingGoogleRedirect');

        if (!result?.user) {
          sessionStorage.removeItem('med101GoogleFresh');
          // We started a Google redirect and came back with nothing -
          // not a normal page load, an actual silent failure (usually
          // the browser blocking Firebase's cross-site storage read).
          if (wasPending) {
            sessionStorage.removeItem('med101GoogleIntent');
            setAuthMessage(
              "Google sign-in didn't complete. This can happen because of your browser's privacy settings. Please try again, or sign in with your email and password instead."
            );
          }
          return;
        }

        if (ADMIN_EMAILS.includes(result.user.email)) return;

        // Re-check profile existence/disabled status here rather than
        // trusting onAuthStateChanged already did - that check runs in
        // a separate effect and may not have resolved yet, and this
        // must never show the prompt to an account that's about to be
        // signed back out (no MED101 profile, or disabled) or that
        // still needs to finish the username/year+semester step.
        const snap = await getDoc(doc(db, 'users', result.user.uid));
        if (!active) return;
        if (snap.exists() && !snap.data().disabled) {
          setShowWhatsAppPrompt(true);
        }
      })
      .catch((err) => {
        sessionStorage.removeItem('med101GoogleFresh');
        sessionStorage.removeItem('med101PendingGoogleRedirect');
        sessionStorage.removeItem('med101GoogleIntent');

        if (!active) return;

        // Admin with two-step login: ask for the code instead of failing.
        if (isMfaRequiredError(err)) {
          setMfaChallenge(resolverFromError(err));
          return;
        }

        const messages = {
          'auth/network-request-failed': 'Network error. Check your connection.',
          'auth/unauthorized-domain': 'This domain is not authorized for Google sign-in in Firebase.',
          'auth/account-exists-with-different-credential':
            'An account already exists with this email using a different sign-in method. Please sign in with your email and password.',
        };

        setAuthMessage(
          messages[err.code] ||
            err.message ||
            'Google sign-in failed. Please try again.'
        );
      });

    return () => {
      active = false;
    };
  }, []);

  // ── Close the offline bypass window ────────────────────────────

  useEffect(() => {
    if (!user || ADMIN_EMAILS.includes(user.email)) {
      return;
    }

    async function recheck() {
      try {
        const snap = await getDocFromServer(
          doc(db, 'users', user.uid)
        );

        const active = snap.exists()
          ? snap.data().activeDeviceId
          : null;

        if (
          active &&
          active !== getDeviceId()
        ) {
          setKickedMessage(
            "You've been signed out because this account was signed in on another device."
          );

          await signOut(auth);
        }
      } catch (e) {
        console.warn(
          'Device re-check failed (likely offline):',
          e
        );
      }
    }

    function onVisible() {
      if (
        document.visibilityState === 'visible'
      ) {
        recheck();
      }
    }

    window.addEventListener(
      'online',
      recheck
    );

    document.addEventListener(
      'visibilitychange',
      onVisible
    );

    return () => {
      window.removeEventListener(
        'online',
        recheck
      );

      document.removeEventListener(
        'visibilitychange',
        onVisible
      );
    };
  }, [user]);

  // Tracks how long this student has the app open in the foreground.
  useEffect(() => {
    if (!user?.uid) return;

    return startTimeTracking(user.uid);
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || !ADMIN_EMAILS.includes(user.email)) return;
    let active = true;
    user.getIdTokenResult()
      .then((r) => {
        if (active) setSecondFactor({ uid: user.uid, ok: r.claims?.firebase?.sign_in_second_factor === 'totp' });
      })
      .catch(() => {
        if (active) setSecondFactor({ uid: user.uid, ok: false });
      });
    return () => { active = false; };
  }, [user]);

  async function submitMfaCode(code) {
    await completeMfaChallenge(mfaChallenge, code);
    setMfaChallenge(null);
    // onAuthStateChanged takes it from here, same as a normal sign-in.
  }

  // Returns the signed-in user, or null when the second step is pending.
  async function signIn(email, password) {
    let cred;
    freshEmailRef.current = true;
    try {
      cred =
        await signInWithEmailAndPassword(
          auth,
          email,
          password
        );
    } catch (err) {
      freshEmailRef.current = false;
      if (isMfaRequiredError(err)) {
        setMfaChallenge(resolverFromError(err));
        return null;
      }
      throw err;
    }

    if (!ADMIN_EMAILS.includes(cred.user.email)) {
      const snap = await getDoc(
        doc(db, 'users', cred.user.uid)
      );

      if (
        snap.exists() &&
        snap.data().disabled
      ) {
        await signOut(auth);

        throw new Error(
          'This account has been disabled. Contact an admin if you think this is a mistake.'
        );
      }

      setShowWhatsAppPrompt(true);

      deviceClaimPendingRef.current =
        cred.user.uid;

      await claimDevice(
        cred.user.uid
      );
    }

    return cred.user;
  }

  // Google is used for BOTH login and account creation. We use redirect
  // instead of popup because popup flows can be reported as "cancelled"
  // by mobile browsers.
  //
  // intent: pass 'signup' from the Create Account tab so, if this Google
  // account turns out to have no MED101 profile yet, onAuthStateChanged
  // above treats it as a new signup (asks for username/year+semester)
  // instead of signing the user back out. Login's "Continue with Google"
  // button omits it.
  async function signInWithGoogle(intent) {
    setAuthMessage(null);

    // Firebase reads the pending redirect state back via a hidden iframe
    // on authDomain (med101-1.firebaseapp.com), which is third-party
    // relative to our custom domain. Some browsers (Chrome's storage
    // partitioning, Safari ITP, in-app browsers) block that read, and
    // getRedirectResult() then just resolves to null with no error at
    // all - the user silently lands back on a blank login screen. This
    // flag lets us tell that case apart from "no redirect was pending"
    // and show a real message instead of failing silently.
    sessionStorage.setItem('med101PendingGoogleRedirect', '1');
    sessionStorage.setItem('med101GoogleFresh', '1');

    if (intent === 'signup') {
      sessionStorage.setItem('med101GoogleIntent', 'signup');
    } else {
      // Plain login - clear out any stale signup attempt that never
      // made it back (e.g. the user abandoned Create Account mid-redirect).
      sessionStorage.removeItem('med101GoogleIntent');
    }

    await signInWithRedirect(auth, googleProvider);
  }

  // Called from AuthScreen's "finish setting up your account" form once
  // the Google account is signed in but still needs a MED101 profile.
  // Only username + year/semester are asked for here - name and email
  // already came from the Google account via completeGoogleSignup.
  async function completeGoogleProfileSetup(username, yearSemester) {
    const u = auth.currentUser;

    if (!u) {
      throw new Error('You were signed out. Please try Continue with Google again.');
    }

    const { usernameClaimError } = await completeGoogleSignup(u, yearSemester, username);

    sessionStorage.removeItem('med101GoogleIntent');
    sessionStorage.removeItem('med101GoogleFresh');
    setNeedsGoogleProfileSetup(false);

    if (!ADMIN_EMAILS.includes(u.email)) {
      deviceClaimPendingRef.current = u.uid;
      await claimDevice(u.uid);
    }

    // onAuthStateChanged already ran (and returned early) for this uid
    // back when Google sign-in first completed, so it won't fire again
    // just because the Firestore doc now exists - attach the device
    // claim/profile listener ourselves, same as signUp() effectively
    // gets from onAuthStateChanged running a second time.
    await attachProfileSession(u);

    return { usernameClaimError };
  }

  // Backs out of an in-progress Google signup (e.g. they picked the
  // wrong Google account, or want to go back and use email/password
  // instead) - signs out of the half-finished Google session entirely.
  async function cancelGoogleProfileSetup() {
    sessionStorage.removeItem('med101GoogleIntent');
    sessionStorage.removeItem('med101GoogleFresh');
    setNeedsGoogleProfileSetup(false);
    await signOut(auth);
  }
  // username is claimed here rather than left to the caller because
  // onAuthStateChanged fires independently of this function.

  async function signUp(
    name,
    email,
    password,
    yearSemester,
    username
  ) {
    const cred =
      await createUserWithEmailAndPassword(
        auth,
        email,
        password
      );

    // Show onboarding immediately after Firebase account creation.
    if (!ADMIN_EMAILS.includes(cred.user.email)) {
      setShowOnboardingTour(true);
    }

    let releaseGate;

    const gate = new Promise((resolve) => {
      releaseGate = resolve;
    });

    signupGateRef.current = {
      uid: cred.user.uid,
      promise: gate,
    };

    try {
      if (cred.user) {
        await updateProfile(
          cred.user,
          {
            displayName: name,
          }
        );
      }

      await setDoc(
        doc(
          db,
          'users',
          cred.user.uid
        ),
        {
          displayName: name,
          email,
          enrolledYearSemester:
            yearSemester,
          enrolledAt:
            serverTimestamp(),
        },
        {
          merge: true,
        }
      );

      let usernameClaimError = null;

      if (username) {
        try {
          await cred.user.getIdToken(true);

          let attempt = 0;

          for (;;) {
            try {
              await claimUsername(
                cred.user,
                username
              );

              break;
            } catch (e) {
              const isPermissionIssue =
                e.code ===
                  'permission-denied' ||
                /permission/i.test(
                  e.message || ''
                );

              attempt += 1;

              if (
                !isPermissionIssue ||
                attempt >= 4
              ) {
                throw e;
              }

              await new Promise(
                (r) =>
                  setTimeout(
                    r,
                    300 * attempt
                  )
              );

              await cred.user.getIdToken(
                true
              );
            }
          }
        } catch (e) {
          usernameClaimError =
            e.message ||
            String(e);

          setSignupNotice(
            `Account created, but the username "${username}" couldn't be set (${usernameClaimError}). You can set one from Settings.`
          );
        }
      }

      if (
        !ADMIN_EMAILS.includes(
          cred.user.email
        )
      ) {
        deviceClaimPendingRef.current =
          cred.user.uid;

        await claimDevice(
          cred.user.uid
        );
      }

      // Existing welcome email.
      // Fire-and-forget - never blocks signup.
      sendWelcomeEmail(
        cred.user
      );

      // NEW:
      // Telegram notification for successful account creation.
      // Fire-and-forget - never blocks signup.
      sendAccountCreatedTelegram(
        cred.user,
        name,
        yearSemester,
        username
      );

      return {
        user: cred.user,
        usernameClaimError,
      };
    } finally {
      releaseGate();

      if (
        signupGateRef.current?.uid ===
        cred.user.uid
      ) {
        signupGateRef.current = null;
      }
    }
  }

  async function logOut() {
    await signOut(auth);
  }

  // Called when the onboarding tour finishes or is skipped.
  function finishOnboardingTour() {
    setShowOnboardingTour(false);
    setShowWhatsAppPrompt(true);
  }

  // Call after anything that mutates auth.currentUser directly.
  async function refreshUser() {
    if (!auth.currentUser) return;

    await auth.currentUser.reload();

    bumpUserTick(
      (n) => n + 1
    );
  }

  // isAdminAccount: the email is on the admin list.
  // isAdmin: admin list AND this session used the authenticator second step.
  // Everything admin-only (screens, menus, API calls, security rules) keys
  // off isAdmin; an admin account without the second step only gets the
  // "turn on two-step login" page (see AdminPortal).
  const isAdminAccount = !!user && ADMIN_EMAILS.includes(user.email);
  const adminChecked = !isAdminAccount || secondFactor.uid === user.uid;
  const isAdmin = isAdminAccount && secondFactor.uid === user.uid && secondFactor.ok;

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        isAdmin,
        isAdminAccount,
        adminChecked,
        signIn,
        signInWithGoogle,
        signUp,
        needsGoogleProfileSetup,
        completeGoogleProfileSetup,
        cancelGoogleProfileSetup,
        logOut,
        refreshUser,
        kickedMessage,
        setKickedMessage,
        signupNotice,
        setSignupNotice,
        showWhatsAppPrompt,
        setShowWhatsAppPrompt,
        showOnboardingTour,
        finishOnboardingTour,
        authMessage,
        setAuthMessage,
      }}
    >
      {children}
      {mfaChallenge && (
        <MfaPrompt onSubmit={submitMfaCode} onCancel={() => setMfaChallenge(null)} />
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(
    AuthContext
  );

  if (!ctx) {
    throw new Error(
      'useAuth must be used inside AuthProvider'
    );
  }

  return ctx;
                }
