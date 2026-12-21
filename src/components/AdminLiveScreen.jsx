import { useEffect, useMemo, useState } from 'react';
import { subscribeToLiveDetail } from '../lib/presenceLazy';
import { subjectSlug } from '../lib/featureTracking';
import './AdminTheme.css';

// Admin portal tab: who is online right now and what they are practicing.
// Reads the Realtime Database presence + "studying" data (admin-only names).
// Entries older than 90s are ignored, re-checked every 20s so an idle phone
// drops off the list on its own.
const STALE_MS = 90 * 1000;

export default function AdminLiveScreen({ semesterMainSubjects = {} }) {
  const [raw, setRaw] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => subscribeToLiveDetail(setRaw), []);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 20000);
    return () => clearInterval(id);
  }, []);

  const slugName = useMemo(() => {
    const m = {};
    Object.values(semesterMainSubjects || {}).forEach((names) => (names || []).forEach((n) => { m[subjectSlug(n)] = n; }));
    return m;
  }, [semesterMainSubjects]);

  const view = useMemo(() => {
    if (!raw) return null;
    const now = Date.now();
    const fresh = (e) => e?.ts && now - e.ts < STALE_MS;
    const practicing = {}; // uid -> subject slug
    Object.entries(raw.studying || {}).forEach(([slug, users]) => {
      Object.entries(users || {}).forEach(([uid, e]) => { if (fresh(e)) practicing[uid] = slug; });
    });
    const people = new Map();
    Object.entries(raw.names || {}).forEach(([uid, e]) => { if (fresh(e)) people.set(uid, { uid, name: e.name || 'Student' }); });
    Object.keys(practicing).forEach((uid) => { if (!people.has(uid)) people.set(uid, { uid, name: 'Student' }); });
    const list = [...people.values()]
      .map((p) => ({ ...p, slug: practicing[p.uid] || null }))
      .sort((a, b) => (b.slug ? 1 : 0) - (a.slug ? 1 : 0) || a.name.localeCompare(b.name));
    const bySubject = {};
    Object.values(practicing).forEach((slug) => { bySubject[slug] = (bySubject[slug] || 0) + 1; });
    const subjects = Object.entries(bySubject).sort((a, b) => b[1] - a[1]);
    return { list, subjects, online: list.length, practicing: Object.keys(practicing).length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, tick]);

  const nameOf = (slug) => slugName[slug] || slug.replace(/-/g, ' ');
  const maxCount = view?.subjects?.[0]?.[1] || 1;

  return (
    <div>
      <h1 className="std-title">🟢 Live Now</h1>
      <p style={{ color: 'var(--text3)', fontSize: 13.5, marginTop: 4 }}>
        Who is online right now and which subject they are practicing. Updates live; a student drops off about 90 seconds after closing the app or switching away.
      </p>

      {view == null ? (
        <div className="glass std-card" style={{ textAlign: 'center', color: 'var(--text3)', marginTop: 14 }}>Loading…</div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 14 }}>
            <div className="glass std-card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 34, fontWeight: 800 }}>{view.online}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text3)' }}>online now</div>
            </div>
            <div className="glass std-card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 34, fontWeight: 800, color: 'var(--green, #30f28a)' }}>{view.practicing}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text3)' }}>practicing in a quiz</div>
            </div>
          </div>

          <h2 style={{ fontSize: 15, margin: '18px 0 8px' }}>By subject</h2>
          {view.subjects.length === 0 ? (
            <div className="glass std-card" style={{ color: 'var(--text3)', textAlign: 'center' }}>Nobody is in a quiz right now.</div>
          ) : (
            <div className="glass std-card">
              {view.subjects.map(([slug, n]) => (
                <div key={slug} style={{ margin: '8px 0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5 }}>
                    <span>{nameOf(slug)}</span>
                    <strong>{n}</strong>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.08)', marginTop: 4 }}>
                    <div style={{ height: '100%', width: `${(n / maxCount) * 100}%`, borderRadius: 3, background: 'var(--green, #30f28a)' }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <h2 style={{ fontSize: 15, margin: '18px 0 8px' }}>Online students ({view.online})</h2>
          {view.list.length === 0 ? (
            <div className="glass std-card" style={{ color: 'var(--text3)', textAlign: 'center' }}>Nobody is online right now.</div>
          ) : (
            view.list.map((p) => (
              <div key={p.uid} className="glass std-card" style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <strong>{p.name}</strong>
                <span style={{ fontSize: 13, color: p.slug ? 'var(--green, #30f28a)' : 'var(--text3)' }}>
                  {p.slug ? `Practicing · ${nameOf(p.slug)}` : 'Browsing'}
                </span>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}
