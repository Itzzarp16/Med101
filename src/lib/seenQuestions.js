import { arrayRemove, arrayUnion, doc, updateDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { questionKeyFor } from './reviewQueue';

// Marks every question in a finished quiz as "seen" - arrayUnion means
// repeats across attempts dedupe automatically, no need to check first.
// Stored as plain keys (same stable hash as the wrong/flagged queues)
// rather than full question objects, since this list only needs to
// answer "have I seen this one before?", not reproduce the content.
export async function markQuestionsSeen(uid, mainSubject, questions) {
  if (!questions.length) return;
  const keys = questions.map((q) => questionKeyFor(mainSubject, q));
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, { seenQuestions: arrayUnion(...keys) });
  } catch (e) {
    // updateDoc fails if the doc/field doesn't exist yet on a brand-new
    // account - fall back to a merge-set for that first-ever call.
    await setDoc(ref, { seenQuestions: keys }, { merge: true });
  }
}

// Filters a question pool down to only ones NOT in the student's seen
// list - this is what powers the "🆕 Unseen Only" quiz mode.
export function filterUnseen(pool, mainSubject, seenKeys) {
  const seen = new Set(seenKeys || []);
  return pool.filter((q) => !seen.has(questionKeyFor(mainSubject, q)));
}

// Per-question results, so the dashboard can count UNIQUE questions practised
// (practising the same 50 questions three times is 50 answered, not 150).
//   answeredKeys - every question the student has answered at least once
//   correctKeys  - questions whose MOST RECENT answer was correct
// Keys are the same stable hashes as seenQuestions / the wrong queue.
// answers[i]: -1 = skipped (ignored), -2 = timed out (answered, wrong),
// otherwise the chosen option index.
export async function recordQuestionResults(uid, mainSubject, questions, answers) {
  const answeredKeys = [];
  const rightKeys = [];
  const wrongKeys = [];
  questions.forEach((q, i) => {
    const a = answers[i];
    if (a === undefined || a === null || a === -1) return;
    const key = questionKeyFor(mainSubject, q);
    answeredKeys.push(key);
    (a === q.c ? rightKeys : wrongKeys).push(key);
  });
  if (!answeredKeys.length) return;
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, {
      answeredKeys: arrayUnion(...answeredKeys),
      ...(rightKeys.length ? { correctKeys: arrayUnion(...rightKeys) } : null),
    });
    // arrayUnion and arrayRemove can't target the same field in one write.
    if (wrongKeys.length) await updateDoc(ref, { correctKeys: arrayRemove(...wrongKeys) });
  } catch (e) {
    try {
      await setDoc(ref, { answeredKeys, correctKeys: rightKeys }, { merge: true });
    } catch (e2) {
      console.warn('Could not record question results:', e2);
    }
  }
}
