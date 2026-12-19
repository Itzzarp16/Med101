import { doc, getDoc, increment, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { questionKeyFor } from './reviewQueue';
import { subjectSlug } from './featureTracking';

// "Most Missed by Your Batch": anonymous, batch-wide per-question counters.
//
//   questionStats/{subjectSlug}_{shard 0..3}  ->  { q: { [questionKey]: { a, w } } }
//   a = times answered, w = times answered wrong (timeouts count as wrong)
//
// Cost-conscious: ONE write per shard touched at quiz finish (never per tap),
// and reads are 4 docs per subject, cached for the session. Counters are
// spread over 4 shard docs so a whole batch finishing at once never hammers a
// single document. Skipped questions are ignored. Everything is best-effort -
// a failure here never affects the student.
export const TRICKY_MIN_ATTEMPTS = 20;   // need this many answers before judging
export const TRICKY_MISS_RATE = 0.6;     // >60% wrong => "Tricky / Commonly Missed"
const SHARDS = 4;

function shardFor(uid) {
  let h = 0;
  for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) >>> 0;
  return h % SHARDS;
}

export async function recordBatchStats(uid, mainSubject, questions, answers) {
  const slug = subjectSlug(mainSubject);
  if (!slug) return;
  const q = {};
  questions.forEach((question, i) => {
    const a = answers[i];
    if (a === undefined || a === null || a === -1) return;
    q[questionKeyFor(mainSubject, question)] = {
      a: increment(1),
      w: increment(a === question.c ? 0 : 1),
    };
  });
  if (!Object.keys(q).length) return;
  try {
    await setDoc(doc(db, 'questionStats', `${slug}_${shardFor(uid)}`), { q }, { merge: true });
  } catch (e) {
    console.warn('Could not record batch stats:', e);
  }
}

const cache = new Map(); // slug -> Promise<{ [key]: { a, w } }>

export function loadBatchStats(mainSubject) {
  const slug = subjectSlug(mainSubject);
  if (!slug) return Promise.resolve({});
  if (!cache.has(slug)) {
    const p = Promise.all(
      Array.from({ length: SHARDS }, (_, s) =>
        getDoc(doc(db, 'questionStats', `${slug}_${s}`)).then((d) => (d.exists() ? d.data().q || {} : {})).catch(() => ({}))
      )
    ).then((parts) => {
      const total = {};
      parts.forEach((part) => {
        Object.entries(part).forEach(([k, v]) => {
          const t = total[k] || (total[k] = { a: 0, w: 0 });
          t.a += v.a || 0;
          t.w += v.w || 0;
        });
      });
      return total;
    });
    cache.set(slug, p);
  }
  return cache.get(slug);
}

// -> { tricky: boolean, missPct: number } or null when there isn't enough data.
export function trickyInfo(stats, mainSubject, question) {
  const s = stats?.[questionKeyFor(mainSubject, question)];
  if (!s || s.a < TRICKY_MIN_ATTEMPTS) return null;
  const rate = s.w / s.a;
  return { tricky: rate > TRICKY_MISS_RATE, missPct: Math.round(rate * 100) };
}

// "Batch's Hardest 25": the questions the batch has answered WRONG the most
// times (raw wrong count, not miss rate), most-wrong first. Ties go to the
// higher miss rate. A question needs a few wrong answers to count, so one
// stray mistake never makes the list.
export const HARDEST_MIN_WRONG = 3;

export function hardestQuestions(stats, mainSubject, pool, limit = 25) {
  if (!stats) return [];
  return pool
    .map((q) => ({ q, s: stats[questionKeyFor(mainSubject, q)] }))
    .filter((x) => x.s && x.s.w >= HARDEST_MIN_WRONG)
    .sort((a, b) => b.s.w - a.s.w || b.s.w / b.s.a - a.s.w / a.s.a)
    .slice(0, limit)
    .map((x) => x.q);
}
