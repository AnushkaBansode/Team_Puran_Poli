import type {
  ActivePolicySchema,
  CategoryMasterRecord,
  OfflineIntakeDraftData,
  SupportedLanguage,
  UrgencyLevel,
} from '../types/grievance';
import {
  CATALOG_STORE_NAME,
  DRAFT_STORE_NAME,
  idbDelete,
  idbGet,
  idbPut,
} from './offlineDb';

const ACTIVE_DRAFT_KEY = 'active_citizen_intake';
const CATEGORIES_CATALOG_KEY = 'categories_v1';
const POLICY_SCHEMA_CATALOG_KEY = 'policy_schema_v1';

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  'accessToken',
  'access_token',
  'token',
  'authorization',
  'password',
  'secret',
  'sessionToken',
]);

export function stripDisallowedCredentialFields(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(k) || FORBIDDEN_CREDENTIAL_KEYS.has(k.toLowerCase())) {
      continue;
    }
    cleaned[k] = v;
  }
  return cleaned;
}

export interface SaveIntakeDraftInput {
  mode: 'text' | 'voice';
  rawText: string;
  voiceTranscript: string;
  languageHint: SupportedLanguage;
  categoryId: string | null;
  broadLocationTaluka: string;
  broadLocationLocality: string;
  urgency: UrgencyLevel;
  landmarkNote: string;
  answers: Record<string, unknown>;
  clientCapturedAt?: string | null;
}

export function isDraftMeaningfullyPopulated(input: SaveIntakeDraftInput): boolean {
  return Boolean(
    input.rawText.trim() ||
      input.voiceTranscript.trim() ||
      (input.categoryId && input.categoryId.trim()) ||
      input.broadLocationTaluka.trim() ||
      input.broadLocationLocality.trim() ||
      input.landmarkNote.trim() ||
      Object.values(input.answers || {}).some((val) =>
        typeof val === 'boolean' ? val : String(val ?? '').trim().length > 0
      )
  );
}

export async function saveIntakeDraft(input: SaveIntakeDraftInput): Promise<OfflineIntakeDraftData> {
  const now = new Date().toISOString();
  // Strict allowlist ensures auth tokens or passwords are never written to IndexedDB.
  const record: OfflineIntakeDraftData = {
    id: ACTIVE_DRAFT_KEY,
    mode: input.mode === 'voice' ? 'voice' : 'text',
    rawText: String(input.rawText ?? ''),
    voiceTranscript: String(input.voiceTranscript ?? ''),
    languageHint: input.languageHint,
    categoryId: input.categoryId ? String(input.categoryId) : null,
    broadLocationTaluka: String(input.broadLocationTaluka ?? ''),
    broadLocationLocality: String(input.broadLocationLocality ?? ''),
    urgency: input.urgency,
    landmarkNote: String(input.landmarkNote ?? ''),
    answers: stripDisallowedCredentialFields(input.answers),
    clientCapturedAt: input.clientCapturedAt || now,
    updatedAt: now,
    syncState: 'SAVED_LOCALLY',
  };
  await idbPut(DRAFT_STORE_NAME, ACTIVE_DRAFT_KEY, record);
  return record;
}

export async function loadIntakeDraft(): Promise<OfflineIntakeDraftData | null> {
  const found = await idbGet<OfflineIntakeDraftData>(DRAFT_STORE_NAME, ACTIVE_DRAFT_KEY);
  if (!found || typeof found !== 'object') return null;
  return {
    ...found,
    id: ACTIVE_DRAFT_KEY,
    answers: stripDisallowedCredentialFields(found.answers),
    syncState: 'SAVED_LOCALLY',
  };
}

export async function clearIntakeDraft(): Promise<void> {
  await idbDelete(DRAFT_STORE_NAME, ACTIVE_DRAFT_KEY);
}

export async function cacheOfflineCatalogData(params: {
  categories?: CategoryMasterRecord[];
  policySchema?: ActivePolicySchema | null;
}): Promise<void> {
  if (Array.isArray(params.categories) && params.categories.length > 0) {
    await idbPut(CATALOG_STORE_NAME, CATEGORIES_CATALOG_KEY, {
      key: CATEGORIES_CATALOG_KEY,
      updatedAt: new Date().toISOString(),
      categories: params.categories,
    });
  }
  if (params.policySchema) {
    await idbPut(CATALOG_STORE_NAME, POLICY_SCHEMA_CATALOG_KEY, {
      key: POLICY_SCHEMA_CATALOG_KEY,
      updatedAt: new Date().toISOString(),
      policySchema: params.policySchema,
    });
  }
}

export async function loadCachedOfflineCatalogData(): Promise<{
  categories: CategoryMasterRecord[];
  policySchema: ActivePolicySchema | null;
}> {
  const [catDoc, schemaDoc] = await Promise.all([
    idbGet<{ key: string; categories: CategoryMasterRecord[] }>(
      CATALOG_STORE_NAME,
      CATEGORIES_CATALOG_KEY
    ),
    idbGet<{ key: string; policySchema: ActivePolicySchema }>(
      CATALOG_STORE_NAME,
      POLICY_SCHEMA_CATALOG_KEY
    ),
  ]);
  return {
    categories: Array.isArray(catDoc?.categories) ? catDoc.categories : [],
    policySchema: schemaDoc?.policySchema ?? null,
  };
}
