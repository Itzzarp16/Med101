import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { playTapSound } from '../lib/sounds';
import Mascot from './Mascot';
import './SignOutConfirmModal.css';

// "Sign out?" with Cancel / Sign out. Rendered in a portal so it sits above
// everything, whichever screen or menu it was opened from.
export default function SignOutConfirmModal({ onCancel, onConfirm }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return createPortal(
    <div className="so-overlay" onClick={onCancel} role="presentation">
      <div
        className="so-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="so-title"
        onClick={(e) => e.stopPropagation()}
      >
        <Mascot mood="wave" size={78} className="so-mascot" />
        <h2 id="so-title" className="so-title">Sign out?</h2>
        <p className="so-note">You'll need to log in again to continue.</p>
        <div className="so-actions">
          <button type="button" className="so-btn" onClick={() => { playTapSound(); onCancel?.(); }}>Cancel</button>
          <button type="button" className="so-btn so-btn-ok" onClick={() => { playTapSound(); onConfirm?.(); }}>Sign out</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
