import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Database,
  GitMerge,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { NANDED_TALUKAS } from '../../constants/nandedMedia';
import {
  ApiError,
  getExplicitStaffSession,
  isDevStaffPreviewActive,
  listStaffAccounts,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type {
  AuditEvent,
  DepartmentRecord,
  GrievanceCase,
  NotificationRecord,
  SlaSweepSummary,
  StaffAccountRecord,
  SupervisorDashboardData,
  SystemReadinessResponse,
} from '../../types/grievance';
import {
  AiRecommendationTag,
  RiskBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import { PromiseMonitoringPanel } from '../../components/promises/PromiseMonitoringPanel';
import { SilentCitizensPanel } from '../../components/silent-citizens/SilentCitizensPanel';
import {
  Breadcrumbs,
  ChartCard,
  ConfirmationModal,
  DataTable,
  EmptyState,
  ErrorState,
  FilterDropdown,
  HorizontalBarChart,
  LoadingSkeleton,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

type AdminDashboardView = 'overview' | 'grievances' | 'assign';

function isCaseOverdue(c: GrievanceCase): boolean {
  if (c.status === 'RESOLVED' || c.status === 'CLOSED') return false;
  if (c.sla_prediction?.is_overdue || c.sla_prediction?.sla_state === 'OVERDUE') return true;
  return typeof c.sla_prediction?.remaining_hours === 'number' && c.sla_prediction.remaining_hours <= 0;
}

function isCaseApproachingSla(c: GrievanceCase): boolean {
  if (c.status === 'RESOLVED' || c.status === 'CLOSED' || isCaseOverdue(c)) return false;
  if (c.sla_prediction?.sla_state === 'APPROACHING') return true;
  return (
    typeof c.sla_prediction?.remaining_hours === 'number' &&
    c.sla_prediction.remaining_hours > 0 &&
    c.sla_prediction.remaining_hours <= 24
  );
}

export function AdminDashboardPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = (searchParams.get('view') ?? 'overview') as AdminDashboardView;
  const activeView: AdminDashboardView =
    rawView === 'grievances' || rawView === 'assign' ? rawView : 'overview';

  const isPreview = isDevStaffPreviewActive();
  const staffSession = getExplicitStaffSession();
  const isDistrictAdmin =
    isPreview ||
    (staffSession !== null && staffSession.role === 'SUPERVISOR' && !staffSession.departmentId);

  const [data, setData] = useState<SupervisorDashboardData | null>(null);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [readiness, setReadiness] = useState<SystemReadinessResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [sweeping, setSweeping] = useState(false);
  const [sweepSummary, setSweepSummary] = useState<SlaSweepSummary | null>(null);
  const [sweepError, setSweepError] = useState<string | null>(null);
  const [checkingStrict, setCheckingStrict] = useState(false);
  const [selectedTaluka, setSelectedTaluka] = useState<string>('');

  // All Grievances filters
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [slaFilter, setSlaFilter] = useState('');

  // Assignment Oversight state
  const [assignCaseId, setAssignCaseId] = useState('');
  const [assignDeptId, setAssignDeptId] = useState('');
  const [assignOfficerId, setAssignOfficerId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [confirmAssignOpen, setConfirmAssignOpen] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignFeedback, setAssignFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const currentSession = getExplicitStaffSession();
      const canQueryAdminStaff =
        isDevStaffPreviewActive() ||
        (currentSession !== null &&
          currentSession.role === 'SUPERVISOR' &&
          !currentSession.departmentId);

      const [dashboard, grievanceRows, deptRows, notifRows, readyRes, auditRows, staffRows] =
        await Promise.all([
          grievanceService.getSupervisorDashboard(),
          grievanceService.listGrievances({ limit: 100 }, 'SUPERVISOR').catch(() => [] as GrievanceCase[]),
          grievanceService.listDepartments().catch(() => [] as DepartmentRecord[]),
          grievanceService.listNotifications(12, 'SUPERVISOR').catch(() => [] as NotificationRecord[]),
          grievanceService.getReadinessStatus(false).catch(() => null),
          grievanceService.listAuditLogs({ limit: 12 }, 'SUPERVISOR').catch(() => [] as AuditEvent[]),
          canQueryAdminStaff ? listStaffAccounts().catch(() => [] as StaffAccountRecord[]) : Promise.resolve([]),
        ]);

      setData(dashboard);
      setCases(grievanceRows);
      setDepartments(deptRows);
      setNotifications(notifRows);
      setReadiness(readyRes);
      setAuditLogs(auditRows);
      setStaffAccounts(staffRows);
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
    void load();
    const onAuthChanged = () => void load();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [load]);

  const handleAcknowledge = async (escalationId: string) => {
    await grievanceService.acknowledgeEscalation(escalationId);
    setData((prev) =>
      prev
        ? {
            ...prev,
            escalations: prev.escalations.map((item) =>
              item.escalation_id === escalationId ? { ...item, acknowledged: true } : item
            ),
          }
        : prev
    );
  };

  const handleRunSweep = async () => {
    setSweeping(true);
    setSweepError(null);
    try {
      const summary = await grievanceService.triggerSlaSweep();
      setSweepSummary(summary);
      await load();
    } catch (err) {
      setSweepError(err instanceof Error ? err.message : 'Unable to trigger SLA sweep.');
    } finally {
      setSweeping(false);
    }
  };

  const handleStrictReadiness = async () => {
    setCheckingStrict(true);
    try {
      const strictRes = await grievanceService.getReadinessStatus(true);
      setReadiness(strictRes);
    } catch (err) {
      setSweepError(err instanceof Error ? err.message : 'Strict readiness probe failed.');
    } finally {
      setCheckingStrict(false);
    }
  };

  const escalationsList = useMemo(() => (Array.isArray(data?.escalations) ? data.escalations : []), [data]);
  const workloadsList = useMemo(() => (Array.isArray(data?.workloads) ? data.workloads : []), [data]);
  const incidentsList = useMemo(() => (Array.isArray(data?.incidents) ? data.incidents : []), [data]);

  const kpiStats = useMemo(() => {
    const total = cases.length;
    const pending = cases.filter((c) =>
      ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'WAITING_FOR_CITIZEN', 'HUMAN_REVIEW'].includes(c.status)
    ).length;
    const investigation = cases.filter((c) =>
      ['TRIAGED', 'ASSIGNED', 'HUMAN_REVIEW'].includes(c.status)
    ).length;
    const inProgress = cases.filter((c) => c.status === 'IN_PROGRESS').length;
    const resolved = cases.filter((c) => c.status === 'RESOLVED' || c.status === 'CLOSED').length;
    const overdue = cases.filter(isCaseOverdue).length;
    const approaching = cases.filter(isCaseApproachingSla).length;
    const criticalEscalations = escalationsList.filter(
      (e) => !e.acknowledged || e.risk_band === 'CRITICAL'
    ).length;
    const withinSla = cases.filter((c) => !isCaseOverdue(c)).length;
    const slaCompliancePct = total > 0 ? Math.round((withinSla / total) * 100) : 100;
    const resolutionPct = total > 0 ? Math.round((resolved / total) * 100) : 0;

    return {
      total: total || workloadsList.reduce((acc, w) => acc + w.open_cases, 0),
      pending,
      investigation,
      inProgress,
      resolved,
      overdue: overdue || workloadsList.reduce((acc, w) => acc + w.overdue_cases, 0),
      approaching,
      criticalEscalations,
      slaCompliancePct,
      resolutionPct,
    };
  }, [cases, escalationsList, workloadsList]);

  const departmentPerformanceRows = useMemo(() => {
    const workloadMap = new Map(workloadsList.map((w) => [w.department_id, w]));
    const deptIds = new Set<string>([
      ...departments.map((d) => d.department_id),
      ...workloadsList.map((w) => w.department_id),
    ]);

    return Array.from(deptIds)
      .map((deptId) => {
        const deptMeta = departments.find((d) => d.department_id === deptId);
        const w = workloadMap.get(deptId);
        const deptCases = cases.filter((c) => c.department_id === deptId);
        const total = deptCases.length > 0 ? deptCases.length : w?.open_cases ?? 0;
        const pending =
          deptCases.length > 0
            ? deptCases.filter((c) => c.status !== 'RESOLVED' && c.status !== 'CLOSED').length
            : w?.open_cases ?? 0;
        const resolved = deptCases.filter(
          (c) => c.status === 'RESOLVED' || c.status === 'CLOSED'
        ).length;
        const overdue =
          deptCases.length > 0 ? deptCases.filter(isCaseOverdue).length : w?.overdue_cases ?? 0;
        const atRisk =
          w?.at_risk_cases ??
          deptCases.filter(
            (c) =>
              c.status !== 'RESOLVED' &&
              c.status !== 'CLOSED' &&
              ['HIGH', 'CRITICAL'].includes(c.sla_prediction?.risk_band ?? 'LOW')
          ).length;

        return {
          department_id: deptId,
          department_name: deptMeta?.department_name ?? w?.department_name ?? deptId,
          total,
          pending,
          resolved,
          overdue,
          atRisk,
        };
      })
      .sort((a, b) => b.overdue - a.overdue || b.pending - a.pending);
  }, [cases, departments, workloadsList]);

  const departmentsNeedingAttention = useMemo(
    () => departmentPerformanceRows.filter((d) => d.overdue > 0 || d.atRisk > 0).slice(0, 5),
    [departmentPerformanceRows]
  );

  const workloadChartData = useMemo(
    () =>
      workloadsList
        .map((w) => ({
          label: w.department_name,
          value: w.open_cases,
          hint: `${w.at_risk_cases} at risk · ${w.overdue_cases} overdue · ${w.human_review_cases} review`,
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 8),
    [workloadsList]
  );

  const talukaChartData = useMemo(() => {
    const counts = new Map<string, number>();
    cases.forEach((c) => {
      const key = c.broad_location_taluka || 'Unspecified Taluka';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [cases]);

  const talukaHotspotSummary = useMemo(() => {
    const scoped = selectedTaluka
      ? cases.filter((c) => c.broad_location_taluka.toLowerCase() === selectedTaluka.toLowerCase())
      : cases;
    const localityCounts = new Map<string, number>();
    scoped.forEach((c) => {
      const loc = c.broad_location_locality || 'Unspecified Locality';
      localityCounts.set(loc, (localityCounts.get(loc) ?? 0) + 1);
    });
    return Array.from(localityCounts.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
  }, [cases, selectedTaluka]);

  const districtBriefingPoints = useMemo(() => {
    const points: string[] = [];
    const topWorkload = [...workloadsList].sort((a, b) => b.open_cases - a.open_cases)[0];
    if (topWorkload && topWorkload.open_cases > 0) {
      points.push(
        `${topWorkload.department_name} currently carries the highest open caseload (${topWorkload.open_cases} open, ${topWorkload.at_risk_cases} at SLA risk, ${topWorkload.overdue_cases} overdue).`
      );
    }
    if (talukaChartData[0] && talukaChartData[0].value > 0) {
      points.push(
        `${talukaChartData[0].label} accounts for ${talukaChartData[0].value} of ${cases.length} active district grievances.`
      );
    }
    if (incidentsList.length > 0) {
      points.push(
        `${incidentsList.length} recurring root incident cluster(s) identified (e.g. "${incidentsList[0].title}" with ${incidentsList[0].linked_references.length} linked grievances).`
      );
    }
    const unacked = escalationsList.filter((e) => !e.acknowledged).length;
    if (unacked > 0) {
      points.push(`${unacked} pre-deadline SLA escalation alert(s) await acknowledgment.`);
    }
    return points;
  }, [cases.length, escalationsList, incidentsList, talukaChartData, workloadsList]);

  const highRiskCases = useMemo(
    () =>
      cases
        .filter(
          (c) =>
            c.status !== 'RESOLVED' &&
            c.status !== 'CLOSED' &&
            (['HIGH', 'CRITICAL'].includes(c.sla_prediction?.risk_band ?? 'LOW') || isCaseOverdue(c))
        )
        .sort(
          (a, b) =>
            (a.sla_prediction?.remaining_hours ?? 999) - (b.sla_prediction?.remaining_hours ?? 999)
        ),
    [cases]
  );

  // Filtered grievances for All Grievances tab
  const filteredGrievances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (deptFilter && c.department_id !== deptFilter) return false;
      if (statusFilter && c.status !== statusFilter) return false;
      if (priorityFilter && c.urgency !== priorityFilter) return false;
      if (slaFilter === 'OVERDUE' && !isCaseOverdue(c)) return false;
      if (slaFilter === 'APPROACHING' && !isCaseApproachingSla(c)) return false;
      if (
        slaFilter &&
        slaFilter !== 'OVERDUE' &&
        slaFilter !== 'APPROACHING' &&
        c.sla_prediction?.risk_band !== slaFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        c.public_reference.toLowerCase().includes(q) ||
        (c.complainant_display ?? '').toLowerCase().includes(q) ||
        c.category_label.toLowerCase().includes(q) ||
        (c.department_name ?? '').toLowerCase().includes(q) ||
        (c.assignee_id ?? '').toLowerCase().includes(q) ||
        c.broad_location_taluka.toLowerCase().includes(q)
      );
    });
  }, [cases, deptFilter, priorityFilter, search, slaFilter, statusFilter]);

  const grievanceColumns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: 'Reference ID',
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <Link
          to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
          className="font-mono text-xs font-bold text-[#6D28D9] hover:underline"
        >
          {r.public_reference}
        </Link>
      ),
    },
    {
      key: 'citizen',
      header: 'Citizen',
      sortValue: (r) => r.complainant_display || '',
      render: (r) => (
        <span className="text-xs text-slate-700 dark:text-slate-200">
          {r.complainant_display || 'Masked Citizen'}
        </span>
      ),
    },
    {
      key: 'department',
      header: 'Department',
      sortValue: (r) => r.department_name || '',
      render: (r) => (
        <span className="text-xs font-medium text-[#0F172A] dark:text-slate-100">
          {r.department_name || r.department_id || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div>
          <p className="text-xs font-semibold text-[#0F172A] dark:text-white">{r.category_label}</p>
          <p className="text-[11px] text-slate-500">{r.broad_location_taluka}</p>
        </div>
      ),
    },
    {
      key: 'officer',
      header: 'Assigned Officer',
      sortValue: (r) => r.assignee_id || 'ZZZ',
      render: (r) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
          {r.assignee_id || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'priority',
      header: 'Priority',
      sortValue: (r) => r.urgency,
      render: (r) => <span className="text-xs font-semibold uppercase">{r.urgency}</span>,
    },
    {
      key: 'status',
      header: 'Current Status',
      sortValue: (r) => r.status,
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'submitted',
      header: 'Submission Date',
      sortValue: (r) => r.created_at,
      render: (r) => (
        <span className="text-[11px] text-slate-600 dark:text-slate-300">
          {new Date(r.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'deadline',
      header: 'SLA Deadline',
      sortValue: (r) => r.due_at || r.sla_prediction?.due_at || '9999',
      render: (r) => {
        const due = r.due_at || r.sla_prediction?.due_at;
        return (
          <span className="text-[11px] text-slate-600 dark:text-slate-300">
            {due ? new Date(due).toLocaleDateString() : '—'}
          </span>
        );
      },
    },
    {
      key: 'risk',
      header: 'Risk',
      sortValue: (r) => r.sla_prediction?.predicted_risk ?? 0,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <RiskBadge band={r.sla_prediction?.risk_band ?? 'LOW'} />
          <SlaStateBadge
            remainingHours={r.sla_prediction?.remaining_hours ?? null}
            riskBand={r.sla_prediction?.risk_band ?? 'LOW'}
          />
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <Link
          to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          Inspect
        </Link>
      ),
    },
  ];

  // Assignment oversight defaults & officer suggestions
  const unassignedCases = useMemo(() => cases.filter((c) => !c.assignee_id), [cases]);
  const selectedAssignCase = useMemo(
    () =>
      cases.find((c) => c.grievance_id === assignCaseId) ??
      unassignedCases[0] ??
      cases[0] ??
      null,
    [assignCaseId, cases, unassignedCases]
  );

  useEffect(() => {
    if (!assignCaseId && selectedAssignCase) {
      setAssignCaseId(selectedAssignCase.grievance_id);
      setAssignDeptId(selectedAssignCase.department_id ?? '');
      setAssignOfficerId(selectedAssignCase.assignee_id ?? '');
    }
  }, [assignCaseId, selectedAssignCase]);

  const knownAssignees = useMemo(() => {
    const ids = new Set<string>();
    cases.forEach((c) => {
      if (c.assignee_id) ids.add(c.assignee_id);
    });
    staffAccounts
      .filter((s) => s.is_active && (s.role === 'OFFICER' || s.role === 'SUPERVISOR'))
      .forEach((s) => ids.add(s.username));
    return Array.from(ids).sort();
  }, [cases, staffAccounts]);

  const handleAssignSubmit = async () => {
    if (!selectedAssignCase) return;
    const deptToUse = assignDeptId.trim();
    if (!deptToUse) {
      setAssignFeedback({ type: 'err', text: 'Please select a target department.' });
      setConfirmAssignOpen(false);
      return;
    }
    if (assignReason.trim().length < 3) {
      setAssignFeedback({ type: 'err', text: 'Please record an assignment reason (min 3 characters).' });
      setConfirmAssignOpen(false);
      return;
    }

    setAssignBusy(true);
    setAssignFeedback(null);
    try {
      const updated = await grievanceService.assignGrievance(
        selectedAssignCase.grievance_id,
        deptToUse,
        assignOfficerId.trim() || null,
        assignReason.trim(),
        'SUPERVISOR'
      );
      setCases((prev) => prev.map((c) => (c.grievance_id === updated.grievance_id ? updated : c)));
      setConfirmAssignOpen(false);
      setAssignReason('');
      setAssignFeedback({
        type: 'ok',
        text: `Updated ${updated.public_reference} → ${updated.department_name}${
          updated.assignee_id ? ` (${updated.assignee_id})` : ''
        }.`,
      });
      const latestAudits = await grievanceService
        .listAuditLogs({ limit: 12 }, 'SUPERVISOR')
        .catch(() => auditLogs);
      setAuditLogs(latestAudits);
    } catch (err) {
      setConfirmAssignOpen(false);
      setAssignFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update assignment.',
      });
    } finally {
      setAssignBusy(false);
    }
  };

  const badgeTone = (status: string | undefined) => {
    if (status === 'ready') return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200';
    if (status === 'degraded' || status === 'in_memory_dev') {
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200';
    }
    return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200';
  };

  const viewBreadcrumb =
    activeView === 'grievances'
      ? t.portals.admin.nav.grievances
      : activeView === 'assign'
        ? t.portals.admin.nav.assign
        : t.portals.admin.nav.dashboard;

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: t.portals.admin.name }, { label: viewBreadcrumb }]} />

      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6D28D9] dark:text-amber-300">
              <MapPin className="h-3.5 w-3.5" />
              {t.portalHeroes.districtBadge}
            </p>
            <h1 className="text-xl font-bold text-[#0F172A] sm:text-2xl dark:text-white">
              {t.portalHeroes.collectorHeading}
            </h1>
            <p className="max-w-3xl text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {t.portalHeroes.collectorSubtext}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isDistrictAdmin && (
              <button
                type="button"
                disabled={sweeping}
                onClick={() => void handleRunSweep()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:from-sky-600 hover:to-violet-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin' : ''}`} />
                {sweeping ? t.supervisor.runningSlaSweep : t.supervisor.runSlaSweepBtn}
              </button>
            )}
          </div>
        </div>

        {/* Sub-view tabs */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          {[
            { id: 'overview' as const, label: t.portals.admin.nav.dashboard },
            { id: 'grievances' as const, label: `${t.portals.admin.nav.grievances} (${cases.length})` },
            { id: 'assign' as const, label: `${t.portals.admin.nav.assign} (${unassignedCases.length} unassigned)` },
          ].map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() =>
                  tab.id === 'overview' ? setSearchParams({}) : setSearchParams({ view: tab.id })
                }
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-gradient-to-r from-sky-500 to-violet-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {sweepSummary && (
        <div
          role="status"
          className="rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-3 text-xs font-medium text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
        >
          SLA Sweep complete: scanned {sweepSummary.scanned_count}, warnings{' '}
          {sweepSummary.warning_count}, new escalations {sweepSummary.new_escalations_created}, overdue{' '}
          {sweepSummary.overdue_count}.
        </div>
      )}
      {sweepError && <ErrorState message={sweepError} />}

      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error || !data ? (
        <ErrorState
          message={error ?? t.ui.endpointUnavailable}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
            )
          }
        />
      ) : activeView === 'grievances' ? (
        /* ALL GRIEVANCES VIEW */
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                District-Wide Grievance Register
              </h2>
              <p className="text-xs text-slate-500">
                Showing {filteredGrievances.length} of {cases.length} authorized district records
              </p>
            </div>
            {(search || deptFilter || statusFilter || priorityFilter || slaFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDeptFilter('');
                  setStatusFilter('');
                  setPriorityFilter('');
                  setSlaFilter('');
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
              >
                {t.ui.resetFilters}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search reference, citizen, officer, category, taluka..."
              className="min-w-[230px] flex-1"
            />
            <FilterDropdown
              label="Department"
              value={deptFilter}
              onChange={setDeptFilter}
              allLabel="All Departments"
              options={departments.map((d) => ({
                value: d.department_id,
                label: `${d.department_id} — ${d.department_name}`,
              }))}
            />
            <FilterDropdown
              label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              allLabel={t.ui.allStatuses}
              options={[
                { value: 'SUBMITTED', label: 'SUBMITTED' },
                { value: 'TRIAGED', label: 'TRIAGED' },
                { value: 'ASSIGNED', label: 'ASSIGNED' },
                { value: 'IN_PROGRESS', label: 'IN_PROGRESS' },
                { value: 'WAITING_FOR_CITIZEN', label: 'WAITING_FOR_CITIZEN' },
                { value: 'HUMAN_REVIEW', label: 'HUMAN_REVIEW' },
                { value: 'RESOLVED', label: 'RESOLVED' },
                { value: 'CLOSED', label: 'CLOSED' },
              ]}
            />
            <FilterDropdown
              label="Priority"
              value={priorityFilter}
              onChange={setPriorityFilter}
              allLabel={t.ui.allUrgencies}
              options={[
                { value: 'low', label: t.urgency.low },
                { value: 'medium', label: t.urgency.medium },
                { value: 'high', label: t.urgency.high },
              ]}
            />
            <FilterDropdown
              label="SLA Risk"
              value={slaFilter}
              onChange={setSlaFilter}
              allLabel="All SLA States"
              options={[
                { value: 'OVERDUE', label: 'Overdue' },
                { value: 'APPROACHING', label: 'Approaching Deadline' },
                { value: 'CRITICAL', label: 'CRITICAL Risk' },
                { value: 'HIGH', label: 'HIGH Risk' },
                { value: 'MEDIUM', label: 'MEDIUM Risk' },
                { value: 'LOW', label: 'LOW Risk' },
              ]}
            />
          </div>

          <DataTable
            data={filteredGrievances}
            columns={grievanceColumns}
            rowKey={(r) => r.grievance_id}
            pageSize={15}
            onRowClick={(r) =>
              navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
            }
          />
        </section>
      ) : activeView === 'assign' ? (
        /* ASSIGNMENT OVERSIGHT VIEW */
        <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#6D28D9]" />
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                District Grievance Assignment & Reassignment Oversight
              </h2>
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {unassignedCases.length} unassigned · {cases.length - unassignedCases.length} assigned
            </span>
          </div>

          {cases.length === 0 ? (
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
                  <label
                    htmlFor="admin-assign-grievance"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Select District Grievance
                  </label>
                  <select
                    id="admin-assign-grievance"
                    value={selectedAssignCase?.grievance_id ?? ''}
                    onChange={(e) => {
                      const next = cases.find((c) => c.grievance_id === e.target.value);
                      setAssignCaseId(e.target.value);
                      if (next) {
                        setAssignDeptId(next.department_id ?? '');
                        setAssignOfficerId(next.assignee_id ?? '');
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {cases.map((c) => (
                      <option key={c.grievance_id} value={c.grievance_id}>
                        {c.public_reference} — {c.category_label} ({c.department_id || 'No Dept'} ·{' '}
                        {c.assignee_id || 'Unassigned'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="admin-assign-dept"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Target Department
                  </label>
                  <select
                    id="admin-assign-dept"
                    value={assignDeptId}
                    onChange={(e) => setAssignDeptId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="">Select department...</option>
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_id} — {d.department_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="admin-assign-officer"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Assigned Officer / Supervisor ID
                  </label>
                  <input
                    id="admin-assign-officer"
                    type="text"
                    list="admin-known-assignees"
                    value={assignOfficerId}
                    onChange={(e) => setAssignOfficerId(e.target.value)}
                    placeholder="e.g. officer_water_01"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <datalist id="admin-known-assignees">
                    {knownAssignees.map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label
                    htmlFor="admin-assign-reason"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Administrative Assignment Reason (Required)
                  </label>
                  <textarea
                    id="admin-assign-reason"
                    rows={3}
                    value={assignReason}
                    onChange={(e) => setAssignReason(e.target.value)}
                    placeholder="Record reason for assignment or cross-department transfer..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <button
                  type="button"
                  disabled={assignBusy}
                  onClick={() => setConfirmAssignOpen(true)}
                  className="rounded-xl bg-[#6D28D9] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#5B21B6] disabled:opacity-50"
                >
                  Review & Confirm Assignment
                </button>
              </div>

              {selectedAssignCase && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                  <p className="font-bold text-[#0F172A] dark:text-white">Current Assignment Record</p>
                  <p>
                    <span className="text-slate-500">Reference: </span>
                    <span className="font-mono font-bold">{selectedAssignCase.public_reference}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Department: </span>
                    <span>{selectedAssignCase.department_name || 'Unassigned'}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Assigned Officer: </span>
                    <span className="font-mono font-semibold">
                      {selectedAssignCase.assignee_id || 'Unassigned'}
                    </span>
                  </p>
                  <p>
                    <span className="text-slate-500">Taluka: </span>
                    <span>{selectedAssignCase.broad_location_taluka}</span>
                  </p>
                  <StatusChip status={selectedAssignCase.status} />
                </div>
              )}
            </div>
          )}

          <ConfirmationModal
            isOpen={confirmAssignOpen}
            title="Confirm District Grievance Assignment"
            description={`${selectedAssignCase?.public_reference ?? ''} → ${assignDeptId} (${
              assignOfficerId.trim() || 'department queue'
            })`}
            confirmTone="primary"
            busy={assignBusy}
            onConfirm={() => void handleAssignSubmit()}
            onClose={() => setConfirmAssignOpen(false)}
          >
            <p className="text-xs text-slate-600">{assignReason.trim() || 'Reason required (min 3 chars).'}</p>
          </ConfirmationModal>
        </section>
      ) : (
        /* DISTRICT OVERVIEW VIEW */
        <>
          {/* 8 Live District KPI Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            {[
              { label: 'Total Grievances', value: kpiStats.total, accent: 'border-l-[#0F172A]' },
              { label: 'Pending', value: kpiStats.pending, accent: 'border-l-violet-600' },
              { label: 'Under Investigation', value: kpiStats.investigation, accent: 'border-l-[#6D28D9]' },
              { label: 'In Progress', value: kpiStats.inProgress, accent: 'border-l-sky-600' },
              { label: 'Resolved', value: kpiStats.resolved, accent: 'border-l-indigo-600' },
              { label: 'Overdue', value: kpiStats.overdue, accent: 'border-l-rose-600' },
              { label: 'Approaching SLA', value: kpiStats.approaching, accent: 'border-l-orange-500' },
              { label: 'Critical Escalations', value: kpiStats.criticalEscalations, accent: 'border-l-rose-700' },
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

          {/* A. District Performance Summary + Taluka Pattern */}
          <section className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    District Performance Summary
                  </h2>
                  <p className="text-xs text-slate-500">
                    Pending vs resolved distribution and SLA compliance across live records
                  </p>
                </div>
                <div className="flex gap-3 text-xs">
                  <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-200">
                    SLA Compliance: {kpiStats.slaCompliancePct}%
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-[#0F172A] dark:bg-slate-800 dark:text-white">
                    Resolution Rate: {kpiStats.resolutionPct}%
                  </span>
                </div>
              </div>

              <ChartCard title={t.supervisor.workloadTitle} badge={`${workloadsList.length} depts`}>
                <HorizontalBarChart data={workloadChartData} />
              </ChartCard>
            </div>

            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {t.adminPortal.geoIntelTitle}
                </h2>
                {selectedTaluka && (
                  <button
                    type="button"
                    onClick={() => setSelectedTaluka('')}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-[#0F172A]"
                  >
                    {t.ui.resetFilters} ({selectedTaluka})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {NANDED_TALUKAS.map((taluka) => {
                  const count = cases.filter(
                    (c) => c.broad_location_taluka.toLowerCase() === taluka.toLowerCase()
                  ).length;
                  const active = selectedTaluka === taluka;
                  return (
                    <button
                      key={taluka}
                      type="button"
                      onClick={() => setSelectedTaluka(active ? '' : taluka)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-[#6D28D9] bg-[#6D28D9] text-white'
                          : 'border-slate-200 bg-[#F8F7F4] text-[#0F172A] hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      {taluka} ({count})
                    </button>
                  );
                })}
              </div>

              <ChartCard
                title={selectedTaluka ? `Locality Pattern — ${selectedTaluka}` : 'Top Locality Hotspots'}
                badge={`${talukaHotspotSummary.reduce((a, b) => a + b.value, 0)} cases`}
              >
                <HorizontalBarChart data={talukaHotspotSummary} />
              </ChartCard>
            </div>
          </section>

          {/* B. Critical Attention Required */}
          <section className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                  <AlertTriangle className="h-4 w-4 text-[#6D28D9]" />
                  <span>{t.supervisor.escalationsTitle}</span>
                </h2>
                <Link
                  to="/admin/escalations"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  <span>{t.portals.admin.nav.escalations}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {escalationsList.length === 0 ? (
                <EmptyState title={t.supervisor.escalationsEmpty} />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {escalationsList.slice(0, 4).map((esc) => (
                    <div
                      key={esc.escalation_id}
                      className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs space-y-2 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link
                          to={`/officer/grievance-details/${encodeURIComponent(esc.public_reference)}`}
                          className="font-mono font-bold text-[#6D28D9] hover:underline"
                        >
                          {esc.public_reference}
                        </Link>
                        <RiskBadge band={esc.risk_band} />
                      </div>
                      <p className="font-semibold text-[#0F172A] dark:text-white">{esc.department_name}</p>
                      <p className="text-slate-600 dark:text-slate-300 line-clamp-2">
                        {esc.recommended_action}
                      </p>
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-slate-500">
                          {Math.round(esc.predicted_risk * 100)}% risk · {esc.remaining_hours} hrs remaining
                        </span>
                        {esc.acknowledged ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.supervisor.acknowledgedBadge}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleAcknowledge(esc.escalation_id)}
                            className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1E293B] dark:bg-violet-700"
                          >
                            {t.supervisor.acknowledgeBtn}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-[#111C33]">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <Clock className="h-4 w-4 text-rose-600" />
                <span>High-Risk & Overdue Attention Queue</span>
              </h2>
              {highRiskCases.length === 0 && departmentsNeedingAttention.length === 0 ? (
                <p className="text-xs text-slate-500">{t.common.noData}</p>
              ) : (
                <div className="space-y-3">
                  {highRiskCases.slice(0, 4).map((c) => (
                    <div
                      key={c.grievance_id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <Link
                          to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                          className="font-mono font-bold text-[#6D28D9] hover:underline"
                        >
                          {c.public_reference}
                        </Link>
                        <p className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                          {c.department_name} · {c.category_label}
                        </p>
                      </div>
                      <SlaStateBadge
                        remainingHours={c.sla_prediction?.remaining_hours ?? null}
                        riskBand={c.sla_prediction?.risk_band ?? 'HIGH'}
                      />
                    </div>
                  ))}
                  {departmentsNeedingAttention.length > 0 && (
                    <div className="border-t border-slate-100 pt-2.5 dark:border-slate-800">
                      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Departments Requiring Attention
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {departmentsNeedingAttention.map((d) => (
                          <span
                            key={d.department_id}
                            className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                          >
                            {d.department_name}: {d.overdue} overdue · {d.atRisk} at risk
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* C. Department Performance Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <Building2 className="h-4 w-4 text-[#6D28D9]" />
                <span>Department Performance Matrix</span>
              </h2>
              <Link
                to="/admin/departments"
                className="text-xs font-semibold text-[#6D28D9] hover:underline"
              >
                {t.portals.admin.nav.departments} →
              </Link>
            </div>
            {departmentPerformanceRows.length === 0 ? (
              <EmptyState title={t.common.noData} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                      <th className="py-2.5 pr-3">Department Name</th>
                      <th className="px-3 py-2.5">Total Grievances</th>
                      <th className="px-3 py-2.5">Pending</th>
                      <th className="px-3 py-2.5">Resolved</th>
                      <th className="px-3 py-2.5">Overdue</th>
                      <th className="py-2.5 pl-3">SLA Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {departmentPerformanceRows.map((d) => (
                      <tr key={d.department_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-semibold text-[#0F172A] dark:text-white">
                          {d.department_name}{' '}
                          <span className="font-mono text-[10px] text-slate-500">({d.department_id})</span>
                        </td>
                        <td className="px-3 py-2.5 font-semibold">{d.total}</td>
                        <td className="px-3 py-2.5">{d.pending}</td>
                        <td className="px-3 py-2.5 text-indigo-700 dark:text-indigo-300">{d.resolved}</td>
                        <td className="px-3 py-2.5 font-semibold text-rose-700 dark:text-rose-300">
                          {d.overdue}
                        </td>
                        <td className="py-2.5 pl-3 font-semibold text-[#6D28D9] dark:text-amber-300">
                          {d.atRisk}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* D. Advisory District AI Intelligence + Recent District Activity & Readiness */}
          <div className="grid gap-5 lg:grid-cols-12">
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-6 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                    <Sparkles className="h-4 w-4 text-[#6D28D9]" />
                    <span>{t.adminPortal.briefingTitle}</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">{t.adminPortal.briefingSubtitle}</p>
                </div>
                <AiRecommendationTag />
              </div>

              {districtBriefingPoints.length === 0 ? (
                <p className="text-xs text-slate-500">{t.common.noData}</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {districtBriefingPoints.map((point) => (
                    <li
                      key={point}
                      className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-3 text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {point}
                    </li>
                  ))}
                </ul>
              )}

              <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                <h3 className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                  <GitMerge className="h-3.5 w-3.5 text-[#6D28D9]" />
                  <span>{t.supervisor.incidentsTitle}</span>
                </h3>
                {incidentsList.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="space-y-2">
                    {incidentsList.slice(0, 3).map((inc) => (
                      <div
                        key={inc.root_incident_id}
                        className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A] dark:text-white">{inc.title}</span>
                          <span className="font-mono text-[10px] text-[#6D28D9]">
                            {inc.linked_references.length} linked
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                          <span>{inc.locality}</span>
                          {inc.linked_references.map((ref) => (
                            <Link
                              key={ref}
                              to={`/officer/grievance-details/${encodeURIComponent(ref)}`}
                              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6D28D9] hover:underline"
                            >
                              {ref}
                            </Link>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-6 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                  <ShieldCheck className="h-4 w-4 text-[#6D28D9]" />
                  <span>Recent District Activity</span>
                </h2>
                <Link
                  to="/admin/audit-logs"
                  className="text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  {t.portals.admin.nav.auditLogs} →
                </Link>
              </div>

              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">{t.common.noData}</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {auditLogs.slice(0, 6).map((ev) => (
                    <div
                      key={ev.event_id}
                      className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                          {ev.action}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {new Date(ev.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{ev.reasoning_summary}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Compact System Readiness Strip */}
              <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                    <Database className="h-3.5 w-3.5 text-[#6D28D9]" />
                    <span>{t.adminPortal.readinessTitle}</span>
                  </span>
                  <button
                    type="button"
                    disabled={checkingStrict}
                    onClick={() => void handleStrictReadiness()}
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:text-white"
                  >
                    {checkingStrict ? t.common.loading : t.adminPortal.strictReadinessBtn}
                  </button>
                </div>
                {readiness && (
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F7F4] px-2.5 py-1.5 dark:bg-slate-900">
                      <span>PostgreSQL</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeTone(readiness.checks.database.status)}`}>
                        {readiness.checks.database.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F7F4] px-2.5 py-1.5 dark:bg-slate-900">
                      <span>RAG ({readiness.checks.rag_vector_store.indexed_vectors ?? 0})</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeTone(readiness.checks.rag_vector_store.status)}`}>
                        {readiness.checks.rag_vector_store.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F7F4] px-2.5 py-1.5 dark:bg-slate-900">
                      <span>SLA Model</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeTone(readiness.checks.sla_model.status)}`}>
                        {readiness.checks.sla_model.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F7F4] px-2.5 py-1.5 dark:bg-slate-900">
                      <span>SLA Sweep ({readiness.checks.sla_scheduler.runs})</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeTone(readiness.checks.sla_scheduler.enabled ? 'ready' : 'degraded')}`}>
                        {readiness.checks.sla_scheduler.enabled ? 'enabled' : 'disabled'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {notifications.length > 0 && (
                <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                  <p className="mb-1.5 text-xs font-bold text-[#0F172A] dark:text-white">
                    {t.supervisor.notificationsFeedTitle}
                  </p>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {notifications.slice(0, 3).map((n) => (
                      <div
                        key={n.notification_id}
                        className="rounded-lg bg-[#F8F7F4] p-2 text-[11px] space-y-1 dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold">
                            {n.public_reference || n.grievance_id}
                          </span>
                          {n.event_type && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A] dark:bg-slate-800 dark:text-violet-200">
                              {n.event_type}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{n.payload_redacted}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <SilentCitizensPanel
            language={language}
            departments={departments}
            canTriggerSweep={isDistrictAdmin}
            authRole="SUPERVISOR"
          />

          <PromiseMonitoringPanel
            scope="district"
            authRole="SUPERVISOR"
            canRunSweep={isDistrictAdmin}
            canCancel={isDistrictAdmin}
          />
        </>
      )}
    </div>
  );
}
