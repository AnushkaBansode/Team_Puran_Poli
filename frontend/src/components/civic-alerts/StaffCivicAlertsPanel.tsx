import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  Building2,
  CheckCircle2,
  Eye,
  FilePlus2,
  Loader2,
  MapPin,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  getExplicitStaffSession,
  isDistrictAdminSession,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { civicAlertStaffService } from '../../services/civicAlertService';
import type {
  AlertLifecycleStatus,
  CivicAlertDataError,
  CivicAlertStaffOut,
  CivicIncidentEligibilityResult,
  PublicIncidentProgress,
} from '../../types/civicAlert';
import type { PortalId } from '../../types/grievance';
import { EmptyState, ErrorState, LoadingSkeleton } from '../ui';
import { CivicAlertProgress } from './CivicAlertProgress';
import { CIVIC_ALERT_COPY, STAFF_CIVIC_ALERT_COPY } from './civicAlertCopy';

export interface StaffCivicAlertsPanelProps {
  portal: Extract<PortalId, 'officer' | 'department' | 'admin'>;
}

const LIFECYCLE_BADGE: Record<AlertLifecycleStatus, string> = {
  DRAFT: 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  PENDING_APPROVAL:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-600/50 dark:bg-amber-950/40 dark:text-amber-200',
  PUBLISHED:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-600/50 dark:bg-emerald-950/40 dark:text-emerald-200',
  RESOLVED:
    'border-violet-300 bg-violet-50 text-[#5141B8] dark:border-violet-600/50 dark:bg-violet-950/40 dark:text-violet-200',
  WITHDRAWN:
    'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/50 dark:bg-rose-950/40 dark:text-rose-200',
  EXPIRED:
    'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
};

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function asAlertError(err: unknown, fallback: string): CivicAlertDataError {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err as CivicAlertDataError;
  }
  return { message: fallback };
}

export function StaffCivicAlertsPanel({ portal }: StaffCivicAlertsPanelProps) {
  const { language } = useLanguage();
  const copy = STAFF_CIVIC_ALERT_COPY[language] ?? STAFF_CIVIC_ALERT_COPY.en;
  const publicCopy = CIVIC_ALERT_COPY[language] ?? CIVIC_ALERT_COPY.en;

  const [sessionTick, setSessionTick] = useState(0);
  const staffSession = useMemo(
    () => (sessionTick >= 0 ? getExplicitStaffSession() : null),
    [sessionTick]
  );

  const canApproveOrWithdraw = staffSession?.role === 'SUPERVISOR';
  const isDistrictWide = isDistrictAdminSession(staffSession);
  const defaultAuthRole = portal === 'officer' ? 'OFFICER' : 'SUPERVISOR';

  const [activeTab, setActiveTab] = useState<'alerts' | 'eligible'>('alerts');
  const [statusFilter, setStatusFilter] = useState<AlertLifecycleStatus | ''>('');
  const [includeIneligible, setIncludeIneligible] = useState(false);

  const [alerts, setAlerts] = useState<CivicAlertStaffOut[]>([]);
  const [departmentScope, setDepartmentScope] = useState<string | null>(null);
  const [eligibleIncidents, setEligibleIncidents] = useState<CivicIncidentEligibilityResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  // Draft modal/panel state
  const [draftIncident, setDraftIncident] = useState<CivicIncidentEligibilityResult | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftUseAi, setDraftUseAi] = useState(true);
  const [draftSubmitNow, setDraftSubmitNow] = useState(true);
  const [draftBusy, setDraftBusy] = useState(false);

  // Approve modal state
  const [approveAlert, setApproveAlert] = useState<CivicAlertStaffOut | null>(null);
  const [approveTitle, setApproveTitle] = useState('');
  const [approveSummary, setApproveSummary] = useState('');

  // Progress update modal state
  const [progressTarget, setProgressTarget] = useState<CivicAlertStaffOut | null>(null);
  const [progressStatus, setProgressStatus] = useState<'INVESTIGATING' | 'WORK_IN_PROGRESS' | 'RESOLVED'>('WORK_IN_PROGRESS');
  const [progressMessage, setProgressMessage] = useState('');
  const [physicalVerified, setPhysicalVerified] = useState(false);

  // Withdraw modal state
  const [withdrawTarget, setWithdrawTarget] = useState<CivicAlertStaffOut | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  // Public progress preview drawer
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<PublicIncidentProgress | null>(null);

  const loadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadQueue = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setError(null);
    setIsAuthError(false);

    try {
      const [alertsResp, eligResp] = await Promise.all([
        civicAlertStaffService.listStaffAlerts({
          status: statusFilter || undefined,
          limit: 50,
          offset: 0,
          signal: ctrl.signal,
        }),
        civicAlertStaffService.listEligibleIncidents({
          maxIncidents: 100,
          includeIneligible,
          signal: ctrl.signal,
        }),
      ]);
      if (seq !== loadSeqRef.current) return;
      setAlerts(Array.isArray(alertsResp.items) ? alertsResp.items : []);
      setDepartmentScope(alertsResp.department_scope ?? null);
      setEligibleIncidents(Array.isArray(eligResp.items) ? eligResp.items : []);
    } catch (err) {
      if (isAbortError(err) || seq !== loadSeqRef.current) return;
      const parsed = asAlertError(err, 'Failed to load civic alert management queue.');
      setError(parsed.message);
      setIsAuthError(Boolean(parsed.isAuthError));
      setAlerts([]);
      setEligibleIncidents([]);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [includeIneligible, statusFilter]);

  useEffect(() => {
    void loadQueue();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadQueue]);

  useEffect(() => {
    const onAuthChange = () => {
      setSessionTick((n) => n + 1);
      setActionBanner(null);
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChange);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChange);
  }, []);

  const handleOpenDraft = (inc: CivicIncidentEligibilityResult) => {
    setDraftIncident(inc);
    setDraftTitle('');
    setDraftSummary('');
    setDraftUseAi(true);
    setDraftSubmitNow(true);
    setActionBanner(null);
  };

  const handleCreateDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!draftIncident) return;
    setDraftBusy(true);
    setActionBanner(null);
    try {
      const hasCustom = draftTitle.trim().length >= 5 && draftSummary.trim().length >= 15;
      const resp = await civicAlertStaffService.createDraft({
        incident_id: draftIncident.incident_id,
        public_title: hasCustom ? draftTitle.trim() : null,
        public_summary: hasCustom ? draftSummary.trim() : null,
        use_ai_draft: hasCustom ? false : draftUseAi,
        submit_for_approval: draftSubmitNow,
      });
      setDraftIncident(null);
      setActiveTab('alerts');
      setActionBanner({
        type: 'ok',
        text: resp.created
          ? `Civic advisory ${resp.alert.alert_id} prepared (${resp.alert.lifecycle_status}).`
          : `Existing advisory ${resp.alert.alert_id} loaded for this incident.`,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({ type: 'err', text: asAlertError(err, 'Unable to draft civic alert.').message });
    } finally {
      setDraftBusy(false);
    }
  };

  const handleSubmitApproval = async (alertId: string) => {
    setBusyId(alertId);
    setActionBanner(null);
    try {
      const updated = await civicAlertStaffService.submitForApproval(alertId);
      setActionBanner({
        type: 'ok',
        text: `Alert ${updated.alert_id} submitted for Supervisor approval.`,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({ type: 'err', text: asAlertError(err, 'Submit failed.').message });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmApprove = async (e: FormEvent) => {
    e.preventDefault();
    if (!approveAlert) return;
    setBusyId(approveAlert.alert_id);
    setActionBanner(null);
    try {
      const updated = await civicAlertStaffService.approveAndPublish(approveAlert.alert_id, {
        public_title: approveTitle.trim().length >= 5 ? approveTitle.trim() : null,
        public_summary: approveSummary.trim().length >= 15 ? approveSummary.trim() : null,
      });
      setApproveAlert(null);
      setActionBanner({
        type: 'ok',
        text: `Civic alert "${updated.public_title}" approved and published to citizens in ${updated.broad_location_locality}.`,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({ type: 'err', text: asAlertError(err, 'Approval failed.').message });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveProgress = async (e: FormEvent) => {
    e.preventDefault();
    if (!progressTarget) return;
    setBusyId(progressTarget.alert_id);
    setActionBanner(null);
    try {
      const updated = await civicAlertStaffService.updatePublicProgress(progressTarget.alert_id, {
        public_progress_status: progressStatus,
        public_message: progressMessage.trim(),
        physical_repair_verified: physicalVerified,
      });
      setProgressTarget(null);
      setProgressMessage('');
      setActionBanner({
        type: 'ok',
        text: `Published public update (${updated.public_progress_status}) for ${updated.public_title}.`,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({ type: 'err', text: asAlertError(err, 'Progress update failed.').message });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmWithdraw = async (e: FormEvent) => {
    e.preventDefault();
    if (!withdrawTarget) return;
    setBusyId(withdrawTarget.alert_id);
    setActionBanner(null);
    try {
      const updated = await civicAlertStaffService.withdrawAlert(withdrawTarget.alert_id, {
        reason: withdrawReason.trim(),
      });
      setWithdrawTarget(null);
      setWithdrawReason('');
      setActionBanner({
        type: 'ok',
        text: `Civic alert ${updated.alert_id} withdrawn.`,
      });
      await loadQueue();
    } catch (err) {
      setActionBanner({ type: 'err', text: asAlertError(err, 'Withdrawal failed.').message });
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenPreview = async (alertId: string) => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewData(null);
    try {
      const data = await civicAlertStaffService.getPublicProgress(alertId);
      setPreviewData(data);
    } catch (err) {
      setPreviewError(asAlertError(err, 'Unable to load public advisory progress.').message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const pendingApprovalCount = alerts.filter((a) => a.lifecycle_status === 'PENDING_APPROVAL').length;
  const publishedCount = alerts.filter((a) => a.lifecycle_status === 'PUBLISHED').length;
  const totalAffected = alerts.reduce((sum, a) => sum + (a.affected_citizen_count || 0), 0);
  const readyEligibleCount = eligibleIncidents.filter((e) => e.eligible && !e.has_existing_alert).length;

  return (
    <div className="space-y-5">
      {/* Operational Header */}
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#6554D0] dark:text-violet-300">
                <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                {copy.pageEyebrow}
              </span>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {departmentScope || staffSession?.departmentId
                  ? `${copy.scopeBadgePrefix}: ${departmentScope || staffSession?.departmentId}`
                  : isDistrictWide
                    ? copy.districtWideScope
                    : copy.scopeBadgePrefix}
              </span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl dark:text-white">
              {copy.pageTitle}
            </h1>
            <p className="max-w-3xl text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {copy.pageSubtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{copy.refreshBtn}</span>
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-3.5 py-2.5 text-xs text-[#0F172A] dark:border-violet-800/50 dark:bg-violet-950/30 dark:text-violet-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
          <span>{canApproveOrWithdraw ? copy.approvalNoticeSupervisor : copy.approvalNoticeOfficer}</span>
        </div>
      </header>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {copy.lifecycleLabels.PENDING_APPROVAL}
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-300">
            {pendingApprovalCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-emerald-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {copy.lifecycleLabels.PUBLISHED}
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-300">
            {publishedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-sky-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {copy.affectedLabel}
          </p>
          <p className="mt-1 text-2xl font-bold text-[#0F172A] dark:text-white">{totalAffected}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0F172A] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {copy.tabEligible}
          </p>
          <p className="mt-1 text-2xl font-bold text-[#6554D0] dark:text-violet-300">
            {readyEligibleCount}
          </p>
        </div>
      </div>

      {actionBanner && (
        <div
          role={actionBanner.type === 'err' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
            actionBanner.type === 'err'
              ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/30 dark:text-rose-100'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-100'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-xs font-bold underline"
          >
            {copy.cancelBtn}
          </button>
        </div>
      )}

      {/* Navigation Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-center gap-2" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'alerts'}
            onClick={() => setActiveTab('alerts')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === 'alerts'
                ? 'bg-[#6554D0] text-white'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            {copy.tabAlerts} ({alerts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'eligible'}
            onClick={() => setActiveTab('eligible')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === 'eligible'
                ? 'bg-[#6554D0] text-white'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            {copy.tabEligible} ({eligibleIncidents.length})
          </button>
        </div>

        {activeTab === 'alerts' ? (
          <div className="flex items-center gap-2">
            <label
              htmlFor="staff-civic-status-filter"
              className="text-xs font-semibold text-slate-600 dark:text-slate-300"
            >
              {copy.statusFilterLabel}:
            </label>
            <select
              id="staff-civic-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AlertLifecycleStatus | '')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="">{copy.allStatusesOption}</option>
              {(Object.keys(copy.lifecycleLabels) as AlertLifecycleStatus[]).map((st) => (
                <option key={st} value={st}>
                  {copy.lifecycleLabels[st]}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={includeIneligible}
              onChange={(e) => setIncludeIneligible(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-[#6554D0]"
            />
            <span>{copy.includeIneligibleLabel}</span>
          </label>
        )}
      </div>

      {/* Main Content */}
      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void loadQueue()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: defaultAuthRole } })
            )
          }
        />
      ) : activeTab === 'alerts' ? (
        alerts.length === 0 ? (
          <EmptyState
            title={copy.emptyAlertsTitle}
            description={copy.emptyAlertsBody}
            actionLabel={copy.tabEligible}
            onAction={() => setActiveTab('eligible')}
          />
        ) : (
          <div className="space-y-3">
            {alerts.map((alert) => {
              const busy = busyId === alert.alert_id;
              return (
                <article
                  key={alert.alert_id}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-800 dark:bg-[#111C33]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            LIFECYCLE_BADGE[alert.lifecycle_status]
                          }`}
                        >
                          {copy.lifecycleLabels[alert.lifecycle_status]}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {publicCopy.statusLabels[alert.public_progress_status]}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {alert.alert_id.slice(0, 8)}
                        </span>
                      </div>
                      <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                        {alert.public_title}
                      </h2>
                      <p className="text-xs leading-relaxed text-slate-700 sm:text-sm dark:text-slate-300">
                        {alert.public_summary}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleOpenPreview(alert.alert_id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{copy.viewPublicBtn}</span>
                      </button>

                      {alert.lifecycle_status === 'DRAFT' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSubmitApproval(alert.alert_id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#6554D0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-60"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{copy.submitApprovalBtn}</span>
                        </button>
                      )}

                      {alert.lifecycle_status === 'PENDING_APPROVAL' && canApproveOrWithdraw && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setApproveAlert(alert);
                            setApproveTitle(alert.public_title);
                            setApproveSummary(alert.public_summary);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{copy.approvePublishBtn}</span>
                        </button>
                      )}

                      {alert.lifecycle_status === 'PUBLISHED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setProgressTarget(alert);
                            setProgressStatus(
                              alert.public_progress_status === 'RESOLVED'
                                ? 'RESOLVED'
                                : 'WORK_IN_PROGRESS'
                            );
                            setProgressMessage('');
                            setPhysicalVerified(alert.physical_repair_verified);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#6554D0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-60"
                        >
                          <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{copy.postProgressBtn}</span>
                        </button>
                      )}

                      {['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED'].includes(alert.lifecycle_status) &&
                        canApproveOrWithdraw && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setWithdrawTarget(alert);
                              setWithdrawReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-700/60 dark:bg-rose-950/30 dark:text-rose-200"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{copy.withdrawBtn}</span>
                          </button>
                        )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      {alert.broad_location_locality}, {alert.broad_location_taluka}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {alert.department_name}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A] dark:text-white">
                      <Users className="h-3.5 w-3.5 text-[#6554D0]" aria-hidden="true" />
                      {alert.affected_citizen_count} {copy.affectedLabel}
                    </span>
                    <span>
                      {copy.sourceLabel}: <strong>{alert.generation_source}</strong>
                    </span>
                    <span>
                      {copy.proposedByLabel}: <strong>{alert.proposed_by_actor_id}</strong>
                    </span>
                    {alert.approved_by_actor_id && (
                      <span>
                        {copy.approvedByLabel}: <strong>{alert.approved_by_actor_id}</strong>
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : eligibleIncidents.length === 0 ? (
        <EmptyState title={copy.emptyEligibleTitle} description={copy.emptyEligibleBody} />
      ) : (
        <div className="space-y-3">
          {eligibleIncidents.map((inc) => (
            <article
              key={inc.incident_id}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#111C33]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      inc.eligible
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-600/50 dark:bg-emerald-950/40 dark:text-emerald-200'
                        : 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/50 dark:bg-rose-950/40 dark:text-rose-200'
                    }`}
                  >
                    {inc.eligible ? copy.eligibleBadge : copy.ineligibleBadge}
                  </span>
                  {inc.has_existing_alert && (
                    <span className="rounded-full border border-violet-300 bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#5141B8] dark:border-violet-700 dark:bg-violet-950/40 dark:text-violet-200">
                      {copy.alreadyHasAlertBadge}
                    </span>
                  )}
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {inc.incident_id}
                  </span>
                </div>
                <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {inc.category_label || 'Incident'} · {inc.broad_location_locality || 'Unknown'},{' '}
                  {inc.broad_location_taluka || 'Unknown'}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{inc.reason_summary}</p>
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {copy.linkedTicketsLabel}: <strong>{inc.linked_grievance_count}</strong>
                  </span>
                  <span>
                    {copy.distinctSessionsLabel}:{' '}
                    <strong>{inc.distinct_citizen_session_count}</strong>
                  </span>
                  <span>
                    {copy.unresolvedLabel}: <strong>{inc.unresolved_grievance_count}</strong>
                  </span>
                  {inc.department_name && <span>{inc.department_name}</span>}
                </div>
              </div>

              {inc.eligible && !inc.has_existing_alert && (
                <button
                  type="button"
                  onClick={() => handleOpenDraft(inc)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8]"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copy.draftAlertBtn}</span>
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Draft Modal */}
      {draftIncident && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.draftAlertBtn}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={(e) => void handleCreateDraft(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111C33]"
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              {copy.draftAlertBtn} — {draftIncident.broad_location_locality}
            </h3>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draftUseAi}
                  onChange={(e) => setDraftUseAi(e.target.checked)}
                />
                <span>{copy.draftWithAiLabel}</span>
              </label>
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={draftSubmitNow}
                  onChange={(e) => setDraftSubmitNow(e.target.checked)}
                />
                <span>{copy.submitOnCreateLabel}</span>
              </label>
            </div>
            <div>
              <label
                htmlFor="civic-draft-title"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.customTitleLabel}
              </label>
              <input
                id="civic-draft-title"
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="civic-draft-summary"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.customSummaryLabel}
              </label>
              <textarea
                id="civic-draft-summary"
                rows={3}
                value={draftSummary}
                onChange={(e) => setDraftSummary(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraftIncident(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {copy.cancelBtn}
              </button>
              <button
                type="submit"
                disabled={draftBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-60"
              >
                {draftBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{draftBusy ? copy.creatingDraftBtn : copy.createDraftBtn}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Supervisor Approve & Publish Modal */}
      {approveAlert && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.approvePublishBtn}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={(e) => void handleConfirmApprove(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111C33]"
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              {copy.approvePublishBtn}
            </h3>
            <div>
              <label
                htmlFor="civic-approve-title"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.customTitleLabel}
              </label>
              <input
                id="civic-approve-title"
                type="text"
                value={approveTitle}
                onChange={(e) => setApproveTitle(e.target.value)}
                required
                minLength={5}
                maxLength={180}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="civic-approve-summary"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.customSummaryLabel}
              </label>
              <textarea
                id="civic-approve-summary"
                rows={3}
                value={approveSummary}
                onChange={(e) => setApproveSummary(e.target.value)}
                required
                minLength={15}
                maxLength={450}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveAlert(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {copy.cancelBtn}
              </button>
              <button
                type="submit"
                disabled={busyId === approveAlert.alert_id}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.confirmPublishBtn}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Progress Update Modal */}
      {progressTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.postProgressBtn}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={(e) => void handleSaveProgress(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111C33]"
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              {copy.postProgressBtn} — {progressTarget.public_title}
            </h3>
            <div>
              <label
                htmlFor="civic-progress-status"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.progressStatusLabel}
              </label>
              <select
                id="civic-progress-status"
                value={progressStatus}
                onChange={(e) =>
                  setProgressStatus(
                    e.target.value as 'INVESTIGATING' | 'WORK_IN_PROGRESS' | 'RESOLVED'
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="INVESTIGATING">{publicCopy.statusLabels.INVESTIGATING}</option>
                <option value="WORK_IN_PROGRESS">{publicCopy.statusLabels.WORK_IN_PROGRESS}</option>
                <option value="RESOLVED">{publicCopy.statusLabels.RESOLVED}</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="civic-progress-msg"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.progressMessageLabel}
              </label>
              <textarea
                id="civic-progress-msg"
                rows={3}
                value={progressMessage}
                onChange={(e) => setProgressMessage(e.target.value)}
                required
                minLength={5}
                maxLength={400}
                placeholder={copy.progressMessagePlaceholder}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={physicalVerified}
                onChange={(e) => setPhysicalVerified(e.target.checked)}
              />
              <span>{copy.physicalRepairVerifiedLabel}</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProgressTarget(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {copy.cancelBtn}
              </button>
              <button
                type="submit"
                disabled={busyId === progressTarget.alert_id || progressMessage.trim().length < 5}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-60"
              >
                <span>{copy.saveProgressBtn}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Supervisor Withdraw Modal */}
      {withdrawTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.withdrawBtn}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={(e) => void handleConfirmWithdraw(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111C33]"
          >
            <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <h3 className="text-base font-bold">{copy.withdrawBtn}</h3>
            </div>
            <div>
              <label
                htmlFor="civic-withdraw-reason"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.withdrawReasonLabel}
              </label>
              <textarea
                id="civic-withdraw-reason"
                rows={3}
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
                required
                minLength={5}
                maxLength={300}
                placeholder={copy.withdrawReasonPlaceholder}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWithdrawTarget(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {copy.cancelBtn}
              </button>
              <button
                type="submit"
                disabled={busyId === withdrawTarget.alert_id || withdrawReason.trim().length < 5}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                <span>{copy.confirmWithdrawBtn}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <CivicAlertProgress
        open={previewOpen}
        progress={previewData}
        loading={previewLoading}
        error={previewError}
        onClose={() => setPreviewOpen(false)}
        copy={publicCopy}
      />
    </div>
  );
}
