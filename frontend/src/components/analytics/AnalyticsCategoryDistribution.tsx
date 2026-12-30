import { useState } from 'react';
import { BarChart3, Lock, MoveHorizontal, Table2, Tag } from 'lucide-react';
import {
  localizeCategoryName,
  localizeDisplayCount,
  localizeSubcategoryName,
  type AnalyticsCopy,
} from '../../i18n/analyticsCopy';
import type { CategoryStat } from '../../types/analytics';

interface AnalyticsCategoryDistributionProps {
  copy: AnalyticsCopy;
  categories: CategoryStat[];
}

export function AnalyticsCategoryDistribution({
  copy,
  categories,
}: AnalyticsCategoryDistributionProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const maxVal = Math.max(1, ...categories.map((c) => (c.suppressed ? 0 : c.count ?? 0)));

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-base font-bold tracking-tight text-[#0B1026] dark:text-white">
            <Tag className="h-4 w-4 shrink-0 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            {copy.charts.categoryTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {copy.charts.categorySubtitle}
          </p>
        </div>

        <div
          role="group"
          aria-label={copy.charts.categoryModeAria}
          className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
        >
          <button
            type="button"
            aria-pressed={viewMode === 'chart'}
            onClick={() => setViewMode('chart')}
            aria-label={copy.charts.viewChart}
            className={`rounded-md p-1.5 ${
              viewMode === 'chart'
                ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            aria-label={copy.charts.viewTable}
            className={`rounded-md p-1.5 ${
              viewMode === 'table'
                ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {categories.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
          {copy.charts.noDataInSection}
        </p>
      ) : viewMode === 'chart' ? (
        <div className="space-y-3 [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] lg:max-h-[320px] lg:overflow-y-auto lg:pr-1 dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
          {categories.slice(0, 12).map((cat) => {
            const widthPct = cat.suppressed || cat.count === null ? 0 : (cat.count / maxVal) * 100;
            const catDisplay = localizeCategoryName(copy, cat.category_id, cat.category);
            return (
              <div key={cat.category_id} className="space-y-1">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-indigo-50 font-mono text-[10px] font-bold text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200">
                      {cat.suppressed ? '—' : cat.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="break-words font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                        {catDisplay}
                      </p>
                      {cat.subcategory ? (
                        <p className="break-words text-[11px] leading-snug text-slate-500 dark:text-slate-300">
                          {localizeSubcategoryName(copy, cat.subcategory)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    {cat.suppressed ? (
                      <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-200">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        {localizeDisplayCount(copy, cat.display_count, cat.suppressed)}
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-[#0B1026] dark:text-white">
                          {cat.count}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          ({cat.share_pct !== null ? `${cat.share_pct.toFixed(1)}%` : '—'})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#0B1026]">
                  {cat.suppressed ? (
                    <div
                      className="h-full w-1/3"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(100,116,139,0.28) 4px, rgba(100,116,139,0.28) 8px)',
                      }}
                    />
                  ) : (
                    <div
                      className="h-full rounded-full bg-indigo-700 transition-all duration-300 dark:bg-indigo-400"
                      style={{ width: `${Math.max(widthPct > 0 ? 3 : 0, widthPct)}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 sm:hidden dark:text-slate-300">
            <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.tables.scrollHint}</span>
          </p>
          <div className="overflow-x-auto [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] lg:max-h-[320px] lg:overflow-y-auto dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
            <table className="w-full min-w-[500px] text-left text-xs">
              <thead className="sticky top-0 bg-white dark:bg-[#111735]">
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-[0.06em] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <th className="whitespace-nowrap py-2 pr-2 font-semibold">{copy.tables.rank}</th>
                  <th className="min-w-[180px] whitespace-nowrap py-2 px-2 font-semibold">{copy.tables.category}</th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.count}</th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.pending}</th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.resolved}</th>
                  <th className="whitespace-nowrap py-2 pl-2 text-right font-semibold">{copy.tables.share}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {categories.map((cat) => (
                  <tr key={cat.category_id}>
                    <td className="whitespace-nowrap py-2 pr-2 font-mono text-slate-600 dark:text-slate-300">
                      {cat.suppressed ? '—' : `#${cat.rank}`}
                    </td>
                    <td className="py-2 px-2 font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                      <span>{localizeCategoryName(copy, cat.category_id, cat.category)}</span>
                      {cat.subcategory ? (
                        <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-300">
                          {localizeSubcategoryName(copy, cat.subcategory)}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono font-semibold text-[#0B1026] dark:text-white">
                      {cat.suppressed ? localizeDisplayCount(copy, cat.display_count, true) : cat.count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-indigo-700 dark:text-indigo-300">
                      {cat.suppressed ? '—' : cat.pending_count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-teal-700 dark:text-teal-300">
                      {cat.suppressed ? '—' : cat.resolved_count}
                    </td>
                    <td className="whitespace-nowrap py-2 pl-2 text-right font-mono text-slate-600 dark:text-slate-300">
                      {cat.share_pct !== null ? `${cat.share_pct.toFixed(1)}%` : '—'}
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
