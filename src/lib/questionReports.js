import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { questionKeyFor } from './reviewQueue';

export const REPORT_REASONS = [
  { value: 'wrong_answer', label: 'Wrong answer marked' },
  { value: 'typo', label: 'Typo / wording' },
  { value: 'unclear', label: 'Unclear question' },
  { value: 'outdated', label: 'Outdated info' },
  { value: 'other', label: 'Something else' },
];
export const reasonLabel = (v) => REPORT_REASONS.find((r) => r.value === v)?.label || v;

const reportRef = (uid, key) => doc(db, 'questionReports', `${key}_${uid}`);

// Has this student already reported this question?
export async function hasReported(uid, mainSubject, question) {
  const snap = await getDoc(reportRef(uid, questionKeyFor(mainSubject, question)));
  return snap.exists();
}

// Returns 'sent', or 'already' if this student reported it before.
export async function reportQuestion(uid, mainSubject, question, reason, note) {
  const key = questionKeyFor(mainSubject, question);
  try {
    await setDoc(reportRef(uid, key), {
      key,
      uid,
      mainSubject,
      s: question.s || '',
      q: question.q,
      o: question.o,
      c: question.c,
      ...(question.img?.length ? { img: question.img } : null),
      reason,
      note: (note || '').trim().slice(0, 300),
      status: 'open',
      createdAt: serverTimestamp(),
    });
    return 'sent';
  } catch (e) {
    // The rules turn a repeat report (an update) into permission-denied -
    // but permission-denied also means the rules aren't deployed yet, so
    // only call it a repeat if the earlier report is really there.
    if (e?.code === 'permission-denied') {
      const existed = await getDoc(reportRef(uid, key)).then((s) => s.exists()).catch(() => false);
      if (existed) return 'already';
      throw new Error('Reporting is not available right now. Please try again later.');
    }
    throw e;
  }
}

// ── Admin ────────────────────────────────────────────────────

const toMs = (t) => (t?.toMillis ? t.toMillis() : 0);

// uid -> name, kept for the session so each student is read only once.
const nameCache = new Map();

function reporterName(uid) {
  if (!nameCache.has(uid)) {
    nameCache.set(uid, getDoc(doc(db, 'users', uid))
      .then((s) => (s.exists() ? s.data().displayName || s.data().email || 'Unnamed student' : 'Deleted account'))
      // A failed lookup must not hide the reports, and is retried next time.
      .catch(() => { nameCache.delete(uid); return 'Name unavailable'; }));
  }
  return nameCache.get(uid);
}

// Reports with one status, grouped by question.
async function fetchReportGroups(status, ...extra) {
  const snap = await getDocs(query(collection(db, 'questionReports'), where('status', '==', status), ...extra));
  const reports = await Promise.all(snap.docs.map(async (d) => {
    const data = d.data();
    return { id: d.id, ...data, name: await reporterName(data.uid) };
  }));
  const groups = new Map();
  reports.forEach((r) => {
    if (!groups.has(r.key)) groups.set(r.key, { key: r.key, mainSubject: r.mainSubject, s: r.s, q: r.q, o: r.o, c: r.c, reports: [] });
    groups.get(r.key).reports.push(r);
  });
  const list = [...groups.values()];
  list.forEach((g) => g.reports.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)));
  return list;
}

// Open reports, most-reported first.
export async function fetchOpenReportGroups() {
  const list = await fetchReportGroups('open', limit(500));
  list.sort((a, b) => b.reports.length - a.reports.length || toMs(b.reports[0].createdAt) - toMs(a.reports[0].createdAt));
  return list;
}

// Reports marked fixed, most recently fixed first.
export async function fetchFixedReportGroups() {
  const list = await fetchReportGroups('fixed');
  list.forEach((g) => {
    const last = g.reports.reduce((a, b) => (toMs(b.resolvedAt) > toMs(a.resolvedAt) ? b : a));
    g.fixedAt = toMs(last.resolvedAt);
    g.fixedBy = last.resolvedBy || '';
  });
  list.sort((a, b) => b.fixedAt - a.fixedAt);
  return list;
}

export async function resolveReports(reportIds, status, adminEmail) {
  const batch = writeBatch(db);
  reportIds.forEach((id) => batch.update(doc(db, 'questionReports', id), {
    status, resolvedAt: serverTimestamp(), resolvedBy: adminEmail || null,
  }));
  await batch.commit();
}
