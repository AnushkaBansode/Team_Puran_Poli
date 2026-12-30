import type {
  ActorType,
  BackendAuthMode,
  PortalId,
  StaffAccountRecord,
  StaffProvisionPayload,
  StaffRole,
  SupportedLanguage,
  UiPresentationRole,
} from '../types/grievance';

const LANGUAGE_STORAGE_KEY = 'mastermind_lang';

export function normalizeLanguageHint(raw: unknown): SupportedLanguage {
  if (raw === 'en' || raw === 'mr' || raw === 'hi') {
    return raw;
  }
  return 'en';
}

export function getStoredLanguageHint(): SupportedLanguage {
  if (typeof window === 'undefined' || !window.localStorage) return 'en';
  try {
    return normalizeLanguageHint(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'en';
  }
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:8000';
const CITIZEN_AUTH_STORAGE_KEY = 'mastermind_citizen_auth';
const CITIZEN_REFS_STORAGE_PREFIX = 'mastermind_citizen_refs_';
const ROLE_AUTH_STORAGE_PREFIX = 'mastermind_role_auth_';
const ROLE_META_STORAGE_PREFIX = 'mastermind_role_meta_';
const LOGIN_HINT_STORAGE_KEY = 'mastermind_login_hint';
const ACTIVE_INTAKE_REQUEST_KEY = 'mastermind_active_intake_request_id';
const LAST_PUBLIC_REFERENCE_KEY = 'mastermind_last_public_reference';

export const STAFF_AUTH_REQUIRED_EVENT = 'mastermind:staff-auth-required';
export const STAFF_AUTH_CHANGED_EVENT = 'mastermind:staff-auth-changed';

export const PORTAL_ALLOWED_ROLES: Record<PortalId, Array<StaffRole | 'CITIZEN'>> = {
  citizen: ['CITIZEN', 'SUPERVISOR'], // SUPERVISOR strictly limited to District Admin (!departmentId)
  officer: ['OFFICER', 'SUPERVISOR'],
  department: ['SUPERVISOR'], // Department Supervisor & District Admin only (never OFFICER)
  'human-review': ['HUMAN_REVIEWER', 'SUPERVISOR'], // SUPERVISOR strictly limited to District Admin
  admin: ['SUPERVISOR'], // District Admin (!departmentId) only
};

const ALL_PORTALS: PortalId[] = ['citizen', 'officer', 'department', 'human-review', 'admin'];

interface StoredCitizenAuth {
  actorId: string;
  sessionId: string;
  accessToken?: string;
  authKind?: 'anonymous' | 'registered';
  preferredLanguage?: SupportedLanguage | null;
}

export interface StoredStaffSession {
  role: StaffRole;
  actorId: string;
  departmentId?: string | null;
  sessionId?: string | null;
  preferredPortal?: PortalId;
}

export interface StoredLoginHint {
  identifier: string;
  uiRole: UiPresentationRole;
}

export function saveLoginHint(hint: StoredLoginHint | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (!hint) {
      window.localStorage.removeItem(LOGIN_HINT_STORAGE_KEY);
    } else {
      // Security: store ONLY non-secret identifier and UI role hint; never persist passwords or tokens
      window.localStorage.setItem(
        LOGIN_HINT_STORAGE_KEY,
        JSON.stringify({ identifier: hint.identifier, uiRole: hint.uiRole })
      );
    }
  } catch {
    // Ignore storage unavailability cleanly
  }
}

export function getLoginHint(): StoredLoginHint | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LOGIN_HINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLoginHint>;
    if (typeof parsed.identifier === 'string' && typeof parsed.uiRole === 'string') {
      return {
        identifier: parsed.identifier,
        uiRole: parsed.uiRole as UiPresentationRole,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_BASE_URL).replace(/\/+$/, '');
}

let devStaffPreviewActive = false;

export function isDevStaffPreviewActive(): boolean {
  return import.meta.env.DEV && !import.meta.env.PROD && devStaffPreviewActive;
}

export function setDevStaffPreviewActive(enabled: boolean): void {
  if (!import.meta.env.DEV || import.meta.env.PROD) {
    devStaffPreviewActive = false;
    return;
  }
  devStaffPreviewActive = enabled;
}

export function isDemoPreviewEnabled(): boolean {
  if (isDevStaffPreviewActive()) return true;
  const raw = import.meta.env.VITE_DEMO_PREVIEW_MODE as string | undefined;
  if (raw === 'false') return false;
  return true;
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

export function shouldFallbackToPreview(error: unknown): boolean {
  if (isDevStaffPreviewActive()) return true;
  return isDemoPreviewEnabled() && !(error instanceof ApiError);
}

function safeReadSessionStorage(key: string): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteSessionStorage(key: string, value: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota/privacy restrictions cleanly
  }
}

function generateIdSuffix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getActiveIntakeRequestId(): string | null {
  return safeReadSessionStorage(ACTIVE_INTAKE_REQUEST_KEY);
}

export function setActiveIntakeRequestId(requestId: string | null): void {
  safeWriteSessionStorage(ACTIVE_INTAKE_REQUEST_KEY, requestId);
}

export function getLastPublicReference(): string | null {
  return safeReadSessionStorage(LAST_PUBLIC_REFERENCE_KEY);
}

export function setLastPublicReference(ref: string | null): void {
  safeWriteSessionStorage(LAST_PUBLIC_REFERENCE_KEY, ref);
}

function getCitizenRefsStorageKey(): string {
  const identity = getOrCreateCitizenIdentity();
  return `${CITIZEN_REFS_STORAGE_PREFIX}${identity.sessionId}`;
}

export function getSavedCitizenReferences(): string[] {
  const raw = safeReadSessionStorage(getCitizenRefsStorageKey());
  if (!raw) {
    const last = getLastPublicReference();
    return last ? [last] : [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    const last = getLastPublicReference();
    if (last && !cleaned.includes(last)) cleaned.unshift(last);
    return Array.from(new Set(cleaned));
  } catch {
    return [];
  }
}

export function saveCitizenReference(publicReference: string): void {
  const trimmed = publicReference.trim();
  if (!trimmed) return;
  setLastPublicReference(trimmed);
  const existing = getSavedCitizenReferences().filter((item) => item !== trimmed);
  const updated = [trimmed, ...existing].slice(0, 50);
  safeWriteSessionStorage(getCitizenRefsStorageKey(), JSON.stringify(updated));
}

export function clearCitizenAuthToken(): void {
  const raw = safeReadSessionStorage(CITIZEN_AUTH_STORAGE_KEY);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as StoredCitizenAuth;
    safeWriteSessionStorage(
      CITIZEN_AUTH_STORAGE_KEY,
      JSON.stringify({ actorId: parsed.actorId, sessionId: parsed.sessionId })
    );
  } catch {
    safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, null);
  }
}

export function clearRoleAuthToken(actorType: ActorType): void {
  if (actorType === 'CITIZEN') {
    clearCitizenAuthToken();
    return;
  }
  safeWriteSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${actorType}`, null);
  safeWriteSessionStorage(`${ROLE_META_STORAGE_PREFIX}${actorType}`, null);
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);
}

export function getCachedStaffSession(role: StaffRole): StoredStaffSession | null {
  const token = safeReadSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${role}`);
  if (!token) return null;
  const rawMeta = safeReadSessionStorage(`${ROLE_META_STORAGE_PREFIX}${role}`);
  if (rawMeta) {
    try {
      const parsed = JSON.parse(rawMeta) as StoredStaffSession;
      if (parsed.actorId) return parsed;
    } catch {
      // Fallback to minimal session label
    }
  }
  return { role, actorId: role.toLowerCase() };
}

export function getExplicitStaffSession(): StoredStaffSession | null {
  for (const role of ['SUPERVISOR', 'HUMAN_REVIEWER', 'OFFICER'] as StaffRole[]) {
    const token = safeReadSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${role}`);
    const rawMeta = safeReadSessionStorage(`${ROLE_META_STORAGE_PREFIX}${role}`);
    if (token && rawMeta) {
      try {
        const parsed = JSON.parse(rawMeta) as StoredStaffSession;
        if (parsed.actorId) return parsed;
      } catch {
        // Ignore malformed meta
      }
    }
  }
  return null;
}

export function getAnyCachedStaffSession(): StoredStaffSession | null {
  const explicit = getExplicitStaffSession();
  if (explicit) return explicit;
  for (const role of ['SUPERVISOR', 'HUMAN_REVIEWER', 'OFFICER'] as StaffRole[]) {
    const found = getCachedStaffSession(role);
    if (found) return found;
  }
  return null;
}

export function getEffectiveStaffRole(
  preferredOrder: StaffRole[] = ['SUPERVISOR', 'OFFICER', 'HUMAN_REVIEWER']
): StaffRole {
  const explicit = getExplicitStaffSession();
  if (explicit && preferredOrder.includes(explicit.role)) {
    return explicit.role;
  }
  return preferredOrder[0];
}

export function hasActiveCitizenSession(): boolean {
  const raw = safeReadSessionStorage(CITIZEN_AUTH_STORAGE_KEY);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as StoredCitizenAuth;
    return Boolean(parsed.accessToken && parsed.sessionId);
  } catch {
    return false;
  }
}

export function getCitizenSessionDisplay(): string | null {
  const raw = safeReadSessionStorage(CITIZEN_AUTH_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredCitizenAuth;
    return parsed.accessToken ? parsed.actorId : null;
  } catch {
    return null;
  }
}

export function getCitizenAuthKind(): 'anonymous' | 'registered' | null {
  const raw = safeReadSessionStorage(CITIZEN_AUTH_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredCitizenAuth;
    if (!parsed.accessToken || !parsed.sessionId) return null;
    if (parsed.authKind === 'registered' || parsed.actorId.startsWith('cit-reg-')) {
      return 'registered';
    }
    return 'anonymous';
  } catch {
    return null;
  }
}

export function startPreviewCitizenSession(): void {
  const suffix = generateIdSuffix();
  const preview: StoredCitizenAuth = {
    actorId: `cit-preview-${suffix.slice(0, 8)}`,
    sessionId: `sess-preview-${suffix.slice(0, 8)}`,
    accessToken: 'preview-offline-session',
  };
  safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, JSON.stringify(preview));
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);
}

export function isDistrictAdminSession(session: StoredStaffSession | null): boolean {
  return Boolean(session && session.role === 'SUPERVISOR' && !session.departmentId);
}

export function isDepartmentSupervisorSession(session: StoredStaffSession | null): boolean {
  return Boolean(session && session.role === 'SUPERVISOR' && Boolean(session.departmentId));
}

export function getCitizenPortalAuthRole(): ActorType {
  const explicit = getExplicitStaffSession();
  if (isDistrictAdminSession(explicit)) {
    return 'SUPERVISOR';
  }
  return 'CITIZEN';
}

export function logoutAllSessions(): void {
  clearCitizenAuthToken();
  safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, null);
  setActiveIntakeRequestId(null);
  logoutStaffAccount();
}

export function canRoleAccessPortal(
  session: StoredStaffSession | null,
  portal: PortalId,
  citizenAuthenticated = hasActiveCitizenSession()
): boolean {
  if (session) {
    if (isDistrictAdminSession(session)) {
      return true;
    }
    if (isDepartmentSupervisorSession(session)) {
      return portal === 'department' || portal === 'officer';
    }
    if (session.role === 'OFFICER') {
      return portal === 'officer';
    }
    if (session.role === 'HUMAN_REVIEWER') {
      return portal === 'human-review';
    }
    return false;
  }
  if (citizenAuthenticated) {
    return portal === 'citizen';
  }
  return false;
}

export function getAuthorizedPortals(
  session: StoredStaffSession | null,
  citizenAuthenticated = hasActiveCitizenSession()
): PortalId[] {
  return ALL_PORTALS.filter((portal) => canRoleAccessPortal(session, portal, citizenAuthenticated));
}

export function getDefaultDashboardRoute(
  session: StoredStaffSession | null,
  citizenAuthenticated = hasActiveCitizenSession()
): string {
  if (session) {
    if (session.role === 'OFFICER') return '/officer/dashboard';
    if (session.role === 'HUMAN_REVIEWER') return '/human-review/dashboard';
    if (session.role === 'SUPERVISOR') {
      return session.departmentId ? '/department/dashboard' : '/admin/dashboard';
    }
  }
  if (citizenAuthenticated) {
    return '/citizen/dashboard';
  }
  return '/';
}

export function isAnySessionAuthenticated(): boolean {
  return Boolean(getExplicitStaffSession() || hasActiveCitizenSession());
}

function notifyWindowEvent(name: string, detail?: unknown): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    // Ignore non-DOM test environments cleanly
  }
}

const AUTH_REQUEST_TIMEOUT_MS = 25_000;
const HEALTH_MODE_CACHE_TTL_MS = 60_000;

let cachedBackendAuthMode: {
  fetchRef: typeof fetch;
  baseUrl: string;
  mode: BackendAuthMode;
  expiresAt: number;
} | null = null;
let inFlightBackendAuthMode: {
  fetchRef: typeof fetch;
  baseUrl: string;
  promise: Promise<BackendAuthMode>;
} | null = null;
let inFlightRestoreStaff: Promise<StoredStaffSession | null> | null = null;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = AUTH_REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (init.signal || timeoutMs <= 0) {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError(
        504,
        'Authentication request timed out. The server may be waking up or busy; please retry.'
      );
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function loginStaffAccount(params: {
  role: StaffRole;
  username: string;
  password: string;
  departmentId?: string | null;
  preferredPortal?: PortalId;
}): Promise<StoredStaffSession> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      role: params.role,
      username: params.username.trim(),
      password: params.password,
      department_id: params.departmentId ?? null,
    }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const tokenPayload = (await response.json()) as {
    access_token?: string;
    actor_type: ActorType;
    actor_id: string;
    department_id?: string | null;
    session_id?: string | null;
  };
  if (typeof tokenPayload?.access_token !== 'string' || !tokenPayload.access_token.trim()) {
    throw new ApiError(502, 'Invalid authentication token response.');
  }
  if (
    tokenPayload.actor_type !== 'OFFICER' &&
    tokenPayload.actor_type !== 'SUPERVISOR' &&
    tokenPayload.actor_type !== 'HUMAN_REVIEWER'
  ) {
    throw new ApiError(403, 'Staff login cannot authenticate non-staff roles.');
  }

  const verifiedRole: StaffRole = tokenPayload.actor_type;
  const verifiedActorId = tokenPayload.actor_id;
  const verifiedDepartmentId = tokenPayload.department_id ?? null;
  const verifiedSessionId = tokenPayload.session_id ?? null;

  // Clear previous staff sessions before persisting the verified new role
  for (const r of ['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER'] as StaffRole[]) {
    safeWriteSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${r}`, null);
    safeWriteSessionStorage(`${ROLE_META_STORAGE_PREFIX}${r}`, null);
  }

  const session: StoredStaffSession = {
    role: verifiedRole,
    actorId: verifiedActorId,
    departmentId: verifiedDepartmentId,
    sessionId: verifiedSessionId,
    preferredPortal: params.preferredPortal,
  };
  safeWriteSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${session.role}`, tokenPayload.access_token);
  safeWriteSessionStorage(`${ROLE_META_STORAGE_PREFIX}${session.role}`, JSON.stringify(session));
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, session);
  return session;
}

export async function restoreStaffSessionFromBackend(): Promise<StoredStaffSession | null> {
  const cached = getExplicitStaffSession();
  if (!cached) return null;
  const token = safeReadSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${cached.role}`);
  if (!token) return null;
  if (inFlightRestoreStaff) return inFlightRestoreStaff;

  inFlightRestoreStaff = (async () => {
    try {
      const meResp = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/auth/me`,
        { headers: { Authorization: `Bearer ${token}` } },
        15_000
      );
      if (meResp.status === 401 || meResp.status === 403) {
        logoutStaffAccount();
        return null;
      }
      if (!meResp.ok) {
        return cached;
      }
      const me = (await meResp.json()) as {
        actor_type?: ActorType;
        actor_id?: string;
        department_id?: string | null;
        session_id?: string | null;
      };
      if (
        (me.actor_type === 'OFFICER' || me.actor_type === 'SUPERVISOR' || me.actor_type === 'HUMAN_REVIEWER') &&
        typeof me.actor_id === 'string' &&
        me.actor_id.trim()
      ) {
        const refreshed: StoredStaffSession = {
          role: me.actor_type,
          actorId: me.actor_id,
          departmentId: me.department_id ?? cached.departmentId ?? null,
          sessionId: me.session_id ?? cached.sessionId ?? null,
          preferredPortal: cached.preferredPortal,
        };
        const sessionChanged =
          refreshed.role !== cached.role ||
          refreshed.actorId !== cached.actorId ||
          (refreshed.departmentId ?? null) !== (cached.departmentId ?? null) ||
          (refreshed.sessionId ?? null) !== (cached.sessionId ?? null);
        if (sessionChanged) {
          safeWriteSessionStorage(`${ROLE_META_STORAGE_PREFIX}${refreshed.role}`, JSON.stringify(refreshed));
          notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, refreshed);
        }
        return refreshed;
      }
    } catch {
      // Preserve cached session if offline / mock fallback is handling health checks
    } finally {
      inFlightRestoreStaff = null;
    }
    return cached;
  })();

  return inFlightRestoreStaff;
}

export function logoutStaffAccount(role?: StaffRole): void {
  const roles: StaffRole[] = role ? [role] : ['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER'];
  for (const r of roles) {
    clearRoleAuthToken(r);
  }
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);
}

function getOrCreateCitizenIdentity(): StoredCitizenAuth {
  const raw = safeReadSessionStorage(CITIZEN_AUTH_STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as StoredCitizenAuth;
      if (parsed.actorId && parsed.sessionId) {
        return parsed;
      }
    } catch {
      // Regenerate below if malformed
    }
  }
  const suffix = generateIdSuffix();
  const created: StoredCitizenAuth = {
    actorId: `cit-${suffix}`,
    sessionId: `sess-${suffix}`,
  };
  safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, JSON.stringify(created));
  return created;
}

export async function ensureCitizenAuthToken(
  forceRefresh = false,
  languageHint?: SupportedLanguage
): Promise<string> {
  const identity = getOrCreateCitizenIdentity();
  if (!forceRefresh && identity.accessToken) {
    return identity.accessToken;
  }

  const resolvedLanguageHint = normalizeLanguageHint(languageHint ?? getStoredLanguageHint());

  let response = await fetch(`${getApiBaseUrl()}/api/auth/citizen-session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language_hint: resolvedLanguageHint }),
  });

  // Backwards compatibility only when /api/auth/citizen-session is absent (e.g. legacy dev mocks)
  if (response.status === 404) {
    response = await fetch(`${getApiBaseUrl()}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_type: 'CITIZEN',
        actor_id: identity.actorId,
        session_id: identity.sessionId,
      }),
    });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const tokenPayload = (await response.json()) as {
    access_token: string;
    actor_id?: string;
    session_id?: string | null;
  };
  const updated: StoredCitizenAuth = {
    actorId: tokenPayload.actor_id || identity.actorId,
    sessionId: tokenPayload.session_id || identity.sessionId,
    accessToken: tokenPayload.access_token,
    authKind: 'anonymous',
  };
  safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, JSON.stringify(updated));
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);
  return tokenPayload.access_token;
}

export async function loginCitizenAccount(params: {
  email: string;
  password: string;
  languageHint?: SupportedLanguage;
}): Promise<{
  actorId: string;
  sessionId: string;
  authKind: 'registered';
  preferredLanguage?: SupportedLanguage | null;
}> {
  const resolvedLanguageHint = normalizeLanguageHint(params.languageHint ?? getStoredLanguageHint());
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/api/auth/citizen-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      language_hint: resolvedLanguageHint,
    }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const tokenPayload = (await response.json()) as {
    access_token: string;
    actor_type: ActorType;
    actor_id: string;
    session_id?: string | null;
    auth_kind?: 'anonymous' | 'registered' | null;
    preferred_language?: SupportedLanguage | null;
  };

  if (tokenPayload.actor_type !== 'CITIZEN' || !tokenPayload.session_id) {
    throw new ApiError(403, 'Verified identity must belong exclusively to CITIZEN role.');
  }

  // Ensure no privileged staff session remains active when signing in as a citizen
  for (const r of ['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER'] as StaffRole[]) {
    safeWriteSessionStorage(`${ROLE_AUTH_STORAGE_PREFIX}${r}`, null);
    safeWriteSessionStorage(`${ROLE_META_STORAGE_PREFIX}${r}`, null);
  }

  const stored: StoredCitizenAuth = {
    actorId: tokenPayload.actor_id,
    sessionId: tokenPayload.session_id,
    accessToken: tokenPayload.access_token,
    authKind: 'registered',
    preferredLanguage: tokenPayload.preferred_language ?? resolvedLanguageHint,
  };
  safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, JSON.stringify(stored));
  notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);

  return {
    actorId: stored.actorId,
    sessionId: stored.sessionId,
    authKind: 'registered',
    preferredLanguage: stored.preferredLanguage,
  };
}

export async function ensureRoleAuthToken(
  actorType: ActorType,
  forceRefresh = false
): Promise<string> {
  if (actorType === 'CITIZEN') {
    if (getExplicitStaffSession()) {
      throw new ApiError(403, 'Staff session cannot initiate an anonymous citizen token.');
    }
    if (forceRefresh && getCitizenAuthKind() === 'registered') {
      // Never silently downgrade an expired registered citizen account to an anonymous session
      safeWriteSessionStorage(CITIZEN_AUTH_STORAGE_KEY, null);
      notifyWindowEvent(STAFF_AUTH_CHANGED_EVENT, null);
      throw new ApiError(401, 'Your citizen session has expired. Please sign in again.');
    }
    return ensureCitizenAuthToken(forceRefresh);
  }

  if (isDevStaffPreviewActive()) {
    return 'dev-preview-token';
  }

  const storageKey = `${ROLE_AUTH_STORAGE_PREFIX}${actorType}`;
  if (!forceRefresh) {
    const cached = safeReadSessionStorage(storageKey);
    if (cached) return cached;
  }

  const actorIdMap: Record<Exclude<ActorType, 'CITIZEN'>, string> = {
    OFFICER: 'officer_console_ui',
    SUPERVISOR: 'supervisor_console_ui',
    HUMAN_REVIEWER: 'human_reviewer_ui',
    AI_SYSTEM: 'ai_system_ui',
  };

  const response = await fetch(`${getApiBaseUrl()}/api/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      actor_type: actorType,
      actor_id: actorIdMap[actorType],
    }),
  });

  if (response.status === 403 && actorType !== 'AI_SYSTEM') {
    notifyWindowEvent(STAFF_AUTH_REQUIRED_EVENT, { role: actorType });
    throw new ApiError(401, 'Staff authentication is required in production mode.');
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const tokenPayload = (await response.json()) as { access_token?: string };
  if (typeof tokenPayload?.access_token !== 'string' || !tokenPayload.access_token.trim()) {
    throw new ApiError(502, 'Invalid authentication token response.');
  }
  safeWriteSessionStorage(storageKey, tokenPayload.access_token);
  return tokenPayload.access_token;
}

export interface RequestOptions extends RequestInit {
  idempotencyKey?: string;
  requiresAuth?: boolean;
  authRole?: ActorType;
}

export async function checkBackendHealth(): Promise<boolean> {
  const mode = await getBackendAuthMode();
  return mode === 'development' || mode === 'production';
}

export async function getBackendAuthMode(): Promise<BackendAuthMode> {
  const baseUrl = getApiBaseUrl();
  const currentFetch = globalThis.fetch;
  if (
    cachedBackendAuthMode &&
    cachedBackendAuthMode.fetchRef === currentFetch &&
    cachedBackendAuthMode.baseUrl === baseUrl &&
    cachedBackendAuthMode.expiresAt > Date.now()
  ) {
    return cachedBackendAuthMode.mode;
  }
  if (
    inFlightBackendAuthMode &&
    inFlightBackendAuthMode.fetchRef === currentFetch &&
    inFlightBackendAuthMode.baseUrl === baseUrl
  ) {
    return inFlightBackendAuthMode.promise;
  }

  const promise = (async (): Promise<BackendAuthMode> => {
    try {
      const response = await fetchWithTimeout(`${baseUrl}/api/health`, {}, 15_000);
      if (!response.ok) return 'unknown';
      const payload = (await response.json()) as { status?: string; auth_mode?: string };
      if (payload.status !== 'ok') return 'unknown';
      const mode: BackendAuthMode = payload.auth_mode === 'production' ? 'production' : 'development';
      cachedBackendAuthMode = {
        fetchRef: currentFetch,
        baseUrl,
        mode,
        expiresAt: Date.now() + HEALTH_MODE_CACHE_TTL_MS,
      };
      return mode;
    } catch {
      return 'unknown';
    }
  })().finally(() => {
    if (inFlightBackendAuthMode?.promise === promise) {
      inFlightBackendAuthMode = null;
    }
  });

  inFlightBackendAuthMode = { fetchRef: currentFetch, baseUrl, promise };
  return promise;
}

export async function getAuthIdentity(authRole: ActorType): Promise<{
  actor_type: string;
  actor_id: string;
  session_id?: string | null;
  department_id?: string | null;
  auth_mode?: string;
}> {
  return apiRequest('/api/auth/me', {
    method: 'GET',
    requiresAuth: true,
    authRole,
  });
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let detail = `HTTP ${response.status}`;
  try {
    const payload = (await response.json()) as {
      detail?: string | Array<{ msg?: string }>;
      message?: string;
    };
    if (typeof payload.detail === 'string' && payload.detail.trim()) {
      detail = payload.detail;
    } else if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      const messages = payload.detail
        .map((item) => item?.msg?.replace(/^Value error,\s*/i, '').trim())
        .filter((msg): msg is string => Boolean(msg));
      if (messages.length > 0) {
        detail = messages.join(' ');
      }
    } else if (typeof payload.message === 'string' && payload.message.trim()) {
      detail = payload.message;
    }
  } catch {
    // Keep fallback status detail
  }
  return new ApiError(response.status, detail);
}

export async function listStaffAccounts(): Promise<StaffAccountRecord[]> {
  try {
    return await apiRequest<StaffAccountRecord[]>('/api/auth/staff', {
      method: 'GET',
      requiresAuth: true,
      authRole: 'SUPERVISOR',
    });
  } catch (error) {
    if (isDevStaffPreviewActive()) {
      return [];
    }
    throw error;
  }
}

export async function provisionStaffAccount(
  payload: StaffProvisionPayload
): Promise<StaffAccountRecord> {
  if (isDevStaffPreviewActive()) {
    throw new ApiError(403, 'Staff account provisioning is disabled in local UI preview mode.');
  }
  const requiresDepartment =
    payload.staff_tier === 'DEPARTMENT_OFFICER' ||
    payload.staff_tier === 'DEPARTMENT_SUPERVISOR';
  const cleanDepartmentId = requiresDepartment
    ? (payload.department_id ?? '').trim() || null
    : null;

  return apiRequest<StaffAccountRecord>('/api/auth/staff/provision', {
    method: 'POST',
    requiresAuth: true,
    authRole: 'SUPERVISOR',
    body: JSON.stringify({
      username: payload.username.trim(),
      full_name: payload.full_name.trim(),
      staff_tier: payload.staff_tier,
      department_id: cleanDepartmentId,
      password: payload.password,
    }),
  });
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const { idempotencyKey, requiresAuth, authRole = 'CITIZEN', ...fetchOptions } = options;

  if (requiresAuth && authRole !== 'CITIZEN' && isDevStaffPreviewActive()) {
    throw new Error('Development visual preview mode uses local sample preview data.');
  }

  const buildHeaders = async (forceRefreshToken = false): Promise<Headers> => {
    const headers = new Headers(fetchOptions.headers);
    if (!(fetchOptions.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (idempotencyKey) {
      headers.set('Idempotency-Key', idempotencyKey);
    }
    if (requiresAuth && !headers.has('Authorization')) {
      const token = await ensureRoleAuthToken(authRole, forceRefreshToken);
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  };

  let response = await fetch(url, {
    ...fetchOptions,
    headers: await buildHeaders(false),
  });

  if (response.status === 401 && requiresAuth) {
    clearRoleAuthToken(authRole);
    response = await fetch(url, {
      ...fetchOptions,
      headers: await buildHeaders(true),
    });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as T;
}
