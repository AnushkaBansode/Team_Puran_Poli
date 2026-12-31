import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getExplicitStaffSession,
  isDevStaffPreviewActive,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import {
  createDepartmentTaskApiProvider,
  listAuthoritativeDepartments,
  listAuthoritativeStaffOwners,
} from '../../services/departmentTaskService';
import { ConnectedHandoffEscalationsPanel } from '../../components/department-tasks/ConnectedHandoffEscalationsPanel';
import type { DepartmentOption, StaffOwnerOption } from '../../types/departmentTask';
import type {
  DepartmentWorkloadStat,
  EscalationAlertItem,
  EscalationOverview,
  GrievanceCase,
  GrievanceDispute,
  SlaSweepSummary,
} from '../../types/grievance';
import { RiskBadge, SlaStateBadge } from '../../components/common/StatusBadges';
import {
  EscalationHistorySection,
  EscalationOverviewStrip,
  PendingDisputesReviewPanel,
} from '../../components/escalation/Extension07Widgets';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  FilterDropdown,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

export function AdminEscalationsPage() {
  const { t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('view') === 'alerts' ? 'alerts' : 'sla';

  const isPreview = isDevStaffPreviewActive();
  const staffSession = getExplicitStaffSession();
  const isDistrictAdmin =
    isPreview ||
    (staffSession !== null && staffSession.role === 'SUPERVISOR' && !staffSession.departmentId);

  const [escalations, setEscalations] = useState<EscalationAlertItem[]>([]);
  const [workloads, setWorkloads] = useState<DepartmentWorkloadStat[]>([]);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [search, setSearch] = useState('');
  const [ackFilter, setAckFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [sweeping, setSweeping] = useState(false);
  const [sweepSummary, setSweepSummary] = useState<SlaSweepSummary | null>(null);
  const [sweepError, setSweepError] = useState<string | null>(null);
  const [overview, setOverview] = useState<EscalationOverview | null>(null);
  const [pendingDisputes, setPendingDisputes] = useState<GrievanceDispute[]>([]);
  const [ext03Departments, setExt03Departments] = useState<DepartmentOption[]>([]);
  const [ext03Owners, setExt03Owners] = useState<StaffOwnerOption[]>([]);
  const ext03Provider = useMemo(() => createDepartmentTaskApiProvider('SUPERVISOR'), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const [dash, liveCases, escOverview, disputesList, authDepts, authOwners] = await Promise.all([
        grievanceService.getSupervisorDashboard(),
        grievanceService.listGrievances({ limit: 100 }, 'SUPERVISOR').catch(() => [] as GrievanceCase[]),
        grievanceService.getAdminEscalationOverview().catch(() => null),
        grievanceService.listDisputes({ status: 'PENDING', limit: 50 }, 'SUPERVISOR').catch(() => [] as GrievanceDispute[]),
        listAuthoritativeDepartments().catch(() => [] as DepartmentOption[]),
        listAuthoritativeStaffOwners(getExplicitStaffSession()).catch(() => [] as StaffOwnerOption[]),
      ]);
      setEscalations(Array.isArray(dash?.escalations) ? dash.escalations : []);
      setWorkloads(Array.isArray(dash?.workloads) ? dash.workloads : []);
      setCases(liveCases);
      setOverview(escOverview);
      setPendingDisputes(disputesList);
      setExt03Departments(authDepts);
      setExt03Owners(authOwners);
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

  const handleAck = async (escalationId: string) => {
    await grievanceService.acknowledgeEscalation(escalationId);
    setEscalations((prev) =>
      prev.map((e) => (e.escalation_id === escalationId ? { ...e, acknowledged: true } : e))
    );
  };

  const handleSweep = async () => {
    setSweeping(true);
    setSweepError(null);
    try {
      const res = await grievanceService.triggerSlaSweep();
      setSweepSummary(res);
      await load();
    } catch (err) {
      setSweepError(err instanceof Error ? err.message : 'Unable to trigger SLA sweep.');
    } finally {
      setSweeping(false);
    }
  };

  const caseByRef = useMemo(() => {
    const m = new Map<string, GrievanceCase>();
    cases.forEach((c) => {
      m.set(c.public_reference, c);
      m.set(c.grievance_id, c);
    });
    return m;
  }, [cases]);

  const slaSummary = useMemo(() => {
    const active = cases.filter((c) => c.status !== 'RESOLVED' && c.status !== 'CLOSED');
    const overdue = active.filter(
      (c) =>
        c.sla_prediction?.is_overdue ||
        c.sla_prediction?.sla_state === 'OVERDUE' ||
        (typeof c.sla_prediction?.remaining_hours === 'number' && c.sla_prediction.remaining_hours <= 0)
    ).length;
    const approaching = active.filter(
      (c) =>
        !c.sla_prediction?.is_overdue &&
        (c.sla_prediction?.sla_state === 'APPROACHING' ||
          (typeof c.sla_prediction?.remaining_hours === 'number' &&
            c.sla_prediction.remaining_hours > 0 &&
            c.sla_prediction.remaining_hours <= 24))
    ).length;
    const high = active.filter((c) => c.sla_prediction?.risk_band === 'HIGH').length;
    const critical = active.filter((c) => c.sla_prediction?.risk_band === 'CRITICAL').length;
    const unacked = escalations.filter((e) => !e.acknowledged).length;
    return { overdue, approaching, high, critical, unacked };
  }, [cases, escalations]);

  const filteredEscalations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return escalations.filter((e) => {
      if (ackFilter === 'OPEN' && e.acknowledged) return false;
      if (ackFilter === 'ACKED' && !e.acknowledged) return false;
      if (riskFilter && e.risk_band !== riskFilter) return false;
      if (!q) return true;
      const officer = caseByRef.get(e.public_reference)?.assignee_id ?? '';
      return (
        e.public_reference.toLowerCase().includes(q) ||
        e.department_name.toLowerCase().includes(q) ||
        e.recommended_action.toLowerCase().includes(q) ||
        officer.toLowerCase().includes(q)
      );
    });
  }, [ackFilter, caseByRef, escalations, riskFilter, search]);

  const monitoredSlaCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases
      .filter((c) => {
        if (c.status === 'RESOLVED' || c.status === 'CLOSED') return false;
        if (riskFilter && c.sla_prediction?.risk_band !== riskFilter) return false;
        const isAtRisk =
          c.sla_prediction?.is_overdue ||
          ['HIGH', 'CRITICAL'].includes(c.sla_prediction?.risk_band ?? 'LOW') ||
          (typeof c.sla_prediction?.remaining_hours === 'number' && c.sla_prediction.remaining_hours <= 24);
        if (!isAtRisk && activeTab === 'sla') return false;
        if (!q) return true;
        return (
          c.public_reference.toLowerCase().includes(q) ||
          (c.department_name ?? '').toLowerCase().includes(q) ||
          (c.assignee_id ?? '').toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          (a.sla_prediction?.remaining_hours ?? 999) - (b.sla_prediction?.remaining_hours ?? 999)
      );
  }, [activeTab, cases, riskFilter, search]);

  const escalationColumns: DataTableColumn<EscalationAlertItem>[] = [
    {
      key: 'ref',
      header: 'Reference',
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
      header: 'Department & Action',
      sortValue: (r) => r.department_name,
      render: (r) => (
        <div className="max-w-xs">
          <p className="font-semibold text-[#0F172A] dark:text-white">{r.department_name}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">{r.recommended_action}</p>
        </div>
      ),
    },
    {
      key: 'officer',
      header: 'Responsible Officer',
      sortValue: (r) => caseByRef.get(r.public_reference)?.assignee_id ?? 'ZZZ',
      render: (r) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
          {caseByRef.get(r.public_reference)?.assignee_id || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'due',
      header: 'Deadline',
      sortValue: (r) => r.due_at || '9999',
      render: (r) => (
        <span className="text-[11px] text-slate-600 dark:text-slate-300">
          {r.due_at ? new Date(r.due_at).toLocaleString() : '—'}
        </span>
      ),
    },
    {
      key: 'remaining',
      header: 'Remaining',
      sortValue: (r) => r.remaining_hours,
      render: (r) => <span className="text-xs font-semibold">{r.remaining_hours}h</span>,
    },
    {
      key: 'risk',
      header: 'Predicted Risk',
      sortValue: (r) => r.predicted_risk,
      render: (r) => (
        <div className="space-y-1">
          <RiskBadge band={r.risk_band} />
          <p className="text-[11px] text-slate-500">{Math.round(r.predicted_risk * 100)}%</p>
        </div>
      ),
    },
    {
      key: 'ack',
      header: 'Escalation Status',
      sortValue: (r) => (r.acknowledged ? 1 : 0),
      render: (r) =>
        r.acknowledged ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t.adminPortal.ackStatusAcked}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void handleAck(r.escalation_id)}
            className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1E293B] dark:bg-violet-700"
          >
            {t.supervisor.acknowledgeBtn}
          </button>
        ),
    },
  ];

  const slaCaseColumns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: 'Reference',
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
      header: 'Department',
      sortValue: (r) => r.department_name,
      render: (r) => <span className="text-xs font-medium">{r.department_name}</span>,
    },
    {
      key: 'officer',
      header: 'Responsible Officer',
      sortValue: (r) => r.assignee_id || 'ZZZ',
      render: (r) => <span className="font-mono text-xs">{r.assignee_id || 'Unassigned'}</span>,
    },
    {
      key: 'due',
      header: 'Deadline',
      sortValue: (r) => r.due_at || r.sla_prediction?.due_at || '9999',
      render: (r) => {
        const d = r.due_at || r.sla_prediction?.due_at;
        return <span className="text-[11px]">{d ? new Date(d).toLocaleString() : '—'}</span>;
      },
    },
    {
      key: 'state',
      header: 'SLA Remaining',
      sortValue: (r) => r.sla_prediction?.remaining_hours ?? 999,
      render: (r) => (
        <SlaStateBadge
          remainingHours={r.sla_prediction?.remaining_hours ?? null}
          riskBand={r.sla_prediction?.risk_band ?? 'LOW'}
        />
      ),
    },
    {
      key: 'risk',
      header: 'Predicted Risk',
      sortValue: (r) => r.sla_prediction?.predicted_risk ?? 0,
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <RiskBadge band={r.sla_prediction?.risk_band ?? 'LOW'} />
          <span className="text-[11px] text-slate-600">
            {Math.round((r.sla_prediction?.predicted_risk ?? 0) * 100)}%
          </span>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.admin.name, to: '/admin/dashboard' },
          {
            label:
              activeTab === 'alerts'
                ? t.portals.admin.nav.escalations
                : t.portals.admin.nav.sla,
          },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
              {t.adminPortal.escalationsTitle}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {t.supervisor.pageSubtitle}
            </p>
          </div>
          {isDistrictAdmin && (
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void handleSweep()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin' : ''}`} />
              {sweeping ? t.supervisor.runningSlaSweep : t.supervisor.runSlaSweepBtn}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'sla'
                ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {t.portals.admin.nav.sla} ({monitoredSlaCases.length})
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ view: 'alerts' })}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'alerts'
                ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {t.portals.admin.nav.escalations} ({escalations.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <SearchInput value={search} onChange={setSearch} className="min-w-[220px] flex-1" />
          <FilterDropdown
            label="Ack Status"
            value={ackFilter}
            options={[
              { value: 'OPEN', label: t.adminPortal.ackStatusOpen },
              { value: 'ACKED', label: t.adminPortal.ackStatusAcked },
            ]}
            onChange={setAckFilter}
            allLabel={t.ui.allStatuses}
          />
          <FilterDropdown
            label="Risk Band"
            value={riskFilter}
            options={[
              { value: 'CRITICAL', label: t.riskBands.CRITICAL },
              { value: 'HIGH', label: t.riskBands.HIGH },
              { value: 'MEDIUM', label: t.riskBands.MEDIUM },
              { value: 'LOW', label: t.riskBands.LOW },
            ]}
            onChange={setRiskFilter}
            allLabel="All Risk Bands"
          />
        </div>
      </header>

      {/* Command KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-violet-500 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <Clock className="h-3.5 w-3.5" /> Approaching
          </p>
          <p className="mt-1 text-xl font-bold text-[#0F172A] dark:text-white">{slaSummary.approaching}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-orange-500 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500">High Risk</p>
          <p className="mt-1 text-xl font-bold text-orange-700">{slaSummary.high}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-rose-600 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <ShieldAlert className="h-3.5 w-3.5" /> Critical Risk
          </p>
          <p className="mt-1 text-xl font-bold text-rose-700">{slaSummary.critical}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-rose-700 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500">Overdue</p>
          <p className="mt-1 text-xl font-bold text-rose-800">{slaSummary.overdue}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <AlertTriangle className="h-3.5 w-3.5" /> Unacknowledged
          </p>
          <p className="mt-1 text-xl font-bold text-[#6554D0]">{slaSummary.unacked}</p>
        </div>
      </div>

      {overview && (
        <EscalationOverviewStrip
          overview={overview}
          title="Post-Deadline Escalation Hierarchy & Reopened Cases"
        />
      )}

      {isDistrictAdmin && (
        <PendingDisputesReviewPanel
          disputes={pendingDisputes}
          canApproveException
          onApprove={async (dispute, rationale, allowException) => {
            await grievanceService.approveGrievanceDispute(
              dispute.public_reference || dispute.grievance_id,
              dispute.dispute_id,
              { reason: rationale, allow_policy_exception: allowException },
              'SUPERVISOR'
            );
            await load();
          }}
          onReject={async (dispute, rationale) => {
            await grievanceService.rejectGrievanceDispute(
              dispute.public_reference || dispute.grievance_id,
              dispute.dispute_id,
              { reason: rationale },
              'SUPERVISOR'
            );
            await load();
          }}
        />
      )}

      {sweepSummary && (
        <div
          role="status"
          className="rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-3 text-xs text-indigo-900"
        >
          Scanned {sweepSummary.scanned_count} · Warnings {sweepSummary.warning_count} · Created{' '}
          {sweepSummary.new_escalations_created} · Overdue {sweepSummary.overdue_count}
        </div>
      )}
      {sweepError && <ErrorState message={sweepError} />}

      {error ? (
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
      ) : (
        <>
          {activeTab === 'sla' && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <h2 className="mb-3 text-sm font-bold text-[#0F172A] dark:text-white">
                At-Risk, Approaching & Overdue SLA Queue
              </h2>
              <DataTable
                data={monitoredSlaCases}
                columns={slaCaseColumns}
                rowKey={(r) => r.grievance_id}
                loading={loading}
                pageSize={10}
              />
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="mb-3 text-sm font-bold text-[#0F172A] dark:text-white">
              Active Pre-Deadline Escalations
            </h2>
            <DataTable
              data={filteredEscalations}
              columns={escalationColumns}
              rowKey={(r) => r.escalation_id}
              loading={loading}
              emptyTitle={t.supervisor.escalationsEmpty}
            />
          </section>

          {overview?.recent_escalation_events && overview.recent_escalation_events.length > 0 && (
            <EscalationHistorySection
              events={overview.recent_escalation_events}
              title="Recent 3-Level Escalation Progression Events"
            />
          )}

          {isDistrictAdmin && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <ConnectedHandoffEscalationsPanel
                provider={ext03Provider}
                canResolve={isDistrictAdmin && !isPreview}
                departments={ext03Departments}
                staffOwners={ext03Owners}
                grievanceReferences={Object.fromEntries(
                  cases.map((c) => [c.grievance_id, c.public_reference])
                )}
                onResolved={() => void load()}
              />
            </section>
          )}

          {workloads.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <h2 className="mb-3 text-sm font-bold text-[#0F172A] dark:text-white">
                Department-Level SLA Standing
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                      <th className="py-2 pr-3">Department</th>
                      <th className="px-3 py-2">Open</th>
                      <th className="px-3 py-2">At Risk</th>
                      <th className="px-3 py-2">Overdue</th>
                      <th className="py-2 pl-3">Human Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {workloads.map((w) => (
                      <tr key={w.department_id}>
                        <td className="py-2 pr-3 font-semibold">{w.department_name}</td>
                        <td className="px-3 py-2">{w.open_cases}</td>
                        <td className="px-3 py-2 font-semibold text-[#6D28D9]">{w.at_risk_cases}</td>
                        <td className="px-3 py-2 font-semibold text-rose-700">{w.overdue_cases}</td>
                        <td className="py-2 pl-3">{w.human_review_cases}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
