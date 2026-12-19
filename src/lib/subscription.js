import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, runTransaction,
  collection, query, where, getDocs, onSnapshot, serverTimestamp, writeBatch,
  orderBy, limit, Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { logAdminAction } from './adminAudit';
import { makeInvoiceNo } from './invoiceNumber';

// ── Config (admin-editable UPI ID / price / instructions) ──────────
// Same pattern as homeNotice.js - a single admin-editable doc, read by
// everyone, written only by admin.
export function fmtDate(ts) {
  if (!ts) return '-';
  const ms = ts.toMillis ? ts.toMillis() : ts.seconds * 1000;
  return new Date(ms).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function expiryLabel(codeRow) {
  if (!codeRow.used) return { text: 'Not activated yet', color: 'var(--text3)' };
  if (!codeRow.expiresAt) return { text: '-', color: 'var(--text3)' };
  const daysLeft = Math.ceil(
    (codeRow.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)
  );
  if (daysLeft < 0) {
    return {
      text: `Expired ${fmtDate({ seconds: codeRow.expiresAt.getTime() / 1000 })}`,
      color: 'var(--red)'
    };
  }
  if (daysLeft === 0) return { text: 'Expires today', color: 'var(--amber)' };
  return {
    text: `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`,
    color: daysLeft <= 7 ? 'var(--amber)' : 'var(--green)'
  };
}

export async function getSubscriptionConfig() {
  const snap = await getDoc(doc(db, 'config', 'subscription'));
  return snap.exists() ? snap.data() : null;
}

// Live version - so toggling premiumPaused (or any other setting)
// takes effect immediately for every open tab, no refresh needed.
export function subscribeToSubscriptionConfig(callback) {
  return onSnapshot(doc(db, 'config', 'subscription'), (snap) => {
    callback(snap.exists() ? snap.data() : null);
  }, (err) => {
    console.warn('Subscription config listener failed:', err);
  });
}

const ALL_YEAR_SEMESTERS = ['y1s1', 'y1s2', 'y2s1', 'y2s2', 'y3s1', 'y3s2'];

// Same "bare number only" rule as api/activate-free-semester.py: only
// "0", "00", "₹0", "0.00" count as free; a fuller label never does.
// Exported so App.jsx can auto-activate free semesters app-wide, not
// just when the student happens to open the Premium screen.
export function isFreeLabel(label) {
  const m = String(label || '').trim().match(/^₹?(\d+(\.\d+)?)$/);
  return !!m && parseFloat(m[1]) === 0;
}

async function revokeStaleFreeGrants(priceLabel, priceLabelsBySemester) {
  const perSemester = priceLabelsBySemester || {};
  let revoked = 0;
  for (const sem of ALL_YEAR_SEMESTERS) {
    if (isFreeLabel(perSemester[sem] || priceLabel)) continue;
    const snap = await getDocs(
      query(
        collection(db, 'activationCodes'),
        where('yearSemester', '==', sem),
        where('grantedFree', '==', true)
      )
    );
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    revoked += snap.size;
  }
  return revoked;
}

export async function saveSubscriptionConfig({
  upiId,
  priceLabel,
  priceLabelsBySemester,
  qrImageUrl,
  instructions,
  activationMethod,
  premiumPaused
}) {
  // Free access is only ever meant to last while a semester's price
  // is still a bare 0. Once it's saved as anything else, the free
  // codes students auto-activated during the free window (each one is
  // a 10-year grantedFree code, see api/activate-free-semester.py)
  // must stop working - so delete them here, for every semester whose
  // NEW effective price isn't free. Paid and admin-granted codes are
  // untouched (they don't carry grantedFree). Doing it for every
  // non-free semester, not just ones that just flipped from 0, also
  // sweeps up any leftovers from earlier price changes.
  const revoked = await revokeStaleFreeGrants(priceLabel, priceLabelsBySemester);

  await setDoc(
    doc(db, 'config', 'subscription'),
    {
      upiId,
      priceLabel,
      priceLabelsBySemester: priceLabelsBySemester || {},
      qrImageUrl: qrImageUrl || null,
      instructions: instructions || '',
      activationMethod: activationMethod === 'code' ? 'code' : 'auto',
      premiumPaused: !!premiumPaused,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return { revoked };
}

// ── Student: submit a payment for admin review ──────────────────────
export async function submitPaymentRequest({
  uid,
  email,
  displayName,
  username,
  amount,
  bankingName,
  phone,
  utr,
  yearSemester,
  timingAckText
}) {
  const cleanUtr = utr.trim();

  if (!cleanUtr) {
    throw new Error('Please enter the transaction ID (UTR).');
  }

  const ref = doc(db, 'paymentRequests', cleanUtr);
  const existing = await getDoc(ref).catch(() => null);

  if (existing?.exists()) {
    throw new Error(
      'This transaction ID has already been submitted. If this is a mistake, contact support.'
    );
  }

  await setDoc(ref, {
    uid,
    email,
    displayName: displayName || '',
    // The semester the student was enrolled in at the moment they
    // paid - carried onto the activationCode on approval so premium
    // access stays scoped to this semester even if they later switch
    // their enrolled semester in Settings (see computePremiumFromCodeDocs).
    yearSemester: yearSemester || null,
    // Price shown to the student when they paid - used on their invoice.
    amount: amount || '',
    bankingName: bankingName || '',
    phone: phone || '',
    status: 'pending',
    createdAt: serverTimestamp(),
    // Proof the student ticked "I understand" on the no-guarantee notice: when,
    // and the exact wording they agreed to (the notice is admin-editable).
    ...(timingAckText ? { timingAckAt: serverTimestamp(), timingAckText } : {}),
  });

  // Telegram notification
  const idToken = await auth.currentUser?.getIdToken();

  if (idToken) {
    const response = await fetch('/api/telegram/payment-submission', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        username: username || '',
        amount: amount || '',
        transactionId: cleanUtr,
        bankingName: bankingName || '',
        phone: phone || '',
      }),
    });

    if (!response.ok) {
      console.warn(
        'Telegram notification was not sent:',
        await response.text().catch(() => '')
      );
    }
  }

  return cleanUtr;
}

export async function getMyPaymentRequests(uid) {
  const q = query(
    collection(db, 'paymentRequests'),
    where('uid', '==', uid)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
}

// Live version - so a student sees their submission flip from
// "Pending review" to "Approved"/"Rejected" the instant admin acts on
// it, no manual/hard refresh needed. Returns an unsubscribe function.
export function subscribeToMyPaymentRequests(uid, callback) {
  const q = query(
    collection(db, 'paymentRequests'),
    where('uid', '==', uid)
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
    list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    callback(list);
  }, (err) => {
    console.warn('My payment requests listener failed:', err);
  });
}

export async function getPendingPaymentRequests() {
  const q = query(
    collection(db, 'paymentRequests'),
    where('status', '==', 'pending')
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
}

// Live version - fires immediately on every change (a new submission,
// or one going from pending to approved/rejected), so the admin screen
// never needs a manual/force refresh to see a new request come in.
// Returns an unsubscribe function; call it on unmount.
export function subscribeToPendingPaymentRequests(callback) {
  const q = query(
    collection(db, 'paymentRequests'),
    where('status', '==', 'pending')
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
    list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    callback(list);
  }, (err) => {
    console.warn('Pending payments listener failed:', err);
  });
}

export async function getRejectedPaymentRequests() {
  const q = query(
    collection(db, 'paymentRequests'),
    where('status', '==', 'rejected')
  );
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
  list.sort((a, b) => (b.reviewedAt?.toMillis?.() || 0) - (a.reviewedAt?.toMillis?.() || 0));
  return list;
}

// Live version, same reasoning as subscribeToPendingPaymentRequests.
export function subscribeToRejectedPaymentRequests(callback) {
  const q = query(
    collection(db, 'paymentRequests'),
    where('status', '==', 'rejected')
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ utr: d.id, ...d.data() }));
    list.sort((a, b) => (b.reviewedAt?.toMillis?.() || 0) - (a.reviewedAt?.toMillis?.() || 0));
    callback(list);
  }, (err) => {
    console.warn('Rejected payments listener failed:', err);
  });
}

// Admin: end a subscription early. Premium status is computed purely
// from activationCodes docs where used == true (see
// computePremiumFromCodeDocs below) - there's no separate
// premiumUntil field anywhere to "unset" - so revoking just means
// deleting the code doc. subscribeToMyPremiumStatus is a live
// onSnapshot on that same query, so the student loses access
// immediately, no refresh needed. This does NOT touch the original
// paymentRequests doc (the payment record itself stays, for
// bookkeeping) - only the activation is undone.
export async function revokeActivationCode(code, reason, who = null) {
  const ref = doc(db, 'activationCodes', code);
  const snap = await getDoc(ref);
  const utr = snap.exists() ? snap.data().utr : null;
  const targetUid = snap.exists() ? snap.data().uid : null;

  await deleteDoc(ref);
  logAdminAction('code-revoked', { code, utr, targetUid, targetName: who?.name, targetEmail: who?.email, reason });

  // Without this, the student's Premium screen keeps showing the
  // original request as "Approved" with a Copy/Activate Now button for
  // a code that no longer exists - confusing, and re-clicking Activate
  // Now would just fail with "doesn't exist or isn't yours" instead of
  // explaining what actually happened. Older codes issued before utr
  // linking existed won't have one - nothing to update in that case.
  if (utr) {
    await updateDoc(doc(db, 'paymentRequests', utr), {
      status: 'revoked',
      revokedAt: serverTimestamp(),
      revokedReason: reason || '',
    }).catch((e) => console.warn('Could not mark payment request as revoked:', e));
  }
}

// Live version of getAllActivationCodes. The function itself does
// joins (a users doc + a paymentRequests doc per code) that don't
// compose into a single onSnapshot - so instead this just watches the
// raw activationCodes collection for ANY change (new code issued, one
// revoked, one redeemed) and re-runs the full joined load each time.
// A code being issued/revoked/redeemed is inherently a rare, discrete
// event (not a rapid stream), so re-running the small number of
// per-code lookups on each change is cheap and keeps this list live
// with no manual refresh, without needing to hand-roll a live join.
export function subscribeToAllActivationCodes(callback) {
  return onSnapshot(collection(db, 'activationCodes'), () => {
    getAllActivationCodes().then(callback);
  }, (err) => {
    console.warn('Activation codes listener failed:', err);
  });
}

export async function getAllActivationCodes() {
  const snap = await getDocs(collection(db, 'activationCodes'));
  const codes = snap.docs.map((d) => ({ code: d.id, ...d.data() }));

  codes.sort(
    (a, b) =>
      (b.createdAt?.toMillis?.() || 0) -
      (a.createdAt?.toMillis?.() || 0)
  );

  const uniqueUids = [...new Set(codes.map((c) => c.uid))];

  const userDocs = await Promise.all(
    uniqueUids.map((uid) =>
      getDoc(doc(db, 'users', uid)).catch(() => null)
    )
  );

  const userByUid = {};

  uniqueUids.forEach((uid, i) => {
    userByUid[uid] = userDocs[i]?.exists()
      ? userDocs[i].data()
      : null;
  });

  const uniqueUtrs = [
    ...new Set(codes.map((c) => c.utr).filter(Boolean))
  ];

  const reqDocs = await Promise.all(
    uniqueUtrs.map((utr) =>
      getDoc(doc(db, 'paymentRequests', utr)).catch(() => null)
    )
  );

  const reqByUtr = {};

  uniqueUtrs.forEach((utr, i) => {
    reqByUtr[utr] = reqDocs[i]?.exists()
      ? reqDocs[i].data()
      : null;
  });

  return codes.map((c) => {
    const student = userByUid[c.uid];
    const request = c.utr ? reqByUtr[c.utr] : null;

    let expiresAt = null;

    if (c.used && c.usedAt && c.durationDays) {
      const usedAtMs = c.usedAt.toMillis
        ? c.usedAt.toMillis()
        : c.usedAt.seconds * 1000;

      expiresAt = new Date(
        usedAtMs + c.durationDays * 24 * 60 * 60 * 1000
      );
    }

    return {
      ...c,
      studentName: student?.displayName || '(unknown)',
      studentEmail: student?.email || '',
      bankingName: request?.bankingName || '',
      phone: request?.phone || '',
      amount: request?.amount || '',
      requestStatus: request?.status || null,
      // Stored on the record when it was approved/granted; older
      // records get the same number computed from their dates.
      invoiceNo: c.utr
        ? (request?.invoiceNo || (request ? makeInvoiceNo(c.utr, request.reviewedAt?.toDate?.() || c.createdAt?.toDate?.()) : null))
        : c.grantedByAdmin
          ? (c.invoiceNo || (c.usedAt?.toDate ? makeInvoiceNo(`ADM${c.usedAt.toMillis()}`, c.usedAt.toDate()) : null))
          : null,
      paidAt: request?.reviewedAt || c.createdAt || null,
      expiresAt,
    };
  });
}

function generateCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);

  crypto.getRandomValues(bytes);

  let code = 'MED-';

  for (let i = 0; i < 8; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }

  return code;
}

export async function approvePaymentRequest(
  utr,
  uid,
  durationDays,
  method = 'auto',
  yearSemester = null
) {
  let code;

  for (let attempt = 0; attempt < 3; attempt++) {
    code = generateCode();

    const codeRef = doc(db, 'activationCodes', code);
    const clash = await getDoc(codeRef);

    if (!clash.exists()) break;

    if (attempt === 2) {
      throw new Error(
        'Could not generate a unique code - try approving again.'
      );
    }
  }

  const now = serverTimestamp();
  const autoActivate = method !== 'code';

  await setDoc(doc(db, 'activationCodes', code), {
    uid,
    utr,
    durationDays,
    yearSemester: yearSemester || null,
    used: autoActivate,
    ...(autoActivate ? { usedBy: uid, usedAt: now } : {}),
    createdAt: now,
  });

  await updateDoc(doc(db, 'paymentRequests', utr), {
    status: 'approved',
    // Stored so the admin can look a student up by invoice number.
    invoiceNo: makeInvoiceNo(utr, new Date()),
    durationDays,
    code,
    activationMethod: autoActivate ? 'auto' : 'code',
    reviewedAt: serverTimestamp(),
  });

  const who = await paymentWho(utr);
  logAdminAction('payment-approved', { utr, code, targetUid: uid, targetName: who.name, targetEmail: who.email, durationDays, yearSemester, method: autoActivate ? 'auto' : 'code' });

  return { code, autoActivate };
}

// Student name/email for the audit log, taken from the payment request itself.
async function paymentWho(utr) {
  try {
    const d = (await getDoc(doc(db, 'paymentRequests', utr))).data() || {};
    return { name: d.displayName || '', email: d.email || '' };
  } catch {
    return { name: '', email: '' };
  }
}

export async function rejectPaymentRequest(utr, reason) {
  const who = await paymentWho(utr);
  await updateDoc(doc(db, 'paymentRequests', utr), {
    status: 'rejected',
    rejectionReason: reason || '',
    reviewedAt: serverTimestamp(),
  });
  logAdminAction('payment-rejected', { utr, targetName: who.name, targetEmail: who.email, reason });
}

export async function redeemActivationCode(uid, rawCode) {
  const code = rawCode.trim().toUpperCase();
  const ref = doc(db, 'activationCodes', code);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);

    if (!snap.exists()) {
      throw new Error("That code doesn't exist or isn't yours.");
    }

    const data = snap.data();

    if (data.uid !== uid) {
      throw new Error("That code doesn't exist or isn't yours.");
    }

    if (data.used) {
      throw new Error('That code has already been used.');
    }

    tx.update(ref, {
      used: true,
      usedBy: uid,
      usedAt: serverTimestamp()
    });

    return data.durationDays;
  });
}

// Display labels for yearSemester keys - must match
// YEAR_SEMESTER_OPTIONS in AuthScreen.jsx / SettingsScreen.jsx.
export const SEMESTER_LABELS = {
  y1s1: 'Semester 1',
  y1s2: 'Semester 2',
  y2s1: 'Semester 3',
  y2s2: 'Semester 4',
  y3s1: 'Semester 5',
  y3s2: 'Semester 6',
};

// Free grants are 30 days (api/activate-free-semester.py). Older ones
// were issued for 10 years, so cap by this on read instead of trusting
// the stored durationDays - that shortens existing grants too.
const FREE_GRANT_MAX_DAYS = 30;

function computePremiumFromCodeDocs(allDocs, config) {
  // A free-access code only counts while its semester is STILL free.
  // Enforced here at read time, on top of the delete-on-save cleanup in
  // saveSubscriptionConfig, so a price change takes effect for every
  // student the moment they load the app (or immediately if they have
  // it open, since the config is live) - it doesn't depend on the
  // cleanup having run or succeeded. config === null means "couldn't
  // read pricing", in which case nothing is filtered rather than
  // locking everyone out.
  const docs = config === null || config === undefined
    ? allDocs
    : allDocs.filter((data) => {
        if (!data.grantedFree) return true;
        const label = (config.priceLabelsBySemester || {})[data.yearSemester] || config.priceLabel;
        return isFreeLabel(label);
      });

  let latest = null;
  let latestSemester = null;
  const subscriptions = [];

  docs.forEach((data) => {
    if (!data.usedAt || !data.durationDays) return;

    const usedAtMs = data.usedAt.toMillis
      ? data.usedAt.toMillis()
      : data.usedAt.seconds * 1000;

    const durationDays = data.grantedFree
      ? Math.min(data.durationDays, FREE_GRANT_MAX_DAYS)
      : data.durationDays;

    const untilMs =
      usedAtMs + durationDays * 24 * 60 * 60 * 1000;

    // Every activated code, not just the latest-expiring one - this
    // is what the student-facing "Your Subscriptions" list shows, and
    // what premiumCoversSemester() checks, so paying for two
    // semesters means both are recognized.
    subscriptions.push({
      // null = unrestricted (admin-granted, or issued before
      // per-semester pricing existed): covers every semester.
      semester: data.yearSemester || null,
      activatedAt: new Date(usedAtMs),
      expiresAt: new Date(untilMs),
      durationDays,
      invoiceNo: data.invoiceNo || null,
      active: untilMs > Date.now(),
      source: data.grantedByAdmin ? 'admin' : data.redeemedCode ? 'code' : data.grantedFree ? 'free' : 'paid',
    });

    if (!latest || untilMs > latest) {
      latest = untilMs;
      // No yearSemester on the code (admin-granted via
      // grantPremiumDirectly, or a code issued before per-semester
      // pricing existed) means unrestricted - full access regardless
      // of which semester the student is currently viewing.
      latestSemester = data.yearSemester || null;
    }
  });

  // Active first (soonest to expire first), then expired (most recent first).
  subscriptions.sort((a, b) => (
    a.active !== b.active
      ? (a.active ? -1 : 1)
      : a.active
        ? a.expiresAt - b.expiresAt
        : b.expiresAt - a.expiresAt
  ));

  const premiumUntil = latest ? new Date(latest) : null;

  return {
    isPremium:
      !!premiumUntil && premiumUntil.getTime() > Date.now(),
    premiumUntil,
    // Which semester the latest-expiring premium is scoped to - null
    // means unrestricted. Kept for existing callers (e.g. the admin
    // user-detail screen); access checks should use
    // premiumCoversSemester() below instead, since a student can hold
    // active subscriptions for more than one semester at once.
    premiumSemester: latestSemester,
    subscriptions,
  };
}

// Whether ANY currently-active subscription covers the given
// semester. A student who paid for Semester 1 and later Semester 2
// has two active codes; only checking the single latest-expiring one
// (premiumSemester) would lock them out of whichever expires sooner
// even though they paid for it.
export function premiumCoversSemester(status, semester) {
  return !!status?.subscriptions?.some(
    (sub) => sub.active && (sub.semester === null || sub.semester === semester)
  );
}

// yearSemester (optional, e.g. 'y2s1'): scope the grant to that one
// semester, exactly like a paid per-semester code. Omitted/null keeps
// the original behavior - unrestricted, covers every semester.
export async function grantPremiumDirectly(uid, durationDays, yearSemester = null, who = null) {
  let code;

  for (let attempt = 0; attempt < 3; attempt++) {
    code = generateCode();

    const codeRef = doc(db, 'activationCodes', code);
    const clash = await getDoc(codeRef);

    if (!clash.exists()) break;

    if (attempt === 2) {
      throw new Error(
        'Could not generate a unique code - try again.'
      );
    }
  }

  const now = serverTimestamp();

  // Same shape as an auto-activated code from approvePaymentRequest,
  // minus the utr/paymentRequest link - there is no underlying payment
  // for an admin-granted code, so grantedByAdmin marks it as such for
  // anyone reading activationCodes later (e.g. the admin payments list).
  await setDoc(doc(db, 'activationCodes', code), {
    uid,
    durationDays,
    used: true,
    usedBy: uid,
    usedAt: now,
    createdAt: now,
    grantedByAdmin: true,
    invoiceNo: makeInvoiceNo(`ADM${Date.now()}`, new Date()),
    ...(yearSemester ? { yearSemester } : {}),
  });

  logAdminAction('maxx-granted', { code, targetUid: uid, targetName: who?.name, targetEmail: who?.email, durationDays, yearSemester });

  return { code };
}

export async function getMyPremiumStatus(uid) {
  const q = query(
    collection(db, 'activationCodes'),
    where('uid', '==', uid),
    where('used', '==', true)
  );

  const [snap, config] = await Promise.all([getDocs(q), getSubscriptionConfig().catch(() => null)]);
  return computePremiumFromCodeDocs(snap.docs.map((d) => d.data()), config);
}

// Live version - so approving a payment (whether instant-activate or
// a redeemed code) unlocks the student's access the moment it happens,
// with no manual/hard refresh and no need to sign out and back in.
// Returns an unsubscribe function.
export function subscribeToMyPremiumStatus(uid, callback) {
  const q = query(
    collection(db, 'activationCodes'),
    where('uid', '==', uid),
    where('used', '==', true)
  );
  let codeDocs = null;
  let config;            // undefined = not loaded yet; null = unreadable
  const emit = () => {
    if (codeDocs === null || config === undefined) return;
    callback(computePremiumFromCodeDocs(codeDocs, config));
  };
  const unsubCodes = onSnapshot(q, (snap) => {
    codeDocs = snap.docs.map((d) => d.data());
    emit();
  }, (err) => {
    console.warn('Premium status listener failed:', err);
  });
  // Live, so flipping a semester from free to paid locks it for
  // students who already have the app open, without a refresh.
  const unsubConfig = onSnapshot(doc(db, 'config', 'subscription'), (snap) => {
    config = snap.exists() ? snap.data() : {};
    emit();
  }, (err) => {
    console.warn('Subscription config listener failed:', err);
    config = null; // unreadable - don't filter, don't block status
    emit();
  });
  return () => { unsubCodes(); unsubConfig(); };
}

// Auto-activation for a semester the admin has priced at a bare zero
// (see AdminPaymentsScreen's Per-Semester Pricing). Students can't
// write activationCodes themselves (firestore.rules restricts create
// to admin), so this goes through api/activate-free-semester.py,
// which re-derives the effective price server-side rather than
// trusting the client, then issues the code via the Admin SDK.
// Idempotent - safe to call every time PremiumScreen notices the
// current semester's price is 0, even if already activated.
export async function activateFreeSemester() {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('You need to be signed in.');
  }
  const response = await fetch('/api/activate-free-semester', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || 'Could not activate free access.');
  }
  return body;
}


// ── Admin-generated Maxx codes ───────────────────────────────────────────
// Created in Admin portal -> Redeem codes (redeemCodes collection, admin-only). A student
// redeems one through redeemPromoCode(), which goes via api/activate-free-semester.py: the
// server counts the use and issues the student's subscription in one transaction.

function generatePromoCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let code = 'MAXX-';
  for (let i = 0; i < 8; i++) code += alphabet[bytes[i] % alphabet.length];
  return code;
}

// quantity separate codes, each usable maxUses times (1 = single-use). yearSemester null =
// every semester. validUntil (Date or null) = last day the code can be redeemed.
export async function createRedeemCodes({ quantity = 1, durationDays, yearSemester = null, maxUses = 1, note = '', validUntil = null }) {
  const qty = Math.max(1, Math.min(100, Math.floor(Number(quantity) || 1)));
  const days = Math.floor(Number(durationDays));
  const uses = Math.max(1, Math.min(10000, Math.floor(Number(maxUses) || 1)));
  if (!days || days < 1 || days > 3650) throw new Error('Enter how many days of Maxx the code gives (1 to 3650).');

  const created = [];
  for (let i = 0; i < qty; i++) {
    let code = null;
    for (let attempt = 0; attempt < 5 && !code; attempt++) {
      const candidate = generatePromoCode();
      const clash = await getDoc(doc(db, 'redeemCodes', candidate));
      if (!clash.exists()) code = candidate;
    }
    if (!code) throw new Error('Could not generate a unique code - try again.');
    await setDoc(doc(db, 'redeemCodes', code), {
      durationDays: days,
      yearSemester: yearSemester || null,
      maxUses: uses,
      usedCount: 0,
      redeemedBy: [],
      note: String(note || '').trim().slice(0, 120),
      validUntil: validUntil ? Timestamp.fromDate(validUntil) : null,
      createdAt: serverTimestamp(),
      createdBy: auth.currentUser?.uid || null,
    });
    created.push(code);
  }
  logAdminAction('redeem-codes-created', { codes: created, quantity: created.length, durationDays: days, yearSemester, maxUses: uses, note: String(note || '').trim().slice(0, 120) });
  return created;
}

export function subscribeToRedeemCodes(callback) {
  return onSnapshot(
    query(collection(db, 'redeemCodes'), orderBy('createdAt', 'desc'), limit(300)),
    (snap) => callback(snap.docs.map((d) => ({ code: d.id, ...d.data() }))),
    (e) => { console.warn('Could not read redeem codes:', e); callback([]); },
  );
}

// Students who already redeemed keep their access; this only stops further use.
export async function deleteRedeemCode(code) {
  await deleteDoc(doc(db, 'redeemCodes', code));
  logAdminAction('redeem-code-deleted', { code });
}

// Student side: redeem an admin-generated code. Resolves with { durationDays, yearSemester }.
export async function redeemPromoCode(rawCode) {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('You need to be signed in.');
  const response = await fetch('/api/activate-free-semester', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ code: rawCode }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not redeem that code.');
  return body;
}
