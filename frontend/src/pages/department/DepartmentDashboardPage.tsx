import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getCachedStaffSession,
  getEffectiveStaffRole,
  getExplicitStaffSession,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import {
  createDepartmentTaskApiProvider,
  listAuthoritativeDepartments,
  listAuthoritativeStaffOwners,
} from '../../services/departmentTaskService';
import { ConnectedDepartmentTaskBoard } from '../../components/department-tasks/ConnectedDepartmentTaskBoard';
import { ConnectedHandoffEscalationsPanel } from '../../components/department-tasks/ConnectedHandoffEscalationsPanel';
import type { DepartmentOption, StaffOwnerOption } from '../../types/departmentTask';
import { grievanceService } from '../../services/grievanceService';
import type {
  AuditEvent,
  DepartmentRecord,
  EscalationOverview,
  GrievanceCase,
  GrievanceDispute,
  SupervisorDashboardData,
} from '../../types/grievance';
import {
  RiskBadge,
  SensitiveLockBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import {
  EscalationHistorySection,
  EscalationOverviewStrip,
  PendingDisputesReviewPanel,
} from '../../components/escalation/Extension07Widgets';
import { SilentCitizensPanel } from '../../components/silent-citizens/SilentCitizensPanel';
import {
  Breadcrumbs,
  ConfirmationModal,
  DataTable,
  EmptyState,
  ErrorState,
  FilterDropdown,
  LoadingSkeleton,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

type DepartmentView = 'overview' | 'grievances' | 'assign' | 'sla' | 'escalations' | 'audit';

export function DepartmentDashboardPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = (searchParams.get('view') ?? 'overview') as DepartmentView;
  const activeView: DepartmentView = ['grievances', 'assign', 'sla', 'escalations', 'audit'].includes(rawView)
    ? rawView
    : 'overview';

  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [supervisorData, setSupervisorData] = useState<SupervisorDashboardData | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  // Filters for Grievances / Audit views
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [auditSearch, setAuditSearch] = useState('');

  // Assignment & Reassignment state
  const [assignCaseId, setAssignCaseId] = useState('');
  const [assignDeptId, setAssignDeptId] = useState('');
  const [assignOfficerId, setAssignOfficerId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignFeedback, setAssignFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [confirmAssignOpen, setConfirmAssignOpen] = useState(false);

  // Escalation acknowledgement state
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const [escFeedback, setEscFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [deptEscalationOverview, setDeptEscalationOverview] = useState<EscalationOverview | null>(
    null
  );
  const [deptPendingDisputes, setDeptPendingDisputes] = useState<GrievanceDispute[]>([]);
  const [ext03Departments, setExt03Departments] = useState<DepartmentOption[]>([]);
  const [ext03Owners, setExt03Owners] = useState<StaffOwnerOption[]>([]);

  const officerSession = getCachedStaffSession('OFFICER');
  const supervisorSession = getCachedStaffSession('SUPERVISOR');
  const explicitStaffSession = getExplicitStaffSession();
  const ext03Role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
  const ext03Provider = useMemo(
    () => createDepartmentTaskApiProvider(ext03Role),
    [ext03Role]
  );
  const lockedDeptId = supervisorSession?.departmentId || officerSession?.departmentId || null;

  const setView = (view: DepartmentView) => {
    if (view === 'overview') {
      searchParams.delete('view');
    } else {
      searchParams.set('view', view);
    }
    setSearchParams(searchParams, { replace: true });
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
      const activeScopeDept = lockedDeptId || selectedDeptId || undefined;
      const [deptRows, grievanceRows, slaRiskData, audits, escOverview, disputesList, authDepts, authOwners] =
        await Promise.all([
          grievanceService.listDepartments().catch(() => [] as DepartmentRecord[]),
          grievanceService.listGrievances({ limit: 100 }, role),
          grievanceService.getSupervisorDashboard().catch(() => null),
          grievanceService.listAuditLogs({ limit: 50 }, role).catch(() => [] as AuditEvent[]),
          grievanceService
            .getDepartmentEscalationOverview(activeScopeDept, role)
            .catch(() => null),
          grievanceService
            .listDisputes({ status: 'PENDING', department_id: activeScopeDept, limit: 50 }, role)
            .catch(() => [] as GrievanceDispute[]),
          listAuthoritativeDepartments().catch(() => [] as DepartmentOption[]),
          listAuthoritativeStaffOwners(getExplicitStaffSession()).catch(() => [] as StaffOwnerOption[]),
        ]);
      setDepartments(deptRows);
      setExt03Departments(authDepts);
      setExt03Owners(authOwners);
      setCases(grievanceRows);
      setSupervisorData(slaRiskData);
      setAuditLogs(audits);
      setDeptEscalationOverview(escOverview);
      setDeptPendingDisputes(disputesList);
      if (lockedDeptId) {
        setSelectedDeptId(lockedDeptId);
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
    void load();
    const onAuthChanged = () => void load();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scopedCases = useMemo(() => {
    const activeDept = lockedDeptId ?? selectedDeptId;
    if (!activeDept) return cases;
    return cases.filter((c) => c.department_id === activeDept);
  }, [cases, lockedDeptId, selectedDeptId]);

  // Statistics computed strictly from real scopedCases
  const pendingCases = useMemo(
    () => scopedCases.filter((c) => ['SUBMITTED', 'TRIAGED', 'ASSIGNED'].includes(c.status)),
    [scopedCases]
  );
  const underInvestigationCases = useMemo(
    () => scopedCases.filter((c) => ['HUMAN_REVIEW', 'WAITING_FOR_CITIZEN'].includes(c.status)),
    [scopedCases]
  );
  const inProgressCases = useMemo(
    () => scopedCases.filter((c) => c.status === 'IN_PROGRESS'),
    [scopedCases]
  );
  const resolvedCases = useMemo(
    () => scopedCases.filter((c) => ['RESOLVED', 'CLOSED'].includes(c.status)),
    [scopedCases]
  );
  const overdueCases = useMemo(
    () =>
      scopedCases.filter(
        (c) =>
          !['RESOLVED', 'CLOSED'].includes(c.status) &&
          c.sla_prediction.remaining_hours !== null &&
          c.sla_prediction.remaining_hours < 0
      ),
    [scopedCases]
  );
  const approachingSlaCases = useMemo(
    () =>
      scopedCases.filter((c) => {
        if (['RESOLVED', 'CLOSED'].includes(c.status)) return false;
        const hrs = c.sla_prediction.remaining_hours;
        return hrs !== null && hrs >= 0 && hrs <= 24;
      }),
    [scopedCases]
  );
  const unassignedCases = useMemo(
    () => scopedCases.filter((c) => !c.assignee_id && !['RESOLVED', 'CLOSED'].includes(c.status)),
    [scopedCases]
  );

  const priorityQueueCases = useMemo(() => {
    return [...scopedCases]
      .filter((c) => !['RESOLVED', 'CLOSED'].includes(c.status))
      .sort(
        (a, b) =>
          (a.sla_prediction.remaining_hours ?? 99999) -
          (b.sla_prediction.remaining_hours ?? 99999)
      );
  }, [scopedCases]);

  const upcomingDeadlines = useMemo(
    () => priorityQueueCases.filter((c) => Boolean(c.due_at)).slice(0, 6),
    [priorityQueueCases]
  );

  const officerWorkloadSummary = useMemo(() => {
    const map = new Map<
      string,
      { assignee: string; total: number; open: number; overdue: number }
    >();
    for (const c of scopedCases) {
      const key = c.assignee_id || 'Unassigned';
      const cur = map.get(key) ?? { assignee: key, total: 0, open: 0, overdue: 0 };
      cur.total += 1;
      const isClosed = ['RESOLVED', 'CLOSED'].includes(c.status);
      if (!isClosed) {
        cur.open += 1;
        if (c.sla_prediction.remaining_hours !== null && c.sla_prediction.remaining_hours < 0) {
          cur.overdue += 1;
        }
      }
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.open - a.open);
  }, [scopedCases]);

  const knownOfficers = useMemo(
    () =>
      Array.from(
        new Set(scopedCases.map((c) => c.assignee_id).filter((id): id is string => Boolean(id)))
      ).sort(),
    [scopedCases]
  );

  const scopedEscalations = useMemo(() => {
    const escalations = Array.isArray(supervisorData?.escalations)
      ? supervisorData.escalations
      : [];
    const activeDept = lockedDeptId ?? selectedDeptId;
    if (!activeDept) return escalations;
    const activeDeptName = departments.find((d) => d.department_id === activeDept)?.department_name;
    const deptIds = new Set(scopedCases.map((c) => c.grievance_id));
    return escalations.filter(
      (e) =>
        deptIds.has(e.grievance_id) ||
        (Boolean(activeDeptName) && e.department_name === activeDeptName)
    );
  }, [departments, lockedDeptId, scopedCases, selectedDeptId, supervisorData]);

  const caseByIdOrRef = useMemo(() => {
    const m = new Map<string, GrievanceCase>();
    for (const c of scopedCases) {
      m.set(c.grievance_id, c);
      m.set(c.public_reference, c);
    }
    return m;
  }, [scopedCases]);

  const scopedAudits = useMemo(() => {
    const activeDept = lockedDeptId ?? selectedDeptId;
    const deptIds = new Set(scopedCases.map((c) => c.grievance_id));
    const list = activeDept
      ? auditLogs.filter((a) => !a.entity_id || a.entity_type !== 'grievance' || deptIds.has(a.entity_id))
      : auditLogs;
    const q = auditSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        a.actor_id.toLowerCase().includes(q) ||
        a.entity_id.toLowerCase().includes(q) ||
        a.reasoning_summary.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch, lockedDeptId, scopedCases, selectedDeptId]);

  const filteredGrievances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedCases.filter((c) => {
      if (statusFilter && c.status !== statusFilter) return false;
      if (priorityFilter && c.urgency !== priorityFilter) return false;
      if (riskFilter && c.sla_prediction.risk_band !== riskFilter) return false;
      if (!q) return true;
      return (
        c.public_reference.toLowerCase().includes(q) ||
        c.category_label.toLowerCase().includes(q) ||
        (c.assignee_id ?? '').toLowerCase().includes(q) ||
        c.department_name.toLowerCase().includes(q) ||
        c.broad_location_locality.toLowerCase().includes(q)
      );
    });
  }, [priorityFilter, riskFilter, scopedCases, search, statusFilter]);

  const slaMonitoredCases = useMemo(() => {
    return scopedCases
      .filter((c) => {
        if (['RESOLVED', 'CLOSED'].includes(c.status)) return false;
        const hrs = c.sla_prediction.remaining_hours;
        return (
          c.sla_prediction.escalation_triggered ||
          ['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band) ||
          (hrs !== null && hrs <= 24)
        );
      })
      .sort(
        (a, b) =>
          (a.sla_prediction.remaining_hours ?? 99999) -
          (b.sla_prediction.remaining_hours ?? 99999)
      );
  }, [scopedCases]);

  // Seed default assignment selection cleanly
  const selectedAssignCase = useMemo(
    () => scopedCases.find((c) => c.grievance_id === assignCaseId) ?? unassignedCases[0] ?? scopedCases[0] ?? null,
    [assignCaseId, scopedCases, unassignedCases]
  );

  useEffect(() => {
    if (selectedAssignCase && assignCaseId !== selectedAssignCase.grievance_id) {
      setAssignCaseId(selectedAssignCase.grievance_id);
      setAssignDeptId(lockedDeptId ?? selectedAssignCase.department_id ?? '');
      setAssignOfficerId(selectedAssignCase.assignee_id ?? '');
    }
  }, [assignCaseId, lockedDeptId, selectedAssignCase]);

  const handleAssignSubmit = async () => {
    if (!selectedAssignCase) return;
    const targetDept = lockedDeptId ?? (assignDeptId || selectedAssignCase.department_id || '');
    if (!targetDept) {
      setAssignFeedback({ type: 'err', text: 'Department ID is required for assignment.' });
      setConfirmAssignOpen(false);
      return;
    }
    const cleanReason = assignReason.trim();
    if (cleanReason.length < 3) {
      setAssignFeedback({ type: 'err', text: 'Assignment reason (minimum 3 characters) is required.' });
      setConfirmAssignOpen(false);
      return;
    }
    setAssignBusy(true);
    setAssignFeedback(null);
    try {
      const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
      const updated = await grievanceService.assignGrievance(
        selectedAssignCase.grievance_id,
        targetDept,
        assignOfficerId.trim() || null,
        cleanReason,
        role
      );
      setCases((prev) =>
        prev.map((c) => (c.grievance_id === updated.grievance_id ? updated : c))
      );
      setAssignReason('');
      setAssignFeedback({
        type: 'ok',
        text: `${updated.public_reference} assigned to ${updated.assignee_id || updated.department_name}.`,
      });
      setConfirmAssignOpen(false);
    } catch (err) {
      setAssignFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to assign grievance.',
      });
      setConfirmAssignOpen(false);
    } finally {
      setAssignBusy(false);
    }
  };

  const handleAcknowledgeEscalation = async (escalationId: string) => {
    setAckBusyId(escalationId);
    setEscFeedback(null);
    try {
      await grievanceService.acknowledgeEscalation(escalationId);
      setSupervisorData((prev) =>
        prev
          ? {
              ...prev,
              escalations: prev.escalations.map((e) =>
                e.escalation_id === escalationId ? { ...e, acknowledged: true } : e
              ),
            }
          : prev
      );
      setEscFeedback({ type: 'ok', text: `Escalation ${escalationId} acknowledged.` });
    } catch (err) {
      setEscFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to acknowledge escalation.',
      });
    } finally {
      setAckBusyId(null);
    }
  };

  const grievanceColumns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: 'Reference ID',
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
          {r.public_reference}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div className="max-w-xs">
          <p className="truncate font-semibold text-[#0F172A] dark:text-white">{r.category_label}</p>
          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            {r.department_name}
          </p>
        </div>
      ),
    },
    {
      key: 'assignee',
      header: 'Assigned Officer',
      sortValue: (r) => r.assignee_id ?? 'zzz',
      render: (r) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-200">
          {r.assignee_id || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'submitted',
      header: 'Submission Date',
      sortValue: (r) => r.created_at,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {new Date(r.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'urgency',
      header: 'Priority',
      sortValue: (r) => r.urgency,
      render: (r) => (
        <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          {r.urgency}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Current Status',
      sortValue: (r) => r.status,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip status={r.status} />
          {r.sensitive && <SensitiveLockBadge />}
        </div>
      ),
    },
    {
      key: 'deadline',
      header: 'SLA Deadline',
      sortValue: (r) => r.due_at ?? '9999',
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {r.due_at ? new Date(r.due_at).toLocaleDateString() : '—'}
        </span>
      ),
    },
    {
      key: 'sla',
      header: 'SLA Risk',
      sortValue: (r) => r.sla_prediction.predicted_risk,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <RiskBadge band={r.sla_prediction.risk_band} />
          {r.sla_prediction.remaining_hours !== null && r.sla_prediction.remaining_hours < 0 && (
            <SlaStateBadge
              remainingHours={r.sla_prediction.remaining_hours}
              riskBand={r.sla_prediction.risk_band}
            />
          )}
        </div>
      ),
    },
    {
      key: 'updated',
      header: 'Last Updated',
      sortValue: (r) => r.status_history[r.status_history.length - 1]?.timestamp ?? r.created_at,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {new Date(
            r.status_history[r.status_history.length - 1]?.timestamp ?? r.created_at
          ).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <Link
            to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
            onClick={(e) => e.stopPropagation()}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            Inspect
          </Link>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAssignCaseId(r.grievance_id);
              setAssignDeptId(lockedDeptId ?? r.department_id ?? '');
              setAssignOfficerId(r.assignee_id ?? '');
              setView('assign');
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#6554D0] transition hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-800 dark:text-violet-300"
          >
            Assign
          </button>
        </div>
      ),
    },
  ];

  const metrics = [
    { label: 'Total Department', value: scopedCases.length, border: 'border-l-[#0F172A]' },
    { label: 'Pending', value: pendingCases.length, border: 'border-l-violet-600' },
    { label: 'Under Investigation', value: underInvestigationCases.length, border: 'border-l-slate-500' },
    { label: 'In Progress', value: inProgressCases.length, border: 'border-l-sky-700' },
    { label: t.departmentPortal.resolvedCasesCol, value: resolvedCases.length, border: 'border-l-[#6554D0]' },
    { label: 'Overdue', value: overdueCases.length, border: 'border-l-rose-600' },
    { label: 'Approaching SLA', value: approachingSlaCases.length, border: 'border-l-amber-500' },
    { label: 'Unassigned', value: unassignedCases.length, border: 'border-l-slate-700' },
  ];

  const tabs: Array<{ id: DepartmentView; label: string }> = [
    { id: 'overview', label: t.portals.department.nav.dashboard },
    { id: 'grievances', label: t.portals.department.nav.grievances },
    { id: 'assign', label: t.portals.department.nav.assign },
    { id: 'sla', label: t.portals.department.nav.sla },
    { id: 'escalations', label: t.portals.department.nav.escalations },
    { id: 'audit', label: t.portals.department.nav.audit },
  ];

  const statusOptions = Array.from(new Set(scopedCases.map((c) => c.status))).map((s) => ({
    value: s,
    label: s,
  }));

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.department.name },
          { label: t.portals.department.nav.dashboard },
        ]}
      />

      {/* Compact Supervisory Header */}
      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#6554D0] dark:text-violet-300">
              {t.portalHeroes.departmentHeading}
            </span>
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl dark:text-white">
              {t.departmentPortal.dashboardTitle}
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {t.departmentPortal.dashboardSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dept-scope-select" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {t.departmentPortal.scopeFilterLabel}:
            </label>
            <select
              id="dept-scope-select"
              value={lockedDeptId ?? selectedDeptId}
              disabled={Boolean(lockedDeptId)}
              onChange={(e) => setSelectedDeptId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] disabled:bg-slate-100 disabled:text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">{t.ui.allDepartments}</option>
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_id} — {d.department_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeView === tab.id
                  ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
          <Link
            to="/department/officer-performance"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#6554D0] hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-900 dark:text-violet-300"
          >
            {t.portals.department.nav.performance} →
          </Link>
          <Link
            to="/department/department-analytics"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#6554D0] hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-900 dark:text-violet-300"
          >
            {t.portals.department.nav.analytics} →
          </Link>
        </div>
      </header>

      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
            )
          }
        />
      ) : activeView === 'overview' ? (
        <>
          {/* 8 Operational Department KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            {metrics.map((m) => (
              <div
                key={m.label}
                className={`rounded-xl border border-slate-200 border-l-4 ${m.border} bg-white px-3 py-2.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]`}
              >
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {m.label}
                </p>
                <p className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">{m.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left 8 Cols: Priority Queue + Escalations */}
            <div className="space-y-5 lg:col-span-8">
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Department Priority Queue
                  </h2>
                  <button
                    type="button"
                    onClick={() => setView('grievances')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
                  >
                    <span>All Department Grievances</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <DataTable
                  data={priorityQueueCases}
                  columns={grievanceColumns}
                  rowKey={(r) => r.grievance_id}
                  pageSize={6}
                  onRowClick={(r) =>
                    navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
                  }
                />
              </section>

              {/* Escalation Alerts */}
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                    <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                    <span>{t.supervisor.escalationsTitle}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setView('escalations')}
                    className="text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
                  >
                    Manage Escalations →
                  </button>
                </div>
                {escFeedback && (
                  <p
                    role="status"
                    className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                      escFeedback.type === 'ok'
                        ? 'bg-indigo-50 text-indigo-900'
                        : 'bg-rose-50 text-rose-900'
                    }`}
                  >
                    {escFeedback.text}
                  </p>
                )}
                {scopedEscalations.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t.supervisor.escalationsEmpty}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {scopedEscalations.slice(0, 4).map((esc) => (
                      <div
                        key={esc.escalation_id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                              {esc.public_reference}
                            </span>
                            <RiskBadge band={esc.risk_band} />
                            {esc.acknowledged && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-900">
                                <CheckCircle2 className="h-3 w-3" />
                                {t.supervisor.acknowledgedBadge}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 line-clamp-2">
                            {esc.recommended_action || esc.drivers.join(' · ') || esc.department_name}
                          </p>
                        </div>
                        {!esc.acknowledged && (
                          <button
                            type="button"
                            disabled={ackBusyId === esc.escalation_id}
                            onClick={() => void handleAcknowledgeEscalation(esc.escalation_id)}
                            className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50 dark:bg-violet-700"
                          >
                            {t.supervisor.acknowledgeBtn}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Right 4 Cols: Critical/Deadlines, Officer Workload, Recent Activity */}
            <div className="space-y-5 lg:col-span-4">
              {/* Upcoming & Overdue SLA Deadlines */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <Clock className="h-4 w-4 text-rose-600" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Critical & Upcoming SLA Deadlines
                  </h2>
                </div>
                {upcomingDeadlines.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2">
                    {upcomingDeadlines.map((c) => {
                      const hrs = c.sla_prediction.remaining_hours;
                      const isOver = hrs !== null && hrs < 0;
                      return (
                        <li
                          key={c.grievance_id}
                          className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                              className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                            >
                              {c.public_reference}
                            </Link>
                            <span
                              className={`font-semibold ${
                                isOver ? 'text-rose-700' : 'text-[#6554D0]'
                              }`}
                            >
                              {hrs === null
                                ? '—'
                                : isOver
                                  ? `${Math.abs(hrs).toFixed(1)}h overdue`
                                  : `${hrs.toFixed(1)}h left`}
                            </span>
                          </div>
                          <p className="mt-1 truncate text-[11px] text-slate-600 dark:text-slate-300">
                            {c.assignee_id || 'Unassigned'} · {c.category_label}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Officer Workload Overview */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                    <Users className="h-4 w-4 text-[#6554D0]" aria-hidden="true" />
                    <span>Officer Workload</span>
                  </h2>
                  <Link
                    to="/department/officer-performance"
                    className="text-xs font-semibold text-[#6554D0] hover:underline"
                  >
                    Details →
                  </Link>
                </div>
                {officerWorkloadSummary.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {officerWorkloadSummary.slice(0, 6).map((row) => (
                      <li
                        key={row.assignee}
                        className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-[#F8F7F4] px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <span className="font-mono font-semibold text-[#0F172A] dark:text-white">
                          {row.assignee}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {row.open} open ·{' '}
                          <span className={row.overdue > 0 ? 'font-bold text-rose-700' : ''}>
                            {row.overdue} overdue
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Recent Department Activity */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                    <Activity className="h-4 w-4 text-[#6554D0]" aria-hidden="true" />
                    <span>Recent Activity</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setView('audit')}
                    className="text-xs font-semibold text-[#6554D0] hover:underline"
                  >
                    Audit Log →
                  </button>
                </div>
                {scopedAudits.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {scopedAudits.slice(0, 5).map((ev) => (
                      <li
                        key={ev.event_id}
                        className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-2.5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                            {ev.action}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {new Date(ev.timestamp).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                          {ev.actor_id} · {ev.reasoning_summary}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>

          <SilentCitizensPanel
            language={language}
            departments={departments}
            canTriggerSweep={false}
            authRole="SUPERVISOR"
            lockedDepartmentId={lockedDeptId || selectedDeptId || null}
          />

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <ConnectedDepartmentTaskBoard
              provider={ext03Provider}
              departments={
                ext03Departments.length > 0
                  ? ext03Departments
                  : departments.map((d) => ({
                      department_id: d.department_id,
                      department_name: d.department_name,
                    }))
              }
              staffOwners={ext03Owners}
              grievanceReferences={Object.fromEntries(
                scopedCases.map((c) => [c.grievance_id, c.public_reference])
              )}
              onInspectGrievance={(gid) => {
                const match = caseByIdOrRef.get(gid);
                navigate(
                  `/officer/grievance-details/${encodeURIComponent(match?.public_reference ?? gid)}`
                );
              }}
            />
          </section>
        </>
      ) : activeView === 'grievances' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <SearchInput value={search} onChange={setSearch} className="min-w-[220px] flex-1" />
            <FilterDropdown
              label="Status"
              value={statusFilter}
              options={statusOptions}
              onChange={setStatusFilter}
              allLabel={t.ui.allStatuses}
            />
            <FilterDropdown
              label="Priority"
              value={priorityFilter}
              options={[
                { value: 'low', label: t.urgency.low },
                { value: 'medium', label: t.urgency.medium },
                { value: 'high', label: t.urgency.high },
              ]}
              onChange={setPriorityFilter}
              allLabel={t.ui.allUrgencies}
            />
            <FilterDropdown
              label="SLA Risk"
              value={riskFilter}
              options={[
                { value: 'LOW', label: 'LOW' },
                { value: 'MEDIUM', label: 'MEDIUM' },
                { value: 'HIGH', label: 'HIGH' },
                { value: 'CRITICAL', label: 'CRITICAL' },
              ]}
              onChange={setRiskFilter}
              allLabel="All SLA Risks"
            />
            {(search || statusFilter || priorityFilter || riskFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('');
                  setPriorityFilter('');
                  setRiskFilter('');
                }}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
              >
                {t.ui.resetFilters}
              </button>
            )}
          </div>

          <DataTable
            data={filteredGrievances}
            columns={grievanceColumns}
            rowKey={(r) => r.grievance_id}
            pageSize={12}
            onRowClick={(r) =>
              navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
            }
          />
        </section>
      ) : activeView === 'assign' ? (
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <UserCheck className="h-4 w-4 text-[#6554D0]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
              Assign or Reassign Department Grievance
            </h2>
          </div>

          {scopedCases.length === 0 ? (
            <EmptyState title={t.common.noData} />
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                {assignFeedback && (
                  <div
                    role={assignFeedback.type === 'err' ? 'alert' : 'status'}
                    className={`rounded-xl border p-3 text-xs font-semibold ${
                      assignFeedback.type === 'ok'
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                        : 'border-rose-300 bg-rose-50 text-rose-900'
                    }`}
                  >
                    {assignFeedback.text}
                  </div>
                )}

                <div>
                  <label htmlFor="assign-grievance-select" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Select Grievance ({unassignedCases.length} unassigned)
                  </label>
                  <select
                    id="assign-grievance-select"
                    value={selectedAssignCase?.grievance_id ?? ''}
                    onChange={(e) => {
                      const next = scopedCases.find((c) => c.grievance_id === e.target.value);
                      setAssignCaseId(e.target.value);
                      if (next) {
                        setAssignDeptId(lockedDeptId ?? next.department_id ?? '');
                        setAssignOfficerId(next.assignee_id ?? '');
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {scopedCases.map((c) => (
                      <option key={c.grievance_id} value={c.grievance_id}>
                        {c.public_reference} — {c.category_label} ({c.assignee_id || 'Unassigned'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="assign-dept-select" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Department ({lockedDeptId ? 'Locked to your authorized department' : 'Permitted scope'})
                  </label>
                  <select
                    id="assign-dept-select"
                    value={lockedDeptId ?? assignDeptId}
                    disabled={Boolean(lockedDeptId)}
                    onChange={(e) => setAssignDeptId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_id} — {d.department_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="assign-officer-input" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Eligible Officer / Assignee ID
                  </label>
                  <input
                    id="assign-officer-input"
                    type="text"
                    list="dept-known-officers"
                    value={assignOfficerId}
                    onChange={(e) => setAssignOfficerId(e.target.value)}
                    placeholder="e.g. officer_water_01"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <datalist id="dept-known-officers">
                    {knownOfficers.map((off) => (
                      <option key={off} value={off} />
                    ))}
                  </datalist>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Known department assignees are suggested above; District Admin `/api/auth/staff` rosters remain restricted to Administrators.
                  </p>
                </div>

                <div>
                  <label htmlFor="assign-reason-input" className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Assignment Reason (Required, min 3 chars)
                  </label>
                  <textarea
                    id="assign-reason-input"
                    rows={3}
                    value={assignReason}
                    onChange={(e) => setAssignReason(e.target.value)}
                    placeholder="Document reason for assignment or workload balancing..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <button
                  type="button"
                  disabled={assignBusy}
                  onClick={() => setConfirmAssignOpen(true)}
                  className="rounded-xl bg-[#6554D0] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#5141B8] disabled:opacity-50"
                >
                  Confirm Assignment Change
                </button>
              </div>

              {selectedAssignCase && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                  <p className="font-bold text-[#0F172A] dark:text-white">Current Assignment Details</p>
                  <p>
                    <span className="text-slate-500">Reference: </span>
                    <span className="font-mono font-bold">{selectedAssignCase.public_reference}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Category: </span>
                    <span className="font-semibold">{selectedAssignCase.category_label}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Department: </span>
                    <span>{selectedAssignCase.department_name}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Current Officer: </span>
                    <span className="font-mono font-semibold">
                      {selectedAssignCase.assignee_id || 'Unassigned'}
                    </span>
                  </p>
                  <div className="pt-1">
                    <StatusChip status={selectedAssignCase.status} />
                  </div>
                </div>
              )}
            </div>
          )}

          <ConfirmationModal
            isOpen={confirmAssignOpen}
            title="Confirm Grievance Assignment"
            description={`${selectedAssignCase?.public_reference ?? ''} → ${assignOfficerId.trim() || lockedDeptId || assignDeptId}`}
            confirmTone="primary"
            busy={assignBusy}
            onConfirm={() => void handleAssignSubmit()}
            onClose={() => setConfirmAssignOpen(false)}
          >
            <p className="text-xs text-slate-600">{assignReason.trim() || 'Reason required (min 3 chars).'}</p>
          </ConfirmationModal>
        </section>
      ) : activeView === 'sla' || activeView === 'escalations' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-amber-500 bg-white p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase text-slate-500">Approaching Deadline</p>
              <p className="mt-1 text-xl font-bold text-[#0F172A]">{approachingSlaCases.length}</p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-orange-500 bg-white p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase text-slate-500">High / Critical Risk</p>
              <p className="mt-1 text-xl font-bold text-orange-800">
                {scopedCases.filter((c) => ['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band)).length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-rose-600 bg-white p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase text-slate-500">Overdue</p>
              <p className="mt-1 text-xl font-bold text-rose-700">{overdueCases.length}</p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-3.5 shadow-xs">
              <p className="text-[10px] font-bold uppercase text-slate-500">Escalated Alerts</p>
              <p className="mt-1 text-xl font-bold text-[#6554D0]">{scopedEscalations.length}</p>
            </div>
          </div>

          {/* Escalations Management */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {t.supervisor.escalationsTitle}
            </h2>
            {escFeedback && (
              <p
                role="status"
                className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                  escFeedback.type === 'ok' ? 'bg-indigo-50 text-indigo-900' : 'bg-rose-50 text-rose-900'
                }`}
              >
                {escFeedback.text}
              </p>
            )}
            {scopedEscalations.length === 0 ? (
              <p className="text-xs text-slate-500">{t.supervisor.escalationsEmpty}</p>
            ) : (
              <div className="space-y-3">
                {scopedEscalations.map((esc) => {
                  const matched = caseByIdOrRef.get(esc.grievance_id) ?? caseByIdOrRef.get(esc.public_reference);
                  return (
                    <div
                      key={esc.escalation_id}
                      className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/officer/grievance-details/${encodeURIComponent(esc.public_reference)}`}
                            className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                          >
                            {esc.public_reference}
                          </Link>
                          <RiskBadge band={esc.risk_band} />
                          {matched?.sla_prediction.remaining_hours !== undefined && (
                            <SlaStateBadge
                              remainingHours={matched.sla_prediction.remaining_hours}
                              riskBand={esc.risk_band}
                            />
                          )}
                          {esc.acknowledged && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-900">
                              <CheckCircle2 className="h-3 w-3" />
                              {t.supervisor.acknowledgedBadge}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-700 dark:text-slate-200">
                          {esc.recommended_action || esc.drivers.join(' · ') || esc.department_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Responsible Officer: {matched?.assignee_id || 'Unassigned'} · Created:{' '}
                          {new Date(esc.created_at).toLocaleString()}
                        </p>
                      </div>
                      {!esc.acknowledged && (
                        <button
                          type="button"
                          disabled={ackBusyId === esc.escalation_id}
                          onClick={() => void handleAcknowledgeEscalation(esc.escalation_id)}
                          className="rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50 dark:bg-violet-700"
                        >
                          {t.supervisor.acknowledgeBtn}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Department Escalation Hierarchy & Citizen Dispute Review */}
          {deptEscalationOverview && (
            <EscalationOverviewStrip
              overview={deptEscalationOverview}
              title="Department Escalation Levels & Reopened Cases"
            />
          )}

          <PendingDisputesReviewPanel
            disputes={deptPendingDisputes}
            title="Department Citizen Disputes Awaiting Review"
            onApprove={async (dispute, rationale, allowException) => {
              const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
              await grievanceService.approveGrievanceDispute(
                dispute.public_reference || dispute.grievance_id,
                dispute.dispute_id,
                { reason: rationale, allow_policy_exception: allowException },
                role
              );
              await load();
            }}
            onReject={async (dispute, rationale) => {
              const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
              await grievanceService.rejectGrievanceDispute(
                dispute.public_reference || dispute.grievance_id,
                dispute.dispute_id,
                { reason: rationale },
                role
              );
              await load();
            }}
          />

          {deptEscalationOverview?.recent_escalation_events &&
            deptEscalationOverview.recent_escalation_events.length > 0 && (
              <EscalationHistorySection
                events={deptEscalationOverview.recent_escalation_events}
                title="Department Escalation Progression Log"
              />
            )}

          {explicitStaffSession?.role === 'SUPERVISOR' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <ConnectedHandoffEscalationsPanel
                provider={ext03Provider}
                canResolve={false}
                departments={
                  ext03Departments.length > 0
                    ? ext03Departments
                    : departments.map((d) => ({
                        department_id: d.department_id,
                        department_name: d.department_name,
                      }))
                }
                staffOwners={ext03Owners}
                grievanceReferences={Object.fromEntries(
                  scopedCases.map((c) => [c.grievance_id, c.public_reference])
                )}
              />
            </section>
          )}

          {/* SLA At-Risk & Overdue Cases */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              SLA Risk & Breach Monitoring Queue
            </h2>
            <DataTable
              data={slaMonitoredCases}
              columns={grievanceColumns}
              rowKey={(r) => r.grievance_id}
              pageSize={10}
              onRowClick={(r) =>
                navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
              }
            />
          </section>
        </div>
      ) : (
        /* Audit & Accountability View */
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
              <ShieldCheck className="h-4 w-4 text-[#6554D0]" aria-hidden="true" />
              <span>Department Audit & Activity Trail</span>
            </h2>
            <SearchInput value={auditSearch} onChange={setAuditSearch} className="min-w-[240px]" />
          </div>

          {scopedAudits.length === 0 ? (
            <EmptyState title={t.common.noData} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-3">Action</th>
                    <th className="px-3 py-2.5">Actor</th>
                    <th className="px-3 py-2.5">Entity / Reference</th>
                    <th className="px-3 py-2.5">Summary</th>
                    <th className="py-2.5 pl-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {scopedAudits.map((ev) => {
                    const matched = caseByIdOrRef.get(ev.entity_id);
                    return (
                      <tr key={ev.event_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-mono font-bold text-[#0F172A] dark:text-violet-300">
                          {ev.action}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-semibold">{ev.actor_type}</span> ·{' '}
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {ev.actor_id}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {matched ? (
                            <Link
                              to={`/officer/grievance-details/${encodeURIComponent(matched.public_reference)}`}
                              className="text-[#6554D0] hover:underline"
                            >
                              {matched.public_reference}
                            </Link>
                          ) : (
                            ev.entity_id
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                          {ev.reasoning_summary}
                        </td>
                        <td className="py-2.5 pl-3 text-slate-500">
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
