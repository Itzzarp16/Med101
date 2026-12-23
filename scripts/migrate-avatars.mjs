// One-time move of base64 profile photos from Firestore to Storage.
//   node scripts/migrate-avatars.mjs           dry run (changes nothing)
//   node scripts/migrate-avatars.mjs --apply   migrate
// Env: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
// Safe to re-run. Originals are appended to avatar-backup.jsonl first.
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const apply = process.argv.includes('--apply');
initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  }),
});
const db = getFirestore();
const bucket = getStorage().bucket('med101-1.firebasestorage.app');
const uploaded = new Map(); // uid -> url
const count = { users: 0, leaderboard: 0, failed: 0 };

async function upload(uid, dataUri) {
  const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(dataUri);
  if (!match) throw new Error('not a base64 image');
  const path = `avatars/${uid}/avatar-${Date.now()}.jpg`;
  const token = randomUUID();
  await bucket.file(path).save(Buffer.from(match[2], 'base64'), {
    resumable: false,
    metadata: {
      contentType: match[1],
      cacheControl: 'public, max-age=31536000',
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

// users first, so the leaderboard copy reuses the same file
for (const name of ['users', 'leaderboard']) {
  const snap = await db.collection(name).get();
  for (const d of snap.docs) {
    const photo = d.get('photoURL');
    if (!photo?.startsWith('data:image/')) continue;
    try {
      if (apply) {
        appendFileSync('avatar-backup.jsonl', JSON.stringify({ path: d.ref.path, photoURL: photo }) + '\n');
        let url = uploaded.get(d.id);
        if (!url?.length) url = await upload(d.id, photo);
        uploaded.set(d.id, url);
        // fails (and can be re-run) if the doc changed while we worked
        await d.ref.update({ photoURL: url }, { lastUpdateTime: d.updateTime });
      }
      count[name] += 1;
    } catch (e) {
      count.failed += 1;
      console.error(d.ref.path, e.message);
    }
  }
}
console.log(apply ? 'Migrated:' : 'Would migrate:', count);
