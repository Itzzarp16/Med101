import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { playTapSound } from '../lib/sounds';
import Mascot from './Mascot';

// "Do you want to leave?" with Cancel / OK. Rendered in a portal so it sits above
// everything, whatever animated screen it was opened from.
export default function LeaveConfirmModal({ note, onCancel, onConfirm }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return createPortal(
    <div className="leave-overlay" onClick={onCancel} role="presentation">
      <div
        className="leave-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-title"
        onClick={(e) => e.stopPropagation()}
      >
        <Mascot mood="wave" size={78} className="leave-mascot" />
        <h2 id="leave-title" className="leave-title">Do you want to leave?</h2>
        {note ? <p className="leave-note">{note}</p> : null}
        <div className="leave-actions">
          <button type="button" className="leave-btn" onClick={() => { playTapSound(); onCancel?.(); }}>Cancel</button>
          <button type="button" className="leave-btn leave-btn-ok" onClick={() => { playTapSound(); onConfirm?.(); }}>OK</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
