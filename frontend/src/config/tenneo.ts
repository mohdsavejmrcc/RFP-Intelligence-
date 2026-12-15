import {
  buildStorageKey,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
  OAUTH_CONSTANTS,
} from 'tenneo-auth-plugin';

export type AuthMode = 'local' | 'tenneo' | 'hybrid';

function trim(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Prefer the tab's real origin so OAuth redirect_uri always returns here, not LMS. */
function appOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/$/, '');
  }
  return (
    trim(import.meta.env.VITE_PUBLIC_APP_ORIGIN) ||
    trim(import.meta.env.VITE_TENNEO_CALLBACK_URL).replace(/\/callback\/?$/, '') ||
    'http://localhost:5173'
  );
}

function callbackFromOrigin(origin: string): string {
  return `${origin.replace(/\/$/, '')}/callback`;
}

/**
 * Public IdP base used only for the browser redirect to the login page.
 * Token calls must NOT use this from the browser (v9beta CORS is broken for localhost).
 */
const loginPublicBaseUrl =
  trim(import.meta.env.VITE_TENNEO_LOGIN_BASE_URL) ||
  trim(import.meta.env.VITE_TENNEO_AUTH_SERVER_URL) ||
  'https://v9beta.tenneo.com/exauth';

const tenantCode = trim(import.meta.env.VITE_TENNEO_TENANT_CODE);
const appId = trim(import.meta.env.VITE_TENNEO_APP_ID) || 'rfp-intelligence';
const clientId = trim(import.meta.env.VITE_TENNEO_CLIENT_ID);
const apiAuthBaseUrl = trim(import.meta.env.VITE_TENNEO_API_AUTH_BASE_URL);

const modeRaw = trim(import.meta.env.VITE_AUTH_MODE).toLowerCase() as AuthMode | '';
export const authMode: AuthMode =
  modeRaw === 'local' || modeRaw === 'tenneo' || modeRaw === 'hybrid'
    ? modeRaw
    : loginPublicBaseUrl && tenantCode
      ? 'hybrid'
      : 'local';

export const tenneoEnabled = Boolean(loginPublicBaseUrl && tenantCode) && authMode !== 'local';
export const localLoginEnabled = authMode === 'local' || authMode === 'hybrid';
export const tenneoLoginRequired = authMode === 'tenneo';

function resolveUrls() {
  const origin = appOrigin();
  const apiBaseUrl = origin;
  const callbackUrl = callbackFromOrigin(origin);
  // Same-origin proxy (/exauth → v9beta) so plugin token POST avoids CORS.
  const authServerUrl = `${origin}/exauth`;
  return { origin, apiBaseUrl, callbackUrl, authServerUrl };
}

function toPublicClientId(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  return s.toLowerCase().startsWith('public-') ? s : `public-${s}`;
}

export const tenneoConfig = {
  enabled: tenneoEnabled,
  tenantCode,
  get apiBaseUrl() {
    return resolveUrls().apiBaseUrl;
  },
  get authServerUrl() {
    return resolveUrls().authServerUrl;
  },
  loginPublicBaseUrl,
  get callbackUrl() {
    return resolveUrls().callbackUrl;
  },
  appId,
  ...(clientId ? { clientId } : {}),
  ...(apiAuthBaseUrl ? { apiAuthBaseUrl } : {}),
} as const;

declare global {
  interface Window {
    __TENNEO_AUTH_HOST__?: Record<string, string>;
  }
}

/** Force plugin host config so authorize redirect_uri is always this app. */
export function ensureTenneoHostConfig() {
  if (typeof window === 'undefined' || !tenneoEnabled) return;

  const { apiBaseUrl, callbackUrl, authServerUrl } = resolveUrls();
  const publicClientId = toPublicClientId(clientId || 'tenneo-rfp-int');
  window.__TENNEO_AUTH_HOST__ = {
    ...(window.__TENNEO_AUTH_HOST__ ?? {}),
    apiBaseUrl,
    authServerUrl,
    callbackUrl,
    redirectUri: callbackUrl,
    tenantCode,
    tenantKey: tenantCode,
    tenantId: tenantCode,
    appId,
    clientId: publicClientId,
    clientCode: publicClientId,
  };
}

export function getTenneoProviderProps() {
  ensureTenneoHostConfig();
  const { apiBaseUrl, callbackUrl, authServerUrl } = resolveUrls();
  const publicClientId = toPublicClientId(clientId || 'tenneo-rfp-int');

  return {
    tenantCode: tenneoConfig.tenantCode,
    apiBaseUrl,
    authServerUrl,
    callbackUrl,
    appId: tenneoConfig.appId,
    persistTokens: 'session' as const,
    autoInit: true,
    config: {
      apiBaseUrl,
      authServerUrl,
      callbackUrl,
      redirectUri: callbackUrl,
      tenantCode: tenneoConfig.tenantCode,
      tenantId: tenneoConfig.tenantCode,
      appId: tenneoConfig.appId,
      clientId: publicClientId,
      clientCode: publicClientId,
      ...(apiAuthBaseUrl ? { apiAuthBaseUrl } : {}),
    },
  };
}

/**
 * Start PKCE login at /exauth/oauth/login on the public IdP host.
 * Token exchange uses same-origin /exauth (Vite proxy) to avoid Tenneo CORS.
 */
export async function startTenneoSsoLogin(): Promise<void> {
  if (typeof window === 'undefined') {
    throw new Error('SSO login requires a browser');
  }
  if (!tenneoEnabled) {
    throw new Error('Tenneo SSO is not configured');
  }

  ensureTenneoHostConfig();
  const { callbackUrl, authServerUrl } = resolveUrls();
  const publicClientId = toPublicClientId(clientId || 'tenneo-rfp-int');
  const ns = { tenantId: tenantCode, appId };

  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const state = generateState();

  const store = (suffix: string, value: string) => {
    sessionStorage.setItem(buildStorageKey(ns, suffix), value);
  };

  store('code_verifier', codeVerifier);
  store('state', state);
  store('redirect_uri', callbackUrl);
  store('client_id', publicClientId);
  store('tenant_id', tenantCode);
  store('tenant_key', tenantCode);
  // Plugin token exchange reads this — must be same-origin proxied base.
  store('auth_server_url', authServerUrl);
  sessionStorage.setItem('tenneo_auth_code_verifier', codeVerifier);
  sessionStorage.setItem('tenneo_auth_state', state);
  sessionStorage.setItem('tenneo_auth_redirect_uri', callbackUrl);
  sessionStorage.setItem('tenneo_auth_client_id', publicClientId);
  sessionStorage.setItem('tenneo_auth_tenant_id', tenantCode);
  sessionStorage.setItem('tenneo_auth_auth_server_url', authServerUrl);

  const params = new URLSearchParams({
    client_id: publicClientId,
    tenant_id: tenantCode,
    redirect_uri: callbackUrl,
    response_type: OAUTH_CONSTANTS.RESPONSE_TYPE,
    scope: OAUTH_CONSTANTS.SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: OAUTH_CONSTANTS.CODE_CHALLENGE_METHOD,
  });

  const loginUrl = `${loginPublicBaseUrl.replace(/\/$/, '')}/oauth/login?${params.toString()}`;
  window.location.assign(loginUrl);
}
