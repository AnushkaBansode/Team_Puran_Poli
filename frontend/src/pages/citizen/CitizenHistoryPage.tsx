import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, FilePlus2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { grievanceService } from '../../services/grievanceService';
import type { GrievanceCase } from '../../types/grievance';
import { SensitiveLockBadge, StatusChip } from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  DataTable,
  EmptyState,
  ErrorState,
  FilterDropdown,
  LoadingSkeleton,
  SearchInput,
  UnavailableBanner,
  type DataTableColumn,
} from '../../components/ui';

export function CitizenHistoryPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await grievanceService.listCitizenScopedGrievances();
      setCases(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter && c.status !== statusFilter) return false;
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
  }, [cases, search, statusFilter]);

  const statusOptions = Array.from(new Set(cases.map((c) => c.status))).map((s) => ({
    value: s,
    label: t.statuses[s] ?? s,
  }));

  const columns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: t.tracking.summaryReference,
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
          {r.public_reference}
        </span>
      ),
    },
    {
      key: 'category',
      header: t.intake.fieldCategory,
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div className="max-w-sm">
          <p className="font-semibold text-[#0F172A] dark:text-white line-clamp-1">
            {r.category_label}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
            {r.broad_location_locality || '—'} · {r.broad_location_taluka || 'Nanded'}
          </p>
        </div>
      ),
    },
    {
      key: 'date',
      header: t.tracking.summarySubmitted,
      sortValue: (r) => r.created_at,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {new Date(r.created_at).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'dept',
      header: t.tracking.summaryDepartment,
      sortValue: (r) => r.department_name,
      render: (r) => (
        <span className="text-xs text-slate-700 dark:text-slate-200">{r.department_name}</span>
      ),
    },
    {
      key: 'status',
      header: t.tracking.summaryStatus,
      sortValue: (r) => r.status,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip status={r.status} />
          {r.sensitive && <SensitiveLockBadge />}
        </div>
      ),
    },
    {
      key: 'actions',
      header: t.citizenPortal.viewDetailsBtn,
      render: (r) => (
        <Link
          to={`/citizen/track-grievance/${encodeURIComponent(r.public_reference)}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <span>{t.citizenPortal.viewDetailsBtn}</span>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  const hasFilters = Boolean(search.trim() || statusFilter);

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.citizen.name, to: '/citizen/dashboard' },
          { label: t.portals.citizen.nav.history },
        ]}
      />

      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] sm:text-2xl dark:text-white">
              {t.citizenPortal.historyTitle}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-300">
              {t.citizenPortal.historySubtitle}
            </p>
          </div>
          <Link
            to="/citizen/register-grievance"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#5141B8]"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            <span>{t.citizenPortal.quickRegisterTitle}</span>
          </Link>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <SearchInput value={search} onChange={setSearch} className="min-w-[240px] flex-1" />
          <FilterDropdown
            label={t.tracking.summaryStatus}
            value={statusFilter}
            options={statusOptions}
            onChange={setStatusFilter}
            allLabel={t.ui.allStatuses}
          />
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('');
              }}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {t.ui.resetFilters}
            </button>
          )}
        </div>
      </header>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : loading ? (
        <LoadingSkeleton variant="table" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={hasFilters ? t.ui.noMatches : t.common.noData}
          description={t.citizenPortal.quickRegisterDesc}
          actionLabel={hasFilters ? t.ui.resetFilters : t.citizenPortal.quickRegisterTitle}
          onAction={
            hasFilters
              ? () => {
                  setSearch('');
                  setStatusFilter('');
                }
              : () => navigate('/citizen/register-grievance')
          }
        />
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block">
            <DataTable
              data={filtered}
              columns={columns}
              rowKey={(r) => r.grievance_id}
              loading={loading}
              emptyTitle={t.ui.noMatches}
              emptyDescription={t.citizenPortal.quickRegisterDesc}
              onRowClick={(r) =>
                navigate(`/citizen/track-grievance/${encodeURIComponent(r.public_reference)}`)
              }
            />
          </div>

          {/* Mobile Card View */}
          <div className="space-y-3 md:hidden">
            {filtered.map((row) => (
              <div
                key={row.grievance_id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
                    {row.public_reference}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusChip status={row.status} />
                    {row.sensitive && <SensitiveLockBadge />}
                  </div>
                </div>
                <p className="mt-2 text-sm font-semibold text-[#0F172A] dark:text-white">
                  {row.category_label}
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  {row.department_name}
                </p>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">
                    {new Date(row.created_at).toLocaleDateString()}
                  </span>
                  <Link
                    to={`/citizen/track-grievance/${encodeURIComponent(row.public_reference)}`}
                    className="inline-flex items-center gap-1 font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
                  >
                    <span>{t.citizenPortal.viewDetailsBtn}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <UnavailableBanner
        title={t.citizenPortal.feedbackTitle}
        detail={t.citizenPortal.feedbackUnavailable}
      />
    </div>
  );
}
