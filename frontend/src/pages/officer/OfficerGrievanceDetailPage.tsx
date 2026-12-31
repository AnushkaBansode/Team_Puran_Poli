import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GitMerge,
  HelpCircle,
  Lock,
  PlayCircle,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getEffectiveStaffRole,
  getExplicitStaffSession,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import {
  createDepartmentTaskApiProvider,
  deriveTaskActorCapabilities,
  listAuthoritativeDepartments,
  listAuthoritativeStaffOwners,
} from '../../services/departmentTaskService';
import { ConnectedGrievanceTasksPanel } from '../../components/department-tasks/ConnectedGrievanceTasksPanel';
import type {
  DepartmentOption,
  DepartmentTaskOut,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { grievanceService } from '../../services/grievanceService';
import type {
  DepartmentRecord,
  GrievanceCase,
  GrievanceStatus,
  IncidentDetail,
} from '../../types/grievance';
import {
  AiRecommendationTag,
  ConfidenceBadge,
  RiskBadge,
  SensitiveLockBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import {
  EscalationHistorySection,
  EscalationLevelBadge,
  PendingDisputesReviewPanel,
} from '../../components/escalation/Extension07Widgets';
import { AuditTrailTimeline } from '../../components/audit/AuditTrailTimeline';
import {
  AgentPipelineView,
  DuplicateClusterCard,
  ExplainabilityPanel,
  PrecedentEvidenceList,
} from '../../components/explainability/ExplainabilityWidgets';
import { SlaRiskCard } from '../../components/sla/SlaRiskCard';
import { FieldVerificationPanel } from '../../components/field-verification/FieldVerificationPanel';
import type { ResolutionGateEvaluation } from '../../types/fieldVerification';
import {
  Breadcrumbs,
  ConfirmationModal,
  EmptyState,
  ErrorState,
  GrievanceTimeline,
  LoadingSkeleton,
} from '../../components/ui';

export function OfficerGrievanceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useLanguage();

  const [item, setItem] = useState<GrievanceCase | null>(null);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [selectedDept, setSelectedDept] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<GrievanceStatus>('IN_PROGRESS');
  const [remarks, setRemarks] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [pendingModalAction, setPendingModalAction] = useState<{
    status: GrievanceStatus;
    title: string;
    tone: 'primary' | 'danger' | 'amber';
  } | null>(null);
  const [fvGate, setFvGate] = useState<ResolutionGateEvaluation | null>(null);
  const handleGateChange = useCallback((nextGate: ResolutionGateEvaluation | null) => {
    setFvGate(nextGate);
  }, []);
  const [incompleteRequiredTasksCount, setIncompleteRequiredTasksCount] = useState(0);
  const [ext03Departments, setExt03Departments] = useState<DepartmentOption[]>([]);
  const [ext03Owners, setExt03Owners] = useState<StaffOwnerOption[]>([]);
  const handleExt03TasksLoaded = useCallback((loaded: DepartmentTaskOut[]) => {
    const blocking = loaded.filter(
      (task) =>
        task.is_required &&
        task.stored_status !== 'COMPLETED' &&
        !(task.stored_status === 'CANCELLED' && task.cancellation_approved_by_admin)
    );
    setIncompleteRequiredTasksCount(blocking.length);
  }, []);

  const activeStaffRole = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']);
  const staffSession = getExplicitStaffSession();
  const ext03Provider = useMemo(
    () =>
      createDepartmentTaskApiProvider(
        activeStaffRole === 'HUMAN_REVIEWER' ? 'OFFICER' : activeStaffRole
      ),
    [activeStaffRole]
  );
  const ext03Capabilities = useMemo(
    () => deriveTaskActorCapabilities(staffSession),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [staffSession?.role, staffSession?.actorId, staffSession?.departmentId]
  );
  const canReassignDepartment = activeStaffRole === 'SUPERVISOR';

  const loadDetail = async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']);
      const currentSession = getExplicitStaffSession();
      const [detail, deptRows, authDepts, authOwners] = await Promise.all([
        grievanceService.getGrievanceByReference(id, role),
        role === 'SUPERVISOR'
          ? grievanceService.listDepartments().catch(() => [] as DepartmentRecord[])
          : Promise.resolve([] as DepartmentRecord[]),
        listAuthoritativeDepartments().catch(() => [] as DepartmentOption[]),
        listAuthoritativeStaffOwners(currentSession).catch(() => [] as StaffOwnerOption[]),
      ]);
      setItem(detail);
      setDepartments(deptRows);
      setExt03Departments(authDepts);
      setExt03Owners(authOwners);
      if (detail) {
        setSelectedDept(detail.department_id ?? '');
        setSelectedStatus(detail.status);
        if (detail.root_incident_id) {
          const inc = await grievanceService
            .getIncidentById(detail.root_incident_id, role)
            .catch(() => null);
          setIncident(inc);
        } else {
          setIncident(null);
        }
      }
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
  };

  useEffect(() => {
    void loadDetail();
    const onAuthChanged = () => void loadDetail();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const executeStatusUpdate = async (targetStatus: GrievanceStatus) => {
    if (!item) return;
    const trimmedRemarks = remarks.trim();
    if (trimmedRemarks.length < 3) {
      setActionError(t.officerPortal.remarksLabel);
      setPendingModalAction(null);
      return;
    }

    setActionBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']);
      const deptArg = canReassignDepartment
        ? selectedDept || undefined
        : item.department_id ?? undefined;
      const updated = await grievanceService.updateGrievanceStatus(
        item.grievance_id,
        targetStatus,
        deptArg,
        item.department_id,
        trimmedRemarks,
        role
      );
      setItem(updated);
      setSelectedStatus(updated.status);
      setRemarks('');
      setActionSuccess(`${updated.public_reference} → ${updated.status}`);
      setPendingModalAction(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update grievance.');
      setPendingModalAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return <LoadingSkeleton variant="detail" />;
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Breadcrumbs
          items={[
            { label: t.portals.officer.name, to: '/officer/dashboard' },
            { label: t.portals.officer.nav.assigned, to: '/officer/assigned-grievances' },
            { label: id ?? 'Case' },
          ]}
        />
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void loadDetail()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'OFFICER' } })
            )
          }
        />
      </div>
    );
  }

  if (!item) {
    return (
      <div className="space-y-4">
        <Breadcrumbs
          items={[
            { label: t.portals.officer.name, to: '/officer/dashboard' },
            { label: id ?? 'Not Found' },
          ]}
        />
        <EmptyState title={t.tracking.notFoundTitle} description={t.tracking.notFoundBody} />
      </div>
    );
  }

  const isResolveLockedByPolicy =
    item.sensitive ||
    item.identity_hiding ||
    item.policy.auto_close_blocked ||
    item.status === 'HUMAN_REVIEW';
  const isResolveLockedByFieldVerification = fvGate !== null && !fvGate.allowed;
  const isResolveLockedByTasks = incompleteRequiredTasksCount > 0;
  const isResolveLocked =
    isResolveLockedByPolicy || isResolveLockedByFieldVerification || isResolveLockedByTasks;

  const permittedStatuses: GrievanceStatus[] = [
    'TRIAGED',
    'ASSIGNED',
    'IN_PROGRESS',
    'WAITING_FOR_CITIZEN',
    'HUMAN_REVIEW',
    'RESOLVED',
    'CLOSED',
  ];

  const previousActions = item.status_history.filter(
    (entry) => entry.actor_type === 'OFFICER' || entry.actor_type === 'SUPERVISOR'
  );

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.officer.name, to: '/officer/dashboard' },
          { label: t.portals.officer.nav.assigned, to: '/officer/assigned-grievances' },
          { label: item.public_reference },
        ]}
      />

      {/* Case Overview Header */}
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-lg font-bold text-[#0F172A] dark:text-violet-300">
                {item.public_reference}
              </span>
              <StatusChip status={item.status} />
              <SlaStateBadge
                remainingHours={item.sla_prediction.remaining_hours}
                riskBand={item.sla_prediction.risk_band}
              />
              <RiskBadge band={item.sla_prediction.risk_band} />
              <ConfidenceBadge confidence={item.confidence} />
              {item.sensitive && <SensitiveLockBadge />}
            </div>
            <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
              {item.category_label}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {item.department_name} · {item.broad_location_taluka || 'Nanded'} ·{' '}
              {item.broad_location_locality || '—'} · Priority: {item.urgency.toUpperCase()}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-4 py-2.5 text-xs space-y-1 dark:border-slate-800 dark:bg-slate-900">
            <p>
              <span className="text-slate-500 dark:text-slate-400">{t.tracking.summarySubmitted}: </span>
              <span className="font-semibold text-[#0F172A] dark:text-white">
                {new Date(item.created_at).toLocaleString()}
              </span>
            </p>
            <p>
              <span className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDeadline}: </span>
              <span className="font-semibold text-[#0F172A] dark:text-white">
                {item.due_at ? new Date(item.due_at).toLocaleString() : '—'}
              </span>
            </p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left 8 Columns: Structured Sections A-F */}
        <div className="space-y-5 lg:col-span-8">
          {/* A. Grievance Information */}
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <FileText className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                A. Grievance Information & Description
              </h2>
            </div>

            <dl className="grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Reference ID</dt>
                <dd className="mt-0.5 font-mono font-bold text-[#0F172A] dark:text-white">
                  {item.public_reference}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Category / Subcategory</dt>
                <dd className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {item.category_label}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Department</dt>
                <dd className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {item.department_name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Submission Date</dt>
                <dd className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {new Date(item.created_at).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Priority</dt>
                <dd className="mt-0.5 font-semibold uppercase text-[#0F172A] dark:text-white">
                  {item.urgency}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Current Status</dt>
                <dd className="mt-0.5">
                  <StatusChip status={item.status} />
                </dd>
              </div>
            </dl>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                <p className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t.intake.originalTextLabel}
                </p>
                <p className="mt-1.5 leading-relaxed text-[#0F172A] dark:text-white">
                  {item.original_text}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                <p className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t.intake.normalisedTextLabel}
                </p>
                <p className="mt-1.5 leading-relaxed text-[#0F172A] dark:text-white">
                  {item.normalised_text || item.description}
                </p>
              </div>
            </div>
          </section>

          {/* B. Permitted Citizen Information */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <UserCheck className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
                <span>B. Citizen & Privacy Scope</span>
              </h2>
              {item.identity_hiding && <SensitiveLockBadge label={t.tracking.privacyMaskBadge} />}
            </div>
            <dl className="grid gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-3 dark:border-slate-800 dark:bg-slate-900">
                <dt className="text-slate-500 dark:text-slate-400">Complainant Identifier</dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#0F172A] dark:text-white">
                  {item.complainant_display}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-3 dark:border-slate-800 dark:bg-slate-900">
                <dt className="text-slate-500 dark:text-slate-400">Broad Location</dt>
                <dd className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {item.broad_location_locality || '—'}, {item.broad_location_taluka || 'Nanded'}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-3 dark:border-slate-800 dark:bg-slate-900">
                <dt className="text-slate-500 dark:text-slate-400">Submission Language</dt>
                <dd className="mt-0.5 font-semibold uppercase text-[#0F172A] dark:text-white">
                  {item.language}
                </dd>
              </div>
            </dl>
          </section>

          {/* C. Investigation Workspace & Policy Safeguards */}
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <ShieldCheck className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
                <span>C. Investigation Workspace & Policy Guardrails</span>
              </h2>
              <span className="rounded-full border border-slate-300 bg-slate-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {item.policy.decision}
              </span>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {item.policy.explanation}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {item.policy.reason_codes.map((code) => (
                <span
                  key={code}
                  className="rounded-md border border-slate-200 bg-[#F8F7F4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {code}
                </span>
              ))}
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                Recorded Officer Updates & Findings
              </p>
              {previousActions.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No manual officer actions recorded yet. Use the action panel to log investigation notes.
                </p>
              ) : (
                <ul className="space-y-2">
                  {previousActions.map((act, idx) => (
                    <li
                      key={`${act.status}-${idx}`}
                      className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-3 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusChip status={act.status} />
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(act.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1.5 text-slate-700 dark:text-slate-200">{act.note}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-dashed border-slate-300 bg-[#F8F7F4] p-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              <span>{t.citizenPortal.attachmentUnavailable}</span>
            </div>
          </section>

          {/* Extension 04: Field Verification & Anti-Spoofing */}
          <FieldVerificationPanel
            grievanceIdOrRef={item.public_reference || item.grievance_id}
            authRole={getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER'])}
            officerRemarks={remarks}
            onGateChange={handleGateChange}
            onStatusRefreshNeeded={() => void loadDetail()}
          />

          {/* D. AI Assistance (Advisory vs Verified Facts) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                D. AI Advisory Assistance & Precedent Evidence
              </h2>
              <AiRecommendationTag />
            </div>
            <ExplainabilityPanel data={item.explainability} />
            {item.precedents.length > 0 && <PrecedentEvidenceList precedents={item.precedents} />}
            {(item.root_incident_id || item.duplicate_candidates.length > 0 || incident) && (
              <div className="space-y-3">
                <DuplicateClusterCard
                  rootIncidentId={item.root_incident_id}
                  candidates={item.duplicate_candidates}
                />
                {incident && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-white">
                        <GitMerge className="h-3.5 w-3.5 text-[#6554D0]" />
                        {incident.incident_title}
                      </span>
                      <span className="font-mono text-[11px] text-[#6554D0] dark:text-violet-300">
                        {incident.linked_references.length} {t.supervisor.linkedCountLabel}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
            <AgentPipelineView
              steps={item.workflow_trace}
              langsmithUrl={item.langsmith_trace_url}
            />
          </section>

          {/* E. SLA & Escalation Information */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  Escalation Level:
                </span>
                <EscalationLevelBadge level={item.escalation_level} />
                {typeof item.reopened_count === 'number' && item.reopened_count > 0 && (
                  <span className="rounded-full border border-violet-300 bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-900 dark:border-violet-600/40 dark:bg-violet-950/40 dark:text-violet-200">
                    Reopened ×{item.reopened_count}
                  </span>
                )}
              </div>
              {item.original_due_at && (
                <span className="text-[11px] text-slate-600 dark:text-slate-300">
                  Original SLA Deadline:{' '}
                  <strong className="text-[#0F172A] dark:text-white">
                    {new Date(item.original_due_at).toLocaleString()}
                  </strong>
                </span>
              )}
            </div>
            <SlaRiskCard prediction={item.sla_prediction} />
          </section>

          {item.disputes && item.disputes.some((d) => d.status === 'PENDING') && (
            <PendingDisputesReviewPanel
              disputes={item.disputes}
              title="Pending Citizen Resolution Dispute Review"
              canApproveException={
                getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']) ===
                'HUMAN_REVIEWER'
              }
              onApprove={async (dispute, rationale, allowException) => {
                const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']);
                const updated = await grievanceService.approveGrievanceDispute(
                  item.public_reference,
                  dispute.dispute_id,
                  { reason: rationale, allow_policy_exception: allowException },
                  role
                );
                setItem(updated);
                setSelectedStatus(updated.status);
              }}
              onReject={async (dispute, rationale) => {
                const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR', 'HUMAN_REVIEWER']);
                const updated = await grievanceService.rejectGrievanceDispute(
                  item.public_reference,
                  dispute.dispute_id,
                  { reason: rationale },
                  role
                );
                setItem(updated);
              }}
            />
          )}

          <EscalationHistorySection
            disputes={item.disputes}
            events={item.escalation_events}
            title="Reopening Disputes & Escalation Progression"
          />

          {/* F. Activity Timeline, Communication History & Audit Trail */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              F. {t.officerPortal.caseSections.timeline}
            </h2>
            <GrievanceTimeline entries={item.status_history} dueAt={item.due_at} />
          </section>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
              <Bell className="h-4 w-4 text-violet-600 dark:text-violet-300" aria-hidden="true" />
              <span>{t.officerPortal.caseSections.notifications}</span>
            </h2>
            {item.notifications.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
            ) : (
              <div className="space-y-2">
                {item.notifications.map((n) => (
                  <div
                    key={n.notification_id}
                    className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-semibold text-[#0F172A] dark:text-slate-200">
                        {n.channel}
                      </span>
                      <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[9px] font-bold text-violet-800 dark:bg-violet-500/20 dark:text-violet-200">
                        {t.shell.simulatedTag}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700 dark:text-slate-200">{n.payload_redacted}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {activeStaffRole !== 'HUMAN_REVIEWER' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <ConnectedGrievanceTasksPanel
                grievanceIdOrRef={item.public_reference || item.grievance_id}
                grievanceStatus={item.status}
                provider={ext03Provider}
                capabilities={ext03Capabilities}
                departments={
                  ext03Departments.length > 0
                    ? ext03Departments
                    : departments.map((d) => ({
                        department_id: d.department_id,
                        department_name: d.department_name,
                      }))
                }
                staffOwners={ext03Owners}
                onTasksLoaded={handleExt03TasksLoaded}
              />
            </section>
          )}

          <AuditTrailTimeline events={item.audit_events} />
        </div>

        {/* Right 4 Columns: Authorized Officer Action Panel */}
        <aside className="lg:col-span-4">
          <div className="sticky top-20 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <ClipboardCheck className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                {t.officerPortal.actionPanelTitle}
              </h2>
            </div>

            {isResolveLockedByPolicy && (
              <div
                role="status"
                className="rounded-xl border border-violet-300 bg-violet-50/90 p-3 text-xs text-violet-900 dark:border-violet-500/35 dark:bg-violet-950/45 dark:text-violet-100"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t.officerPortal.sensitiveBlockedNotice}</span>
                </div>
              </div>
            )}

            {isResolveLockedByTasks && !isResolveLockedByPolicy && (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-400/35 dark:bg-amber-950/45 dark:text-amber-100"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Closure blocked: {incompleteRequiredTasksCount} required departmental task(s) remain incomplete or pending administrator waiver.
                  </span>
                </div>
              </div>
            )}

            {isResolveLockedByFieldVerification && !isResolveLockedByPolicy && fvGate ? (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-400/35 dark:bg-amber-950/45 dark:text-amber-100"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{fvGate.message}</span>
                </div>
              </div>
            ) : null}

            {actionError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-500/35 dark:bg-rose-950/45 dark:text-rose-100"
              >
                {actionError}
              </div>
            )}
            {actionSuccess && (
              <div
                role="status"
                className="rounded-xl border border-indigo-300 bg-indigo-50 p-3 text-xs font-semibold text-indigo-900 dark:border-indigo-500/35 dark:bg-indigo-950/45 dark:text-indigo-200"
              >
                {actionSuccess}
              </div>
            )}

            {/* Department scope (read-only for OFFICER; reassign allowed only when SUPERVISOR switched in) */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                {canReassignDepartment ? t.officerPortal.reassignDeptLabel : 'Assigned Department'}
              </label>
              {canReassignDepartment ? (
                <select
                  value={selectedDept}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="">{item.department_name || 'Unassigned'}</option>
                  {departments.map((d) => (
                    <option key={d.department_id} value={d.department_id}>
                      {d.department_id} — {d.department_name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-3 py-2 text-xs font-semibold text-[#0F172A] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  {item.department_name || 'Unassigned'}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="officer-status-select"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.officerPortal.newStatusLabel}
              </label>
              <select
                id="officer-status-select"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value as GrievanceStatus)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                {permittedStatuses.map((s) => (
                  <option
                    key={s}
                    value={s}
                    disabled={isResolveLocked && (s === 'RESOLVED' || s === 'CLOSED')}
                  >
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="officer-remarks-textarea"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.officerPortal.remarksLabel}
              </label>
              <textarea
                id="officer-remarks-textarea"
                rows={4}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder={t.officerPortal.remarksPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-slate-50/50 px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-violet-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void executeStatusUpdate(selectedStatus)}
              className="w-full rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-50 dark:bg-violet-700 dark:hover:bg-violet-600"
            >
              {actionBusy ? t.common.loading : t.officerPortal.applyUpdateBtn}
            </button>

            <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={actionBusy || item.status === 'IN_PROGRESS' || item.status === 'RESOLVED' || item.status === 'CLOSED'}
                onClick={() =>
                  setPendingModalAction({
                    status: 'IN_PROGRESS',
                    title: 'Accept & Start Investigation',
                    tone: 'primary',
                  })
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-900 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-violet-700/50 dark:bg-violet-950/40 dark:text-violet-200"
              >
                <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Accept & Start Investigation</span>
              </button>

              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  setPendingModalAction({
                    status: 'WAITING_FOR_CITIZEN',
                    title: t.officerPortal.requestClarificationBtn,
                    tone: 'primary',
                  })
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.officerPortal.requestClarificationBtn}</span>
              </button>

              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  setPendingModalAction({
                    status: 'HUMAN_REVIEW',
                    title: t.officerPortal.escalateHumanBtn,
                    tone: 'amber',
                  })
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-900 transition hover:bg-violet-100 dark:border-violet-600/40 dark:bg-violet-950/40 dark:text-violet-200"
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.officerPortal.escalateHumanBtn}</span>
              </button>

              <button
                type="button"
                disabled={actionBusy || isResolveLocked}
                title={
                  isResolveLockedByFieldVerification && fvGate
                    ? fvGate.message
                    : undefined
                }
                onClick={() =>
                  setPendingModalAction({
                    status: 'RESOLVED',
                    title: t.officerPortal.markResolvedBtn,
                    tone: 'primary',
                  })
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-900 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-indigo-600/40 dark:bg-indigo-950/40 dark:text-indigo-200"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.officerPortal.markResolvedBtn}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      <ConfirmationModal
        isOpen={Boolean(pendingModalAction)}
        title={pendingModalAction?.title ?? ''}
        description={`${item.public_reference} → ${pendingModalAction?.status ?? ''}`}
        confirmTone={pendingModalAction?.tone ?? 'primary'}
        busy={actionBusy}
        onConfirm={() => {
          if (pendingModalAction) {
            void executeStatusUpdate(pendingModalAction.status);
          }
        }}
        onClose={() => setPendingModalAction(null)}
      >
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {remarks.trim().length >= 3 ? remarks.trim() : t.officerPortal.remarksLabel}
        </p>
      </ConfirmationModal>
    </div>
  );
}
