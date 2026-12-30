import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FileSearch,
  GitMerge,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getEffectiveStaffRole,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { AuditEvent, GrievanceCase, HumanReviewTask } from '../../types/grievance';
import {
  AiRecommendationTag,
  ConfidenceBadge,
  RiskBadge,
  SensitiveLockBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import { FieldVerificationReviewCard } from '../../components/field-verification/FieldVerificationReviewCard';
import {
  formatVerificationReasonCode,
  getFieldVerificationCopy,
} from '../../i18n/fieldVerificationCopy';
import type { ResolutionGateEvaluation } from '../../types/fieldVerification';
import {
  EscalationHistorySection,
  EscalationLevelBadge,
  PendingDisputesReviewPanel,
} from '../../components/escalation/Extension07Widgets';
import {
  Breadcrumbs,
  ConfirmationModal,
  DataTable,
  DateRangeFilter,
  EmptyState,
  ErrorState,
  FilterDropdown,
  LoadingSkeleton,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

type DecisionChoice = 'APPROVED' | 'REASSIGNED' | 'INFO_REQUESTED';
type ReviewViewTab = 'queue' | 'pending' | 'history';

function isApproachingOrOverdue(c?: GrievanceCase | null): boolean {
  if (!c || c.status === 'RESOLVED' || c.status === 'CLOSED') return false;
  if (c.sla_prediction?.is_overdue || c.sla_prediction?.sla_state === 'OVERDUE') return true;
  return typeof c.sla_prediction?.remaining_hours === 'number' && c.sla_prediction.remaining_hours <= 24;
}

export function HumanReviewDashboardPage() {
  const { language, t } = useLanguage();
  const fvCopy = getFieldVerificationCopy(language);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = (searchParams.get('view') ?? 'queue') as ReviewViewTab;
  const activeView: ReviewViewTab =
    rawView === 'pending' || rawView === 'history' ? rawView : 'queue';
  const [tasks, setTasks] = useState<HumanReviewTask[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Focused review workspace hydration
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [hydratedCaseByRef, setHydratedCaseByRef] = useState<Record<string, GrievanceCase>>({});
  const [workspaceLoadingRef, setWorkspaceLoadingRef] = useState<string | null>(null);

  const [notesByReview, setNotesByReview] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorByReview, setErrorByReview] = useState<Record<string, string | null>>({});
  const [feedbackByReview, setFeedbackByReview] = useState<Record<string, string | null>>({});
  const [evidenceGateByReview, setEvidenceGateByReview] = useState<
    Record<string, ResolutionGateEvaluation | null>
  >({});

  const [pendingDecision, setPendingDecision] = useState<{
    task: HumanReviewTask;
    decision: DecisionChoice;
  } | null>(null);
  const [pendingResolve, setPendingResolve] = useState<{
    task: HumanReviewTask;
    targetStatus: 'RESOLVED' | 'CLOSED';
  } | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR']);
      const [rows, logs] = await Promise.all([
        grievanceService.listHumanReviews(role),
        grievanceService.listAuditLogs({ limit: 50 }, role).catch(() => [] as AuditEvent[]),
      ]);
      setTasks(rows);
      setAuditLogs(logs);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setError(err.detail);
      } else {
        setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    } finally {
      setLoading(false);
    }
  }, [t.ui.endpointUnavailable]);

  useEffect(() => {
    void loadTasks();
    const onAuthChanged = () => void loadTasks();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [loadTasks]);

  const openReviewWorkspace = useCallback(
    async (task: HumanReviewTask) => {
      if (activeWorkspaceId === task.review_id) {
        setActiveWorkspaceId(null);
        return;
      }
      setActiveWorkspaceId(task.review_id);
      if (hydratedCaseByRef[task.public_reference]) return;

      setWorkspaceLoadingRef(task.public_reference);
      try {
        const role = getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR']);
        const fullCase = await grievanceService.getGrievanceByReference(task.public_reference, role);
        if (fullCase) {
          setHydratedCaseByRef((prev) => ({ ...prev, [task.public_reference]: fullCase }));
        }
      } catch {
        // Fallback to task.linked_case already returned in queue
      } finally {
        setWorkspaceLoadingRef(null);
      }
    },
    [activeWorkspaceId, hydratedCaseByRef]
  );

  const departmentOptions = useMemo(
    () =>
      Array.from(
        new Set(
          tasks
            .map((task) => task.linked_case?.department_name || task.department_name)
            .filter((d) => Boolean(d))
        )
      )
        .sort()
        .map((d) => ({ value: d, label: d })),
    [tasks]
  );

  const effectiveStatusFilter = activeView === 'pending' ? 'PENDING' : statusFilter;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      const linked = hydratedCaseByRef[task.public_reference] ?? task.linked_case;
      const deptLabel = linked?.department_name || task.department_name;
      if (effectiveStatusFilter === 'PENDING' && task.status !== 'PENDING') return false;
      if (effectiveStatusFilter === 'DECIDED' && task.status === 'PENDING') return false;
      if (
        effectiveStatusFilter &&
        effectiveStatusFilter !== 'PENDING' &&
        effectiveStatusFilter !== 'DECIDED' &&
        task.status !== effectiveStatusFilter
      ) {
        return false;
      }
      if (departmentFilter && deptLabel !== departmentFilter) return false;
      if (priorityFilter && linked?.urgency !== priorityFilter) return false;
      if (riskFilter && linked?.sla_prediction?.risk_band !== riskFilter) return false;
      if (fromDate && task.created_at.slice(0, 10) < fromDate) return false;
      if (toDate && task.created_at.slice(0, 10) > toDate) return false;
      if (!q) return true;
      return (
        task.public_reference.toLowerCase().includes(q) ||
        task.grievance_id.toLowerCase().includes(q) ||
        task.category_label.toLowerCase().includes(q) ||
        deptLabel.toLowerCase().includes(q) ||
        task.ai_summary.toLowerCase().includes(q) ||
        task.policy.reason_codes.some((code) => code.toLowerCase().includes(q)) ||
        (linked?.original_text.toLowerCase().includes(q) ?? false)
      );
    });
  }, [
    departmentFilter,
    effectiveStatusFilter,
    fromDate,
    hydratedCaseByRef,
    priorityFilter,
    riskFilter,
    search,
    tasks,
    toDate,
  ]);

  const { latestReviewIdByGrievance, reviewCountByGrievance } = useMemo(() => {
    const latestMap = new Map<string, HumanReviewTask>();
    const countMap = new Map<string, number>();
    for (const task of tasks) {
      countMap.set(task.grievance_id, (countMap.get(task.grievance_id) ?? 0) + 1);
      const prev = latestMap.get(task.grievance_id);
      if (!prev) {
        latestMap.set(task.grievance_id, task);
        continue;
      }
      const prevCreated = Date.parse(prev.created_at) || 0;
      const currCreated = Date.parse(task.created_at) || 0;
      const currNewer =
        currCreated > prevCreated ||
        (currCreated === prevCreated && task.status === 'PENDING' && prev.status !== 'PENDING') ||
        (currCreated === prevCreated &&
          (Date.parse(task.reviewed_at || '') || 0) > (Date.parse(prev.reviewed_at || '') || 0));
      if (currNewer) {
        latestMap.set(task.grievance_id, task);
      }
    }
    const idMap = new Map<string, string>();
    latestMap.forEach((v, k) => idMap.set(k, v.review_id));
    return { latestReviewIdByGrievance: idMap, reviewCountByGrievance: countMap };
  }, [tasks]);

  const metrics = useMemo(() => {
    const pending = tasks.filter((x) => x.status === 'PENDING').length;
    const completed = tasks.filter((x) => x.status !== 'PENDING').length;
    const highPriority = tasks.filter(
      (x) =>
        x.linked_case?.urgency === 'high' ||
        ['HIGH', 'CRITICAL'].includes(x.linked_case?.sla_prediction?.risk_band ?? 'LOW')
    ).length;
    const slaAttention = tasks.filter((x) => isApproachingOrOverdue(x.linked_case)).length;
    const lowConfidencePending = tasks.filter(
      (x) => x.status === 'PENDING' && x.confidence < 0.75
    ).length;
    const autoCloseBlocked = tasks.filter((x) => x.policy.auto_close_blocked).length;
    return {
      total: tasks.length,
      pending,
      completed,
      highPriority,
      slaAttention,
      lowConfidencePending,
      autoCloseBlocked,
    };
  }, [tasks]);

  const attentionQueue = useMemo(
    () =>
      tasks.filter(
        (x) =>
          x.status === 'PENDING' &&
          (isApproachingOrOverdue(x.linked_case) || x.confidence < 0.75)
      ),
    [tasks]
  );

  const decidedTasks = useMemo(
    () =>
      tasks
        .filter((x) => x.status !== 'PENDING')
        .sort((a, b) =>
          (b.reviewed_at || b.created_at).localeCompare(a.reviewed_at || a.created_at)
        ),
    [tasks]
  );

  const reviewAuditEvents = useMemo(
    () =>
      auditLogs.filter(
        (ev) =>
          ev.actor_type === 'HUMAN_REVIEWER' ||
          ev.entity_type === 'human_review' ||
          ev.action.includes('REVIEW')
      ),
    [auditLogs]
  );

  const requestDecisionWithCheck = (task: HumanReviewTask, decision: DecisionChoice) => {
    setActionError(null);
    setFeedback(null);
    const note = (notesByReview[task.review_id] ?? '').trim();
    if (note.length < 3) {
      setActionError(t.humanReviewPortal.reasonRequiredError);
      setErrorByReview((prev) => ({ ...prev, [task.review_id]: t.humanReviewPortal.reasonRequiredError }));
      return;
    }
    setErrorByReview((prev) => ({ ...prev, [task.review_id]: null }));
    setPendingDecision({ task, decision });
  };

  const confirmDecision = async () => {
    if (!pendingDecision) return;
    const { task, decision } = pendingDecision;
    setSubmittingId(task.review_id);
    setErrorByReview((prev) => ({ ...prev, [task.review_id]: null }));
    setFeedbackByReview((prev) => ({ ...prev, [task.review_id]: null }));
    try {
      const role = getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR']);
      const note = (notesByReview[task.review_id] ?? '').trim();
      const updated = await grievanceService.submitReviewDecision(task.review_id, decision, note, role);
      setTasks((prev) =>
        prev.map((item) =>
          item.review_id === updated.review_id
            ? { ...updated, linked_case: item.linked_case }
            : item
        )
      );
      setFeedbackByReview((prev) => ({
        ...prev,
        [task.review_id]: `${t.reviewer.decisionRecordedPrefix} ${updated.public_reference} (${updated.status})`,
      }));
      setPendingDecision(null);
      void loadTasks();
    } catch (err) {
      setErrorByReview((prev) => ({
        ...prev,
        [task.review_id]: err instanceof Error ? err.message : 'Unable to record review decision.',
      }));
      setPendingDecision(null);
    } finally {
      setSubmittingId(null);
    }
  };

  const confirmPostApprovalResolve = async () => {
    if (!pendingResolve) return;
    const { task, targetStatus } = pendingResolve;
    setSubmittingId(task.review_id);
    setErrorByReview((prev) => ({ ...prev, [task.review_id]: null }));
    setFeedbackByReview((prev) => ({ ...prev, [task.review_id]: null }));
    try {
      const role = getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR']);
      const note =
        (notesByReview[task.review_id] ?? '').trim() ||
        `Post-approval resolution (${targetStatus}) recorded by Human Review Portal.`;
      const updatedCase = await grievanceService.updateGrievanceStatus(
        task.grievance_id,
        targetStatus,
        undefined,
        task.linked_case?.department_id,
        note,
        role
      );
      setFeedbackByReview((prev) => ({
        ...prev,
        [task.review_id]: `${updatedCase.public_reference} → ${updatedCase.status}`,
      }));
      setPendingResolve(null);
      void loadTasks();
    } catch (err) {
      setErrorByReview((prev) => ({
        ...prev,
        [task.review_id]: err instanceof Error ? err.message : 'Unable to resolve grievance.',
      }));
      setPendingResolve(null);
    } finally {
      setSubmittingId(null);
    }
  };

  const historyColumns: DataTableColumn<HumanReviewTask>[] = [
    {
      key: 'ref',
      header: 'Grievance Ref',
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <Link
          to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
          className="font-mono text-xs font-bold text-[#6554D0] hover:underline"
        >
          {r.public_reference}
        </Link>
      ),
    },
    {
      key: 'dept',
      header: 'Category & Department',
      sortValue: (r) => r.department_name,
      render: (r) => (
        <div>
          <p className="text-xs font-semibold text-[#0F172A] dark:text-white">{r.category_label}</p>
          <p className="text-[11px] text-slate-500">{r.department_name}</p>
        </div>
      ),
    },
    {
      key: 'ai',
      header: 'AI Policy Gate',
      sortValue: (r) => r.policy.decision,
      render: (r) => (
        <div className="space-y-1">
          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A] dark:bg-slate-800 dark:text-slate-200">
            {r.policy.decision}
          </span>
          <p className="text-[10px] text-slate-500">{r.policy.reason_codes.join(', ') || 'POLICY'}</p>
        </div>
      ),
    },
    {
      key: 'decision',
      header: 'Final Human Decision',
      sortValue: (r) => r.status,
      render: (r) => (
        <div>
          <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200">
            {r.status}
          </span>
          {r.reviewer_id && (
            <p className="mt-0.5 font-mono text-[10px] text-slate-500">{r.reviewer_id}</p>
          )}
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Decision Rationale',
      render: (r) => (
        <p className="max-w-xs text-xs text-slate-700 dark:text-slate-200">
          {r.decision_notes || '—'}
        </p>
      ),
    },
    {
      key: 'reviewedAt',
      header: 'Reviewed At',
      sortValue: (r) => r.reviewed_at || r.created_at,
      render: (r) => (
        <span className="text-[11px] text-slate-500">
          {r.reviewed_at ? new Date(r.reviewed_at).toLocaleString() : new Date(r.created_at).toLocaleString()}
        </span>
      ),
    },
  ];

  const activeBreadcrumb =
    activeView === 'pending'
      ? t.portals.humanReview.nav.pending
      : activeView === 'history'
        ? t.portals.humanReview.nav.history
        : t.portals.humanReview.nav.dashboard;

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.humanReview.name },
          { label: activeBreadcrumb },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6D28D9] dark:text-violet-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              {t.portalHeroes.humanReviewHeading}
            </p>
            <h1 className="text-xl font-bold text-[#0F172A] sm:text-2xl dark:text-white">
              {t.humanReviewPortal.dashboardTitle}
            </h1>
            <p className="max-w-3xl text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {t.humanReviewPortal.dashboardSubtitle}
            </p>
          </div>
          <Link
            to="/human-review/sensitive-cases"
            className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-900 hover:bg-violet-100 dark:border-violet-700 dark:bg-violet-950/40 dark:text-violet-200"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {t.portals.humanReview.nav.sensitive}
          </Link>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 text-xs text-[#0F172A] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[#6554D0]" />
          <span>{t.humanReviewPortal.unmaskedBanner}</span>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          {[
            { id: 'queue' as const, label: `${t.portals.humanReview.nav.dashboard} (${tasks.length})` },
            { id: 'pending' as const, label: `${t.portals.humanReview.nav.pending} (${metrics.pending})` },
            { id: 'history' as const, label: `${t.portals.humanReview.nav.history} (${metrics.completed})` },
          ].map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() =>
                  tab.id === 'queue' ? setSearchParams({}) : setSearchParams({ view: tab.id })
                }
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void loadTasks()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'HUMAN_REVIEWER' } })
            )
          }
        />
      ) : (
        <>
          {/* Reviewer Overview KPI Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              { label: 'Total Review Cases', value: metrics.total, accent: 'border-l-[#0F172A]' },
              { label: 'Pending Reviews', value: metrics.pending, accent: 'border-l-violet-600' },
              { label: 'Reviews Completed', value: metrics.completed, accent: 'border-l-indigo-600' },
              { label: 'High Priority / Risk', value: metrics.highPriority, accent: 'border-l-orange-500' },
              { label: 'Approaching SLA', value: metrics.slaAttention, accent: 'border-l-rose-600' },
              { label: 'AI Auto-Close Blocked', value: metrics.autoCloseBlocked, accent: 'border-l-[#6554D0]' },
            ].map((item) => (
              <div
                key={item.label}
                className={`rounded-xl border border-slate-200 border-l-4 ${item.accent} bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]`}
              >
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {item.label}
                </p>
                <p className="mt-1 text-xl font-bold text-[#0F172A] dark:text-white">{item.value}</p>
              </div>
            ))}
          </div>

          {activeView === 'history' ? (
            /* REVIEW HISTORY AND AUDIT VIEW */
            <div className="space-y-5">
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                    {t.humanReviewPortal.historyTitle}
                  </h2>
                  <p className="text-xs text-slate-500">{t.humanReviewPortal.historySubtitle}</p>
                </div>
                <DataTable
                  data={decidedTasks}
                  columns={historyColumns}
                  rowKey={(r) => r.review_id}
                  pageSize={12}
                  emptyTitle={t.common.noData}
                />
              </section>

              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                  <ShieldCheck className="h-4 w-4 text-[#6554D0]" />
                  <span>Human Review Audit Activity</span>
                </h2>
                {reviewAuditEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {reviewAuditEvents.map((ev) => (
                      <div
                        key={ev.event_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8F7F4] p-3 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                            {ev.action}
                          </span>
                          <span className="ml-2 text-slate-500">
                            {ev.input_ref || ev.entity_id} · {ev.actor_id}
                          </span>
                          <p className="mt-0.5 text-slate-700 dark:text-slate-200">
                            {ev.reasoning_summary}
                          </p>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {new Date(ev.timestamp).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <>
              {/* Overview Highlights: SLA/Low-Confidence Watch + Recent Review Activity */}
              {activeView === 'queue' && (attentionQueue.length > 0 || decidedTasks.length > 0) && (
                <section className="grid gap-5 lg:grid-cols-2">
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                        <AlertTriangle className="h-4 w-4 text-[#6D28D9]" />
                        <span>AI / SLA Priority Attention ({attentionQueue.length})</span>
                      </h2>
                      <AiRecommendationTag />
                    </div>
                    {attentionQueue.length === 0 ? (
                      <p className="text-xs text-slate-500">{t.common.noData}</p>
                    ) : (
                      <ul className="space-y-2 text-xs">
                        {attentionQueue.slice(0, 3).map((item) => (
                          <li
                            key={item.review_id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-xs font-bold text-[#6554D0]">
                                {`${item.public_reference} · ${item.category_label}`}
                              </p>
                              <p className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                                {item.department_name} · Confidence {Math.round(item.confidence * 100)}%
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void openReviewWorkspace(item)}
                              className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50"
                            >
                              {t.humanReviewPortal.openWorkspaceBtn}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                        <Clock className="h-4 w-4 text-[#6554D0]" />
                        <span>Recent Review Activity</span>
                      </h2>
                      <button
                        type="button"
                        onClick={() => setSearchParams({ view: 'history' })}
                        className="text-xs font-semibold text-[#6554D0] hover:underline"
                      >
                        {t.portals.humanReview.nav.history} →
                      </button>
                    </div>
                    {decidedTasks.length === 0 ? (
                      <p className="text-xs text-slate-500">{t.common.noData}</p>
                    ) : (
                      <ul className="space-y-2 text-xs">
                        {decidedTasks.slice(0, 3).map((item) => (
                          <li
                            key={item.review_id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-[#0F172A] dark:text-white">
                                {`${item.public_reference} (${item.status})`}
                              </span>
                              <p className="truncate text-[11px] text-slate-500">
                                {item.decision_notes || item.department_name}
                              </p>
                            </div>
                            <span className="shrink-0 text-[10px] text-slate-500">
                              {item.reviewed_at ? new Date(item.reviewed_at).toLocaleDateString() : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              {/* Search & Filter Toolbar */}
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <SearchInput value={search} onChange={setSearch} className="min-w-[220px] flex-1" />
                {activeView !== 'pending' && (
                  <FilterDropdown
                    label="Review Status"
                    value={statusFilter}
                    options={[
                      { value: 'PENDING', label: 'Pending Review' },
                      { value: 'APPROVED', label: 'Approved' },
                      { value: 'REASSIGNED', label: 'Overridden / Reassigned' },
                      { value: 'INFO_REQUESTED', label: 'Clarification Requested' },
                      { value: 'DECIDED', label: 'All Decided' },
                    ]}
                    onChange={setStatusFilter}
                    allLabel={t.ui.allStatuses}
                  />
                )}
                <FilterDropdown
                  label="Department"
                  value={departmentFilter}
                  options={departmentOptions}
                  onChange={setDepartmentFilter}
                  allLabel={t.ui.allDepartments}
                />
                <FilterDropdown
                  label="Priority"
                  value={priorityFilter}
                  options={[
                    { value: 'high', label: t.urgency.high },
                    { value: 'medium', label: t.urgency.medium },
                    { value: 'low', label: t.urgency.low },
                  ]}
                  onChange={setPriorityFilter}
                  allLabel={t.ui.allUrgencies}
                />
                <FilterDropdown
                  label="Risk Level"
                  value={riskFilter}
                  options={[
                    { value: 'CRITICAL', label: t.riskBands.CRITICAL },
                    { value: 'HIGH', label: t.riskBands.HIGH },
                    { value: 'MEDIUM', label: t.riskBands.MEDIUM },
                    { value: 'LOW', label: t.riskBands.LOW },
                  ]}
                  onChange={setRiskFilter}
                  allLabel="All SLA Risks"
                />
                <DateRangeFilter
                  fromDate={fromDate}
                  toDate={toDate}
                  onFromChange={setFromDate}
                  onToChange={setToDate}
                />
              </div>

              {feedback && (
                <div
                  role="status"
                  className="rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-3 text-xs font-semibold text-indigo-900"
                >
                  {feedback}
                </div>
              )}
              {actionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900"
                >
                  {actionError}
                </div>
              )}

              {filtered.length === 0 ? (
                <EmptyState title={t.ui.noMatches} />
              ) : (
                <div className="space-y-4">
                  {filtered.map((task) => {
                    const alreadyDecided = task.status !== 'PENDING';
                    const hasMultipleReviews = (reviewCountByGrievance.get(task.grievance_id) ?? 1) > 1;
                    const isHistoricalReview =
                      latestReviewIdByGrievance.get(task.grievance_id) !== task.review_id;
                    const linked = hydratedCaseByRef[task.public_reference] ?? task.linked_case;
                    const linkedStatus = linked?.status;
                    const hasFieldEvidenceReview = task.policy.reason_codes.includes(
                      'FIELD_EVIDENCE_REVIEW_REQUIRED'
                    );
                    const evGate = evidenceGateByReview[task.review_id] ?? null;
                    const blockedByEvidenceGate =
                      hasFieldEvidenceReview && (evGate === null || !evGate.allowed);
                    const canPostApprovalResolve =
                      !isHistoricalReview &&
                      task.status === 'APPROVED' &&
                      linkedStatus !== 'RESOLVED' &&
                      linkedStatus !== 'CLOSED';
                    const taskError = errorByReview[task.review_id] ?? null;
                    const taskFeedback = feedbackByReview[task.review_id] ?? null;
                    const busy = submittingId === task.review_id;
                    const workspaceOpen = activeWorkspaceId === task.review_id;

                    return (
                      <article
                        key={task.review_id}
                        className={`space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33] ${
                          isHistoricalReview ? 'opacity-90 ring-1 ring-slate-300/80 dark:ring-slate-700' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-[#6554D0] dark:text-violet-300">
                                {task.public_reference}
                              </span>
                              {hasMultipleReviews ? (
                                <span
                                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                                    isHistoricalReview
                                      ? 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                      : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200'
                                  }`}
                                >
                                  {isHistoricalReview
                                    ? fvCopy.reviewer.historicalReviewBadge
                                    : fvCopy.reviewer.currentReviewBadge}
                                </span>
                              ) : null}
                              <span
                                title={fvCopy.reviewer.classificationConfidenceNote}
                                className="inline-flex items-center gap-1"
                              >
                                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                  {fvCopy.reviewer.classificationConfidenceNote}:
                                </span>
                                <ConfidenceBadge confidence={task.confidence} />
                              </span>
                              {task.policy.auto_close_blocked && (
                                <SensitiveLockBadge label={t.reviewer.autoCloseBlockedBadge} />
                              )}
                              {(task.policy.reason_codes.some((code) =>
                                /DISPUTE|REOPEN|HUMAN_INTERVENTION|SENIOR_OFFICER_SLA_MISSED/.test(
                                  code
                                )
                              ) ||
                                linked?.human_intervention_required) && (
                                <span className="rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/45 dark:text-rose-200">
                                  Dispute / Escalation Intervention
                                </span>
                              )}
                              {linked?.escalation_level && (
                                <EscalationLevelBadge level={linked.escalation_level} />
                              )}
                              <span className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                                {fvCopy.reviewer.routingApprovedLabel}: {task.status}
                              </span>
                              {linkedStatus && <StatusChip status={linkedStatus} />}
                              {linked?.urgency && (
                                <span className="rounded bg-[#F8F7F4] px-2 py-0.5 text-[10px] font-bold uppercase text-[#0F172A] dark:bg-slate-900 dark:text-slate-200">
                                  {linked.urgency}
                                </span>
                              )}
                              {linked?.sla_prediction && (
                                <>
                                  <RiskBadge band={linked.sla_prediction.risk_band} />
                                  <SlaStateBadge
                                    remainingHours={linked.sla_prediction.remaining_hours}
                                    riskBand={linked.sla_prediction.risk_band}
                                  />
                                </>
                              )}
                            </div>
                            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                              {task.category_label}
                            </h2>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {linked?.department_name || task.department_name}
                              {linked?.assignee_id ? ` · Officer: ${linked.assignee_id}` : ''} ·{' '}
                              {t.reviewer.maskedIdentityLabel}:{' '}
                              <span className="font-semibold">{task.masked_complainant_label}</span> ·{' '}
                              Submitted: {new Date(task.created_at).toLocaleDateString()}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void openReviewWorkspace(task)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              <FileSearch className="h-3.5 w-3.5 text-[#6554D0]" />
                              {workspaceOpen ? t.ui.closeBtn : t.humanReviewPortal.openWorkspaceBtn}
                            </button>
                            <Link
                              to={`/officer/grievance-details/${encodeURIComponent(task.public_reference)}`}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              {t.ui.viewDetails}
                            </Link>
                          </div>
                        </div>

                        {/* Core Verified Facts vs Deterministic Policy Signals */}
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                            <p className="font-semibold uppercase tracking-wider text-slate-500">
                              {t.intake.originalTextLabel}
                            </p>
                            <p className="leading-relaxed text-[#0F172A] dark:text-slate-100">
                              {linked?.original_text || task.ai_summary}
                            </p>
                            {linked && (
                              <p className="text-[11px] text-slate-500">
                                {linked.broad_location_taluka || 'Nanded'} ·{' '}
                                {linked.broad_location_locality || 'Protected Location'}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold uppercase tracking-wider text-slate-500">
                                {t.reviewer.policyTriggersLabel}
                              </p>
                              <AiRecommendationTag />
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {task.policy.reason_codes.map((code) => (
                                <span
                                  key={code}
<<<<<<< Updated upstream
                                  title={code}
                                  className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
=======
                                  className="rounded border border-violet-300 bg-violet-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-violet-900 dark:border-violet-700 dark:bg-violet-950/40 dark:text-violet-200"
>>>>>>> Stashed changes
                                >
                                  {formatVerificationReasonCode(code, language)}
                                </span>
                              ))}
                            </div>
                            <p className="text-slate-600 dark:text-slate-300">{task.policy.explanation}</p>
                          </div>
                        </div>

                        {/* Expandable Detailed Review Workspace */}
                        {workspaceOpen && (
                          <div className="space-y-4 rounded-xl border border-violet-200 bg-[#F8F7F4] p-4 text-xs dark:border-violet-800 dark:bg-slate-900/90">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
                              <h3 className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
                                <Sparkles className="h-4 w-4 text-[#6554D0]" />
                                {t.humanReviewPortal.workspaceTitle}
                              </h3>
                              {workspaceLoadingRef === task.public_reference && (
                                <span className="text-[11px] text-slate-500">{t.common.loading}</span>
                              )}
                            </div>

                            <div className="grid gap-3 md:grid-cols-2">
                              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111C33]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-[#0F172A] dark:text-white">
                                    {t.humanReviewPortal.aiAssessmentTitle}
                                  </span>
                                  <AiRecommendationTag />
                                </div>
                                <p className="text-slate-700 dark:text-slate-200">{task.ai_summary}</p>
                                {linked?.explainability && (
                                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                                    <li>Category: {linked.explainability.category_reason}</li>
                                    <li>Department: {linked.explainability.department_reason}</li>
                                    <li>Sensitivity: {linked.explainability.sensitivity_reason}</li>
                                  </ul>
                                )}
                              </div>

                              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111C33]">
                                <p className="font-bold text-[#0F172A] dark:text-white">
                                  Verified SLA, Evidence & Duplicates
                                </p>
                                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                                  {t.humanReviewPortal.attachmentUnavailableNote}
                                </p>
                                {linked?.sla_prediction && (
                                  <p className="text-[11px] font-medium text-[#0F172A] dark:text-slate-200">
                                    Deadline:{' '}
                                    {linked.sla_prediction.due_at
                                      ? new Date(linked.sla_prediction.due_at).toLocaleString()
                                      : 'Pending'}{' '}
                                    · Remaining: {linked.sla_prediction.remaining_hours ?? '—'}h
                                  </p>
                                )}
                                {linked && (linked.duplicate_candidates.length > 0 || linked.root_incident_id) && (
                                  <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6554D0]">
                                    <GitMerge className="h-3.5 w-3.5" />
                                    {linked.root_incident_id
                                      ? `Root Incident: ${linked.root_incident_id}`
                                      : `${linked.duplicate_candidates.length} duplicate candidate(s) flagged`}
                                  </p>
                                )}
                              </div>
                            </div>

                            {linked && linked.precedents.length > 0 && (
                              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111C33]">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-bold text-[#0F172A] dark:text-white">
                                    {t.officerPortal.caseSections.precedents}
                                  </p>
                                  <AiRecommendationTag />
                                </div>
                                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {linked.precedents.slice(0, 3).map((p) => (
                                    <li key={p.historical_case_id}>
                                      <span className="font-mono font-semibold text-[#6554D0]">
                                        {p.historical_case_id}
                                      </span>{' '}
                                      ({Math.round(p.similarity_score * 100)}%): {p.resolution_summary}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {linked && linked.audit_events.length > 0 && (
                              <div className="space-y-1 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111C33]">
                                <p className="font-bold text-[#0F172A] dark:text-white">
                                  Case Audit History ({linked.audit_events.length})
                                </p>
                                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {linked.audit_events.slice(0, 4).map((ev) => (
                                    <li key={ev.event_id}>
                                      <span className="font-mono font-semibold">{ev.action}</span> ·{' '}
                                      {ev.reasoning_summary} ({new Date(ev.timestamp).toLocaleString()})
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {linked &&
                              linked.disputes &&
                              linked.disputes.some((d) => d.status === 'PENDING') && (
                                <PendingDisputesReviewPanel
                                  disputes={linked.disputes}
                                  title="Citizen Reopening Dispute Review"
                                  canApproveException
                                  onApprove={async (dispute, rationale, allowException) => {
                                    const role = getEffectiveStaffRole([
                                      'HUMAN_REVIEWER',
                                      'SUPERVISOR',
                                    ]);
                                    const updated = await grievanceService.approveGrievanceDispute(
                                      linked.public_reference,
                                      dispute.dispute_id,
                                      { reason: rationale, allow_policy_exception: allowException },
                                      role
                                    );
                                    setHydratedCaseByRef((prev) => ({
                                      ...prev,
                                      [linked.public_reference]: updated,
                                    }));
                                    await loadTasks();
                                  }}
                                  onReject={async (dispute, rationale) => {
                                    const role = getEffectiveStaffRole([
                                      'HUMAN_REVIEWER',
                                      'SUPERVISOR',
                                    ]);
                                    const updated = await grievanceService.rejectGrievanceDispute(
                                      linked.public_reference,
                                      dispute.dispute_id,
                                      { reason: rationale },
                                      role
                                    );
                                    setHydratedCaseByRef((prev) => ({
                                      ...prev,
                                      [linked.public_reference]: updated,
                                    }));
                                    await loadTasks();
                                  }}
                                />
                              )}

                            {linked &&
                              ((linked.disputes && linked.disputes.length > 0) ||
                                (linked.escalation_events &&
                                  linked.escalation_events.length > 0)) && (
                                <EscalationHistorySection
                                  disputes={linked.disputes}
                                  events={linked.escalation_events}
                                  title="Dispute & Escalation History"
                                />
                              )}
                          </div>
                        )}

                        {hasFieldEvidenceReview ? (
                          <FieldVerificationReviewCard
                            grievanceIdOrRef={task.public_reference || task.grievance_id}
                            authRole={getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR'])}
                            isSensitiveOrProtected={
                              task.policy.sensitive || task.policy.identity_hiding
                            }
                            reviewId={task.review_id}
                            isHistorical={isHistoricalReview}
                            onGateChange={
                              isHistoricalReview
                                ? undefined
                                : (gate) =>
                                    setEvidenceGateByReview((prev) => ({
                                      ...prev,
                                      [task.review_id]: gate,
                                    }))
                            }
                            onDecisionRecorded={() => {
                              setErrorByReview((prev) => ({ ...prev, [task.review_id]: null }));
                              void loadTasks();
                            }}
                          />
                        ) : null}

                        {taskFeedback ? (
                          <div
                            role="status"
                            className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 dark:border-emerald-400/35 dark:bg-emerald-950/45 dark:text-emerald-200"
                          >
                            {taskFeedback}
                          </div>
                        ) : null}
                        {taskError ? (
                          <div
                            role="alert"
                            className="flex items-start justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/45 dark:text-rose-200"
                          >
                            <span>{taskError}</span>
                            <button
                              type="button"
                              aria-label="Dismiss error"
                              onClick={() =>
                                setErrorByReview((prev) => ({ ...prev, [task.review_id]: null }))
                              }
                              className="shrink-0 font-bold opacity-75 hover:opacity-100"
                            >
                              ×
                            </button>
                          </div>
                        ) : null}

                        <div>
                          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                            {t.reviewer.decisionNotesLabel}
                          </label>
                          <textarea
                            rows={2}
                            value={notesByReview[task.review_id] ?? task.decision_notes ?? ''}
                            disabled={isHistoricalReview || (alreadyDecided && !canPostApprovalResolve)}
                            onChange={(e) =>
                              setNotesByReview((prev) => ({
                                ...prev,
                                [task.review_id]: e.target.value,
                              }))
                            }
                            placeholder={t.reviewer.decisionNotesPlaceholder}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] disabled:bg-slate-100 disabled:opacity-75 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                        </div>

                        {alreadyDecided || isHistoricalReview ? (
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
<<<<<<< Updated upstream
                                <ShieldCheck className="h-4 w-4 text-[#0F766E]" />
                                {isHistoricalReview
                                  ? fvCopy.reviewer.historicalReadOnlyNote
                                  : t.humanReviewPortal.duplicateDecisionNote}
=======
                                <ShieldCheck className="h-4 w-4 text-[#6554D0]" />
                                {t.humanReviewPortal.duplicateDecisionNote}
>>>>>>> Stashed changes
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {task.reviewer_id ? `${task.reviewer_id} · ` : ''}
                                {task.reviewed_at ? new Date(task.reviewed_at).toLocaleString() : ''}
                              </span>
                            </div>

                            {canPostApprovalResolve && (
<<<<<<< Updated upstream
                              <div
                                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                                  blockedByEvidenceGate
                                    ? 'border-amber-300/80 bg-amber-50/80 dark:border-amber-500/40 dark:bg-amber-950/30'
                                    : 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/35'
                                }`}
                              >
                                <div className="space-y-0.5 text-xs">
                                  <span
                                    className={`font-medium ${
                                      blockedByEvidenceGate
                                        ? 'text-amber-950 dark:text-amber-100'
                                        : 'text-emerald-900 dark:text-emerald-200'
                                    }`}
                                  >
                                    {blockedByEvidenceGate
                                      ? fvCopy.reviewer.evidenceBlockedResolveNote
                                      : t.humanReviewPortal.approvedReadyHint}
                                  </span>
                                  {blockedByEvidenceGate && evGate?.message ? (
                                    <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
                                      {evGate.message}
                                    </p>
                                  ) : null}
                                </div>
=======
                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-300 bg-indigo-50 p-3 dark:border-indigo-800 dark:bg-indigo-950/35">
                                <span className="text-xs font-medium text-indigo-900 dark:text-indigo-200">
                                  {t.humanReviewPortal.approvedReadyHint}
                                </span>
>>>>>>> Stashed changes
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={busy || blockedByEvidenceGate}
                                    title={blockedByEvidenceGate ? evGate?.message : undefined}
                                    onClick={() =>
                                      setPendingResolve({ task, targetStatus: 'RESOLVED' })
                                    }
<<<<<<< Updated upstream
                                    className="rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
=======
                                    className="rounded-xl bg-indigo-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
>>>>>>> Stashed changes
                                  >
                                    {t.humanReviewPortal.resolvePostApprovalBtn}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || blockedByEvidenceGate}
                                    title={blockedByEvidenceGate ? evGate?.message : undefined}
                                    onClick={() =>
                                      setPendingResolve({ task, targetStatus: 'CLOSED' })
                                    }
<<<<<<< Updated upstream
                                    className="rounded-xl border border-emerald-500 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-slate-900 dark:text-emerald-200"
=======
                                    className="rounded-xl border border-indigo-500 bg-white px-3.5 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 dark:bg-slate-900 dark:text-indigo-200"
>>>>>>> Stashed changes
                                  >
                                    {t.humanReviewPortal.closePostApprovalBtn}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => requestDecisionWithCheck(task, 'APPROVED')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {t.reviewer.approveBtn}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => requestDecisionWithCheck(task, 'REASSIGNED')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              {t.reviewer.reassignBtn}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => requestDecisionWithCheck(task, 'INFO_REQUESTED')}
                              className="rounded-xl border border-violet-300 bg-violet-50 px-4 py-2 text-xs font-semibold text-violet-900 hover:bg-violet-100 dark:border-violet-700 dark:bg-violet-950/40 dark:text-violet-200"
                            >
                              {t.reviewer.requestInfoBtn}
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}

      <ConfirmationModal
        isOpen={Boolean(pendingDecision)}
        title={pendingDecision ? `${pendingDecision.task.public_reference} · ${pendingDecision.decision}` : ''}
        description={t.humanReviewPortal.dashboardSubtitle}
        busy={Boolean(submittingId)}
        onConfirm={() => void confirmDecision()}
        onClose={() => setPendingDecision(null)}
      >
        {pendingDecision && (
          <p className="text-xs text-slate-600">
            {notesByReview[pendingDecision.task.review_id] ?? ''}
          </p>
        )}
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={Boolean(pendingResolve)}
        title={
          pendingResolve
            ? `${pendingResolve.task.public_reference} → ${pendingResolve.targetStatus}`
            : ''
        }
        description={t.humanReviewPortal.approvedReadyHint}
        busy={Boolean(submittingId)}
        onConfirm={() => void confirmPostApprovalResolve()}
        onClose={() => setPendingResolve(null)}
      />
    </div>
  );
}
