import {
  ApiError,
  saveCitizenReference,
  setActiveIntakeRequestId,
  setLastPublicReference,
} from './apiClient';
import { grievanceService } from './grievanceService';
import { idbDelete, idbGet, idbGetAll, idbPut, OUTBOX_STORE_NAME } from './offlineDb';
import { stripDisallowedCredentialFields } from './offlineDraftService';
import type {
  OfflineOutboxDraftPayload,
  OfflineOutboxItem,
  SupportedLanguage,
  UrgencyLevel,
} from '../types/grievance';

export const OUTBOX_CHANGED_EVENT = 'mastermind:outbox-changed';

export interface EnqueueOfflineSubmissionInput {
  idempotencyKey?: string;
  text: string;
  languageHint: SupportedLanguage;
  intakeMode: 'text' | 'voice';
  clientCapturedAt?: string | null;
  confirmed?: boolean;
  draft: {
    category_id?: string | null;
    description?: string | null;
    broad_location_taluka?: string | null;
    broad_location_locality?: string | null;
    urgency?: UrgencyLevel | null;
    contact_preference?: string | null;
    answers?: Record<string, unknown> | null;
  };
}

export interface OutboxSyncBatchResult {
  syncedCount: number;
  replayedCount: number;
  failedCount: number;
  syncedReferences: string[];
  errors: string[];
  sessionExpired: boolean;
}

let syncInFlightPromise: Promise<OutboxSyncBatchResult> | null = null;

function generateClientIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `offsync-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `offsync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function notifyOutboxChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED_EVENT));
  } catch {
    // Ignore non-DOM environments cleanly
  }
}

export function isOfflineNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed')
    );
  }
  return false;
}

export async function listOfflineOutboxItems(): Promise<OfflineOutboxItem[]> {
  const rows = await idbGetAll<OfflineOutboxItem>(OUTBOX_STORE_NAME);
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function enqueueOfflineSubmission(
  input: EnqueueOfflineSubmissionInput
): Promise<OfflineOutboxItem> {
  const now = new Date().toISOString();
  const idempotencyKey = (input.idempotencyKey || generateClientIdempotencyKey()).trim();

  // Deduplicate cleanly if caller re-enqueues the same idempotencyKey
  const existing = await idbGet<OfflineOutboxItem>(OUTBOX_STORE_NAME, idempotencyKey);
  if (existing) {
    return existing;
  }

  const draftPayload: OfflineOutboxDraftPayload = {
    category_id: input.draft.category_id ?? null,
    description: input.draft.description ? String(input.draft.description).trim() : null,
    broad_location_taluka: input.draft.broad_location_taluka
      ? String(input.draft.broad_location_taluka).trim()
      : null,
    broad_location_locality: input.draft.broad_location_locality
      ? String(input.draft.broad_location_locality).trim()
      : null,
    urgency: input.draft.urgency ?? null,
    contact_preference: input.draft.contact_preference ?? 'portal',
    answers: input.draft.answers
      ? stripDisallowedCredentialFields(input.draft.answers)
      : null,
  };

  const item: OfflineOutboxItem = {
    id: idempotencyKey,
    idempotencyKey,
    text: String(input.text ?? '').trim(),
    languageHint: input.languageHint,
    intakeMode: input.intakeMode === 'voice' ? 'voice' : 'text',
    clientCapturedAt: input.clientCapturedAt || now,
    createdAt: now,
    updatedAt: now,
    confirmed: input.confirmed ?? true,
    syncState: 'PENDING_SYNC',
    attemptCount: 0,
    lastError: null,
    syncedReference: null,
    draft: draftPayload,
  };

  await idbPut(OUTBOX_STORE_NAME, item.id, item);
  notifyOutboxChanged();
  return item;
}

export async function removeOutboxItem(itemId: string): Promise<void> {
  await idbDelete(OUTBOX_STORE_NAME, itemId);
  notifyOutboxChanged();
}

export async function syncSingleOutboxItem(itemId: string): Promise<{
  ok: boolean;
  replayed: boolean;
  publicReference: string | null;
  error: string | null;
  sessionExpired: boolean;
}> {
  const item = await idbGet<OfflineOutboxItem>(OUTBOX_STORE_NAME, itemId);
  if (!item) {
    return {
      ok: false,
      replayed: false,
      publicReference: null,
      error: 'Queued item could not be located.',
      sessionExpired: false,
    };
  }

  const syncingItem: OfflineOutboxItem = {
    ...item,
    syncState: 'SYNCING',
    updatedAt: new Date().toISOString(),
  };
  await idbPut(OUTBOX_STORE_NAME, syncingItem.id, syncingItem);
  notifyOutboxChanged();

  try {
    const res = await grievanceService.syncOfflineSubmission(syncingItem);
    const confirmation = res.confirmation ?? {};
    const pubRef =
      typeof confirmation.public_reference === 'string' && confirmation.public_reference.trim()
        ? confirmation.public_reference.trim()
        : null;

    if (pubRef) {
      setLastPublicReference(pubRef);
      saveCitizenReference(pubRef);
    }
    setActiveIntakeRequestId(null);

    // Successful sync removes item cleanly from persistent pending queue.
    await idbDelete(OUTBOX_STORE_NAME, syncingItem.id);
    notifyOutboxChanged();

    return {
      ok: true,
      replayed: Boolean(res.replayed),
      publicReference: pubRef,
      error: null,
      sessionExpired: false,
    };
  } catch (err) {
    const sessionExpired = err instanceof ApiError && (err.status === 401 || err.status === 403);
    const message = sessionExpired
      ? 'Your citizen session expired while offline. Your draft is safely preserved; please sign in again and tap Retry.'
      : isOfflineNetworkError(err)
        ? 'Connection still unavailable. Retained in offline outbox for retry.'
        : err instanceof Error
          ? err.message
          : 'Synchronization failed. Retained in offline outbox for retry.';

    const failedItem: OfflineOutboxItem = {
      ...syncingItem,
      syncState: 'SYNC_FAILED',
      attemptCount: Number(syncingItem.attemptCount || 0) + 1,
      lastError: message,
      updatedAt: new Date().toISOString(),
    };
    await idbPut(OUTBOX_STORE_NAME, failedItem.id, failedItem);
    notifyOutboxChanged();

    return {
      ok: false,
      replayed: false,
      publicReference: null,
      error: message,
      sessionExpired,
    };
  }
}

export async function syncPendingOutbox(options?: {
  includeFailed?: boolean;
}): Promise<OutboxSyncBatchResult> {
  if (syncInFlightPromise) {
    return syncInFlightPromise;
  }

  const runBatch = async (): Promise<OutboxSyncBatchResult> => {
    const includeFailed = options?.includeFailed ?? true;
    const all = await listOfflineOutboxItems();
    const candidates = all.filter(
      (item) =>
        item.syncState === 'PENDING_SYNC' ||
        (includeFailed && item.syncState === 'SYNC_FAILED')
    );

    const syncedReferences: string[] = [];
    const errors: string[] = [];
    let syncedCount = 0;
    let replayedCount = 0;
    let failedCount = 0;
    let sessionExpired = false;

    for (const candidate of candidates) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        failedCount += 1;
        errors.push('Connection lost during synchronization; remaining items kept safely in queue.');
        break;
      }
      const outcome = await syncSingleOutboxItem(candidate.id);
      if (outcome.ok) {
        syncedCount += 1;
        if (outcome.replayed) replayedCount += 1;
        if (outcome.publicReference) syncedReferences.push(outcome.publicReference);
      } else {
        failedCount += 1;
        if (outcome.sessionExpired) sessionExpired = true;
        if (outcome.error) errors.push(outcome.error);
      }
    }

    return {
      syncedCount,
      replayedCount,
      failedCount,
      syncedReferences,
      errors,
      sessionExpired,
    };
  };

  syncInFlightPromise = runBatch().finally(() => {
    syncInFlightPromise = null;
  });
  return syncInFlightPromise;
}
