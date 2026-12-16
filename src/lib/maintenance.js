import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';

// Maintenance mode for the student site. Switched on/off from the admin portal
// (admin.med101.space > Maintenance) and stored at config/maintenance. Unlike
// the rest of /config it is readable without signing in (see firestore.rules),
// so visitors who are signed out are held on the maintenance page too.
export const DEFAULT_MAINTENANCE_MESSAGE =
  "Med101 is getting a quick update. We'll be back very soon.";

function normalize(data) {
  return {
    enabled: data?.enabled === true,
    message: (data?.message || '').trim() || DEFAULT_MAINTENANCE_MESSAGE,
    backAt: (data?.backAt || '').trim(),
  };
}

// Calls cb with { enabled, message, backAt } now and on every change.
// If the document can't be read, cb gets null and the site stays open - a
// failed read must never lock students out.
export function subscribeMaintenance(cb) {
  return onSnapshot(
    doc(db, 'config', 'maintenance'),
    (snap) => cb(normalize(snap.exists() ? snap.data() : null)),
    () => cb(null),
  );
}

export async function saveMaintenance({ enabled, message, backAt }) {
  await setDoc(doc(db, 'config', 'maintenance'), {
    enabled: !!enabled,
    message: (message || '').trim(),
    backAt: (backAt || '').trim(),
    updatedAt: serverTimestamp(),
  });
}
