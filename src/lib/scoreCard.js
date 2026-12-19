// Shareable score card: a clean dark 1080x1350 PNG drawn on a canvas (no extra
// dependencies, nothing uploaded - it is made on the student's own device) so
// results can be posted in a study-group chat.

const W = 1080;
const H = 1350;

const GRADE_COLOR = { A: '#30f28a', B: '#6fb4e8', C: '#ffcc2a', D: '#ffcc2a', F: '#ff6b6b' };

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Centred text with manual letter-spacing (ctx.letterSpacing isn't in every browser).
function spacedWidth(ctx, text, spacing) {
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  return widths.reduce((a, b) => a + b, 0) + spacing * (widths.length - 1);
}

function spacedText(ctx, text, cx, y, spacing) {
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (widths.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i] + spacing;
  });
  ctx.textAlign = 'center';
}

export async function drawScoreCard({ subject, topic, label, correct, total, answered, pct, letter, timeText, name, username }) {
  try {
    await Promise.all([
      document.fonts.load('800 80px Syne'),
      document.fonts.load('700 40px "Space Grotesk"'),
      document.fonts.load('600 40px Inter'),
    ]);
  } catch { /* fall back to system fonts */ }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const accent = GRADE_COLOR[letter] || '#6fb4e8';

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1220');
  bg.addColorStop(1, '#04060b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 560, 40, W / 2, 560, 620);
  glow.addColorStop(0, `${accent}33`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Wordmark (silver-blue, same as the app's logo)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const logo = ctx.createLinearGradient(0, 70, 0, 150);
  logo.addColorStop(0, '#f4f8ff');
  logo.addColorStop(0.55, '#a9c8f0');
  logo.addColorStop(1, '#6f93bd');
  ctx.fillStyle = logo;
  ctx.font = '800 92px Syne, "Space Grotesk", sans-serif';
  // Same soft blue glow and tight tracking as the app's top-bar wordmark.
  ctx.shadowColor = 'rgba(106,168,255,0.3)';
  ctx.shadowBlur = 40;
  const wordW = spacedWidth(ctx, 'Med101', -0.01 * 92);
  spacedText(ctx, 'Med101', W / 2, 150, -0.01 * 92);
  ctx.shadowBlur = 0;
  // Tagline like the top bar: uppercase, 0.06em tracking, the app's muted blue
  // (--text3), and sized so it spans exactly the width of the wordmark.
  ctx.fillStyle = '#8aaed0';
  const TAG = 'LEARN. PRACTICE. IMPROVE.';
  ctx.font = '600 100px Inter, "Space Grotesk", sans-serif';
  const tagSize = (100 * wordW) / spacedWidth(ctx, TAG, 0.06 * 100);
  ctx.font = `600 ${tagSize.toFixed(1)}px Inter, "Space Grotesk", sans-serif`;
  spacedText(ctx, TAG, W / 2, 150 + 12 + tagSize * 0.73, 0.06 * tagSize);

  // Subject + mode
  ctx.fillStyle = '#e8eef8';
  ctx.font = '700 50px "Space Grotesk", sans-serif';
  ctx.fillText(fitText(ctx, subject, W - 160), W / 2, 300);
  ctx.fillStyle = 'rgba(200,215,235,0.7)';
  ctx.font = '500 32px "Space Grotesk", sans-serif';
  ctx.fillText(fitText(ctx, [label, topic].filter(Boolean).join(' · '), W - 160), W / 2, 350);

  // Score ring
  const cx = W / 2;
  const cy = 640;
  const r = 215;
  ctx.lineWidth = 34;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  if (pct > 0) {
    ctx.strokeStyle = accent;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 28;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.min(pct, 100)) / 100);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 150px "Space Grotesk", sans-serif';
  ctx.fillText(`${pct}%`, cx, cy + 40);
  ctx.fillStyle = 'rgba(200,215,235,0.7)';
  ctx.font = '600 30px "Space Grotesk", sans-serif';
  ctx.fillText(`${correct} of ${total} correct`, cx, cy + 100);

  // Stat tiles
  const tiles = [
    { k: 'GRADE', v: letter, c: accent },
    { k: 'ANSWERED', v: `${answered}/${total}` },
    { k: 'TIME', v: timeText },
  ];
  const tw = 290;
  const gap = 25;
  const x0 = (W - (tw * 3 + gap * 2)) / 2;
  tiles.forEach((t, i) => {
    const x = x0 + i * (tw + gap);
    const y = 960;
    roundRect(ctx, x, y, tw, 170, 28);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = t.c || '#e8eef8';
    ctx.font = '800 62px "Space Grotesk", sans-serif';
    ctx.fillText(t.v, x + tw / 2, y + 94);
    ctx.fillStyle = 'rgba(200,215,235,0.55)';
    ctx.font = '600 24px "Space Grotesk", sans-serif';
    ctx.fillText(t.k, x + tw / 2, y + 140);
  });

  // Footer
  // Who to challenge: the @username when the student has one, else their name.
  const who = username ? `@${username}` : name;
  if (who) {
    ctx.fillStyle = username ? '#a9c8f0' : 'rgba(232,238,248,0.85)';
    ctx.font = '700 40px "Space Grotesk", sans-serif';
    ctx.fillText(fitText(ctx, who, W - 160), W / 2, 1214);
  }
  ctx.fillStyle = 'rgba(200,215,235,0.6)';
  ctx.font = '600 28px "Space Grotesk", sans-serif';
  ctx.fillText(username ? 'Add me on med101.space and challenge me!' : 'Think you can beat this? · med101.space', W / 2, 1272);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

// Caption sent with the picture. With a username it carries a link that opens
// Med101 on the Friends screen with that name already filled in, so anyone can
// add the student (and then challenge them) in one tap.
export function shareCaption({ pct, subject, username }) {
  const base = `I scored ${pct}% on ${subject} on Med101`;
  if (!username) return base;
  return `${base}. Think you can beat me? Add @${username} and challenge me: https://med101.space/?friend=${encodeURIComponent(username)}`;
}

// Opens the phone's share sheet with the picture when the browser can share
// files; otherwise downloads it. Returns 'shared' | 'downloaded' | 'cancelled'.
export async function shareScoreCard(data) {
  const blob = await drawScoreCard(data);
  if (!blob) throw new Error('Could not draw the score card');
  const file = new File([blob], 'med101-score.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: shareCaption(data) });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'med101-score.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
