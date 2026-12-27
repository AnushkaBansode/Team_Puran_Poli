import { useMemo, useState } from 'react';
import { ArrowUpDown, BarChart3, Lock, MoveHorizontal, Table2 } from 'lucide-react';
import {
  localizeDepartmentName,
  localizeDisplayCount,
  type AnalyticsCopy,
} from '../../i18n/analyticsCopy';
import type { DepartmentStat } from '../../types/analytics';

interface AnalyticsDepartmentBreakdownProps {
  copy: AnalyticsCopy;
  departments: DepartmentStat[];
  isSyntheticData: boolean;
}

type SortKey = 'total' | 'pending' | 'resolved' | 'overdue' | 'name';

export function AnalyticsDepartmentBreakdown({
  copy,
  departments,
  isSyntheticData,
}: AnalyticsDepartmentBreakdownProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [sortKey, setSortKey] = useState<SortKey>('total');
  const [sortAsc, setSortAsc] = useState(false);

  const sorted = useMemo(() => {
    const copyList = [...departments];
    copyList.sort((a, b) => {
      if (a.suppressed !== b.suppressed) return a.suppressed ? 1 : -1;
      let cmp = 0;
      if (sortKey === 'name') cmp = a.department_name.localeCompare(b.department_name);
      else if (sortKey === 'pending') cmp = (a.pending_count ?? 0) - (b.pending_count ?? 0);
      else if (sortKey === 'resolved') cmp = (a.resolved_count ?? 0) - (b.resolved_count ?? 0);
      else if (sortKey === 'overdue') {
        const av = isSyntheticData
          ? a.confirmed_overdue_resolved_count ?? 0
          : a.confirmed_overdue_open_count ?? 0;
        const bv = isSyntheticData
          ? b.confirmed_overdue_resolved_count ?? 0
          : b.confirmed_overdue_open_count ?? 0;
        cmp = av - bv;
      } else {
        cmp = (a.total_count ?? 0) - (b.total_count ?? 0);
      }
      return sortAsc ? cmp : -cmp;
    });
    return copyList;
  }, [departments, sortKey, sortAsc, isSyntheticData]);

  const maxTotal = Math.max(1, ...departments.map((d) => (d.suppressed ? 0 : d.total_count ?? 0)));

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((prev) => !prev);
    else {
      setSortKey(key);
      setSortAsc(key === 'name');
    }
  };

  return (
    <section className="flex h-full flex-col rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-[#0B1026] dark:text-white">
            {copy.charts.departmentTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {copy.charts.departmentSubtitle}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {viewMode === 'chart' ? (
            <div className="hidden items-center gap-2.5 text-[11px] font-medium text-slate-600 sm:flex dark:text-slate-200">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-indigo-700 dark:bg-indigo-400" />
                {copy.tables.pending}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-teal-700 dark:bg-teal-400" />
                {copy.tables.resolved}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-slate-500" />
                {copy.tables.other}
              </span>
            </div>
          ) : null}

          <div
            role="group"
            aria-label={copy.charts.deptModeAria}
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'chart'}
              onClick={() => setViewMode('chart')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${
                viewMode === 'chart'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copy.charts.viewChart}</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'table'}
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${
                viewMode === 'table'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copy.charts.viewTable}</span>
            </button>
          </div>
        </div>
      </div>

      {sorted.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
          {copy.charts.noDataInSection}
        </p>
      ) : viewMode === 'chart' ? (
        <div className="space-y-3 [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] lg:max-h-[360px] lg:overflow-y-auto lg:pr-1 dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
          {sorted.map((dept) => {
            const total = dept.total_count ?? 0;
            const pendingW = dept.suppressed ? 0 : ((dept.pending_count ?? 0) / maxTotal) * 100;
            const resolvedW = dept.suppressed ? 0 : ((dept.resolved_count ?? 0) / maxTotal) * 100;
            const otherW = dept.suppressed ? 0 : ((dept.other_count ?? 0) / maxTotal) * 100;
            const displayName = localizeDepartmentName(copy, dept.department_id, dept.department_name);

            return (
              <div key={dept.department_id} className="space-y-1">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {dept.department_id}
                    </span>
                    <span className="break-words font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                      {displayName}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    {dept.suppressed ? (
                      <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-200">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        {localizeDisplayCount(copy, dept.display_total_count, dept.suppressed)}
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-[#0B1026] dark:text-white">{total}</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          ({dept.share_pct !== null ? `${dept.share_pct.toFixed(1)}%` : '—'})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#0B1026]">
                  {dept.suppressed ? (
                    <div
                      className="h-full w-1/4 bg-slate-300/80 dark:bg-slate-600/60"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(100,116,139,0.28) 4px, rgba(100,116,139,0.28) 8px)',
                      }}
                    />
                  ) : (
                    <>
                      {pendingW > 0 ? (
                        <div
                          className="h-full bg-indigo-700 transition-all duration-300 dark:bg-indigo-400"
                          style={{ width: `${pendingW}%` }}
                          title={`${copy.tables.pending}: ${dept.pending_count}`}
                        />
                      ) : null}
                      {resolvedW > 0 ? (
                        <div
                          className="h-full bg-teal-700 transition-all duration-300 dark:bg-teal-400"
                          style={{ width: `${resolvedW}%` }}
                          title={`${copy.tables.resolved}: ${dept.resolved_count}`}
                        />
                      ) : null}
                      {otherW > 0 ? (
                        <div
                          className="h-full bg-slate-500 transition-all duration-300"
                          style={{ width: `${otherW}%` }}
                          title={`${copy.tables.other}: ${dept.other_count}`}
                        />
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 md:hidden dark:text-slate-300">
            <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.tables.scrollHint}</span>
          </p>
          <div className="overflow-x-auto [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] lg:max-h-[360px] lg:overflow-y-auto dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="sticky top-0 bg-white dark:bg-[#111735]">
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-[0.06em] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <th className="min-w-[200px] whitespace-nowrap py-2 pr-3 font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-[#0B1026] dark:hover:text-white"
                    >
                      {copy.tables.department}
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('total')}
                      className="inline-flex items-center gap-1 hover:text-[#0B1026] dark:hover:text-white"
                    >
                      {copy.tables.total}
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('pending')}
                      className="inline-flex items-center gap-1 hover:text-[#0B1026] dark:hover:text-white"
                    >
                      {copy.tables.pending}
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('resolved')}
                      className="inline-flex items-center gap-1 hover:text-[#0B1026] dark:hover:text-white"
                    >
                      {copy.tables.resolved}
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('overdue')}
                      className="inline-flex items-center gap-1 hover:text-[#0B1026] dark:hover:text-white"
                    >
                      {isSyntheticData ? copy.tables.overdueResolved : copy.tables.overdueOpen}
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  {!isSyntheticData ? (
                    <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">
                      {copy.tables.atRisk}
                    </th>
                  ) : null}
                  <th className="whitespace-nowrap py-2 pl-2 text-right font-semibold">
                    {copy.tables.share}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {sorted.map((d) => (
                  <tr key={d.department_id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="py-2 pr-3 font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                      <span className="mr-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {d.department_id}
                      </span>
                      {localizeDepartmentName(copy, d.department_id, d.department_name)}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono font-semibold text-[#0B1026] dark:text-white">
                      {d.suppressed
                        ? localizeDisplayCount(copy, d.display_total_count, true)
                        : d.total_count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-indigo-700 dark:text-indigo-300">
                      {d.suppressed ? '—' : d.pending_count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-teal-700 dark:text-teal-300">
                      {d.suppressed ? '—' : d.resolved_count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-rose-700 dark:text-rose-300">
                      {d.suppressed
                        ? '—'
                        : isSyntheticData
                          ? d.confirmed_overdue_resolved_count ?? '—'
                          : d.confirmed_overdue_open_count ?? '—'}
                    </td>
                    {!isSyntheticData ? (
                      <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-amber-700 dark:text-amber-300">
                        {d.suppressed ? '—' : d.predicted_at_risk_open_count ?? '—'}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap py-2 pl-2 text-right font-mono text-slate-600 dark:text-slate-300">
                      {d.share_pct !== null ? `${d.share_pct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
