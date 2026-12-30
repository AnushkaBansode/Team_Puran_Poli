import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getEffectiveStaffRole,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { GrievanceCase } from '../../types/grievance';
import {
  RiskBadge,
  SensitiveLockBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import { SilentCitizensPanel } from '../../components/silent-citizens/SilentCitizensPanel';
import {
  Breadcrumbs,
  DataTable,
  DateRangeFilter,
  ErrorState,
  FilterDropdown,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

type OfficerQueueView = 'all' | 'pending' | 'in_progress' | 'resolved' | 'escalations';

export function OfficerAssignedPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = (searchParams.get('view') ?? 'all') as OfficerQueueView;
  const activeView: OfficerQueueView = ['pending', 'in_progress', 'resolved', 'escalations'].includes(rawView)
    ? rawView
    : 'all';

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [urgencyFilter, setUrgencyFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR']);
      const rows = await grievanceService.listGrievances({ limit: 100 }, role);
      setCases(rows);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setError(err.status === 403 ? `${err.detail} — ${t.errors.departmentScopeNotice}` : err.detail);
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (
        activeView === 'pending' &&
        !['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'WAITING_FOR_CITIZEN'].includes(c.status)
      ) {
        return false;
      }
      if (activeView === 'in_progress' && c.status !== 'IN_PROGRESS') return false;
      if (activeView === 'resolved' && !['RESOLVED', 'CLOSED'].includes(c.status)) return false;
      if (activeView === 'escalations') {
        const hrs = c.sla_prediction.remaining_hours;
        const isEscalatedOrRisk =
          c.sla_prediction.escalation_triggered ||
          ['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band) ||
          (hrs !== null && hrs < 0);
        if (!isEscalatedOrRisk) return false;
      }
      if (statusFilter && c.status !== statusFilter) return false;
      if (urgencyFilter && c.urgency !== urgencyFilter) return false;
      if (fromDate && c.created_at.slice(0, 10) < fromDate) return false;
      if (toDate && c.created_at.slice(0, 10) > toDate) return false;
      if (!q) return true;
      return (
        c.public_reference.toLowerCase().includes(q) ||
        c.category_label.toLowerCase().includes(q) ||
        c.department_name.toLowerCase().includes(q) ||
        c.broad_location_locality.toLowerCase().includes(q) ||
        c.broad_location_taluka.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [activeView, cases, fromDate, search, statusFilter, toDate, urgencyFilter]);

  const statusOptions = Array.from(new Set(cases.map((c) => c.status))).map((s) => ({
    value: s,
    label: s,
  }));

  const setViewParam = (view: OfficerQueueView) => {
    if (view === 'all') {
      searchParams.delete('view');
    } else {
      searchParams.set('view', view);
    }
    setSearchParams(searchParams, { replace: true });
  };

  const columns: DataTableColumn<GrievanceCase>[] = [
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
      key: 'summary',
      header: 'Category',
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div className="max-w-xs">
          <p className="font-semibold text-[#0F172A] dark:text-white line-clamp-1">
            {r.category_label}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
            {r.broad_location_taluka || 'Nanded'} · {r.broad_location_locality || '—'}
          </p>
        </div>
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
        <span
          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
            r.urgency === 'high'
              ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700/50 dark:bg-rose-950/50 dark:text-rose-200'
              : r.urgency === 'medium'
                ? 'border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-700/50 dark:bg-violet-950/50 dark:text-violet-200'
                : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
          }`}
        >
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
      key: 'remaining',
      header: 'Remaining Time',
      sortValue: (r) => r.sla_prediction.remaining_hours ?? 99999,
      render: (r) => {
        const hrs = r.sla_prediction.remaining_hours;
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {hrs === null ? (
              <span className="text-xs text-slate-500">—</span>
            ) : hrs < 0 ? (
              <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                {Math.abs(hrs).toFixed(1)}h overdue
              </span>
            ) : (
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {hrs.toFixed(1)}h left
              </span>
            )}
            <RiskBadge band={r.sla_prediction.risk_band} />
            {hrs !== null && hrs < 0 && (
              <SlaStateBadge remainingHours={hrs} riskBand={r.sla_prediction.risk_band} />
            )}
          </div>
        );
      },
    },
    {
      key: 'updated',
      header: 'Last Updated',
      sortValue: (r) => r.status_history[r.status_history.length - 1]?.timestamp ?? r.created_at,
      render: (r) => {
        const last = r.status_history[r.status_history.length - 1]?.timestamp ?? r.created_at;
        return (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {new Date(last).toLocaleDateString()}
          </span>
        );
      },
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <Link
          to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <span>Inspect</span>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  const viewTabs: Array<{ id: OfficerQueueView; label: string }> = [
    { id: 'all', label: t.officer.filterAll },
    { id: 'pending', label: t.portals.officer.nav.pending },
    { id: 'in_progress', label: t.portals.officer.nav.inProgress },
    { id: 'resolved', label: t.portals.officer.nav.resolved },
    { id: 'escalations', label: t.portals.officer.nav.escalations },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.officer.name, to: '/officer/dashboard' },
          { label: t.portals.officer.nav.assigned },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
              {t.officerPortal.assignedTitle}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {t.officer.pageSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {viewTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewParam(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeView === tab.id
                    ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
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
            value={urgencyFilter}
            options={[
              { value: 'low', label: t.urgency.low },
              { value: 'medium', label: t.urgency.medium },
              { value: 'high', label: t.urgency.high },
            ]}
            onChange={setUrgencyFilter}
            allLabel={t.ui.allUrgencies}
          />
          <DateRangeFilter
            fromDate={fromDate}
            toDate={toDate}
            onFromChange={setFromDate}
            onToChange={setToDate}
          />
          {(search || statusFilter || urgencyFilter || fromDate || toDate || activeView !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('');
                setUrgencyFilter('');
                setFromDate('');
                setToDate('');
                setViewParam('all');
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {t.ui.resetFilters}
            </button>
          )}
        </div>
      </header>

      {error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'OFFICER' } })
            )
          }
        />
      ) : (
        <DataTable
          data={filtered}
          columns={columns}
          rowKey={(r) => r.grievance_id}
          loading={loading}
          onRowClick={(r) =>
            navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
          }
        />
      )}

      {!isAuthError ? (
        <SilentCitizensPanel
          language={language}
          canTriggerSweep={false}
          authRole="OFFICER"
        />
      ) : null}
    </div>
  );
}
