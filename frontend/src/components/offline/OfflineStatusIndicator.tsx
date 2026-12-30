import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Loader2,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { OfflineOutboxItem, SupportedLanguage } from '../../types/grievance';
import { getExtension05Copy } from '../../i18n/extension05Copy';

interface OfflineStatusIndicatorProps {
  isOnline: boolean;
  items: OfflineOutboxItem[];
  pendingCount: number;
  syncing: boolean;
  hasLocalDraft?: boolean;
  lastSyncMessage?: string | null;
  lastSyncError?: string | null;
  language?: SupportedLanguage;
  onSyncNow: () => void;
  onRetryItem: (itemId: string) => void;
  onDiscardItem?: (itemId: string) => void;
}

export function OfflineStatusIndicator({
  isOnline,
  items,
  pendingCount,
  syncing,
  hasLocalDraft = false,
  lastSyncMessage = null,
  lastSyncError = null,
  language = 'en',
  onSyncNow,
  onRetryItem,
  onDiscardItem,
}: OfflineStatusIndicatorProps) {
  const [expanded, setExpanded] = useState(pendingCount > 0);
  const labels = getExtension05Copy(language).connectivity;

  return (
    <section
      aria-label={labels.regionLabel}
      className={`rounded-xl border px-4 py-3 text-xs transition ${
        isOnline
          ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111C33]'
          : 'border-amber-300 bg-amber-50/80 dark:border-amber-700/60 dark:bg-amber-950/35'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold ${
              isOnline
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-600 dark:bg-amber-900/50 dark:text-amber-100'
            }`}
          >
            {isOnline ? (
              <Wifi className="h-3.5 w-3.5 text-[#0F766E] dark:text-emerald-300" aria-hidden="true" />
            ) : (
              <CloudOff className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            )}
            <span>{isOnline ? labels.online : labels.offline}</span>
          </span>

          {hasLocalDraft ? (
            <span className="rounded-full border border-slate-300 bg-[#F8F7F4] px-2.5 py-0.5 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
              SAVED_LOCALLY · {labels.savedLocally}
            </span>
          ) : null}

          {pendingCount > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-0.5 font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
            >
              <span>
                {pendingCount} {labels.pending}
              </span>
              {expanded ? (
                <ChevronUp className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingCount > 0 && isOnline ? (
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncNow}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1 font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-60"
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{syncing ? labels.syncing : labels.syncNow}</span>
            </button>
          ) : null}
        </div>
      </div>

      {lastSyncMessage ? (
        <div
          role="status"
          className="mt-2.5 flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lastSyncMessage}</span>
        </div>
      ) : null}

      {lastSyncError ? (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 font-medium text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lastSyncError}</span>
        </div>
      ) : null}

      {expanded && items.length > 0 ? (
        <div className="mt-3 space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {labels.queuedTitle} ({items.length})
          </p>
          <ul className="space-y-2">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                        item.syncState === 'SYNC_FAILED'
                          ? 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200'
                          : item.syncState === 'SYNCING'
                            ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200'
                            : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                      }`}
                    >
                      {labels.states[item.syncState] ?? item.syncState}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {labels.capturedAt}: {new Date(item.clientCapturedAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="truncate font-medium text-[#0F172A] dark:text-white">
                    {item.text}
                  </p>
                  {item.lastError ? (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300">{item.lastError}</p>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={syncing || !isOnline}
                    onClick={() => onRetryItem(item.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>{labels.retry}</span>
                  </button>
                  {onDiscardItem && item.syncState === 'SYNC_FAILED' ? (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => onDiscardItem(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-800 dark:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>{labels.discard}</span>
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
