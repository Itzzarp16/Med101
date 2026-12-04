#!/usr/bin/env node
// Keeps public/data/question-dates.json current automatically. For every main subject it hashes
// the question content (text, options, correct answer, image) across the semester JSON files.
// If the hash differs from the stored one in public/data/question-hashes.json, the subject's
// "Questions added" date is set to now. Subjects seen for the first time are only recorded
// (no date change). Run by .github/workflows/question-dates.yml on every push that touches
// public/data/y*.json. Use `--seed` to record hashes without touching any date.
import fs from 'node:fs';
import crypto from 'node:crypto';

const FILES = ['y1s1', 'y1s2', 'y2s1', 'y2s2', 'y3s1', 'y3s2'];
const DATES = 'public/data/question-dates.json';
const HASHES = 'public/data/question-hashes.json';
const seed = process.argv.includes('--seed');

const read = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };
const dates = read(DATES, {});
const old = read(HASHES, {});

const bySubject = {};
for (const f of FILES) {
  const d = read(`public/data/${f}.json`, null);
  if (!d) continue;
  const group = d.subjectGroup || {};
  for (const q of d.questions || []) {
    const main = group[q.s] || q.s;
    (bySubject[main] ||= []).push(JSON.stringify([q.s, q.q, q.o, q.c, q.img || null]));
  }
}

const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const next = {};
const changed = [];
for (const [subject, rows] of Object.entries(bySubject)) {
  const h = crypto.createHash('sha1').update(rows.sort().join('\n')).digest('hex');
  next[subject] = h;
  if (!seed && old[subject] && old[subject] !== h) { dates[subject] = now; changed.push(subject); }
  if (!dates[subject]) dates[subject] = now; // brand-new subject with no date yet
}

fs.writeFileSync(HASHES, JSON.stringify(next, null, 2) + '\n');
fs.writeFileSync(DATES, JSON.stringify(dates, null, 2) + '\n');
console.log(changed.length ? `Dates bumped: ${changed.join(', ')}` : 'No question changes.');
