import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import type {
  ActorType,
  DepartmentRecord,
  GrievanceCase,
  SilentCitizenSweepSummary,
  SupportedLanguage,
} from '../../types/grievance';
import { grievanceService } from '../../services/grievanceService';
import { ApiError } from '../../services/apiClient';
import { getExtension05Copy } from '../../i18n/extension05Copy';

interface SilentCitizensPanelProps {
  language: SupportedLanguage;
  departments?: DepartmentRecord[];
  canTriggerSweep?: boolean;
  authRole?: ActorType;
  lockedDepartmentId?: string | null;
  caseLinkPrefix?: string;
}

function formatWaitingDuration(
  waitingSince: string | null | undefined,
  hoursSuffix: string,
  daysSuffix: string,
  justNow: string
): string {
  if (!waitingSince) return '—';
  const parsed = Date.parse(waitingSince);
  if (Number.isNaN(parsed)) return '—';
  const diffHours = Math.max(0, Math.floor((Date.now() - parsed) / 3600000));
  if (diffHours === 0) return justNow;
  if (diffHours < 48) return `${diffHours}${hoursSuffix}`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}${daysSuffix}`;
}

export function SilentCitizensPanel({
  language,
  departments = [],
  canTriggerSweep = false,
  authRole,
  lockedDepartmentId = null,
  caseLinkPrefix = '/officer/grievance-details',
}: SilentCitizensPanelProps) {
  const copy = getExtension05Copy(language).oversight;
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [silenceFilter, setSilenceFilter] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [sweeping, setSweeping] = useState(false);
  const [sweepSummary, setSweepSummary] = useState<SilentCitizenSweepSummary | null>(null);
  const [sweepError, setSweepError] = useState<string | null>(null);

  const loadFollowUps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await grievanceService.listSilentFollowUps({
        silenceStatus: silenceFilter !== 'ALL' ? silenceFilter : undefined,
        limit: 100,
        authRole,
      });
      setCases(rows);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message || copy.loadErrorFallback);
      } else {
        setError(copy.loadErrorFallback);
      }
    } finally {
      setLoading(false);
    }
  }, [authRole, copy.loadErrorFallback, silenceFilter]);

  useEffect(() => {
    void loadFollowUps();
  }, [loadFollowUps]);

  const handleRunSweep = async () => {
    if (!canTriggerSweep || sweeping) return;
    setSweeping(true);
    setSweepError(null);
    try {
      const summary = await grievanceService.triggerSilentCitizenSweep();
      setSweepSummary(summary);
      await loadFollowUps();
    } catch (err) {
      if (err instanceof ApiError) {
        setSweepError(err.message);
      } else if (err instanceof Error) {
        setSweepError(err.message || copy.sweepErrorFallback);
      } else {
        setSweepError(copy.sweepErrorFallback);
      }
    } finally {
      setSweeping(false);
    }
  };

  const departmentOptions = useMemo(() => {
    if (departments.length > 0) {
      return departments.map((d) => ({ id: d.department_id, name: d.department_name }));
    }
    const seen = new Map<string, string>();
    for (const c of cases) {
      if (c.department_id && !seen.has(c.department_id)) {
        seen.set(c.department_id, c.department_name || c.department_id);
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [cases, departments]);

  const filteredCases = useMemo(() => {
    return cases.filter((item) => {
      if (lockedDepartmentId && item.department_id !== lockedDepartmentId) {
        return false;
      }
      if (departmentFilter !== 'ALL' && item.department_id !== departmentFilter) {
        return false;
      }
      const statusVal = item.silence_status ?? 'NONE';
      if (silenceFilter !== 'ALL' && statusVal !== silenceFilter) {
        return false;
      }
      if (stageFilter !== 'ALL' && String(item.follow_up_stage ?? 0) !== stageFilter) {
        return false;
      }
      return true;
    });
  }, [cases, departmentFilter, lockedDepartmentId, silenceFilter, stageFilter]);

  const kpis = useMemo(() => {
    const base = lockedDepartmentId
      ? cases.filter((c) => c.department_id === lockedDepartmentId)
      : cases;
    return {
      total: base.length,
      awaiting: base.filter((c) => c.silence_status === 'AWAITING_RESPONSE').length,
      reminders: base.filter(
        (c) =>
          c.silence_status === 'REMINDER_SENT' || c.silence_status === 'FINAL_NOTICE_SENT'
      ).length,
      prolonged: base.filter((c) => c.silence_status === 'PROLONGED_SILENCE').length,
    };
  }, [cases, lockedDepartmentId]);

  return (
    <section
      aria-label={copy.title}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">{copy.title}</h2>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{copy.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadFollowUps()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{copy.refreshButton}</span>
          </button>

          {canTriggerSweep ? (
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void handleRunSweep()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6554D0] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#5141B8] disabled:opacity-60"
            >
              {sweeping ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{sweeping ? copy.sweepingButton : copy.sweepButton}</span>
            </button>
          ) : null}
        </div>
      </div>

      {sweepSummary ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="font-bold">{copy.sweepSummaryPrefix}</span>
          <span>
            {copy.sweepScanned}: {sweepSummary.scanned_count}
          </span>
          <span>
            {copy.sweepFirstReminders}: {sweepSummary.first_reminders_sent}
          </span>
          <span>
            {copy.sweepSecondReminders}: {sweepSummary.second_reminders_sent}
          </span>
          <span>
            {copy.sweepProlonged}: {sweepSummary.prolonged_silence_marked}
          </span>
          <span>
            {copy.sweepSkippedProtected}: {sweepSummary.skipped_protected}
          </span>
          <span>
            {copy.sweepErrors}: {sweepSummary.errors_count}
          </span>
        </div>
      ) : null}

      {sweepError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{sweepError}</span>
        </div>
      ) : null}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{copy.kpiTotal}</p>
          <p className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">{kpis.total}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{copy.kpiAwaiting}</p>
          <p className="mt-1 text-lg font-bold text-amber-800 dark:text-amber-300">{kpis.awaiting}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{copy.kpiReminders}</p>
          <p className="mt-1 text-lg font-bold text-[#6554D0] dark:text-violet-300">{kpis.reminders}</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 dark:border-rose-900/50 dark:bg-rose-950/30">
          <p className="text-[11px] font-semibold text-rose-800 dark:text-rose-300">{copy.kpiProlonged}</p>
          <p className="mt-1 text-lg font-bold text-rose-700 dark:text-rose-200">{kpis.prolonged}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {!lockedDepartmentId ? (
          <label className="block text-xs">
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              {copy.filterDepartmentLabel}
            </span>
            <select
              aria-label={copy.filterDepartmentLabel}
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="ALL">{copy.filterDepartmentAll}</option>
              {departmentOptions.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="block text-xs">
          <span className="font-semibold text-slate-600 dark:text-slate-300">
            {copy.filterSilenceLabel}
          </span>
          <select
            aria-label={copy.filterSilenceLabel}
            value={silenceFilter}
            onChange={(e) => setSilenceFilter(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <option value="ALL">{copy.filterSilenceAll}</option>
            <option value="AWAITING_RESPONSE">{copy.silenceStates.AWAITING_RESPONSE}</option>
            <option value="REMINDER_SENT">{copy.silenceStates.REMINDER_SENT}</option>
            <option value="FINAL_NOTICE_SENT">{copy.silenceStates.FINAL_NOTICE_SENT}</option>
            <option value="PROLONGED_SILENCE">{copy.silenceStates.PROLONGED_SILENCE}</option>
          </select>
        </label>

        <label className="block text-xs">
          <span className="font-semibold text-slate-600 dark:text-slate-300">
            {copy.filterStageLabel}
          </span>
          <select
            aria-label={copy.filterStageLabel}
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <option value="ALL">{copy.filterStageAll}</option>
            <option value="0">{copy.stageLabel} 0</option>
            <option value="1">{copy.stageLabel} 1</option>
            <option value="2">{copy.stageLabel} 2</option>
            <option value="3">{copy.stageLabel} 3</option>
          </select>
        </label>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : loading ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-[#6554D0]" aria-hidden="true" />
        </div>
      ) : filteredCases.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8F7F4] px-4 py-8 text-center text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          {copy.emptyState}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
            <thead className="bg-[#F8F7F4] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th scope="col" className="px-3.5 py-2.5">{copy.colTicket}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colDepartmentCategory}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colWaitingDuration}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colLastResponse}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colStage}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colNextFollowUp}</th>
                <th scope="col" className="px-3.5 py-2.5">{copy.colSilenceState}</th>
                <th scope="col" className="px-3.5 py-2.5 text-right">{copy.colAction}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-[#111C33]">
              {filteredCases.map((item) => {
                const silenceState = item.silence_status ?? 'NONE';
                const isProlonged = silenceState === 'PROLONGED_SILENCE';
                return (
                  <tr
                    key={item.grievance_id}
                    className={
                      isProlonged ? 'bg-rose-50/45 dark:bg-rose-950/15' : undefined
                    }
                  >
                    <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-bold text-[#6554D0] dark:text-violet-300">
                      {item.public_reference}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <p className="font-semibold text-[#0F172A] dark:text-white">
                        {item.department_name || item.department_id}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.category_label || item.category_id}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-700 dark:text-slate-200">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        {formatWaitingDuration(
                          item.waiting_for_citizen_since,
                          copy.hoursSuffix,
                          copy.daysSuffix,
                          copy.justNow
                        )}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600 dark:text-slate-300">
                      {item.citizen_last_responded_at
                        ? new Date(item.citizen_last_responded_at).toLocaleString()
                        : copy.noResponseYet}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-semibold text-[#0F172A] dark:text-white">
                      {copy.stageLabel} {item.follow_up_stage ?? 0}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600 dark:text-slate-300">
                      {item.next_follow_up_at
                        ? new Date(item.next_follow_up_at).toLocaleString()
                        : copy.noFollowUpScheduled}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          isProlonged
                            ? 'border-rose-300 bg-rose-100 text-rose-900 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-200'
                            : silenceState === 'FINAL_NOTICE_SENT'
                              ? 'border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                              : 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {isProlonged ? (
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        ) : null}
                        {copy.silenceStates[silenceState] ?? silenceState}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                      <Link
                        to={`${caseLinkPrefix}/${encodeURIComponent(item.public_reference || item.grievance_id)}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        <span>{copy.inspectTicket}</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
