// Vercel serverless endpoint for AI-generated question explanations.
// Uses the Firebase Admin SDK (service account) since aiExplanations/
// aiUsage are locked to `allow read, write: if false` in firestore.rules -
// deliberately server-only, so a student's own ID token can't read/write
// them directly the way api/telegram/payment-submission.js does for
// student-owned data. See GEMINI_SETUP.md for the required env vars.

import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';

function initAdmin() {
  if (getApps().length) return;
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
  });
}

// Must exactly match ADMIN_EMAILS in src/lib/AuthContext.jsx and
// isAdmin() in firestore.rules - keep all in sync by hand.
const ADMIN_EMAILS = new Set([
  'admin.med101@gmail.com',
  'admin1.med101@gmail.com',
  'admin2.med101@gmail.com',
  'admin3.med101@gmail.com',
]);

function json(res, status, body) {
  return res.status(status).json(body);
}

// Bumped whenever the prompt/output format changes meaningfully (e.g.
// the long -> short rewrite) - included in the cache key so old cached
// explanations under the previous format are simply orphaned rather
// than needing a manual Firestore cleanup.
const PROMPT_VERSION = 'v2-concise';

// Keyed on content that's stable across shuffles - NOT the options
// array order or correctIndex, which change per attempt (see
// questionExistsInBank above) - so the same underlying question
// shares one cache entry no matter how its options were shuffled for
// whoever asked.
function questionCacheId({ subject, subtopic, question, options, correctIndex }) {
  const correctText = options[correctIndex];
  const sortedOptions = [...options].sort();
  const normalized = JSON.stringify({ v: PROMPT_VERSION, subject, subtopic, question, sortedOptions, correctText });
  return createHash('sha256').update(normalized).digest('hex').slice(0, 40);
}

async function isPremiumOrPaused(db, uid) {
  const configSnap = await db.doc('config/subscription').get();
  if (configSnap.data()?.premiumPaused) return true;

  const codesSnap = await db
    .collection('activationCodes')
    .where('uid', '==', uid)
    .where('used', '==', true)
    .get();

  let latestUntilMs = null;
  codesSnap.forEach((d) => {
    const data = d.data();
    if (!data.usedAt || !data.durationDays) return;
    const usedAtMs = data.usedAt.toMillis ? data.usedAt.toMillis() : data.usedAt._seconds * 1000;
    const untilMs = usedAtMs + data.durationDays * 24 * 60 * 60 * 1000;
    if (!latestUntilMs || untilMs > latestUntilMs) latestUntilMs = untilMs;
  });

  return !!latestUntilMs && latestUntilMs > Date.now();
}

// Anti-abuse: refuse to generate an explanation for anything that isn't
// actually one of Med101's own questions, so this endpoint can't be used
// as a free-form "ask Gemini anything" proxy. Fetches the same static
// JSON the app itself serves questions from.
//
// Compares by CONTENT, not position: QuizScreen shuffles each
// question's option order once per attempt (remapping which index is
// "correct" to match) so answer position carries no signal - the
// submitted options/correctIndex are legitimately reordered from the
// bank's own order, so this must match the same SET of option strings
// and the same correct-answer TEXT, not the same array order.
async function questionExistsInBank(req, { subtopic, question, options, correctIndex }) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'med101.space';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  // TODO: extend this list if/when more semester data files are added
  // (see SEMESTER_MANIFEST in src/lib/useSemesterData.js). Does NOT
  // check the uploadedQuestions Firestore collection (see
  // api/upload-questions.py) - AI explanations for admin-uploaded
  // questions will report "not in bank" until this is extended to
  // also query Firestore.
  const files = ['y1s2', 'y2s1', 'y2s2'];

  const submittedCorrectText = options[correctIndex];
  const submittedSorted = [...options].sort();

  let anyFileReachable = false;

  for (const id of files) {
    const url = `${proto}://${host}/data/${id}.json`;
    try {
      const bankRes = await fetch(url);
      if (!bankRes.ok) {
        console.error(`Question bank fetch failed: ${url} -> HTTP ${bankRes.status}`);
        continue;
      }
      anyFileReachable = true;
      const bank = await bankRes.json();
      const found = (bank.questions || []).some((q) => {
        if (q.s !== subtopic || q.q !== question) return false;
        if (!Array.isArray(q.o) || q.o.length !== options.length) return false;
        if (q.o[q.c] !== submittedCorrectText) return false;
        const bankSorted = [...q.o].sort();
        return bankSorted.every((opt, i) => opt === submittedSorted[i]);
      });
      if (found) return { found: true, bankUnreachable: false };
    } catch (e) {
      console.error(`Question bank fetch threw: ${url}`, e);
    }
  }
  return { found: false, bankUnreachable: !anyFileReachable };
}

async function generateExplanation({ subject, subtopic, question, options, correctIndex }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const model = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';

  const labeled = options.map((opt, i) => `${String.fromCharCode(65 + i)}. ${opt}`).join('\n');
  const correctLetter = String.fromCharCode(65 + correctIndex);

  const prompt = [
    'You are a medical school tutor helping a student understand a quiz question they just answered.',
    subject ? `Subject: ${subject}` : null,
    subtopic ? `Topic: ${subtopic}` : null,
    `Question: ${question}`,
    `Options:\n${labeled}`,
    `Correct answer: ${correctLetter}. ${options[correctIndex]}`,
    '',
    'Explain in AT MOST 2 short sentences and 40 words total why this is the correct answer, naming the key concept. Be direct - no preamble, no restating the question, no markdown.',
  ].filter(Boolean).join('\n');

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 90 },
      }),
    }
  );

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`Gemini request failed (${response.status}): ${errBody.slice(0, 200)}`);
  }
  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
  if (!text) throw new Error('Gemini returned an empty explanation.');
  return { text, model };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed.' });
  }

  const origin = req.headers.origin;
  if (origin && !['https://med101.space', 'https://www.med101.space'].includes(origin)) {
    return json(res, 403, { error: 'Origin not allowed.' });
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return json(res, 401, { error: 'Missing Firebase authentication.' });

  try {
    initAdmin();
    const idToken = match[1];
    const decoded = await getAuth().verifyIdToken(idToken);
    const uid = decoded.uid;
    const db = getFirestore();

    const { subject, subtopic, question, options, correctIndex } = req.body || {};
    if (!question || !Array.isArray(options) || options.length < 2 || typeof correctIndex !== 'number') {
      return json(res, 400, { error: 'Missing or invalid question data.' });
    }

    const isAdmin = decoded.email && ADMIN_EMAILS.has(decoded.email);
    const allowed = isAdmin || (await isPremiumOrPaused(db, uid));
    if (!allowed) return json(res, 403, { error: 'AI explanations are a Med101 Maxx feature.' });

    const validQuestion = await questionExistsInBank(req, { subtopic, question, options, correctIndex });
    if (!validQuestion.found) {
      if (validQuestion.bankUnreachable) {
        return json(res, 502, { error: 'Could not verify against the question bank right now - try again in a moment.' });
      }
      return json(res, 400, { error: 'Question does not match the Med101 question bank.' });
    }

    const cacheId = questionCacheId({ subject, subtopic, question, options, correctIndex });
    const cacheRef = db.doc(`aiExplanations/${cacheId}`);
    const cacheSnap = await cacheRef.get();
    if (cacheSnap.exists) {
      return json(res, 200, { explanation: cacheSnap.data().explanation, cached: true });
    }

    const dailyLimit = parseInt(process.env.GEMINI_DAILY_GENERATION_LIMIT || '50', 10);
    const today = new Date().toISOString().slice(0, 10);
    const usageRef = db.doc(`aiUsage/${uid}_${today}`);
    const usageSnap = await usageRef.get();
    if ((usageSnap.data()?.count || 0) >= dailyLimit) {
      return json(res, 429, { error: `Daily AI explanation limit (${dailyLimit}) reached - try again tomorrow.` });
    }

    const { text: explanation, model } = await generateExplanation({ subject, subtopic, question, options, correctIndex });

    await cacheRef.set({
      explanation,
      model,
      subject: subject || null,
      subtopic: subtopic || null,
      createdAt: FieldValue.serverTimestamp(),
    });
    await usageRef.set(
      { count: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );

    return json(res, 200, { explanation, cached: false });
  } catch (error) {
    console.error('AI explanation error:', error);
    return json(res, 500, { error: error.message || 'Could not generate an explanation.' });
  }
}
