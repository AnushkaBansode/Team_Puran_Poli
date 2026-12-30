import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfflineOutboxItem } from '../types/grievance';
import {
  enqueueOfflineSubmission,
  listOfflineOutboxItems,
  OUTBOX_CHANGED_EVENT,
  removeOutboxItem,
  syncPendingOutbox,
  syncSingleOutboxItem,
  type EnqueueOfflineSubmissionInput,
  type OutboxSyncBatchResult,
} from '../services/offlineOutboxService';
import { useConnectivity } from './useConnectivity';

export interface OfflineOutboxHookState {
  isOnline: boolean;
  items: OfflineOutboxItem[];
  pendingCount: number;
  failedCount: number;
  syncing: boolean;
  lastSyncResult: OutboxSyncBatchResult | null;
  lastSyncMessage: string | null;
  lastSyncError: string | null;
  sessionExpired: boolean;
  refreshOutbox: () => Promise<OfflineOutboxItem[]>;
  syncNow: (includeFailed?: boolean) => Promise<OutboxSyncBatchResult>;
  retryItem: (itemId: string) => Promise<void>;
  discardFailedItem: (itemId: string) => Promise<void>;
  enqueueSubmission: (input: EnqueueOfflineSubmissionInput) => Promise<OfflineOutboxItem>;
}

export function useOfflineOutbox(): OfflineOutboxHookState {
  const { isOnline } = useConnectivity();
  const [items, setItems] = useState<OfflineOutboxItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<OutboxSyncBatchResult | null>(null);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const prevOnlineRef = useRef<boolean | null>(null);

  const refreshOutbox = useCallback(async () => {
    const loaded = await listOfflineOutboxItems();
    setItems(loaded);
    return loaded;
  }, []);

  const syncNow = useCallback(
    async (includeFailed = true): Promise<OutboxSyncBatchResult> => {
      setSyncing(true);
      setLastSyncError(null);
      try {
        const res = await syncPendingOutbox({ includeFailed });
        setLastSyncResult(res);
        setSessionExpired(res.sessionExpired);
        if (res.syncedCount > 0) {
          const refs = res.syncedReferences.join(', ');
          setLastSyncMessage(
            refs
              ? `Synced ${res.syncedCount} offline grievance(s): ${refs}.`
              : `Synced ${res.syncedCount} offline grievance(s).`
          );
        }
        if (res.failedCount > 0 && res.errors.length > 0) {
          setLastSyncError(res.errors[0]);
        }
        await refreshOutbox();
        return res;
      } finally {
        setSyncing(false);
      }
    },
    [refreshOutbox]
  );

  const retryItem = useCallback(
    async (itemId: string) => {
      setSyncing(true);
      setLastSyncError(null);
      try {
        const res = await syncSingleOutboxItem(itemId);
        if (res.ok) {
          setLastSyncMessage(
            res.publicReference
              ? `Synced offline grievance ${res.publicReference}${res.replayed ? ' (idempotent replay)' : ''}.`
              : 'Synced offline grievance cleanly.'
          );
          setSessionExpired(false);
        } else {
          setLastSyncError(res.error);
          setSessionExpired(res.sessionExpired);
        }
        await refreshOutbox();
      } finally {
        setSyncing(false);
      }
    },
    [refreshOutbox]
  );

  const discardFailedItem = useCallback(
    async (itemId: string) => {
      await removeOutboxItem(itemId);
      await refreshOutbox();
    },
    [refreshOutbox]
  );

  const enqueueSubmission = useCallback(
    async (input: EnqueueOfflineSubmissionInput) => {
      const saved = await enqueueOfflineSubmission(input);
      await refreshOutbox();
      return saved;
    },
    [refreshOutbox]
  );

  useEffect(() => {
    void refreshOutbox();
    const onChanged = () => {
      void refreshOutbox();
    };
    window.addEventListener(OUTBOX_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(OUTBOX_CHANGED_EVENT, onChanged);
    };
  }, [refreshOutbox]);

  // Trigger automatic synchronization cleanly whenever connectivity comes back online.
  useEffect(() => {
    const previous = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (isOnline && (previous === false || previous === null)) {
      void listOfflineOutboxItems().then((loaded) => {
        if (loaded.some((i) => i.syncState === 'PENDING_SYNC' || (previous === false && i.syncState === 'SYNC_FAILED'))) {
          void syncNow(previous === false);
        }
      });
    }
  }, [isOnline, syncNow]);

  const pendingCount = items.filter((i) => i.syncState !== 'SYNCED').length;
  const failedCount = items.filter((i) => i.syncState === 'SYNC_FAILED').length;

  return {
    isOnline,
    items,
    pendingCount,
    failedCount,
    syncing,
    lastSyncResult,
    lastSyncMessage,
    lastSyncError,
    sessionExpired,
    refreshOutbox,
    syncNow,
    retryItem,
    discardFailedItem,
    enqueueSubmission,
  };
}
