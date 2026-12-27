import { useState } from 'react';
import { BarChart3, Lock, MoveHorizontal, Table2 } from 'lucide-react';
import { formatMonthAxisLabel, type AnalyticsCopy } from '../../i18n/analyticsCopy';
import type { MonthlyTrendPoint } from '../../types/analytics';

interface AnalyticsMonthlyTrendChartProps {
  copy: AnalyticsCopy;
  trends: MonthlyTrendPoint[];
  timezone: string;
}

function niceTicks(maxValue: number): number[] {
  if (maxValue <= 0) return [0, 1, 2, 3, 4];
  const step = Math.max(1, Math.ceil(maxValue / 4));
  const roundedStep =
    step <= 2 ? step : step <= 5 ? 5 : step <= 10 ? 10 : Math.ceil(step / 10) * 10;
  return [0, roundedStep, roundedStep * 2, roundedStep * 3, roundedStep * 4];
}

export function AnalyticsMonthlyTrendChart({
  copy,
  trends,
  timezone,
}: AnalyticsMonthlyTrendChartProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<string | null>(null);

  const maxVal = Math.max(
    0,
    ...trends.map((p) => Math.max(p.submissions ?? 0, p.resolutions ?? 0))
  );
  const ticks = niceTicks(maxVal);
  const chartMax = ticks[ticks.length - 1] || 4;

  const svgWidth = Math.max(640, trends.length * 64 + 80);
  const svgHeight = 192;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 14;
  const padBottom = 34;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const slotW = trends.length > 0 ? plotW / trends.length : plotW;
  const barW = Math.min(20, Math.max(8, (slotW - 14) / 2));

  const activeMonth = hoveredMonth ?? pinnedMonth;
  const activePoint = trends.find((p) => p.month === activeMonth) ?? null;

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-xs dark:border-slate-700/60 dark:bg-[#111735]">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold tracking-tight text-[#0B1026] dark:text-white">
            {copy.charts.monthlyTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {copy.charts.monthlySubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Legend */}
          <div className="flex items-center gap-3 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-700 dark:bg-indigo-400" />
              {copy.charts.submissions}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-700 dark:bg-teal-400" />
              {copy.charts.resolutions}
            </span>
          </div>

          <div
            role="group"
            aria-label={copy.charts.monthlyModeAria}
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'chart'}
              onClick={() => setViewMode('chart')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'chart'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copy.charts.viewChart}</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'table'}
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'table'
                  ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copy.charts.viewTable}</span>
            </button>
          </div>
        </div>
      </div>

      {trends.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
          {copy.charts.noDataInSection}
        </p>
      ) : viewMode === 'chart' ? (
        <div className="relative">
          {/* Interactive summary strip (prevents overlapping SVG tooltips) */}
          <div
            aria-live="polite"
            className="mb-2 flex min-h-[28px] flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-1.5 text-xs tabular-nums text-slate-700 dark:bg-[#0B1026]/80 dark:text-slate-300"
          >
            {activePoint ? (
              activePoint.suppressed ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <strong>{activePoint.month}</strong>: {copy.kpis.suppressedLabel} (&lt;5)
                </span>
              ) : (
                <>
                  <strong className="font-mono text-[#0B1026] dark:text-white">
                    {activePoint.month}
                  </strong>
                  <span>
                    {copy.charts.submissions}:{' '}
                    <strong className="text-indigo-700 dark:text-indigo-300">
                      {activePoint.submissions}
                    </strong>
                  </span>
                  <span>
                    {copy.charts.resolutions}:{' '}
                    <strong className="text-teal-700 dark:text-teal-300">
                      {activePoint.resolutions}
                    </strong>
                  </span>
                  <span>
                    {copy.charts.netChange}:{' '}
                    <strong className="font-mono">
                      {activePoint.net_change !== null && activePoint.net_change > 0
                        ? `+${activePoint.net_change}`
                        : activePoint.net_change}
                    </strong>
                  </span>
                </>
              )
            ) : (
              <span className="text-slate-600 dark:text-slate-300">
                {copy.charts.monthlyHoverHint}
              </span>
            )}
          </div>

          {trends.length > 3 ? (
            <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 md:hidden dark:text-slate-400">
              <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{copy.charts.chartScrollHint}</span>
            </p>
          ) : null}

          <div className="overflow-x-auto pb-1 [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="h-auto max-h-[210px] w-full min-w-[560px]"
              role="img"
              aria-label={`${copy.charts.monthlyTitle} (${timezone})`}
            >
              <defs>
                <pattern
                  id="mm-hatch-suppressed"
                  width="6"
                  height="6"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <line
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="6"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-slate-400/50 dark:text-slate-500/40"
                  />
                </pattern>
              </defs>

              {/* Horizontal gridlines & Y ticks */}
              {ticks.map((tick) => {
                const y = padTop + plotH - (tick / chartMax) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgWidth - padRight}
                      y2={y}
                      stroke="currentColor"
                      strokeDasharray={tick === 0 ? undefined : '3 4'}
                      className={
                        tick === 0
                          ? 'text-slate-300 dark:text-slate-600'
                          : 'text-slate-200/90 dark:text-slate-700/70'
                      }
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-500 font-mono text-[10px] dark:fill-slate-400"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Grouped Bars */}
              {trends.map((point, idx) => {
                const centerX = padLeft + idx * slotW + slotW / 2;
                const isHovered = activeMonth === point.month;
                const subH =
                  point.submissions !== null ? (point.submissions / chartMax) * plotH : 0;
                const resH =
                  point.resolutions !== null ? (point.resolutions / chartMax) * plotH : 0;

                return (
                  <g
                    key={point.month}
                    tabIndex={0}
                    role="button"
                    aria-label={
                      point.suppressed
                        ? `${point.month}: ${copy.kpis.suppressedLabel}`
                        : `${point.month}: ${copy.charts.submissions} ${point.submissions}, ${copy.charts.resolutions} ${point.resolutions}`
                    }
                    className="cursor-pointer focus:outline-none"
                    onClick={() =>
                      setPinnedMonth((prev) => (prev === point.month ? null : point.month))
                    }
                    onMouseEnter={() => setHoveredMonth(point.month)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    onFocus={() => setHoveredMonth(point.month)}
                    onBlur={() => setHoveredMonth(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPinnedMonth((prev) => (prev === point.month ? null : point.month));
                      }
                    }}
                  >
                    <rect
                      x={padLeft + idx * slotW + 2}
                      y={padTop}
                      width={slotW - 4}
                      height={plotH}
                      rx="4"
                      className={
                        isHovered
                          ? 'fill-indigo-500/8 dark:fill-indigo-400/12'
                          : 'fill-transparent'
                      }
                    />

                    {point.suppressed ? (
                      <>
                        <rect
                          x={centerX - barW}
                          y={padTop + plotH - 42}
                          width={barW * 2}
                          height={42}
                          rx="3"
                          fill="url(#mm-hatch-suppressed)"
                          stroke="currentColor"
                          className="text-slate-400 dark:text-slate-500"
                        />
                        <text
                          x={centerX}
                          y={padTop + plotH - 48}
                          textAnchor="middle"
                          className="fill-slate-500 font-mono text-[9px] font-semibold dark:fill-slate-400"
                        >
                          &lt;5
                        </text>
                      </>
                    ) : (
                      <>
                        <rect
                          x={centerX - barW - 1.5}
                          y={padTop + plotH - subH}
                          width={barW}
                          height={Math.max(subH > 0 ? 2 : 0, subH)}
                          rx="2"
                          className={`transition-opacity ${
                            isHovered
                              ? 'fill-indigo-800 dark:fill-indigo-300'
                              : 'fill-indigo-700 dark:fill-indigo-400'
                          }`}
                        />
                        <rect
                          x={centerX + 1.5}
                          y={padTop + plotH - resH}
                          width={barW}
                          height={Math.max(resH > 0 ? 2 : 0, resH)}
                          rx="2"
                          className={`transition-opacity ${
                            isHovered
                              ? 'fill-teal-800 dark:fill-teal-300'
                              : 'fill-teal-700 dark:fill-teal-400'
                          }`}
                        />
                      </>
                    )}

                    <text
                      x={centerX}
                      y={svgHeight - 14}
                      textAnchor="middle"
                      className="fill-slate-600 font-mono text-[10px] font-medium dark:fill-slate-300"
                    >
                      {formatMonthAxisLabel(point.month, copy.locale)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      ) : (
        <div>
          <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 sm:hidden dark:text-slate-400">
            <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.tables.scrollHint}</span>
          </p>
          <div className="overflow-x-auto [scrollbar-color:rgba(100,116,139,0.45)_transparent] [scrollbar-width:thin] dark:[scrollbar-color:rgba(148,163,184,0.35)_#0D132B]">
            <table className="w-full min-w-[440px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-[0.06em] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <th className="whitespace-nowrap py-2 pr-4 font-semibold">{copy.tables.month}</th>
                  <th className="whitespace-nowrap py-2 px-3 text-right font-semibold">{copy.charts.submissions}</th>
                  <th className="whitespace-nowrap py-2 px-3 text-right font-semibold">{copy.charts.resolutions}</th>
                  <th className="whitespace-nowrap py-2 pl-3 text-right font-semibold">{copy.charts.netChange}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {trends.map((point) => (
                  <tr key={point.month} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="whitespace-nowrap py-2 pr-4 font-mono font-semibold text-[#0B1026] dark:text-slate-100">
                      {point.month}
                    </td>
                    <td className="whitespace-nowrap py-2 px-3 text-right font-medium text-indigo-700 dark:text-indigo-300">
                      {point.suppressed ? copy.kpis.suppressedLabel : point.submissions}
                    </td>
                    <td className="whitespace-nowrap py-2 px-3 text-right font-medium text-teal-700 dark:text-teal-300">
                      {point.suppressed ? copy.kpis.suppressedLabel : point.resolutions}
                    </td>
                    <td className="whitespace-nowrap py-2 pl-3 text-right font-mono text-slate-700 dark:text-slate-300">
                      {point.suppressed
                        ? '—'
                        : point.net_change !== null && point.net_change > 0
                          ? `+${point.net_change}`
                          : point.net_change}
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
