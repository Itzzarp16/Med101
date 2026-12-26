import { useState } from 'react';
import { saveQuestionEdit } from '../lib/editQuestion';
import { useAuth } from '../lib/AuthContext';

export default function QuestionEditor({ mainSubject, question, saveLabel, onSaved, onCancel }) {
  const { user } = useAuth();
  const [q, setQ] = useState(question.q);
  const [o, setO] = useState(question.o || []);
  const [c, setC] = useState(question.c);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      await saveQuestionEdit(user, { mainSubject, original: question, q, o, c });
      await onSaved({ ...question, q: q.trim(), o: o.map((x) => x.trim()), c });
    } catch (e) {
      setError(e.message || String(e));
      setSaving(false);
    }
  }

  return (
    <div className="rpt-edit">
      <textarea aria-label="Question" rows={4} value={q} onChange={(e) => setQ(e.target.value)} />
      {o.map((opt, i) => (
        <label className="rpt-edit-opt" key={i}>
          <input type="radio" checked={c === i} onChange={() => setC(i)} aria-label={`Option ${i + 1} is correct`} />
          <textarea aria-label={`Option ${i + 1}`} rows={2} value={opt} onChange={(e) => setO(o.map((x, j) => (j === i ? e.target.value : x)))} />
        </label>
      ))}
      {error && <div className="auth-msg error" style={{ display: 'block' }}>{error}</div>}
      <div className="rpt-actions">
        <button className="std-btn" disabled={saving} onClick={save}>{saving ? 'Saving…' : saveLabel}</button>
        <button className="std-btn ghost" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
