import { useEffect, useState } from 'react';
import { subscribeMaintenance, saveMaintenance, DEFAULT_MAINTENANCE_MESSAGE } from '../lib/maintenance';
import { playTapSound } from '../lib/sounds';
import LiquidSwitch from './LiquidSwitch';

// Admin > Maintenance: put the student site on a maintenance page (and back).
// Admin accounts can still open the student site while it's on.
export default function AdminMaintenanceScreen() {
  const [live, setLive] = useState(null);      // what students see right now
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [backAt, setBackAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let first = true;
    return subscribeMaintenance((s) => {
      setLive(s);
      if (first && s) {
        setEnabled(s.enabled);
        setMessage(s.message === DEFAULT_MAINTENANCE_MESSAGE ? '' : s.message);
        setBackAt(s.backAt);
      }
      first = false;
      setLoaded(true);
    });
  }, []);

  async function handleSave() {
    playTapSound();
    if (enabled && !live?.enabled && !window.confirm('Turn maintenance ON? Students will be locked out of the site until you turn it off.')) return;
    setSaving(true);
    setMsg('');
    try {
      await saveMaintenance({ enabled, message, backAt });
      setMsg(enabled ? 'Maintenance is ON. Students now see the maintenance page.' : 'Maintenance is OFF. The site is open to everyone.');
    } catch (e) {
      alert('Failed to save: ' + (e.message || e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="std-header">
        <h2 className="std-title">🛠️ Maintenance mode</h2>
        <p className="std-sub">
          Closes the student site (med101.space) behind a maintenance page. It starts and stops within
          a few seconds for everyone, no redeploy needed. This admin portal and your own admin
          account keep working.
        </p>
      </div>
      <div className="glass std-card">
        {!loaded ? (
          <div className="std-loading">Loading…</div>
        ) : (
          <>
            <div className="auth-msg success" style={{ display: 'block', background: live?.enabled ? 'rgba(255,170,0,0.14)' : undefined }}>
              {live?.enabled ? 'Right now: the site is IN MAINTENANCE.' : 'Right now: the site is open to students.'}
            </div>
            <label className="qmode-toggle-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="qmode-toggle-title">Maintenance mode</div>
                <div className="qmode-toggle-desc">On = students see the maintenance page instead of the site</div>
              </div>
              <LiquidSwitch on={enabled} onClick={() => setEnabled((v) => !v)} label="Maintenance mode" />
            </label>
            <label className="auth-label">Message for students (optional)</label>
            <textarea
              className="auth-input"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={4}
              placeholder={DEFAULT_MAINTENANCE_MESSAGE}
              style={{ resize: 'vertical', fontFamily: 'inherit' }}
            />
            <label className="auth-label">Back by (optional)</label>
            <input
              className="auth-input"
              value={backAt}
              onChange={(e) => setBackAt(e.target.value)}
              placeholder="e.g. 6:00 PM today"
              maxLength={80}
            />
            <button className="btn-glow std-save-btn" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            {msg && <div className="auth-msg success" style={{ display: 'block' }}>{msg}</div>}
          </>
        )}
      </div>
    </>
  );
}
