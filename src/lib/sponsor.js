import { doc, getDoc, setDoc, updateDoc, increment, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';

// Locally sold sponsor banner. Settings: config/sponsorBanner (admin writes).
// Counters: sponsorStats/banner (students may only add 1, see firestore.rules).
const banner = () => doc(db, 'config', 'sponsorBanner');
const stats = () => doc(db, 'sponsorStats', 'banner');
const read = async (ref) => { const s = await getDoc(ref); return s.exists() ? s.data() : null; };

export const fetchSponsor = () => read(banner());
export const fetchSponsorStats = () => read(stats());

export async function saveSponsor(data) {
  await setDoc(banner(), { ...data, updatedAt: serverTimestamp() });
}
export async function ensureSponsorStats() {
  await setDoc(stats(), { views: increment(0), taps: increment(0) }, { merge: true });
}
export async function resetSponsorStats() {
  await setDoc(stats(), { views: 0, taps: 0 });
}
export function countSponsor(field) {
  updateDoc(stats(), { [field]: increment(1) }).catch(() => {});
}
export function isLive(s) {
  if (!s?.enabled || !s.image) return false;
  if (!s.endDate) return true;
  return Date.now() <= new Date(`${s.endDate}T23:59:59`).getTime();
}
