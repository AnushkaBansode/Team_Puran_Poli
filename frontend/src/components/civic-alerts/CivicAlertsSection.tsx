import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  hasActiveCitizenSession,
  STAFF_AUTH_CHANGED_EVENT,
} from '../../services/apiClient';
import { civicAlertService } from '../../services/civicAlertService';
import type {
  CivicAlertDataError,
  CivicAlertDataProvider,
  LocalitySubscription,
  PublicCivicAlert,
  PublicIncidentProgress,
} from '../../types/civicAlert';
import { CivicAlertCard, type AffectedActionState } from './CivicAlertCard';
import { CivicAlertProgress } from './CivicAlertProgress';
import { CIVIC_ALERT_COPY } from './civicAlertCopy';

export interface CivicAlertsSectionProps {
  /**
   * Optional typed data provider.
   * - In production (/citizen/dashboard), defaults automatically to the live
   *   authenticated civicAlertService connected to /api/civic-alerts/*.
   * - In /dev-preview/citizen/civic-alerts, an isolated synthetic provider is passed
   *   with isDevPreview={true} so ZERO live backend requests occur.
   * - In unit tests, mocked providers or mocked fetch may be used.
   */
  dataProvider?: CivicAlertDataProvider;
  isDevPreview?: boolean;
  /** Optional initial progress alert ID (used by preview scenario C). */
  autoOpenProgressAlertId?: string | null;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function isAuthFailure(err: unknown): boolean {
  const e = err as Partial<CivicAlertDataError> | null;
  return Boolean(e && (e.isAuthError || e.status === 401 || e.status === 403));
}

function isUnavailableFailure(err: unknown): boolean {
  const e = err as Partial<CivicAlertDataError> | null;
  return Boolean(e && (e.isExpiredOrWithdrawn || e.status === 404 || e.status === 409));
}

function extractMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return fallback;
}

/**
 * Compact, accessible Zero-Complaint Civic Alerts section displayed ONLY inside
 * the Citizen Dashboard. Failures never crash or block other dashboard features.
 */
export function CivicAlertsSection({
  dataProvider,
  isDevPreview = false,
  autoOpenProgressAlertId = null,
}: CivicAlertsSectionProps) {
  const { language } = useLanguage();
  const copy = CIVIC_ALERT_COPY[language] ?? CIVIC_ALERT_COPY.en;

  const usingLiveDefault = dataProvider === undefined && !isDevPreview;
  const activeProvider: CivicAlertDataProvider | undefined =
    dataProvider ?? (isDevPreview ? undefined : civicAlertService);

  const [alerts, setAlerts] = useState<PublicCivicAlert[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(activeProvider));
  const [error, setError] = useState<string | null>(null);
  const [authError, setAuthError] = useState(false);
  const [subscriptionRequired, setSubscriptionRequired] = useState(false);
  const [showLocalityForm, setShowLocalityForm] = useState(false);
  const [subscriptions, setSubscriptions] = useState<LocalitySubscription[]>([]);

  const [talukaInput, setTalukaInput] = useState('');
  const [localityInput, setLocalityInput] = useState('');
  const [subBusy, setSubBusy] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);

  const [actionStates, setActionStates] = useState<Record<string, AffectedActionState>>({});
  const [actionErrors, setActionErrors] = useState<Record<string, string | null>>({});
  const pendingRef = useRef<Set<string>>(new Set());

  const [progressOpen, setProgressOpen] = useState(false);
  const [progressAlertId, setProgressAlertId] = useState<string | null>(null);
  const [progressData, setProgressData] = useState<PublicIncidentProgress | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState<string | null>(null);

  const listSeqRef = useRef(0);
  const progressSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const progressAbortRef = useRef<AbortController | null>(null);

  const clearAllCitizenData = useCallback(() => {
    listAbortRef.current?.abort();
    progressAbortRef.current?.abort();
    listSeqRef.current += 1;
    progressSeqRef.current += 1;
    pendingRef.current.clear();
    setLoading(false);
    setProgressLoading(false);
    setAlerts([]);
    setSubscriptions([]);
    setSubscriptionRequired(false);
    setShowLocalityForm(false);
    setActionStates({});
    setActionErrors({});
    setProgressOpen(false);
    setProgressAlertId(null);
    setProgressData(null);
    setProgressError(null);
    setError(null);
    setAuthError(false);
  }, []);

  const loadAlerts = useCallback(async () => {
    if (!activeProvider) {
      setLoading(false);
      setAlerts([]);
      return;
    }

    // Never fire live citizen requests or auto-mint anonymous sessions when logged out
    if (usingLiveDefault && !hasActiveCitizenSession()) {
      clearAllCitizenData();
      setAuthError(true);
      setError(copy.authRequiredBody);
      return;
    }

    listAbortRef.current?.abort();
    const ctrl = new AbortController();
    listAbortRef.current = ctrl;
    const seq = ++listSeqRef.current;

    setLoading(true);
    setError(null);
    setAuthError(false);

    try {
      const resp = await activeProvider.listAlerts({
        limit: 20,
        offset: 0,
        signal: ctrl.signal,
      });
      if (seq !== listSeqRef.current) return;
      setAlerts(Array.isArray(resp?.items) ? resp.items : []);
      setSubscriptionRequired(Boolean(resp?.subscription_required));
      if (activeProvider.listSubscriptions) {
        void activeProvider
          .listSubscriptions(ctrl.signal)
          .then((rows) => {
            if (seq === listSeqRef.current) setSubscriptions(rows);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      if (isAbortError(err) || seq !== listSeqRef.current) return;
      setAlerts([]);
      setSubscriptions([]);
      if (isAuthFailure(err)) {
        setAuthError(true);
        setError(extractMessage(err, copy.authRequiredBody));
      } else {
        setError(extractMessage(err, copy.errorTitle));
      }
    } finally {
      if (seq === listSeqRef.current) setLoading(false);
    }
  }, [activeProvider, clearAllCitizenData, copy.authRequiredBody, copy.errorTitle, usingLiveDefault]);

  useEffect(() => {
    void loadAlerts();
    return () => {
      listAbortRef.current?.abort();
      progressAbortRef.current?.abort();
    };
  }, [loadAlerts]);

  // Immediately purge prior citizen alerts/registrations on logout or account switch
  useEffect(() => {
    if (isDevPreview) return;
    const onAuthChanged = () => {
      clearAllCitizenData();
      void loadAlerts();
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, [clearAllCitizenData, isDevPreview, loadAlerts]);

  const handleTrackIncident = useCallback(
    async (alertId: string) => {
      if (!activeProvider) return;
      progressAbortRef.current?.abort();
      const ctrl = new AbortController();
      progressAbortRef.current = ctrl;
      const seq = ++progressSeqRef.current;

      setProgressOpen(true);
      setProgressAlertId(alertId);
      setProgressLoading(true);
      setProgressError(null);
      setProgressData(null);

      try {
        const result = await activeProvider.getProgress(alertId, ctrl.signal);
        if (seq !== progressSeqRef.current) return;
        setProgressData(result);
      } catch (err) {
        if (isAbortError(err) || seq !== progressSeqRef.current) return;
        if (isAuthFailure(err)) {
          clearAllCitizenData();
          setAuthError(true);
          setError(extractMessage(err, copy.authRequiredBody));
          return;
        }
        setProgressError(extractMessage(err, copy.progressError));
      } finally {
        if (seq === progressSeqRef.current) setProgressLoading(false);
      }
    },
    [activeProvider, clearAllCitizenData, copy.authRequiredBody, copy.progressError]
  );

  useEffect(() => {
    if (autoOpenProgressAlertId && activeProvider) {
      void handleTrackIncident(autoOpenProgressAlertId);
    }
  }, [activeProvider, autoOpenProgressAlertId, handleTrackIncident]);

  const handleMarkAffected = useCallback(
    async (alertId: string) => {
      if (!activeProvider || pendingRef.current.has(alertId)) return;
      pendingRef.current.add(alertId);
      setActionStates((prev) => ({ ...prev, [alertId]: 'pending' }));
      setActionErrors((prev) => ({ ...prev, [alertId]: null }));

      try {
        const result = await activeProvider.registerAffected(alertId);
        setAlerts((prev) =>
          prev.map((item) =>
            item.alert_id === alertId
              ? {
                  ...item,
                  citizen_already_affected: true,
                  affected_citizen_count: result.affected_citizen_count,
                }
              : item
          )
        );
        setActionStates((prev) => ({
          ...prev,
          [alertId]: result.already_registered ? 'already' : 'registered',
        }));
      } catch (err) {
        if (isAbortError(err)) return;
        if (isUnavailableFailure(err)) {
          setActionStates((prev) => ({ ...prev, [alertId]: 'unavailable' }));
          // Refresh alert list so withdrawn/expired entries clear cleanly
          void loadAlerts();
        } else if (isAuthFailure(err)) {
          clearAllCitizenData();
          setAuthError(true);
          setError(extractMessage(err, copy.authRequiredBody));
        } else {
          setActionStates((prev) => ({ ...prev, [alertId]: 'error' }));
          setActionErrors((prev) => ({
            ...prev,
            [alertId]: extractMessage(err, copy.affectedRetryMsg),
          }));
        }
      } finally {
        pendingRef.current.delete(alertId);
      }
    },
    [activeProvider, clearAllCitizenData, copy.affectedRetryMsg, copy.authRequiredBody, loadAlerts]
  );

  const handleSaveLocality = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProvider?.subscribeLocality) return;
    const t = talukaInput.trim();
    const l = localityInput.trim();
    if (t.length < 2 || l.length < 2) {
      setSubError(copy.subscribeError);
      return;
    }
    setSubBusy(true);
    setSubError(null);
    try {
      await activeProvider.subscribeLocality({ taluka: t, locality: l });
      setTalukaInput('');
      setLocalityInput('');
      setShowLocalityForm(false);
      await loadAlerts();
    } catch (err) {
      if (isAuthFailure(err)) {
        clearAllCitizenData();
        setAuthError(true);
        setError(extractMessage(err, copy.authRequiredBody));
        return;
      }
      setSubError(extractMessage(err, copy.subscribeError));
    } finally {
      setSubBusy(false);
    }
  };

  if (!activeProvider) {
    return (
      <section
        aria-label={copy.sectionHeading}
        className="midnights-subcard flex items-center gap-2.5 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-3 text-xs text-slate-700 dark:border-violet-400/25 dark:bg-[#121638]/70 dark:text-[#D8DCEB]/85"
      >
        <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-violet-300" aria-hidden="true" />
        <span>{copy.loadingLabel}</span>
      </section>
    );
  }

  return (
    <section
      aria-label={copy.sectionHeading}
      className="space-y-3 rounded-2xl border border-amber-300/50 bg-amber-50/40 p-4 sm:p-5 dark:border-amber-400/25 dark:bg-[#111536]/60"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-[#0B1026] dark:text-[#F5F3FF]">
                {copy.sectionHeading}
              </h2>
              {isDevPreview && (
                <span className="rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-950 dark:bg-amber-500/20 dark:text-amber-100">
                  {copy.previewBadge}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-[#D8DCEB]/80">{copy.sectionSubtext}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeProvider.subscribeLocality && !authError && (
            <button
              type="button"
              onClick={() => setShowLocalityForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-violet-100"
            >
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              {subscriptions[0]
                ? `${subscriptions[0].broad_location_locality}`
                : copy.manageLocalityBtn}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAlerts()}
            disabled={loading}
            aria-label="Refresh civic updates"
            className="inline-flex items-center justify-center rounded-xl border border-indigo-200 bg-white p-1.5 text-indigo-800 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 disabled:opacity-50 dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-violet-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {isDevPreview && (
        <p className="rounded-xl border border-amber-300 bg-amber-100/70 px-3 py-2 text-[11px] text-amber-950 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-100">
          {copy.previewNotice}
        </p>
      )}

      {/* Optional inline locality subscription form (NO GPS, NO hardcoded localities) */}
      {(subscriptionRequired || showLocalityForm) && activeProvider.subscribeLocality && !authError && (
        <form
          onSubmit={(e) => void handleSaveLocality(e)}
          className="rounded-xl border border-indigo-200 bg-white p-3.5 space-y-2.5 dark:border-violet-400/25 dark:bg-[#0B1026]/80"
        >
          <p className="text-xs font-bold text-[#0B1026] dark:text-[#F5F3FF]">
            {copy.subscribeTitle}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-[#D8DCEB]/80">{copy.subscribeBody}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label htmlFor="civic-sub-taluka" className="sr-only">
                {copy.talukaLabel}
              </label>
              <input
                id="civic-sub-taluka"
                type="text"
                value={talukaInput}
                onChange={(e) => setTalukaInput(e.target.value)}
                placeholder={copy.talukaPlaceholder}
                className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs text-[#0B1026] focus:border-indigo-400 focus:outline-none dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-[#F5F3FF]"
              />
            </div>
            <div>
              <label htmlFor="civic-sub-locality" className="sr-only">
                {copy.localityLabel}
              </label>
              <input
                id="civic-sub-locality"
                type="text"
                value={localityInput}
                onChange={(e) => setLocalityInput(e.target.value)}
                placeholder={copy.localityPlaceholder}
                className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs text-[#0B1026] focus:border-indigo-400 focus:outline-none dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-[#F5F3FF]"
              />
            </div>
            <button
              type="submit"
              disabled={subBusy}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-400 dark:text-[#061318]"
            >
              {subBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {subBusy ? copy.subscribingBtn : copy.subscribeBtn}
            </button>
          </div>
          {subError && (
            <p role="alert" className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
              {subError}
            </p>
          )}
        </form>
      )}

      {/* Main state area */}
      {loading ? (
        <div
          role="status"
          aria-busy="true"
          className="flex items-center gap-2 rounded-xl border border-indigo-100 bg-white/80 px-4 py-3 text-xs text-slate-600 dark:border-violet-400/20 dark:bg-[#0B1026]/55 dark:text-[#D8DCEB]"
        >
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-violet-300" aria-hidden="true" />
          <span>{copy.loadingLabel}</span>
        </div>
      ) : authError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-bold">{copy.authRequiredTitle}</p>
            <p className="mt-0.5 opacity-90">{error || copy.authRequiredBody}</p>
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-bold">{copy.errorTitle}</p>
              <p className="mt-0.5 opacity-90">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAlerts()}
            className="rounded-lg border border-rose-400 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-100"
          >
            {copy.retryBtn}
          </button>
        </div>
      ) : subscriptionRequired ? null : alerts.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-white/75 px-4 py-2.5 text-xs text-slate-600 dark:border-emerald-400/20 dark:bg-[#0B1026]/50 dark:text-[#D8DCEB]/85">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
          <span>
            <strong className="font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
              {copy.emptyTitle}.
            </strong>{' '}
            {copy.emptyBody}
          </span>
        </div>
      ) : (
        <div className={alerts.length > 1 ? 'grid grid-cols-1 gap-3.5 lg:grid-cols-2' : 'space-y-3'}>
          {alerts.map((alert) => (
            <CivicAlertCard
              key={alert.alert_id}
              alert={alert}
              actionState={actionStates[alert.alert_id] ?? 'idle'}
              actionError={actionErrors[alert.alert_id] ?? null}
              onMarkAffected={(id) => void handleMarkAffected(id)}
              onTrackIncident={(id) => void handleTrackIncident(id)}
              copy={copy}
            />
          ))}
        </div>
      )}

      {/* Always preserve right to file an individual complaint */}
      <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#D8DCEB]/75">
        <span>{copy.rightToComplainNote}</span>
        <Link
          to="/citizen/register-grievance"
          className="font-semibold text-indigo-700 hover:underline dark:text-violet-300"
        >
          {copy.fileIndividualLink} →
        </Link>
      </p>

      <CivicAlertProgress
        open={progressOpen}
        progress={progressData}
        loading={progressLoading}
        error={progressError}
        onClose={() => {
          progressAbortRef.current?.abort();
          setProgressOpen(false);
          setProgressAlertId(null);
        }}
        onRetry={progressAlertId ? () => void handleTrackIncident(progressAlertId) : undefined}
        copy={copy}
      />
    </section>
  );
}
