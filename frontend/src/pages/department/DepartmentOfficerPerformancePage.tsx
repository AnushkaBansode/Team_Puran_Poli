import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getEffectiveStaffRole,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { GrievanceCase } from '../../types/grievance';
import { RiskBadge, StatusChip } from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  SearchInput,
  UnavailableBanner,
  type DataTableColumn,
} from '../../components/ui';

interface AssigneeWorkloadRow {
  assignee_id: string;
  total: number;
  pending: number;
  inProgress: number;
  resolved: number;
  overdue: number;
  sharePct: number;
}

export function DepartmentOfficerPerformancePage() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedOfficer, setSelectedOfficer] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
      const rows = await grievanceService.listGrievances({ limit: 100 }, role);
      setCases(rows);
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

  const rows: AssigneeWorkloadRow[] = useMemo(() => {
    const grouped = new Map<string, Omit<AssigneeWorkloadRow, 'sharePct'>>();
    for (const c of cases) {
      const key = c.assignee_id || 'Unassigned';
      const current = grouped.get(key) ?? {
        assignee_id: key,
        total: 0,
        pending: 0,
        inProgress: 0,
        resolved: 0,
        overdue: 0,
      };
      current.total += 1;
      if (['RESOLVED', 'CLOSED'].includes(c.status)) {
        current.resolved += 1;
      } else {
        if (c.status === 'IN_PROGRESS') {
          current.inProgress += 1;
        } else {
          current.pending += 1;
        }
        const hrs = c.sla_prediction.remaining_hours;
        if ((hrs !== null && hrs < 0) || ['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band)) {
          current.overdue += 1;
        }
      }
      grouped.set(key, current);
    }
    const totalAll = Math.max(1, cases.length);
    const q = search.trim().toLowerCase();
    return Array.from(grouped.values())
      .filter((r) => !q || r.assignee_id.toLowerCase().includes(q))
      .map((r) => ({ ...r, sharePct: Math.round((r.total / totalAll) * 100) }))
      .sort((a, b) => b.total - a.total);
  }, [cases, search]);

  const officerCases = useMemo(() => {
    if (!selectedOfficer) return [];
    return cases.filter((c) => (c.assignee_id || 'Unassigned') === selectedOfficer);
  }, [cases, selectedOfficer]);

  const columns: DataTableColumn<AssigneeWorkloadRow>[] = [
    {
      key: 'assignee',
      header: t.departmentPortal.assigneeCol,
      sortValue: (r) => r.assignee_id,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
          {r.assignee_id}
        </span>
      ),
    },
    {
      key: 'total',
      header: 'Assigned Count',
      sortValue: (r) => r.total,
      render: (r) => <span className="font-semibold text-[#0F172A] dark:text-white">{r.total}</span>,
    },
    {
      key: 'pending',
      header: 'Pending Workload',
      sortValue: (r) => r.pending,
      render: (r) => <span className="font-semibold text-violet-700 dark:text-violet-300">{r.pending}</span>,
    },
    {
      key: 'inProgress',
      header: 'In Progress',
      sortValue: (r) => r.inProgress,
      render: (r) => <span className="font-semibold text-sky-700 dark:text-sky-300">{r.inProgress}</span>,
    },
    {
      key: 'resolved',
      header: t.departmentPortal.resolvedCasesCol,
      sortValue: (r) => r.resolved,
      render: (r) => <span className="font-semibold text-[#6554D0] dark:text-violet-300">{r.resolved}</span>,
    },
    {
      key: 'overdue',
      header: 'Overdue / High Risk',
      sortValue: (r) => r.overdue,
      render: (r) => (
        <span className={`font-semibold ${r.overdue > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600'}`}>
          {r.overdue}
        </span>
      ),
    },
    {
      key: 'distribution',
      header: 'Workload Share',
      sortValue: (r) => r.sharePct,
      render: (r) => (
        <div className="flex items-center gap-2">
          <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div className="h-full rounded-full bg-[#6554D0]" style={{ width: `${r.sharePct}%` }} />
          </div>
          <span className="text-xs text-slate-600 dark:text-slate-300">{r.sharePct}%</span>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Records',
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedOfficer(selectedOfficer === r.assignee_id ? null : r.assignee_id);
          }}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#6554D0] hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-900 dark:text-violet-300"
        >
          {selectedOfficer === r.assignee_id ? 'Hide Cases' : 'View Cases'}
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.department.name, to: '/department/dashboard' },
          { label: t.portals.department.nav.performance },
        ]}
      />

      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div>
          <h1 className="inline-flex items-center gap-2 text-xl font-bold text-[#0F172A] dark:text-white">
            <Users className="h-5 w-5 text-[#6554D0]" aria-hidden="true" />
            <span>{t.departmentPortal.performanceTitle}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {t.departmentPortal.performanceSubtitle}
          </p>
        </div>
        <SearchInput value={search} onChange={setSearch} className="min-w-[220px]" />
      </header>

      <UnavailableBanner
        title={t.departmentPortal.performanceTitle}
        detail={t.departmentPortal.rosterNotice}
      />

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
          <DataTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.assignee_id}
            loading={loading}
            onRowClick={(r) =>
              setSelectedOfficer(selectedOfficer === r.assignee_id ? null : r.assignee_id)
            }
          />

          {selectedOfficer && (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Assigned Records — <span className="font-mono text-[#6554D0]">{selectedOfficer}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setSelectedOfficer(null)}
                  className="text-xs font-semibold text-slate-500 hover:underline"
                >
                  Clear Selection
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {officerCases.map((c) => (
                  <div
                    key={c.grievance_id}
                    onClick={() =>
                      navigate(`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`)
                    }
                    className="flex cursor-pointer flex-wrap items-center justify-between gap-2 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-2.5">
                      <Link
                        to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                      >
                        {c.public_reference}
                      </Link>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {c.category_label}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusChip status={c.status} />
                      <RiskBadge band={c.sla_prediction.risk_band} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
