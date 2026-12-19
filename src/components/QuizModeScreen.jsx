import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../lib/AuthContext';
import { filterUnseen } from '../lib/seenQuestions';
import { trackQuizStart } from '../lib/featureTracking';
import { playTapSound } from '../lib/sounds';
import { MOCK_EXAM_ENABLED } from '../lib/featureFlags';
import { loadBatchStats, hardestQuestions } from '../lib/questionStats';
import './QuizModeScreen.css';
import LiquidSwitch from './LiquidSwitch';

function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const TIMER_PRESETS = [20, 30, 45, 60];

// Matches the old site's #screen-home exactly: this is the ONLY screen
// between the subject dashboard and the quiz itself - there's no
// separate topic-list step in the old design. A hero banner shows the
// subject + live question/topic counts, then mode cards (Random 25/50,
// All Sequential/Random, Custom Range), then an Unseen Only toggle
// that layers onto whichever mode is picked (not a mode of its own),
// then Auto-advance/Timer settings and the Start Quiz button, then
// multi-select topic chips at the very bottom (picking any chip
// switches mode to "topic" and filters the pool to just those topics).
export default function QuizModeScreen({ pool, subjectMeta, subjectName, emoji, hueIndex, isPremium, guest = false, onGetPremium, onStart, onBack }) {
  const { profile, user } = useAuth();
  // Batch-wide wrong counts -> the hardest questions of this subject.
  const [batchStats, setBatchStats] = useState(null);
  useEffect(() => {
    if (!user || guest || !isPremium) return undefined;
    let alive = true;
    loadBatchStats(subjectName).then((st) => { if (alive) setBatchStats(st); });
    return () => { alive = false; };
  }, [subjectName, user, guest, isPremium]);
  const hardest = useMemo(() => hardestQuestions(batchStats, subjectName, pool, 25), [batchStats, subjectName, pool]);
  const [mode, setMode] = useState('rand25');
  const [unseenOnly, setUnseenOnly] = useState(false);
  const [selectedTopics, setSelectedTopics] = useState(() => new Set());
  const [rangeStart, setRangeStart] = useState(1);
  const [rangeEnd, setRangeEnd] = useState(Math.min(50, pool.length));
  const [customShuffle, setCustomShuffle] = useState(false);
  const [mockSize, setMockSize] = useState(50);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [timerOn, setTimerOn] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(20);

  const unseenPool = useMemo(
    () => filterUnseen(pool, subjectName, profile?.seenQuestions),
    [pool, subjectName, profile]
  );

  const topics = useMemo(() => {
    const set = new Set();
    pool.forEach((q) => set.add(q.s));
    return [...set];
  }, [pool]);

  // Which non-custom mode was active right before Custom Range was
  // picked, so tapping the Custom Range card again (while it's already
  // selected) can collapse its panel by switching back to that mode,
  // instead of doing nothing because mode was already 'custom'.
  const prevModeRef = useRef('rand25');

  function selectMode(m) {
    playTapSound();
    if (m === 'custom' && mode === 'custom') {
      setMode(prevModeRef.current);
      return;
    }
    if (m === 'custom') prevModeRef.current = mode;
    setMode(m);
  }

  function toggleUnseenOnly() {
    if (unseenPool.length === 0) return;
    playTapSound();
    setUnseenOnly((v) => !v);
  }

  // Which mode was active right before the student picked their first
  // topic chip (which switches mode to 'topic', a mode with no card of
  // its own) - restored once every chip is deselected again, so
  // clearing a topic picked by mistake doesn't leave every mode card
  // unselected with no way back.
  const prevModeBeforeTopicRef = useRef('rand25');

  function toggleTopicChip(name) {
    playTapSound();
    setSelectedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      if (next.size > 0 && mode !== 'topic') prevModeBeforeTopicRef.current = mode;
      setMode(next.size > 0 ? 'topic' : prevModeBeforeTopicRef.current);
      return next;
    });
  }

  function handleStart() {
    playTapSound();
    trackQuizStart({ mode: isPremium ? mode : 'free-preview', unseenOnly: isPremium && unseenOnly, autoAdvance, timer: timerOn });

    // Free preview: regardless of whatever mode is/was selected, a
    // non-premium student always gets exactly the first 25 questions
    // in fixed source order - never randomised, never more than 25,
    // same 25 every time. This is enforced here (not just hidden in
    // the UI below) so there's a single place that decides what a
    // free student actually receives.
    if (!isPremium) {
      const preview = pool.slice(0, Math.min(25, pool.length));
      onStart(preview, { autoAdvance, timerSeconds: timerOn ? timerSeconds : null });
      return;
    }

    // Unseen Only is a filter layered on top of whichever mode is picked
    // above, not a mode of its own - e.g. "Random 25" + Unseen Only gives
    // 25 random questions drawn only from the ones not yet seen (when
    // that many exist). For every mode except Custom Range, that means
    // drawing from unseenPool instead of the full pool from the start,
    // so a count like "25" still means 25 wherever possible. Custom
    // Range is the one exception - its Q# numbers refer to positions in
    // the FULL pool, so it slices the full pool first and only then
    // drops any seen questions from within that slice.
    const sourcePool = unseenOnly ? unseenPool : pool;

    let quizQ;
    if (mode === 'topic' && selectedTopics.size > 0) {
      quizQ = shuffled(sourcePool.filter((q) => selectedTopics.has(q.s)));
    } else if (mode === 'hardest') {
      // Fixed order, hardest first; ignores Unseen Only on purpose.
      quizQ = hardest;
      if (!quizQ.length) {
        alert('Not enough batch data yet. This list fills up as more students finish quizzes.');
        return;
      }
    } else if (mode === 'mock') {
      quizQ = shuffled(sourcePool).slice(0, Math.min(mockSize, sourcePool.length));
    } else if (mode === 'rand25') {
      quizQ = shuffled(sourcePool).slice(0, Math.min(25, sourcePool.length));
    } else if (mode === 'rand50') {
      quizQ = shuffled(sourcePool).slice(0, Math.min(50, sourcePool.length));
    } else if (mode === 'all-seq') {
      quizQ = [...sourcePool];
    } else if (mode === 'all-rand') {
      quizQ = shuffled(sourcePool);
    } else if (mode === 'custom') {
      const s = Math.max(1, rangeStart || 1);
      const e = Math.min(pool.length, rangeEnd || 50);
      let sliced = pool.slice(s - 1, e);
      if (unseenOnly) sliced = filterUnseen(sliced, subjectName, profile?.seenQuestions);
      quizQ = customShuffle ? shuffled(sliced) : sliced;
    } else {
      quizQ = shuffled(sourcePool);
    }

    if (!quizQ.length) {
      alert('No questions found for this selection.');
      return;
    }

    if (mode === 'mock') {
      // Exam rules: one clock for the whole paper (1 minute per question), no
      // per-question timer, no auto-advance, nothing revealed until submit.
      onStart(quizQ, { autoAdvance: false, timerSeconds: null, mock: true, totalTimeLimitMs: quizQ.length * 60000 });
      return;
    }

    onStart(quizQ, { autoAdvance, timerSeconds: timerOn ? timerSeconds : null });
  }

  const modeLabel = (() => {
    if (mode === 'topic' && selectedTopics.size > 0) return `${selectedTopics.size} topic${selectedTopics.size === 1 ? '' : 's'}`;
    if (mode === 'mock') { const n = Math.min(mockSize, (unseenOnly ? unseenPool : pool).length); return `🎓 Mock Exam · ${n} q · ${n} min`; }
    if (mode === 'hardest') return `🔥 Batch's Hardest ${hardest.length || 25}`;
    if (mode === 'rand25') return 'Random 25';
    if (mode === 'rand50') return 'Random 50';
    if (mode === 'all-seq') return `All ${pool.length} in order`;
    if (mode === 'all-rand') return `All ${pool.length} shuffled`;
    if (mode === 'custom') return `Q${Math.max(1, rangeStart || 1)}–${Math.min(pool.length, rangeEnd || 50)}`;
    return 'Quiz';
  })();
  const startSummary = [modeLabel, unseenOnly ? 'Unseen only' : null, timerOn ? `${timerSeconds}s timer` : null].filter(Boolean).join(' · ');

  return (
    <div className={`screen-home qmode-v2${hueIndex != null ? ` subj-tint subj-hue-${hueIndex}` : ''}`}>
      {/* Compact header: back, subject, counts */}
      <div className="qm-head">
        <button className="qm-back" onClick={() => { playTapSound(); onBack(); }} aria-label="Back">←</button>
        <div className="qm-head-emoji">{emoji || '🧬'}</div>
        <div className="qm-head-text">
          <h1 className="qm-head-title">{subjectName}</h1>
          {guest
            ? <div className="qm-head-sub"><b>{Math.min(25, pool.length)}</b> questions</div>
            : <div className="qm-head-sub"><b>{pool.length}</b> questions · <b>{topics.length}</b> topics</div>}
        </div>
      </div>

      <div className="qmode-body">
        {guest ? (
          // Visitors without an account: just a Start button for the 25 free questions.
          <>
            <button className="btn-glow qmode-start-btn" onClick={handleStart}>
              Start Quiz →
            </button>
            <p style={{ margin: '12px 4px 0', textAlign: 'center', fontSize: 13.5, lineHeight: 1.5, color: 'var(--text3)' }}>
              Free preview: {Math.min(25, pool.length)} questions. Create a free account to unlock more.
            </p>
          </>
        ) : !isPremium ? (
          <>
            <div className="qmode-custom glass" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>🔒 Free Preview</div>
              <p style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6 }}>
                You can try the first {Math.min(25, pool.length)} questions of {subjectName} for free.
                Get Med101 Maxx to unlock all {pool.length} questions, every mode, and every subject.
              </p>
            </div>
            <button className="btn-glow qmode-start-btn" onClick={handleStart}>
              Start Free Preview (Q1–{Math.min(25, pool.length)}) →
            </button>
            <button className="btn-ghost" style={{ width: '100%', marginTop: 10 }} onClick={() => { playTapSound(); onGetPremium?.(); }}>
              ⭐ Get Med101 Maxx for Full Access
            </button>
          </>
        ) : (
          <>
        <div className="qmode-section-label">Quiz Mode</div>
        <div className="qmode-grid">
          <ModeCard index={0} emoji="🎲" title="Random 25" desc="Quick 5-min practice" selected={mode === 'rand25'} onClick={() => selectMode('rand25')} />
          <ModeCard index={1} emoji="⚡" title="Random 50" desc="Medium 10-min session" selected={mode === 'rand50'} onClick={() => selectMode('rand50')} />
          <ModeCard index={2} emoji="📚" title={`All ${pool.length}`} desc="In order" selected={mode === 'all-seq'} onClick={() => selectMode('all-seq')} />
          <ModeCard index={3} emoji="🔀" title={`All ${pool.length}`} desc="Shuffled" selected={mode === 'all-rand'} onClick={() => selectMode('all-rand')} />
          <ModeCard index={4} emoji="✂️" title="Custom Range" desc="Pick your start & end question numbers" selected={mode === 'custom'} onClick={() => selectMode('custom')} wide />
          <ModeCard index={5} emoji="🔥" title="Batch's Hardest 25" desc={batchStats == null ? 'Loading what your batch gets wrong…' : hardest.length ? `The ${hardest.length} questions your batch got wrong most times` : 'Fills up as more students finish quizzes'} selected={mode === 'hardest'} onClick={() => selectMode('hardest')} wide />
          {MOCK_EXAM_ENABLED && (
            <ModeCard index={6} emoji="🎓" title="Mock Exam" desc="Timed like the real thing - answers shown only at the end" selected={mode === 'mock'} onClick={() => selectMode('mock')} wide />
          )}
        </div>

        {mode === 'mock' && (
          <div className="qmode-custom glass">
            <div className="qmode-timer-label">Number of questions</div>
            <div className="qmode-timer-row">
              {(() => {
                const sizes = [25, 50, 100].filter((n) => n <= pool.length);
                return (sizes.length ? sizes : [pool.length]).map((n) => (
                  <button key={n} className={Math.min(mockSize, pool.length) === n ? 'tpreset sel' : 'tpreset'} onClick={() => { playTapSound(); setMockSize(n); }}>{n}</button>
                ));
              })()}
            </div>
            <p className="qmode-timer-warning" style={{ color: 'var(--text2)' }}>
              ⏱ {Math.min(mockSize, (unseenOnly ? unseenPool : pool).length)} minutes in total (1 per question). You can skip, mark for review and change answers until you submit. Blank answers count as wrong, and leaving the screen does not pause the clock.
            </p>
          </div>
        )}

        {mode === 'custom' && (
          <div className="qmode-custom glass">
            <div className="qmode-custom-row">
              <div className="qmode-field">
                <label htmlFor="qmode-from-q">From Q#</label>
                <input id="qmode-from-q" type="number" min={1} max={pool.length} value={rangeStart} onChange={(e) => setRangeStart(Number(e.target.value))} />
              </div>
              <div className="qmode-field">
                <label htmlFor="qmode-to-q">To Q#</label>
                <input id="qmode-to-q" type="number" min={1} max={pool.length} value={rangeEnd} onChange={(e) => setRangeEnd(Number(e.target.value))} />
              </div>
              <div className="qmode-range-hint">(1 – {pool.length})</div>
            </div>
            <ToggleRow title="🔀 Shuffle Questions" desc="Randomise order within the range" on={customShuffle} onToggle={() => setCustomShuffle((v) => !v)} />
          </div>
        )}

        <div className="qmode-settings-card glass" style={unseenPool.length === 0 ? { opacity: 0.5 } : undefined}>
          <ToggleRow
            title="🆕 Unseen Only"
            desc={
              unseenPool.length > 0
                ? `Only questions you haven't tried (${unseenPool.length} left) - works with any mode`
                : "You've seen every question in this subject"
            }
            on={unseenOnly}
            onToggle={toggleUnseenOnly}
            disabled={unseenPool.length === 0}
          />
        </div>

        {mode !== 'mock' && <div className="qmode-section-label">Settings</div>}
        <div className="qmode-settings-card glass qm-settings" style={mode === 'mock' ? { display: 'none' } : undefined}>
          <ToggleRow title="Auto-advance" desc="Move to next question after answering" on={autoAdvance} onToggle={() => setAutoAdvance((v) => !v)} />
          <div className="qm-divider" />
          <ToggleRow title="⏱ Question Timer" desc="Auto-submit when time runs out" on={timerOn} onToggle={() => setTimerOn((v) => !v)} />
          {timerOn && (
            <div className="qmode-timer-presets">
              <div className="qmode-timer-label">Seconds per question</div>
              <div className="qmode-timer-row">
                {TIMER_PRESETS.map((sec) => (
                  <button key={sec} className={timerSeconds === sec ? 'tpreset sel' : 'tpreset'} onClick={() => setTimerSeconds(sec)}>
                    {sec}s
                  </button>
                ))}
                <div className="qmode-timer-custom">
                  <span>Custom:</span>
                  <input type="number" min={5} max={300} aria-label="Custom seconds per question" value={timerSeconds} onChange={(e) => setTimerSeconds(Number(e.target.value))} />
                  <span>sec</span>
                </div>
              </div>
              <p className="qmode-timer-warning">⚠️ Unanswered questions when timer expires count as wrong.</p>
            </div>
          )}
        </div>

        {/* Start bar - sits right under the settings (above the optional topic chips); says what you're about to start */}
        <div className="qm-start-bar">
          <button className="btn-glow qm-start-btn" onClick={handleStart}>
            <span className="qm-start-main">{mode === 'mock' ? 'Start Mock Exam →' : 'Start Quiz →'}</span>
            <span className="qm-start-sub">{startSummary}</span>
          </button>
        </div>

        <div className="qmode-section-label">Or Pick Specific Topics</div>
        <div className="qmode-chips">
          {topics.map((name) => (
            <button
              key={name}
              className={selectedTopics.has(name) ? 'topic-chip active' : 'topic-chip'}
              onClick={() => toggleTopicChip(name)}
            >
              {subjectMeta?.[name]?.emoji ? `${subjectMeta[name].emoji} ` : ''}{name}
            </button>
          ))}
        </div>

          </>
        )}
      </div>
    </div>
  );
}

export function ModeCard({ emoji, title, desc, selected, onClick, wide, disabled, index }) {
  return (
    <button
      className={`mode-card stagger-in${selected ? ' selected' : ''}${wide ? ' wide' : ''}`}
      onClick={onClick}
      disabled={disabled}
      style={{ '--stagger-i': index ?? 0, ...(disabled ? { opacity: 0.4, cursor: 'not-allowed' } : null) }}
    >
      <span className="mode-card-emoji">{emoji}</span>
      <span className="mode-card-body">
        <span className="mode-card-title">{title}</span>
        <span className="mode-card-desc">{desc}</span>
      </span>
    </button>
  );
}

export function ToggleRow({ title, desc, on, onToggle, disabled }) {
  return (
    <div
      className="qmode-toggle-row"
      onClick={disabled ? undefined : onToggle}
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={disabled ? undefined : (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); }
      }}
      style={disabled ? { cursor: 'not-allowed' } : { cursor: 'pointer' }}
    >
      <div>
        <div className="qmode-toggle-title">{title}</div>
        <div className="qmode-toggle-desc">{desc}</div>
      </div>
      <LiquidSwitch on={on} />
    </div>
  );
}
