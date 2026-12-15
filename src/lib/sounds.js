// Ported from the old site: short synthesized sounds via Web Audio,
// no audio files needed, works fully offline. Respects a mute flag
// stored the same way (so the old "volume toggle" concept carries over).

let audioCtx = null;

function isMuted() {
  return localStorage.getItem('med101_soundMuted') === '1';
}
export { isMuted };

// Trial mode (visitors without an account): every normal sound still plays (taps, right and
// wrong answers) but NOT the result sound at the end (the clip picked by score, e.g. above
// 90% or below 50%). App turns this on while nobody is signed in. Separate from the
// student's own mute setting, which it never touches.
let trialSilence = false;
export function setTrialSilence(on) { trialSilence = !!on; }

export function setMuted(muted) {
  localStorage.setItem('med101_soundMuted', muted ? '1' : '0');
}

function getCtx() {
  if (isMuted()) return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

export function playTapSound() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(900, now);
  osc.frequency.exponentialRampToValueAtTime(500, now + 0.05);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.08);
}

export function playCorrectSound() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [660, 880].forEach((freq, i) => {
    const t = now + i * 0.09;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.22, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  });
}

export function playWrongSound() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(220, now);
  osc.frequency.exponentialRampToValueAtTime(110, now + 0.2);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.26);
}

// Appreciation sound - plays once on the quiz results screen, picked by
// final score %. Real audio clips live in /public/sounds/ (drop a file
// in with the matching name and it just works, no code changes needed).
// Falls back silently (no sound) if a clip for a tier hasn't been
// uploaded yet, so this is safe to ship ahead of having all 4 files.
const APPRECIATION_CLIPS = [
  { min: 90, file: 'waah-clap.mp3' },   // >90%  - "Waah" + clap
  { min: 70, file: 'clap.mp3' },        // 70–90% - clap only
  { min: 50, file: 'do-better.mp3' },   // 50–70% - "Do better"
  { min: 0, file: 'faah.mp3' },         // <=50% - "Faah"
];

function clipForPct(pct) {
  return APPRECIATION_CLIPS.find((tier) => pct >= tier.min) || APPRECIATION_CLIPS[APPRECIATION_CLIPS.length - 1];
}

// Synthesized applause for top scores (no audio file needed): lots of tiny band-passed
// noise bursts (individual claps) whose density swells and then fades, over a faint
// crowd-noise bed. For results above 90% it is randomly chosen instead of the "Waah" clip.
function playApplause(startDelay = 0.35, duration = 4) {
  const ctx = getCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime + startDelay;
  const rate = ctx.sampleRate;
  const buf = ctx.createBuffer(1, Math.floor(rate * 0.06), rate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, t0);
  master.gain.exponentialRampToValueAtTime(0.9, t0 + 0.4);
  master.gain.setValueAtTime(0.9, t0 + duration - 1.2);
  master.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  master.connect(ctx.destination);

  // Crowd bed
  const bed = ctx.createBufferSource();
  const bedBuf = ctx.createBuffer(1, Math.floor(rate * duration), rate);
  const bd = bedBuf.getChannelData(0);
  for (let i = 0; i < bd.length; i++) bd[i] = Math.random() * 2 - 1;
  bed.buffer = bedBuf;
  const bedFilter = ctx.createBiquadFilter();
  bedFilter.type = 'bandpass';
  bedFilter.frequency.value = 1400;
  bedFilter.Q.value = 0.7;
  const bedGain = ctx.createGain();
  bedGain.gain.value = 0.05;
  bed.connect(bedFilter); bedFilter.connect(bedGain); bedGain.connect(master);
  bed.start(t0);

  // Individual claps: dense in the middle, thinner at the edges
  const claps = 110;
  for (let i = 0; i < claps; i++) {
    const x = Math.random();
    const at = t0 + x * (duration - 0.3);
    const density = Math.sin(Math.PI * x);
    if (Math.random() > 0.35 + 0.65 * density) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1200 + Math.random() * 2400;
    f.Q.value = 0.9 + Math.random() * 1.2;
    const g = ctx.createGain();
    g.gain.value = 0.18 + Math.random() * 0.32;
    src.connect(f); f.connect(g); g.connect(master);
    src.start(at);
  }
}

export function playAppreciationSound(pct) {
  if (trialSilence || isMuted()) return;
  const tier = clipForPct(pct);
  // Top scores (90%+): randomly either the "Waah + clap" clip or a round of applause on its own.
  if (tier.min >= 90 && Math.random() < 0.5) {
    playApplause(0, 4.5);
    return;
  }
  const audio = new Audio(`/sounds/${tier.file}`);
  audio.volume = 0.85;
  // If the clip for this tier hasn't been uploaded yet, fail quietly
  // instead of throwing a console error the student would never see
  // the point of.
  audio.play().catch(() => {});
}
