import { useEffect, useMemo, useState } from 'react';
import ScreenHeader from './ScreenHeader';
import PdfPages from './PdfPages';
import './AnswerKey.css';

const SEMESTER_LABELS = {
  y1s1: 'Semester 1',
  y1s2: 'Semester 2',
  y2s1: 'Semester 3',
  y2s2: 'Semester 4',
  y3s1: 'Semester 5',
  y3s2: 'Semester 6',
};

// Muted accent set (RGB triples) so each subject card gets its own tint
// from the same navy/slate/rose family the rest of the app uses.
const ACCENTS = ['var(--cyan-rgb)', 'var(--violet-rgb)', 'var(--pink-rgb)', '70, 140, 130'];

// "11 Oct 2026" in the reader's own timezone; empty when the entry has no date yet.
function formatUpdated(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Keys updated within the last 7 days get a NEW badge.
function isNew(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) && Date.now() - t < 7 * 24 * 60 * 60 * 1000;
}

function DocumentMark() {
  return (
    <svg viewBox="0 0 28 32" aria-hidden="true" className="ak-doc-svg">
      <path d="M5 1.5h11l7 7V28a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 5 28V4a2.5 2.5 0 0 1 2.5-2.5Z" />
      <path d="M16 2v7h7M9 16h10M9 20h10M9 24h7" />
    </svg>
  );
}

export default function AnswerKeyScreen({ activeSemesterId, onBack }) {
  const semesterLabel = SEMESTER_LABELS[activeSemesterId] || 'Your Semester';
  const [pdfs, setPdfs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [viewingPdf, setViewingPdf] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/answer-keys/manifest.json', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Could not load answer keys.');
        return response.json();
      })
      .then((data) => {
        if (!alive) return;
        setPdfs(Array.isArray(data.pdfs) ? data.pdfs : []);
        setLoadError(false);
      })
      .catch(() => { if (alive) setLoadError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  // Arrived from an answer-key notification: open that subject's PDF straight away.
  useEffect(() => {
    if (!pdfs.length || !activeSemesterId) return;
    let key = null;
    try { key = sessionStorage.getItem('med101_open_key'); sessionStorage.removeItem('med101_open_key'); } catch { /* private mode */ }
    const match = key && pdfs.find((p) => p.semesterId === activeSemesterId && p.subject === key);
    if (match) setViewingPdf(match);
  }, [pdfs, activeSemesterId]);

  const semesterPdfs = useMemo(
    () => pdfs.filter((pdf) => pdf.semesterId === activeSemesterId),
    [pdfs, activeSemesterId],
  );
  const filteredPdfs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return semesterPdfs;
    return semesterPdfs.filter((pdf) => pdf.subject.toLowerCase().includes(query));
  }, [semesterPdfs, searchQuery]);

  if (viewingPdf) {
    return (
      <div className="std-screen wf-screen ak-pdf-screen ak-pdf-viewer-screen">
        <ScreenHeader onBack={() => setViewingPdf(null)} title={viewingPdf.subject}>
          {semesterLabel} · Answer Key{formatUpdated(viewingPdf.updatedAt) ? ` · Updated ${formatUpdated(viewingPdf.updatedAt)}` : ''}
        </ScreenHeader>
        <div className="ak-viewer-toolbar">
          <span className="ak-viewer-label"><span className="ak-viewer-dot" /> PDF DOCUMENT</span>
          <a className="ak-btn ak-btn-primary" href={viewingPdf.path} download={viewingPdf.filename}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" /></svg> Download
          </a>
        </div>
        <div className="ak-viewer-frame-wrap">
          <PdfPages key={viewingPdf.path} url={viewingPdf.path} />
        </div>
      </div>
    );
  }

  const hasDocs = !loading && !loadError && semesterPdfs.length > 0;

  return (
    <div className="std-screen wf-screen ak-pdf-screen">
      <ScreenHeader onBack={onBack} title="Answer Key">
        {semesterLabel}{hasDocs ? ` · ${semesterPdfs.length} ${semesterPdfs.length === 1 ? 'subject' : 'subjects'}` : ''}
      </ScreenHeader>


      {hasDocs && (
        <div className="ak-toolbar">
          <label className="ak-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search subjects…"
              aria-label="Search answer keys"
            />
            {searchQuery && <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search">×</button>}
          </label>
          <span className="ak-count" aria-live="polite">{filteredPdfs.length}<em>/</em>{semesterPdfs.length}</span>
        </div>
      )}

      {loading ? (
        <div className="ak-grid" aria-label="Loading answer keys">
          {[1, 2, 3].map((item) => <div className="ak-skeleton" key={item}><span /><div><i /><i /></div></div>)}
        </div>
      ) : loadError ? (
        <div className="ak-state-card">
          <div className="ak-state-icon">!</div>
          <h3>Couldn’t load the library</h3>
          <p>Check your connection and try opening this page again.</p>
        </div>
      ) : semesterPdfs.length === 0 ? (
        <div className="ak-state-card">
          <div className="ak-state-icon"><DocumentMark /></div>
          <h3>Your library is getting ready</h3>
          <p>Answer keys for {semesterLabel} will appear here as soon as they’re uploaded.</p>
        </div>
      ) : filteredPdfs.length === 0 ? (
        <div className="ak-state-card ak-state-compact">
          <div className="ak-state-icon">⌕</div>
          <h3>No matching subjects</h3>
          <p>Try another search term.</p>
          <button className="ak-text-action" type="button" onClick={() => setSearchQuery('')}>Clear search</button>
        </div>
      ) : (
        <section className="ak-grid" aria-label={semesterLabel + ' answer-key PDFs'}>
          {filteredPdfs.map((pdf, index) => (
            <article
              className="ak-card"
              key={pdf.semesterId + '-' + pdf.filename}
              style={{ '--ak-index': Math.min(index, 8), '--ak-rgb': ACCENTS[index % ACCENTS.length] }}
            >
              <button className="ak-row" type="button" onClick={() => setViewingPdf(pdf)} aria-label={`Open ${pdf.subject} answer key`}>
                <span className="ak-tile"><DocumentMark /></span>
                <span className="ak-card-info">
                  <span className="ak-card-title">{pdf.subject}</span>
                  <span className="ak-card-meta"><span className="ak-chip">PDF</span>{isNew(pdf.updatedAt) && <span className="ak-chip ak-chip-new">NEW</span>} {semesterLabel + (formatUpdated(pdf.updatedAt) ? ` · Updated ${formatUpdated(pdf.updatedAt)}` : '')}</span>
                </span>
                <span className="ak-chev" aria-hidden="true">›</span>
              </button>
              <a className="ak-dl" href={pdf.path} download={pdf.filename} aria-label={`Download ${pdf.subject} answer key`}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" /></svg>
              </a>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
