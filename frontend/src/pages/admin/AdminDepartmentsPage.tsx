import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, FolderKanban, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type {
  CategoryMasterRecord,
  DepartmentRecord,
  DepartmentWorkloadStat,
  GrievanceCase,
} from '../../types/grievance';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  SearchInput,
  UnavailableBanner,
  type DataTableColumn,
} from '../../components/ui';

interface DepartmentMatrixRow {
  department_id: string;
  department_name: string;
  service_scope: string;
  jurisdiction_type: string;
  category_count: number;
  total_cases: number;
  pending_cases: number;
  resolved_cases: number;
  overdue_cases: number;
  at_risk_cases: number;
  human_review_cases: number;
}

export function AdminDepartmentsPage() {
  const { t } = useLanguage();
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [categories, setCategories] = useState<CategoryMasterRecord[]>([]);
  const [workloads, setWorkloads] = useState<DepartmentWorkloadStat[]>([]);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const [deptRows, catRows, dash, liveCases] = await Promise.all([
        grievanceService.listDepartments(),
        grievanceService.listCategories(),
        grievanceService.getSupervisorDashboard(),
        grievanceService.listGrievances({ limit: 100 }, 'SUPERVISOR').catch(() => [] as GrievanceCase[]),
      ]);
      setDepartments(deptRows);
      setCategories(catRows);
      setWorkloads(Array.isArray(dash?.workloads) ? dash.workloads : []);
      setCases(liveCases);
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

  const matrix: DepartmentMatrixRow[] = useMemo(() => {
    const workloadMap = new Map(workloads.map((w) => [w.department_id, w]));
    const catCountMap = new Map<string, number>();
    for (const c of categories) {
      catCountMap.set(
        c.responsible_department_id,
        (catCountMap.get(c.responsible_department_id) ?? 0) + 1
      );
    }
    const q = search.trim().toLowerCase();
    return departments
      .map((d) => {
        const w = workloadMap.get(d.department_id);
        const deptCases = cases.filter((c) => c.department_id === d.department_id);
        const resolved = deptCases.filter(
          (c) => c.status === 'RESOLVED' || c.status === 'CLOSED'
        ).length;
        const pending =
          deptCases.length > 0 ? deptCases.length - resolved : w?.open_cases ?? 0;
        const overdue =
          deptCases.length > 0
            ? deptCases.filter(
                (c) =>
                  c.status !== 'RESOLVED' &&
                  c.status !== 'CLOSED' &&
                  (c.sla_prediction?.is_overdue ||
                    (typeof c.sla_prediction?.remaining_hours === 'number' &&
                      c.sla_prediction.remaining_hours <= 0))
              ).length
            : w?.overdue_cases ?? 0;

        return {
          department_id: d.department_id,
          department_name: d.department_name,
          service_scope: d.service_scope,
          jurisdiction_type: d.jurisdiction_type,
          category_count: catCountMap.get(d.department_id) ?? 0,
          total_cases: deptCases.length > 0 ? deptCases.length : w?.open_cases ?? 0,
          pending_cases: pending,
          resolved_cases: resolved,
          overdue_cases: overdue,
          at_risk_cases: w?.at_risk_cases ?? 0,
          human_review_cases: w?.human_review_cases ?? 0,
        };
      })
      .filter(
        (r) =>
          !q ||
          r.department_id.toLowerCase().includes(q) ||
          r.department_name.toLowerCase().includes(q) ||
          r.service_scope.toLowerCase().includes(q) ||
          r.jurisdiction_type.toLowerCase().includes(q)
      );
  }, [cases, categories, departments, search, workloads]);

  const columns: DataTableColumn<DepartmentMatrixRow>[] = [
    {
      key: 'id',
      header: 'Dept ID',
      sortValue: (r) => r.department_id,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#6554D0] dark:text-violet-300">
          {r.department_id}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Department & Service Scope',
      sortValue: (r) => r.department_name,
      render: (r) => (
        <div className="max-w-xs">
          <p className="font-semibold text-[#0F172A] dark:text-white">{r.department_name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
            {r.service_scope}
          </p>
        </div>
      ),
    },
    {
      key: 'jurisdiction',
      header: 'Jurisdiction',
      sortValue: (r) => r.jurisdiction_type,
      render: (r) => <span className="text-xs">{r.jurisdiction_type}</span>,
    },
    {
      key: 'cats',
      header: 'Rules',
      sortValue: (r) => r.category_count,
      render: (r) => <span className="font-semibold">{r.category_count}</span>,
    },
    {
      key: 'total',
      header: 'Total',
      sortValue: (r) => r.total_cases,
      render: (r) => <span className="font-semibold">{r.total_cases}</span>,
    },
    {
      key: 'pending',
      header: 'Pending',
      sortValue: (r) => r.pending_cases,
      render: (r) => <span className="font-semibold text-[#6D28D9]">{r.pending_cases}</span>,
    },
    {
      key: 'resolved',
      header: 'Resolved',
      sortValue: (r) => r.resolved_cases,
      render: (r) => (
        <span className="font-semibold text-indigo-700 dark:text-indigo-300">
          {r.resolved_cases}
        </span>
      ),
    },
    {
      key: 'overdue',
      header: 'Overdue',
      sortValue: (r) => r.overdue_cases,
      render: (r) => (
        <span className="font-semibold text-rose-700 dark:text-rose-300">{r.overdue_cases}</span>
      ),
    },
    {
      key: 'workload',
      header: 'At Risk / Review',
      sortValue: (r) => r.at_risk_cases + r.human_review_cases,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {r.at_risk_cases} at risk · {r.human_review_cases} review
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.admin.name, to: '/admin/dashboard' },
          { label: t.portals.admin.nav.departments },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
            {t.adminPortal.departmentsTitle}
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {t.adminPortal.departmentCompareTitle}
          </p>
        </div>

        <SearchInput value={search} onChange={setSearch} />
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0F172A] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <Building2 className="h-3.5 w-3.5" /> Official Departments
          </p>
          <p className="mt-1 text-2xl font-bold text-[#0F172A] dark:text-white">{departments.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <FolderKanban className="h-3.5 w-3.5" /> Category Master Rules
          </p>
          <p className="mt-1 text-2xl font-bold text-[#6554D0]">{categories.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-violet-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <AlertTriangle className="h-3.5 w-3.5" /> Open Backlog
          </p>
          <p className="mt-1 text-2xl font-bold text-[#6D28D9]">
            {workloads.reduce((s, w) => s + w.open_cases, 0)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-rose-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <ShieldAlert className="h-3.5 w-3.5" /> Sensitive Categories
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-700">
            {categories.filter((c) => c.sensitive || c.identity_hiding).length}
          </p>
        </div>
      </div>

      <UnavailableBanner
        title="Master Department Directory Scope"
        detail="Department records reflect official CSV/DB master data (/api/departments). Live department creation or deletion endpoints are not enabled in the backend; grievance routing and staff assignment operate against these authoritative records."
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
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <DataTable
            data={matrix}
            columns={columns}
            rowKey={(r) => r.department_id}
            loading={loading}
            pageSize={20}
          />
        </div>
      )}
    </div>
  );
}
