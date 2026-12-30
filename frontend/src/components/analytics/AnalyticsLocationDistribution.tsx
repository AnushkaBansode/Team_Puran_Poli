import { useState } from 'react';
import { BarChart3, Lock, MapPin, MoveHorizontal, Shield, Table2 } from 'lucide-react';
import {
  localizeDisplayCount,
  localizeLocationText,
  type AnalyticsCopy,
} from '../../i18n/analyticsCopy';
import type { LocationDistributionItem } from '../../types/analytics';

interface AnalyticsLocationDistributionProps {
  copy: AnalyticsCopy;
  talukas: LocationDistributionItem[];
  localities: LocationDistributionItem[];
}

export function AnalyticsLocationDistribution({
  copy,
  talukas,
  localities,
}: AnalyticsLocationDistributionProps) {
  const [geoTab, setGeoTab] = useState<'taluka' | 'locality'>('taluka');
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');

  const items = geoTab === 'taluka' ? talukas : localities;
  const maxVal = Math.max(1, ...items.map((i) => (i.suppressed ? 0 : i.count ?? 0)));

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-base font-bold tracking-tight text-[#0B1026] dark:text-white">
            <MapPin className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            {copy.charts.locationTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {copy.charts.locationSubtitle}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={copy.charts.geoLevelAria}
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
          >
            <button
              type="button"
              aria-pressed={geoTab === 'taluka'}
              onClick={() => setGeoTab('taluka')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                geoTab === 'taluka'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {copy.charts.talukaTab}
            </button>
            <button
              type="button"
              aria-pressed={geoTab === 'locality'}
              onClick={() => setGeoTab('locality')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                geoTab === 'locality'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {copy.charts.localityTab}
            </button>
          </div>

          <div
            role="group"
            aria-label={copy.charts.locationModeAria}
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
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
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
          {copy.charts.noDataInSection}
        </p>
      ) : viewMode === 'chart' ? (
        <div className="space-y-3 [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] lg:max-h-[320px] lg:overflow-y-auto lg:pr-1 dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
          {items.map((loc) => {
            const talukaLabel = localizeLocationText(copy, loc.taluka, loc.is_protected_location);
            const localityLabel = loc.locality
              ? localizeLocationText(copy, loc.locality, loc.is_protected_location)
              : null;
            const label =
              geoTab === 'locality' && localityLabel && localityLabel !== talukaLabel
                ? `${talukaLabel} · ${localityLabel}`
                : talukaLabel;
            const key = `${loc.taluka}|${loc.locality ?? ''}`;
            const widthPct = loc.suppressed || loc.count === null ? 0 : (loc.count / maxVal) * 100;

            return (
              <div key={key} className="space-y-1">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-start gap-1.5">
                    {loc.is_protected_location ? (
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-300" aria-hidden="true" />
                    ) : null}
                    <span className="break-words font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                      {label}
                    </span>
                    {loc.is_protected_location ? (
                      <span className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 sm:inline-flex dark:bg-slate-800 dark:text-slate-200">
                        {copy.charts.protectedLocationTag}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    {loc.suppressed ? (
                      <span
                        title={loc.suppression_reason ?? undefined}
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                        {loc.is_complementary_suppression
                          ? copy.charts.complementaryTag
                          : loc.display_count}
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-[#0B1026] dark:text-white">
                          {loc.count}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          ({loc.share_pct !== null ? `${loc.share_pct.toFixed(1)}%` : '—'})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#0B1026]">
                  {loc.suppressed ? (
                    <div
                      className="h-full w-1/3"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(100,116,139,0.28) 4px, rgba(100,116,139,0.28) 8px)',
                      }}
                    />
                  ) : (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        loc.is_protected_location
                          ? 'bg-slate-500 dark:bg-slate-400'
                          : 'bg-teal-700 dark:bg-teal-400'
                      }`}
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
            <table className="w-full min-w-[460px] text-left text-xs">
              <thead className="sticky top-0 bg-white dark:bg-[#111735]">
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-[0.06em] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <th className="whitespace-nowrap py-2 pr-2 font-semibold">{copy.tables.taluka}</th>
                  {geoTab === 'locality' ? (
                    <th className="whitespace-nowrap py-2 px-2 font-semibold">{copy.tables.locality}</th>
                  ) : null}
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.count}</th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.share}</th>
                  <th className="whitespace-nowrap py-2 pl-2 font-semibold">{copy.tables.notes}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {items.map((loc) => (
                  <tr key={`${loc.taluka}|${loc.locality ?? ''}`}>
                    <td className="py-2 pr-2 font-medium leading-snug text-[#0B1026] dark:text-slate-100">
                      {localizeLocationText(copy, loc.taluka, loc.is_protected_location)}
                    </td>
                    {geoTab === 'locality' ? (
                      <td className="py-2 px-2 leading-snug text-slate-600 dark:text-slate-300">
                        {loc.locality
                          ? localizeLocationText(copy, loc.locality, loc.is_protected_location)
                          : '—'}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono font-semibold text-[#0B1026] dark:text-white">
                      {loc.suppressed
                        ? localizeDisplayCount(copy, loc.display_count, true)
                        : loc.count}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono text-slate-600 dark:text-slate-300">
                      {loc.share_pct !== null ? `${loc.share_pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="whitespace-nowrap py-2 pl-2 text-[11px] text-slate-600 dark:text-slate-300">
                      {loc.is_protected_location
                        ? copy.charts.protectedLocationTag
                        : loc.is_complementary_suppression
                          ? copy.charts.complementaryTag
                          : loc.suppressed
                            ? copy.charts.suppressedTag
                            : '—'}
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
