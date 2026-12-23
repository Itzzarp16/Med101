import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import App from '../App';
import MaintenanceGate from './MaintenanceGate';
import LegalShell from './LegalShell';

// Switches between the student app and the public pages without reloading the site.
// Once opened, the app stays mounted (just hidden) so it keeps its screen and data.
const PAGES = {
  '/about-us': lazy(() => import('./AboutUs')),
  '/contact': lazy(() => import('./ContactUs')),
  '/privacy-policy': lazy(() => import('./PrivacyPolicy')),
  '/terms': lazy(() => import('./TermsAndConditions')),
};
const clean = (path) => path.replace(/\/+$/, '') || '/';

export default function SiteRouter() {
  const [path, setPath] = useState(() => clean(window.location.pathname));
  const Page = PAGES[path];
  const appOpened = useRef(!Page);
  const appScroll = useRef(0);

  useEffect(() => {
    function go(url) {
      const next = clean(url.pathname);
      const current = clean(window.location.pathname);
      if (!PAGES[current]) appScroll.current = window.scrollY;
      if (PAGES[next]) {
        // Copy the app's history state so Back returns to the same screen.
        if (next !== current) window.history.pushState(window.history.state, '', next);
      } else if (appOpened.current) {
        const screen = url.searchParams.get('open') || 'dashboard';
        window.history.pushState(window.history.state, '', '/');
        window.dispatchEvent(new CustomEvent('med101:open', { detail: screen }));
      } else {
        // First visit to the app: it reads ?open= itself once it mounts.
        window.history.pushState(null, '', url.pathname + url.search);
        appOpened.current = true;
      }
      setPath(next);
      if (PAGES[next]) window.scrollTo(0, 0);
    }

    function onClick(e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || a.hasAttribute('download')) return;
      const href = a.getAttribute('href');
      const onPage = !!PAGES[clean(window.location.pathname)];
      // "On this page" links: scroll without adding a history entry.
      if (onPage && href.startsWith('#')) {
        e.preventDefault();
        document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      const url = new URL(a.href);
      if (url.origin !== window.location.origin) return;
      if (PAGES[clean(url.pathname)] || (onPage && clean(url.pathname) === '/')) {
        e.preventDefault();
        go(url);
      }
    }
    const onNavigate = (e) => go(new URL(e.detail, window.location.origin));
    const onPop = () => setPath(clean(window.location.pathname));

    document.addEventListener('click', onClick);
    window.addEventListener('med101:navigate', onNavigate);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('med101:navigate', onNavigate);
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  if (!Page) appOpened.current = true;
  useLayoutEffect(() => {
    if (!Page) window.scrollTo(0, appScroll.current);
  }, [Page]);

  return (
    <>
      {appOpened.current && (
        <div style={{ display: Page ? 'none' : 'contents' }}>
          <MaintenanceGate><App /></MaintenanceGate>
        </div>
      )}
      {Page && (
        <LegalShell>
          <Suspense fallback={<div className="std-loading">Loading…</div>}><Page /></Suspense>
        </LegalShell>
      )}
    </>
  );
}
