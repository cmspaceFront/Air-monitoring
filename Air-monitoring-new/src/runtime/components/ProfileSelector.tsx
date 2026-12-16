/** @jsx jsx */
import { jsx, loadArcGISJSAPIModules, SessionManager, getAppStore } from 'jimu-core';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '../hooks/useLocale';
import './ProfileSelector.css';

const SGM_PORTAL_ORIGIN = 'https://sgm.uzspace.uz';

function trimPortalRestSuffix(url: string): string {
  return String(url || '')
    .replace(/\/sharing\/rest\/?$/i, '')
    .replace(/\/$/, '');
}

function getPortalBaseUrlLogout(): string {
  try {
    const mainSession = SessionManager.getInstance().getMainSession() as { portal?: { toString?: () => string } };
    const portal = mainSession?.portal?.toString?.() || '';
    if (portal) return trimPortalRestSuffix(portal);
  } catch {
    // ignore
  }
  try {
    const state = getAppStore().getState() as {
      portalUrl?: string;
      appConfig?: { portalUrl?: string };
    };
    const portalUrl = state?.portalUrl || state?.appConfig?.portalUrl || '';
    if (portalUrl) return trimPortalRestSuffix(String(portalUrl));
  } catch {
    // ignore
  }
  const fromConfig = (window as unknown as { jimuConfig?: { portalUrl?: string } }).jimuConfig?.portalUrl || '';
  if (fromConfig) return trimPortalRestSuffix(String(fromConfig));
  return `${SGM_PORTAL_ORIGIN}/portal`;
}

function getOAuthClientIdLogout(): string {
  try {
    const state = getAppStore().getState() as { clientId?: string };
    if (state?.clientId && String(state.clientId).trim()) {
      return String(state.clientId).trim();
    }
  } catch {
    // ignore
  }
  return 'experienceBuilder';
}

function stripCookiesSgm(): void {
  const expires = 'Thu, 01 Jan 1970 00:00:00 GMT';
  const domains = ['sgm.uzspace.uz', '.sgm.uzspace.uz', '.uzspace.uz'];
  try {
    document.cookie.split(';').forEach((cookie) => {
      const [name] = cookie.trim().split('=');
      if (!name) return;
      document.cookie = `${name}=;expires=${expires};path=/`;
      domains.forEach((domain) => {
        document.cookie = `${name}=;expires=${expires};path=/;domain=${domain}`;
      });
    });
  } catch {
    // ignore
  }
}

function buildSgmPortalExperienceReauthorizeUrl(opts?: { forceLogin?: boolean }): string {
  let fromRaw = '';
  try {
    fromRaw = window.top?.location?.href?.split('#')[0] || '';
  } catch {
    fromRaw = '';
  }
  if (!fromRaw) {
    fromRaw = window.location.href.split('#')[0];
  }

  const clientId = getOAuthClientIdLogout();
  const innerUrl = new URL(
    `${SGM_PORTAL_ORIGIN}/portal/apps/experiencebuilder/jimu-core/oauth-callback.html`
  );
  innerUrl.searchParams.set('clientId', clientId);
  innerUrl.searchParams.set('portal', `${SGM_PORTAL_ORIGIN}/portal/sharing/rest/`);
  innerUrl.searchParams.set('popup', 'false');
  innerUrl.searchParams.set('isInPortal', 'true');
  innerUrl.searchParams.set('isDevEdition', 'false');
  innerUrl.searchParams.set('isOutOfExb', 'false');
  innerUrl.searchParams.set('mountPath', '/portal/apps/experiencebuilder/');
  innerUrl.searchParams.set('fromUrl', fromRaw);

  const authorizeUrl = new URL(`${SGM_PORTAL_ORIGIN}/portal/sharing/rest/oauth2/authorize`);
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('response_type', 'token');
  authorizeUrl.searchParams.set('expiration', '20160');
  authorizeUrl.searchParams.set('redirect_uri', innerUrl.toString());
  authorizeUrl.searchParams.set('state', 'experienceBuilder');
  authorizeUrl.searchParams.set('locale', '');
  authorizeUrl.searchParams.set('showSignupOption', 'true');
  authorizeUrl.searchParams.set('signupType', 'esri');
  authorizeUrl.searchParams.set('force_login', opts?.forceLogin ? 'true' : 'false');

  return authorizeUrl.href;
}

function buildPortalOAuthSignOutUrl(redirectAfterSignOut: string): string {
  const base = getPortalBaseUrlLogout();
  const clientId = getOAuthClientIdLogout();
  return `${base}/sharing/rest/oauth2/signout?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectAfterSignOut)}`;
}

function replaceTopOrSelf(url: string): void {
  try {
    const topWin = window.top;
    if (topWin && topWin !== window) {
      topWin.location.replace(url);
      return;
    }
  } catch {
    // cross-origin top
  }
  window.location.replace(url);
}

const ProfileSelector = () => {
  const { locale, t } = useLocale();
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const profileDropdownRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const [profileDropdownPosition, setProfileDropdownPosition] = useState<{ top: number; left?: number; right?: number } | null>(null);

  const getUserEmail = (): string => {
    try {
      const exbAuth = localStorage.getItem('exb_auth');
      if (exbAuth) {
        const authData = JSON.parse(exbAuth);
        return authData.email || '';
      }
    } catch (e) {
    }
    return '';
  };

  const userEmail = getUserEmail();
  const userInitial = userEmail.charAt(0).toUpperCase() || 'U';

  useEffect(() => {
    if (isProfileOpen && profileButtonRef.current) {
      const rect = profileButtonRef.current.getBoundingClientRect();
      // Всегда открываем слева от кнопки на том же вертикальном уровне
      setProfileDropdownPosition({
        top: rect.top,
        right: window.innerWidth - rect.left + 8
      });
    } else {
      setProfileDropdownPosition(null);
    }
  }, [isProfileOpen]);

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!isProfileOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      
      if (
        profileDropdownRef.current && 
        !profileDropdownRef.current.contains(target) &&
        profileButtonRef.current &&
        !profileButtonRef.current.contains(target)
      ) {
        setIsProfileOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [isProfileOpen]);

  const handleLogout = async () => {
    setIsProfileOpen(false);
    try {
      const [IdentityManager] = await loadArcGISJSAPIModules([
        'esri/identity/IdentityManager',
      ]);
      IdentityManager.destroyCredentials();
    } catch (_) {
      /* ignore */
    }

    try {
      localStorage.removeItem('exb_auth');
      localStorage.removeItem('authToken');
      localStorage.removeItem('token');
      localStorage.removeItem('esriJSAPIOAuthData');
      localStorage.removeItem('arcgis_auth_origin');
    } catch (_) {
      /* ignore */
    }
    try {
      sessionStorage.clear();
    } catch (_) {
      /* ignore */
    }
    try {
      SessionManager.getInstance().signOut();
    } catch (_) {
      /* ignore */
    }
    try {
      const extra: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (/^(esri\.|arcgis|credential\.)/i.test(k)) {
          extra.push(k);
        }
      }
      extra.forEach((k) => localStorage.removeItem(k));
    } catch (_) {
      /* ignore */
    }

    stripCookiesSgm();

    const afterSignOut = buildSgmPortalExperienceReauthorizeUrl({ forceLogin: true });
    replaceTopOrSelf(buildPortalOAuthSignOutUrl(afterSignOut));
  };

  return (
    <div className="profile-selector">
      <button
        ref={profileButtonRef}
        type="button"
        className={`profile-button ${isProfileOpen ? 'open' : ''}`}
        onClick={() => setIsProfileOpen(!isProfileOpen)}
        aria-expanded={isProfileOpen}
        aria-haspopup="true"
        title={userEmail || t('buttons.profileSelector')}
        aria-label={userEmail || t('buttons.profileSelector')}
      >
        <span className="profile-initial">{userInitial}</span>
      </button>

      {isProfileOpen && profileDropdownPosition && createPortal(
        <div 
          className="profile-dropdown-backdrop" 
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsProfileOpen(false);
            }
          }}
        >
          <div 
            ref={profileDropdownRef}
            className="profile-dropdown-menu"
            style={{
              position: 'fixed',
              top: `${profileDropdownPosition.top}px`,
              ...(profileDropdownPosition.left !== undefined ? { left: `${profileDropdownPosition.left}px` } : {}),
              ...(profileDropdownPosition.right !== undefined ? { right: `${profileDropdownPosition.right}px` } : {})
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="profile-dropdown-header">
              <div className="profile-dropdown-email">
                <span className="profile-account-label">{t('account')}</span>
                <span className="profile-email-value">{userEmail}</span>
              </div>
            </div>
            <button
              type="button"
              className="profile-dropdown-item logout-item"
              onClick={handleLogout}
            >
              <svg 
                className="logout-icon" 
                width="16" 
                height="16" 
                viewBox="0 0 16 16" 
                fill="none" 
                xmlns="http://www.w3.org/2000/svg"
              >
                <path 
                  d="M6 14H3C2.46957 14 1.96086 13.7893 1.58579 13.4142C1.21071 13.0391 1 12.5304 1 12V4C1 3.46957 1.21071 2.96086 1.58579 2.58579C1.96086 2.21071 2.46957 2 3 2H6M11 11L15 8M15 8L11 5M15 8H6" 
                  stroke="currentColor" 
                  strokeWidth="1.5" 
                  strokeLinecap="round" 
                  strokeLinejoin="round"
                />
              </svg>
              <span>{t('logout')}</span>
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default ProfileSelector;

