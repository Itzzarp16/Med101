import { useState } from 'react';
import { saveQuestionEdit } from '../lib/editQuestion';
import { useAuth } from '../lib/AuthContext';

const LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

// Changes only which option is marked correct - no typing.
export default function QuestionEditor({ mainSubject, question, saveLabel, onSaved, onCancel }) {
  const { user } = useAuth();
  const [c, setC] = useState(question.c);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      await saveQuestionEdit(user, { mainSubject, original: question, q: question.q, o: question.o, c });
      await onSaved({ ...question, c });
    } catch (e) {
      setError(e.message || String(e));
      setSaving(false);
    }
  }

  return (
    <div className="rpt-edit">
      <div className="rpt-sub">Correct answer</div>
      <div className="rpt-letters" role="group" aria-label="Correct answer">
        {(question.o || []).map((opt, i) => (
          <button type="button" key={i} aria-pressed={c === i} title={String(opt)} disabled={saving} onClick={() => setC(i)}>
            {LABELS[i]}
          </button>
        ))}
      </div>
      {error && <div className="auth-msg error" style={{ display: 'block' }}>{error}</div>}
      <div className="rpt-actions">
        <button type="button" className="std-btn" disabled={saving || c === question.c} onClick={save}>{saving ? 'Saving…' : saveLabel}</button>
        <button type="button" className="std-btn ghost" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
