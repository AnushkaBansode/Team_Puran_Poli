import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, ShieldAlert } from 'lucide-react';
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
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  FilterDropdown,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

export function SensitiveCasesPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [riskFilter, setRiskFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['HUMAN_REVIEWER', 'SUPERVISOR']);
      const rows = await grievanceService.listGrievances({ limit: 100 }, role);
      setCases(
        rows.filter(
          (c) =>
            c.sensitive ||
            c.identity_hiding ||
            c.policy.auto_close_blocked ||
            c.status === 'HUMAN_REVIEW'
        )
      );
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter && c.status !== statusFilter) return false;
      if (departmentFilter && c.department_name !== departmentFilter) return false;
      if (riskFilter && c.sla_prediction.risk_band !== riskFilter) return false;
      if (!q) return true;
      return (
        c.public_reference.toLowerCase().includes(q) ||
        c.category_label.toLowerCase().includes(q) ||
        c.department_name.toLowerCase().includes(q) ||
        c.original_text.toLowerCase().includes(q)
      );
    });
  }, [cases, departmentFilter, riskFilter, search, statusFilter]);

  const statusOptions = Array.from(new Set(cases.map((c) => c.status))).map((s) => ({
    value: s,
    label: s,
  }));
  const departmentOptions = Array.from(new Set(cases.map((c) => c.department_name)))
    .filter(Boolean)
    .sort()
    .map((d) => ({ value: d, label: d }));

  const identityMaskedCount = cases.filter((c) => c.identity_hiding).length;
  const activeReviewCount = cases.filter((c) => c.status === 'HUMAN_REVIEW').length;

  const columns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: 'Reference',
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#6554D0] dark:text-violet-300">
          {r.public_reference}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Protected Category & Text',
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div className="max-w-sm">
          <p className="font-semibold text-[#0F172A] dark:text-white">{r.category_label}</p>
          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-1">
            {r.original_text}
          </p>
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Department',
      sortValue: (r) => r.department_name,
      render: (r) => <span className="text-xs font-medium">{r.department_name}</span>,
    },
    {
      key: 'safeguards',
      header: 'Safeguards',
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          <SensitiveLockBadge label={r.identity_hiding ? 'Identity Hiding' : 'Sensitive'} />
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status,
      render: (r) => <StatusChip status={r.status} />,
    },
    {
      key: 'sla',
      header: 'SLA Status',
      sortValue: (r) => r.sla_prediction.predicted_risk,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <RiskBadge band={r.sla_prediction.risk_band} />
          <SlaStateBadge
            remainingHours={r.sla_prediction.remaining_hours}
            riskBand={r.sla_prediction.risk_band}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.humanReview.name, to: '/human-review/dashboard' },
          { label: t.portals.humanReview.nav.sensitive },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div>
          <h1 className="inline-flex items-center gap-2 text-xl font-bold text-[#0F172A] dark:text-white">
            <ShieldAlert className="h-5 w-5 text-[#6D28D9]" />
            <span>{t.humanReviewPortal.sensitiveCasesTitle}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {t.humanReviewPortal.sensitiveCasesSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2 text-xs text-[#0F172A] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[#6554D0]" />
          <span>{t.humanReviewPortal.unmaskedBanner}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <SearchInput value={search} onChange={setSearch} className="min-w-[220px] flex-1" />
          <FilterDropdown
            label="Status"
            value={statusFilter}
            options={statusOptions}
            onChange={setStatusFilter}
            allLabel={t.ui.allStatuses}
          />
          <FilterDropdown
            label="Department"
            value={departmentFilter}
            options={departmentOptions}
            onChange={setDepartmentFilter}
            allLabel={t.ui.allDepartments}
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
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0F172A] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500">Protected Register Total</p>
          <p className="mt-1 text-2xl font-bold text-[#0F172A] dark:text-white">{cases.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-violet-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500">Identity-Hiding Active</p>
          <p className="mt-1 text-2xl font-bold text-[#6D28D9]">{identityMaskedCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500">In HUMAN_REVIEW Gate</p>
          <p className="mt-1 text-2xl font-bold text-[#6554D0]">{activeReviewCount}</p>
        </div>
      </div>

      {error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'HUMAN_REVIEWER' } })
            )
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <DataTable
            data={filtered}
            columns={columns}
            rowKey={(r) => r.grievance_id}
            loading={loading}
            onRowClick={(r) =>
              navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
            }
          />
        </div>
      )}
    </div>
  );
}
