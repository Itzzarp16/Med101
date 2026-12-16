import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/motion.css'
import './styles/review.css'
// Form + mode-picker styles (.auth-input/.auth-tab/.auth-label, .qmode-*) are used by
// many screens besides sign-in and the quiz-mode picker, which load lazily; keep
// them always available so Challenge, Search, Friends, Settings etc. never lose them.
import './components/AuthScreen.css'
import './components/QuizModeScreen.css'
import App from './App.jsx'
import { AuthProvider } from './lib/AuthContext'
import { initTheme } from './lib/theme'
import { startLockupFit } from './lib/lockup'
import { initViewTransitions } from './lib/viewTransition'
import { startVersionWatcher } from './lib/versionCheck'
import OfflineGuard from './components/OfflineGuard.jsx'
import MaintenanceGate from './components/MaintenanceGate.jsx'
import LegalShell from './components/LegalShell'
import ErrorBoundary from './components/ErrorBoundary'
import { IS_ADMIN_HOST } from './lib/adminHost'
import { IS_AUTH_HOST } from './lib/authHandoff'

// The root HTML file is shared by the main site and the MedPDF subdomain.
// Select the correct application by hostname before rendering either app.
if (window.location.hostname === 'medpdf.med101.space') {
  import('./medpdf/main.jsx')
} else {
// App.jsx is what ~99% of visitors land on ("/"), so it stays a
// normal static import - no reason to add a network round trip to
// the common case. Everything below is a route only a handful of
// people ever hit (admin, or a handful of static legal pages), so
// each is its own lazy chunk instead of being bundled into the one
// entry file every single visitor downloads and parses - AdminPortal
// alone statically pulls in all six Admin* screens, which is most of
// what was making the main bundle so large.
const AdminPortal = lazy(() => import('./components/AdminPortal.jsx'))
const PrivacyPolicy = lazy(() => import('./components/PrivacyPolicy.jsx'))
const TermsAndConditions = lazy(() => import('./components/TermsAndConditions.jsx'))
const AboutUs = lazy(() => import('./components/AboutUs.jsx'))
const ContactUs = lazy(() => import('./components/ContactUs.jsx'))
const ResetPassword = lazy(() => import('./components/ResetPassword.jsx'))
const AuthHostApp = lazy(() => import('./components/AuthHostApp.jsx'))

// App.jsx's own navigation (screen state + pushState) never changes
// the URL path - the whole student SPA lives at "/". So a real path
// check here is all it takes to give /admin (and other static routes)
// their own dedicated page, without touching that existing navigation
// system at all.
const path = window.location.pathname.replace(/\/+$/, '');
const isAdminRoute = IS_ADMIN_HOST || (!IS_AUTH_HOST && path === '/admin');
const isPrivacyRoute = !IS_ADMIN_HOST && path === '/privacy-policy';
const isTermsRoute = !IS_ADMIN_HOST && path === '/terms';
const isAboutRoute = !IS_ADMIN_HOST && path === '/about-us';
const isContactRoute = !IS_ADMIN_HOST && path === '/contact';
const isResetPasswordRoute = path === '/reset-password';

initTheme()
startLockupFit()
initViewTransitions();
startVersionWatcher();

// Register the service worker so the browser will actually offer
// "Add to Home Screen" / install (Chrome requires one to be present,
// even though it doesn't cache anything - see public/sw.js).
//
// It also doubles as our "new version deployed" signal: every time the
// browser fetches a changed sw.js, the new worker skips waiting and
// takes control (see public/sw.js), firing 'controllerchange' below -
// at which point we reload so the user gets the new build automatically
// instead of needing a manual hard refresh. We also poll for updates
// periodically so a tab left open for a while still picks up a new
// deploy, not just ones caught on next navigation.
if ('serviceWorker' in navigator && !IS_AUTH_HOST) {
  // If there's already a controller, this page was previously served by
  // an older service worker - a controllerchange from here on means a
  // newer one just took over, i.e. a real update. On a brand-new
  // visitor's first-ever load there's no controller yet, so we skip the
  // reload then (that initial claim isn't an "update").
  const hadController = !!navigator.serviceWorker.controller;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((registration) => {
      setInterval(() => registration.update(), 60 * 1000);
    }).catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <OfflineGuard />
      {isPrivacyRoute || isTermsRoute || isAboutRoute || isContactRoute ? (
        // Public pages: readable by anyone, but wrapped in the app's top bar
        // (menu, online count, profile) when someone is signed in.
        <AuthProvider>
          <LegalShell>
            <Suspense fallback={<div className="std-loading">Loading…</div>}>
              {isPrivacyRoute ? <PrivacyPolicy />
                : isTermsRoute ? <TermsAndConditions />
                : isAboutRoute ? <AboutUs />
                : <ContactUs />}
            </Suspense>
          </LegalShell>
        </AuthProvider>
      ) : isResetPasswordRoute ? (
        <Suspense fallback={<div className="std-loading">Loading…</div>}><ResetPassword /></Suspense>
      ) : (
        <AuthProvider>
          {isAdminRoute ? (
            <Suspense fallback={<div className="std-loading">Loading…</div>}><AdminPortal /></Suspense>
          ) : IS_AUTH_HOST ? (
            <Suspense fallback={<div className="std-loading">Loading…</div>}><AuthHostApp /></Suspense>
          ) : <MaintenanceGate><App /></MaintenanceGate>}
        </AuthProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
)

}
