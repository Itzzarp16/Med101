// Dark/light theme - persisted the same way sound-mute already is
// (a plain localStorage flag), toggling the `light-mode` class on
// <body> that tokens.css already defines every color variable for.
// Dark is the default. A saved light preference is respected, so
// visitors who deliberately chose light mode keep that choice.

const KEY = 'med101_theme';

export function getTheme() {
  return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
}

export function isLightMode() {
  return getTheme() === 'light';
}

function apply(theme) {
  document.body.classList.toggle('light-mode', theme === 'light');
  // Also on <html>: the canvas takes its colour from <html> (index.html
  // sets it dark for the loader), so without this a light-mode page shows
  // a black strip wherever the body doesn't fill the viewport.
  document.documentElement.classList.toggle('light-mode', theme === 'light');
  // The phone's status/address bar takes its colour from this tag, so keep it
  // in step with the theme instead of leaving a light strip above a dark app.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#e9edf3' : '#050505');
}

// The switch itself flips first (React commits it right away); the theme is
// applied on the very next frame so the knob never waits on a page-wide repaint.
// No cross-fade: the old full-page fade (View Transitions) froze the screen,
// switch included, until it finished, which felt like lag.
export function setTheme(theme) {
  localStorage.setItem(KEY, theme === 'light' ? 'light' : 'dark');
  requestAnimationFrame(() => apply(theme));
}

// Call once on app boot so a saved preference sticks across reloads
// (nothing in index.html applies it up front, so without this the
// page would flash dark before React mounts - acceptable tradeoff to
// avoid a blocking inline script for a Hobby-scale student app).
export function initTheme() {
  apply(getTheme());
}
