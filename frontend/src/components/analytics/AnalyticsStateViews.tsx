import { AlertCircle, CloudOff, Inbox, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import type { AnalyticsCopy } from '../../i18n/analyticsCopy';
import type { AnalyticsErrorState } from '../../types/analytics';

export function AnalyticsLoadingSkeleton({ copy }: { copy: AnalyticsCopy }) {
  return (
    <div role="status" aria-busy="true" aria-label={copy.states.loadingTitle} className="space-y-5">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
        <div className="h-28 animate-pulse rounded-xl bg-slate-200/75 xl:col-span-3 dark:bg-slate-800/70" />
        <div className="h-28 animate-pulse rounded-xl bg-slate-200/75 xl:col-span-2 dark:bg-slate-800/70" />
        <div className="h-28 animate-pulse rounded-xl bg-slate-200/75 xl:col-span-2 dark:bg-slate-800/70" />
        <div className="h-28 animate-pulse rounded-xl bg-slate-200/75 xl:col-span-3 dark:bg-slate-800/70" />
        <div className="h-28 animate-pulse rounded-xl bg-slate-200/75 xl:col-span-2 dark:bg-slate-800/70" />
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/65" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="h-64 animate-pulse rounded-xl bg-slate-200/70 lg:col-span-7 dark:bg-slate-800/65" />
        <div className="h-64 animate-pulse rounded-xl bg-slate-200/70 lg:col-span-5 dark:bg-slate-800/65" />
      </div>
      <p className="text-center text-xs text-slate-500 dark:text-slate-400">
        {copy.states.loadingSubtitle}
      </p>
    </div>
  );
}

export function AnalyticsEmptyState({
  copy,
  onReset,
}: {
  copy: AnalyticsCopy;
  onReset: () => void;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center shadow-xs dark:border-slate-700 dark:bg-[#111735]">
      <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </span>
      <h3 className="text-sm font-bold text-[#0B1026] dark:text-white">{copy.states.emptyTitle}</h3>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        {copy.states.emptySubtitle}
      </p>
      <button
        type="button"
        onClick={onReset}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-[#0D132B] dark:text-slate-200 dark:hover:bg-slate-800"
      >
        {copy.filters.resetBtn}
      </button>
    </div>
  );
}

export function AnalyticsErrorView({
  copy,
  error,
  onRetry,
  onSignIn,
}: {
  copy: AnalyticsCopy;
  error: AnalyticsErrorState;
  onRetry: () => void;
  onSignIn?: () => void;
}) {
  const isUnauth = error.kind === 'unauthorized';
  const isForbidden = error.kind === 'forbidden';
  const isUnavailable = error.kind === 'unavailable';

  const Icon = isUnauth
    ? Lock
    : isForbidden
      ? ShieldAlert
      : isUnavailable
        ? CloudOff
        : AlertCircle;

  const title = isUnauth
    ? copy.states.unauthorizedTitle
    : isForbidden
      ? copy.states.forbiddenTitle
      : isUnavailable
        ? copy.states.unavailableTitle
        : copy.states.errorTitle;

  const subtitle = isUnauth
    ? copy.states.unauthorizedSubtitle
    : isForbidden
      ? copy.states.forbiddenSubtitle
      : isUnavailable
        ? copy.states.unavailableSubtitle
        : error.message;

  const borderTone = isForbidden
    ? 'border-rose-300/80 bg-rose-50/50 dark:border-rose-500/40 dark:bg-rose-950/25'
    : isUnauth
      ? 'border-amber-300/80 bg-amber-50/50 dark:border-amber-500/40 dark:bg-amber-950/20'
      : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-[#111735]';

  return (
    <div role="alert" className={`rounded-xl border px-6 py-10 text-center shadow-xs ${borderTone}`}>
      <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white/90 text-slate-700 shadow-xs ring-1 ring-slate-200 dark:bg-[#0D132B] dark:text-slate-200 dark:ring-slate-700">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <h3 className="text-sm font-bold text-[#0B1026] dark:text-white">{title}</h3>
      <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {subtitle}
      </p>
      {error.message && error.message !== subtitle ? (
        <p className="mx-auto mt-2 max-w-lg rounded-md bg-slate-900/5 px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:bg-white/5 dark:text-slate-300">
          {error.message}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
        {isUnauth && onSignIn ? (
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171B3D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#232957] dark:bg-indigo-500 dark:text-[#0B1026] dark:hover:bg-indigo-400"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.states.signInBtn}</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-[#0D132B] dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{copy.states.retryBtn}</span>
        </button>
      </div>
    </div>
  );
}
