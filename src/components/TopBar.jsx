import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../lib/AuthContext';
import { playTapSound } from '../lib/sounds';
import { subscribeToOnlineCount, subscribeToOnlineNames } from '../lib/presenceLazy';
import { subscribeToMyInvites } from '../lib/invites';
import { subscribeToFriendRequests } from '../lib/friends';
import usePremiumPaused from '../lib/usePremiumPaused';
import SignOutConfirmModal from './SignOutConfirmModal';

// Everything except the Med101 logo/signature and the user's own name
// now lives behind a hamburger menu - matches the drawer content the
// user sketched out: existing features first, admin-only ones in their
// own section. Items not yet built (change user ID/password/name, a
// dedicated profile screen, wrong/flagged questions) are left out until
// they actually exist.
export default function TopBar({ onHome, onLeaderboard, onSettings, onFriends, onNotifications, onProfile, onWeakTopics, onWrongFlagged, onImportantMarked, onHistory, onSearch, onAnswerKey, onPremium, onAdminNotice, onAdminExams, onAdminReports, onAdminBroadcast, onAdminBackup, onAdminSecurity, onAdminCalendar, onAdminUploadQuestions, onAdminUserDetail, onAdminAnalytics, onAdminInsights, onAdminPayments, onAdminSubscribers, onViewUser, screen }) {
  const { user, profile, isAdmin, logOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  // Closing plays an exit animation (see .menu-overlay.is-closing in
  // tokens.css) before the menu is actually unmounted.
  const [menuClosing, setMenuClosing] = useState(false);
  const closeTimer = useRef(null);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  function closeMenu() {
    if (menuClosing) return;
    setMenuClosing(true);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setMenuOpen(false);
      setMenuClosing(false);
    }, 300);
  }
  // Waiting challenge invites + incoming friend requests -> red dot on the
  // hamburger + a count on the Friends & Challenges row, so nothing is missed.
  const [challengeCount, setChallengeCount] = useState(0);
  const [requestCount, setRequestCount] = useState(0);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const inviteCount = challengeCount + requestCount;
  const inviteUid = user?.uid;
  useEffect(() => {
    if (!inviteUid) return undefined;
    return subscribeToMyInvites(inviteUid, (list) => setChallengeCount(list.length));
  }, [inviteUid]);
  useEffect(() => {
    if (!inviteUid) return undefined;
    return subscribeToFriendRequests(inviteUid, (list) => setRequestCount(list.length));
  }, [inviteUid]);
  useEffect(() => {
    if (!inviteUid) return undefined;
    const q = query(collection(db, 'users', inviteUid, 'notifications'), where('read', '==', false));
    return onSnapshot(q, (snap) => setUnreadNotificationCount(snap.size), () => setUnreadNotificationCount(0));
  }, [inviteUid]);
  // Admin's "Free for everyone" pause hides Med101 Maxx from the menu
  // entirely; turning it off brings the entry back.
  const premiumPaused = usePremiumPaused();
  const [onlineCount, setOnlineCount] = useState(null);
  const [onlineApprox, setOnlineApprox] = useState(false);
  const [onlineNames, setOnlineNames] = useState(null);
  const [showOnlineList, setShowOnlineList] = useState(false);

  // Everyone signed in gets the count.
  useEffect(() => {
    const unsub = subscribeToOnlineCount((n, approx) => { setOnlineCount(n); setOnlineApprox(!!approx); });
    return unsub;
  }, []);

  // Only admin subscribes to the actual names - regular students would
  // just get a permission error from the database rules if this ran.
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = subscribeToOnlineNames(setOnlineNames);
    return unsub;
  }, [isAdmin]);

  function go(fn) {
    playTapSound();
    closeMenu();
    fn?.();
  }

  return (
    <>
    <div className="topbar">
      <div className="topbar-left">
        <button className="topbar-icon-btn home" title="Menu" aria-label="Open menu" onClick={() => { playTapSound(); setMenuClosing(false); setMenuOpen(true); }}>
          {(inviteCount > 0 || unreadNotificationCount > 0) && <span className="notif-dot" aria-label={`${unreadNotificationCount} unread notifications`} />}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="4" y1="7" x2="20" y2="7" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="17" x2="20" y2="17" />
          </svg>
        </button>

        <button
          className="topbar-logo-stack topbar-logo-stack-btn"
          title="Go to Home"
          aria-label="Go to Home"
          onClick={() => { playTapSound(); onHome?.(); }}
        >
          <span className="topbar-logo">Med101</span>
          <span className="topbar-tagline">Learn. Practice. Improve.</span>
        </button>
      </div>

      <div className="topbar-right">
        {onlineCount != null && (
          isAdmin ? (
            <button
              className="topbar-online topbar-online-btn"
              title="Tap to see who's online"
              aria-label={`${onlineApprox ? 'about ' : ''}${onlineCount} students online - tap to see who`}
              onClick={() => { playTapSound(); setShowOnlineList((v) => !v); }}
            >
              <span className="topbar-online-dot" /> {onlineApprox ? '~' : ''}{onlineCount} online
            </button>
          ) : (
            <span className="topbar-online" title="Students currently connected right now">
              <span className="topbar-online-dot" /> {onlineApprox ? '~' : ''}{onlineCount} online
            </span>
          )
        )}
        <button className="topbar-user" title="View your profile" onClick={() => { playTapSound(); onProfile?.(); }}>
          {profile?.photoURL && (
            <span
              style={{
                display: 'inline-block', width: 22, height: 22, borderRadius: '50%',
                background: `center/cover url(${profile.photoURL})`, marginRight: 6, verticalAlign: 'middle',
              }}
            />
          )}
          {user?.displayName || user?.email}
        </button>
      </div>

      {showOnlineList && isAdmin && createPortal(
        <div className="menu-overlay" onClick={() => setShowOnlineList(false)}>
          <div className="online-list-popover" onClick={(e) => e.stopPropagation()}>
            <div className="online-list-header">
              <span>🟢 Online Now ({onlineNames?.length ?? 0})</span>
              <button className="menu-close" onClick={() => setShowOnlineList(false)} aria-label="Close online users list">✕</button>
            </div>
            {(onlineNames || []).length === 0 ? (
              <div className="online-list-empty">No one online right now.</div>
            ) : (
              <div className="online-list-items">
                {(onlineNames || []).map((p) => (
                  <button
                    key={p.uid}
                    className="online-list-item online-list-item-btn"
                    onClick={() => { playTapSound(); setShowOnlineList(false); onViewUser?.(p.uid); }}
                  >
                    {p.name}{p.uid === user?.uid ? ' (You)' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      {menuOpen && createPortal(
        <div className={`menu-overlay${menuClosing ? ' is-closing' : ''}`} onClick={closeMenu}>
          <div className="menu-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="menu-drawer-header">
              <span className="topbar-logo">Med101</span>
              <button className="menu-close" onClick={closeMenu} aria-label="Close menu">✕</button>
            </div>

            <button className="menu-user menu-user-btn" onClick={() => go(onProfile)} title="Your profile">
              🙍 {user?.displayName || user?.email}
            </button>

            <button className="menu-item" onClick={() => go(onHome)}>🏠 Home</button>

            <div className="menu-section-label">Study</div>
            <button className="menu-item" onClick={() => go(onSearch)}>🔍 Search Questions</button>
            <button className="menu-item" onClick={() => go(onAnswerKey)}>🔑 Answerkey</button>
            <button className="menu-item" onClick={() => go(onWeakTopics)}>🎯 Your Weak Topics</button>
            <button className="menu-item" onClick={() => go(onWrongFlagged)}>📌 Review Mistakes</button>
            <button className="menu-item" onClick={() => go(onImportantMarked)}>⭐ Important Marked</button>
            <button className="menu-item" onClick={() => go(onHistory)}>🕘 History</button>

            <div className="menu-section-label">Notifications</div>
            <button className="menu-item" onClick={() => go(onNotifications)}>🔔 Notification Center{unreadNotificationCount > 0 && <span className="notif-count">{unreadNotificationCount}</span>}</button>

            <div className="menu-section-label">Compete</div>
            <button className="menu-item" onClick={() => go(onLeaderboard)}>🏆 Leaderboard</button>
            <button className="menu-item" onClick={() => go(onFriends)}>👥 Friends &amp; Challenges{inviteCount > 0 && <span className="notif-count">{inviteCount}</span>}</button>

            <div className="menu-section-label">Account</div>
            {!premiumPaused && (
              <button className="menu-item" onClick={() => go(onPremium)}>⭐ Get Med101 Maxx</button>
            )}
            <a
              className="menu-item"
              href="https://chat.whatsapp.com/Kn2NDwg7Wij5VQbs35hYMx?s=cl&p=a&mlu=4&ilr=4"
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none' }}
              onClick={() => { playTapSound(); closeMenu(); }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" style={{ verticalAlign: '-3px', marginRight: 6 }}>
                <circle cx="12" cy="12" r="12" fill="#25D366" />
                <path
                  fill="#fff"
                  transform="translate(2.5, 2.5) scale(0.79)"
                  d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.148-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"
                />
              </svg>
              WhatsApp Group
            </a>
            <button className="menu-item" onClick={() => go(onSettings)}>⚙️ Settings</button>

            {isAdmin && (
              <>
                <div className="menu-section-label">For Admin Only</div>
                <button className="menu-item admin" onClick={() => go(onAdminPayments)}>💳 Payments</button>
                <button className="menu-item admin" onClick={() => go(onAdminSubscribers)}>✅ Subscribers</button>
                <button className="menu-item admin" onClick={() => go(onAdminBackup)}>💾 Backups</button>
                <button className="menu-item admin" onClick={() => go(onAdminNotice)}>📢 Home Notice</button>
                <button className="menu-item admin" onClick={() => go(onAdminBroadcast)}>🔔 Send Notification</button>
                <button className="menu-item admin" onClick={() => go(onAdminCalendar)}>⚙️ Academic Calendar</button>
                <button className="menu-item admin" onClick={() => go(onAdminExams)}>📅 Exam Schedule</button>
                <button className="menu-item admin" onClick={() => go(onAdminUploadQuestions)}>📤 Upload Questions</button>
                <button className="menu-item admin" onClick={() => go(onAdminReports)}>🚩 Question Reports</button>
                <button className="menu-item admin" onClick={() => go(onAdminUserDetail)}>🔍 View User Detail</button>
                <button className="menu-item admin" onClick={() => go(onAdminAnalytics)}>📊 Usage Analytics</button>
                <button className="menu-item admin" onClick={() => go(onAdminInsights)}>🧭 Feature Insights</button>
                <button className="menu-item admin" onClick={() => go(onAdminSecurity)}>🔐 Two-step login</button>
              </>
            )}

            <button className="menu-item signout" onClick={() => go(() => setConfirmSignOut(true))}>⏏ Sign Out</button>
          </div>
        </div>,
        document.body,
      )}
    </div>

    {confirmSignOut && (
      <SignOutConfirmModal
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => { setConfirmSignOut(false); logOut(); }}
      />
    )}
    </>
  );
}
