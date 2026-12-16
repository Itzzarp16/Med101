import { useEffect, useState } from 'react';
import { useAuth } from '../lib/AuthContext';
import { subscribeMaintenance } from '../lib/maintenance';
import './MaintenanceGate.css';

// Wraps the student app. While maintenance mode is on, everyone except the
// admin accounts sees the maintenance page instead of the app (the app is not
// even mounted, so nothing underneath loads). The admin portal and the
// auth.med101.space sign-in page are not wrapped.
export default function MaintenanceGate({ children }) {
  const { loading, isAdminAccount } = useAuth();
  const [state, setState] = useState(undefined); // undefined = not answered yet

  useEffect(() => {
    const unsub = subscribeMaintenance(setState);
    // If the first answer is slow, open the site rather than hold students up.
    const timer = setTimeout(() => setState((s) => (s === undefined ? null : s)), 2500);
    return () => { unsub(); clearTimeout(timer); };
  }, []);

  if (state === undefined) return null;
  if (!state?.enabled) return children;
  if (loading) return null; // maintenance is on: wait to learn whether this is an admin
  if (isAdminAccount) {
    return (
      <>
        <div className="mt-admin-bar">🛠️ Maintenance mode is ON. Students can't see the site, you can.</div>
        {children}
      </>
    );
  }

  return (
    <div className="mt-page" role="status">
      <div className="mt-card">
        <div className="mt-icon">🛠️</div>
        <h1 className="mt-title">Under maintenance</h1>
        <p className="mt-text">{state.message}</p>
        {state.backAt && <p className="mt-back">Back: {state.backAt}</p>}
        <p className="mt-foot">This page refreshes by itself. No need to reload.</p>
      </div>
    </div>
  );
}
