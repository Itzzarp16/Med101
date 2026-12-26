import { useState } from 'react';
import QuestionEditor from './QuestionEditor';

// Edit any question, reported or not. Searches what the app has already loaded.
export default function QuestionSearch({ questions, subjectGroup }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(null);
  const [saved, setSaved] = useState(() => new Map());
  const needle = text.trim().toLowerCase();
  const results = needle.length < 3 ? [] : questions
    .map((original) => saved.get(original) || { ...original, original })
    .filter((x) => x.q.toLowerCase().includes(needle))
    .slice(0, 10);

  return (
    <div className="rpt-search">
      <input type="search" placeholder="Search any question to edit" aria-label="Search questions" value={text} onChange={(e) => { setText(e.target.value); setEditing(null); }} />
      {needle.length >= 3 && results.length === 0 && <div className="rpt-empty">No matching question.</div>}
      {results.map((x) => (
        <div className="glass std-card rpt-group" key={`${x.original.term}|${x.original.s}|${x.original.q}`}>
          <span className="rpt-sub">{subjectGroup[x.s]} · {x.s}</span>
          {editing === x.original ? (
            <QuestionEditor
              mainSubject={subjectGroup[x.s]}
              question={x}
              saveLabel="Save"
              onCancel={() => setEditing(null)}
              onSaved={(next) => { setSaved((m) => new Map(m).set(x.original, next)); setEditing(null); }}
            />
          ) : (
            <>
              <p className="rpt-q">{x.q}</p>
              {saved.has(x.original) && <div className="rpt-fixed">Saved. Students see it after the deployment finishes.</div>}
              <button className="std-btn ghost" onClick={() => setEditing(x.original)}>✏️ Change answer</button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
