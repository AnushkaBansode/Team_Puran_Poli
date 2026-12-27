import { useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Filter,
  Lock,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  localizeCategoryName,
  localizeDepartmentName,
  localizeLocationText,
  localizeStatus,
  type AnalyticsCopy,
} from '../../i18n/analyticsCopy';
import type {
  AnalyticsDataset,
  AnalyticsFilterOptions,
  AnalyticsFilterValues,
} from '../../types/analytics';

interface AnalyticsFilterBarProps {
  copy: AnalyticsCopy;
  draft: AnalyticsFilterValues;
  applied: AnalyticsFilterValues;
  options: AnalyticsFilterOptions | null;
  enforcedDepartmentId: string | null;
  validationError: string | null;
  disabled?: boolean;
  datasetLiveLabel?: string;
  datasetSyntheticLabel?: string;
  onDraftChange: (patch: Partial<AnalyticsFilterValues>) => void;
  onApply: () => void;
  onReset: () => void;
}

const inputBase =
  'h-10 lg:h-9 w-full rounded-lg border border-slate-300/90 bg-white pl-2.5 pr-8 py-0 text-xs font-medium leading-[38px] lg:leading-[34px] text-[#0B1026] transition-colors [color-scheme:light] focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700/80 dark:bg-[#0D132B] dark:text-[#F1F5F9] dark:[color-scheme:dark] dark:focus:border-indigo-400 dark:focus:ring-indigo-400/20 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-0 [&::-webkit-calendar-picker-indicator]:top-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-8 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0';

const selectBase =
  'h-10 lg:h-9 w-full rounded-lg border border-slate-300/90 bg-white px-2.5 py-0 text-xs font-medium leading-[38px] lg:leading-[34px] text-[#0B1026] transition-colors [color-scheme:light] focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700/80 dark:bg-[#0D132B] dark:text-[#F1F5F9] dark:[color-scheme:dark] dark:focus:border-indigo-400 dark:focus:ring-indigo-400/20';

const labelBase =
  'mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300';

export function AnalyticsFilterBar({
  copy,
  draft,
  applied,
  options,
  enforcedDepartmentId,
  validationError,
  disabled = false,
  datasetLiveLabel,
  datasetSyntheticLabel,
  onDraftChange,
  onApply,
  onReset,
}: AnalyticsFilterBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeChips: Array<{ key: string; label: string }> = [];
  if (applied.date_from || applied.date_to) {
    activeChips.push({
      key: 'dates',
      label: `${applied.date_from || copy.dateRangeStart} → ${applied.date_to || copy.dateRangeLatest}`,
    });
  }
  if (applied.department_id) {
    activeChips.push({
      key: 'dept',
      label: `${copy.filters.department}: ${
        applied.department_id === 'UNASSIGNED' ? copy.filters.unassignedDept : applied.department_id
      }`,
    });
  }
  if (applied.category_id) {
    activeChips.push({
      key: 'cat',
      label: `${copy.filters.category}: ${
        applied.category_id === 'UNRESOLVED' ? copy.filters.unresolvedCat : applied.category_id
      }`,
    });
  }
  if (applied.taluka) {
    activeChips.push({ key: 'taluka', label: `${copy.filters.taluka}: ${localizeLocationText(copy, applied.taluka)}` });
  }
  if (applied.locality) {
    activeChips.push({ key: 'locality', label: `${copy.filters.locality}: ${localizeLocationText(copy, applied.locality)}` });
  }
  if (applied.status) {
    activeChips.push({
      key: 'status',
      label: `${copy.filters.status}: ${localizeStatus(copy, applied.status)}`,
    });
  }

  const activeFilterCount = activeChips.length;

  const isDirty =
    draft.dataset !== applied.dataset ||
    draft.date_from !== applied.date_from ||
    draft.date_to !== applied.date_to ||
    draft.department_id !== applied.department_id ||
    draft.category_id !== applied.category_id ||
    draft.taluka !== applied.taluka ||
    draft.locality !== applied.locality ||
    draft.status !== applied.status;

  const handleDatasetChange = (nextDataset: AnalyticsDataset) => {
    onDraftChange({
      dataset: nextDataset,
      status: '',
      department_id:
        nextDataset === 'synthetic_history' && draft.department_id === 'UNASSIGNED'
          ? ''
          : draft.department_id,
      category_id:
        nextDataset === 'synthetic_history' && draft.category_id === 'UNRESOLVED'
          ? ''
          : draft.category_id,
    });
  };

  const deptValue = enforcedDepartmentId ?? draft.department_id;

  return (
    <section
      aria-label={copy.filters.toolbarLabel}
      className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-xs sm:p-4 dark:border-slate-700/60 dark:bg-[#111735]"
    >
      {/* Top toolbar row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1026] dark:text-slate-100">
            <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            {copy.filters.toolbarLabel}
          </span>
          {activeFilterCount > 0 ? (
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200">
              {activeFilterCount} {copy.filters.activeFiltersLabel}
            </span>
          ) : null}
          {enforcedDepartmentId ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
              <Lock className="h-3 w-3" aria-hidden="true" />
              {copy.filters.deptScopedBadge}: {enforcedDepartmentId}
            </span>
          ) : null}
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
          {/* Dataset segmented switcher */}
          <div
            role="group"
            aria-label={copy.filters.dataset}
            className="inline-flex max-w-full flex-wrap rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
          >
            <button
              type="button"
              disabled={disabled}
              aria-pressed={draft.dataset === 'live'}
              onClick={() => handleDatasetChange('live')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all sm:px-3 ${
                draft.dataset === 'live'
                  ? 'bg-white text-teal-800 shadow-xs dark:bg-teal-950/80 dark:text-teal-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {datasetLiveLabel ?? copy.datasetLive}
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={draft.dataset === 'synthetic_history'}
              onClick={() => handleDatasetChange('synthetic_history')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all sm:px-3 ${
                draft.dataset === 'synthetic_history'
                  ? 'bg-white text-amber-800 shadow-xs dark:bg-amber-950/70 dark:text-amber-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {datasetSyntheticLabel ?? copy.datasetSynthetic}
            </button>
          </div>

          {/* Mobile collapsible toggle */}
          <button
            type="button"
            aria-expanded={mobileOpen}
            aria-controls="mm-analytics-filter-form"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 lg:hidden dark:border-slate-600 dark:bg-[#0D132B] dark:text-slate-100 dark:hover:bg-slate-800"
          >
            {mobileOpen ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.filters.hideFiltersBtn}</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.filters.showFiltersBtn}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Visible active filter summary chips when collapsed on mobile */}
      {!mobileOpen && activeChips.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 lg:hidden">
          {activeChips.map((chip) => (
            <span
              key={chip.key}
              className="rounded-md border border-indigo-200 bg-indigo-50/80 px-2 py-0.5 text-[11px] font-medium text-indigo-900 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-200"
            >
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}

      {/* Full filter form: collapsible on mobile (< lg), always visible on desktop (lg+) */}
      <form
        id="mm-analytics-filter-form"
        onSubmit={(e) => {
          e.preventDefault();
          onApply();
        }}
        className={`${
          mobileOpen ? 'grid' : 'hidden'
        } mt-3 grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid lg:grid-cols-4 dark:border-slate-800`}
      >
        <div>
          <label htmlFor="mm-filter-date-from" className={labelBase}>
            {copy.filters.dateFrom}
          </label>
          <div className="relative">
            <input
              id="mm-filter-date-from"
              name="date_from"
              type="date"
              disabled={disabled}
              value={draft.date_from}
              onChange={(e) => onDraftChange({ date_from: e.target.value })}
              className={inputBase}
            />
            <Calendar
              className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-300"
              aria-hidden="true"
            />
          </div>
        </div>

        <div>
          <label htmlFor="mm-filter-date-to" className={labelBase}>
            {copy.filters.dateTo}
          </label>
          <div className="relative">
            <input
              id="mm-filter-date-to"
              name="date_to"
              type="date"
              disabled={disabled}
              value={draft.date_to}
              onChange={(e) => onDraftChange({ date_to: e.target.value })}
              className={inputBase}
            />
            <Calendar
              className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-300"
              aria-hidden="true"
            />
          </div>
        </div>

        <div>
          <label htmlFor="mm-filter-dept" className={labelBase}>
            {copy.filters.department}
          </label>
          <select
            id="mm-filter-dept"
            name="department_id"
            disabled={disabled || Boolean(enforcedDepartmentId)}
            value={deptValue}
            title={
              deptValue === ''
                ? copy.filters.allDepartments
                : deptValue === 'UNASSIGNED'
                  ? copy.filters.unassignedDept
                  : (() => {
                      const found = (options?.departments ?? []).find(
                        (d) => d.department_id === deptValue
                      );
                      return found
                        ? `${found.department_id} — ${localizeDepartmentName(copy, found.department_id, found.department_name)}`
                        : deptValue;
                    })()
            }
            onChange={(e) => onDraftChange({ department_id: e.target.value })}
            className={selectBase}
          >
            {!enforcedDepartmentId ? <option value="">{copy.filters.allDepartments}</option> : null}
            {!enforcedDepartmentId && draft.dataset === 'live' ? (
              <option value="UNASSIGNED">{copy.filters.unassignedDept}</option>
            ) : null}
            {(options?.departments ?? []).map((dept) => (
              <option key={dept.department_id} value={dept.department_id}>
                {dept.department_id} — {localizeDepartmentName(copy, dept.department_id, dept.department_name)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mm-filter-category" className={labelBase}>
            {copy.filters.category}
          </label>
          <select
            id="mm-filter-category"
            name="category_id"
            disabled={disabled}
            value={draft.category_id}
            title={
              draft.category_id === ''
                ? copy.filters.allCategories
                : draft.category_id === 'UNRESOLVED'
                  ? copy.filters.unresolvedCat
                  : (() => {
                      const found = (options?.categories ?? []).find(
                        (c) => c.category_id === draft.category_id
                      );
                      return found
                        ? `${found.category_id} — ${localizeCategoryName(copy, found.category_id, found.category)}`
                        : draft.category_id;
                    })()
            }
            onChange={(e) => onDraftChange({ category_id: e.target.value })}
            className={selectBase}
          >
            <option value="">{copy.filters.allCategories}</option>
            {draft.dataset === 'live' ? (
              <option value="UNRESOLVED">{copy.filters.unresolvedCat}</option>
            ) : null}
            {(options?.categories ?? []).map((cat) => (
              <option key={cat.category_id} value={cat.category_id}>
                {cat.category_id} — {localizeCategoryName(copy, cat.category_id, cat.category)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mm-filter-taluka" className={labelBase}>
            {copy.filters.taluka}
          </label>
          <select
            id="mm-filter-taluka"
            name="taluka"
            disabled={disabled}
            value={draft.taluka}
            title={draft.taluka ? localizeLocationText(copy, draft.taluka) : copy.filters.allTalukas}
            onChange={(e) => onDraftChange({ taluka: e.target.value })}
            className={selectBase}
          >
            <option value="">{copy.filters.allTalukas}</option>
            {(options?.talukas ?? []).map((taluka) => (
              <option key={taluka} value={taluka}>
                {localizeLocationText(copy, taluka)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mm-filter-locality" className={labelBase}>
            {copy.filters.locality}
          </label>
          <select
            id="mm-filter-locality"
            name="locality"
            disabled={disabled}
            value={draft.locality}
            title={draft.locality ? localizeLocationText(copy, draft.locality) : copy.filters.allLocalities}
            onChange={(e) => onDraftChange({ locality: e.target.value })}
            className={selectBase}
          >
            <option value="">{copy.filters.allLocalities}</option>
            {(options?.localities ?? []).map((loc) => (
              <option key={loc} value={loc}>
                {localizeLocationText(copy, loc)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="mm-filter-status" className={labelBase}>
            {copy.filters.status}
          </label>
          <select
            id="mm-filter-status"
            name="status"
            disabled={disabled}
            value={draft.status}
            title={draft.status ? localizeStatus(copy, draft.status) : copy.filters.allStatuses}
            onChange={(e) => onDraftChange({ status: e.target.value })}
            className={selectBase}
          >
            <option value="">{copy.filters.allStatuses}</option>
            {(options?.statuses ?? []).map((st) => (
              <option key={st} value={st}>
                {localizeStatus(copy, st)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-2">
          <button
            type="submit"
            disabled={disabled}
            className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition-all disabled:opacity-60 lg:h-9 ${
              isDirty
                ? 'bg-indigo-700 text-white shadow-xs hover:bg-indigo-800 dark:bg-indigo-500 dark:text-[#0B1026] dark:hover:bg-indigo-400'
                : 'bg-[#171B3D] text-white hover:bg-[#232957] dark:bg-indigo-600/90 dark:hover:bg-indigo-500'
            }`}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.filters.applyBtn}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onReset}
            title={copy.filters.resetBtn}
            aria-label={copy.filters.resetBtn}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 lg:h-9 lg:w-9 dark:border-slate-700 dark:bg-[#0D132B] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </form>

      {isDirty && !validationError ? (
        <p
          role="status"
          className="mt-2.5 text-xs font-medium text-indigo-800 dark:text-indigo-200"
        >
          {copy.filters.unsavedChangesHint}
        </p>
      ) : null}

      {validationError ? (
        <p role="alert" className="mt-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          {validationError}
        </p>
      ) : null}
    </section>
  );
}
