import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Handshake, RefreshCw, XCircle } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { ActorType } from '../../types/grievance';
import type {
  CivicPromise,
  PromiseDisplayStatus,
  PromiseMonitoringResponse,
} from '../../types/promise';
import { promiseService } from '../../services/promiseService';
import { PromiseActionModal } from './PromiseActionModal';
import { formatIstDateTime, formatSweepSummary, getPromiseCopy } from './promiseCopy';
import { PromiseStatusBadge } from './PromiseStatusBadge';

interface PromiseMonitoringPanelProps {
  scope: 'department' | 'district';
  departmentId?: string;
  authRole?: ActorType;
  canRunSweep?: boolean;
  canCancel?: boolean;
}

function fmtPct(val?: number | null): string {
  return typeof val === 'number' ? `${val.toFixed(1)}%` : '—';
}

export function PromiseMonitoringPanel({
  scope,
  departmentId,
  authRole = 'SUPERVISOR',
  canRunSweep = false,
  canCancel = false,
}: PromiseMonitoringPanelProps) {
  const { language } = useLanguage();
  const copy = getPromiseCopy(language);

  const [data, setData] = useState<PromiseMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | PromiseDisplayStatus>('ALL');
  const [sweeping, setSweeping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CivicPromise | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res =
        scope === 'district'
          ? await promiseService.getDistrictMonitoring({ department_id: departmentId, limit: 50 })
          : await promiseService.getDepartmentMonitoring(
              { department_id: departmentId, limit: 50 },
              authRole
            );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [scope, departmentId, authRole, copy.loadError]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSweep = async () => {
    setSweeping(true);
    setNotice(null);
    try {
      const res = await promiseService.triggerSweep();
      setNotice(
        formatSweepSummary(copy, {
          scanned: res.scanned_count,
          overdue: res.overdue_alerts_created,
          approaching: res.approaching_alerts_created,
        })
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setSweeping(false);
    }
  };

  const filteredQueue = useMemo(() => {
    const rows = data?.attention_queue ?? [];
    if (statusFilter === 'ALL') return rows;
    return rows.filter((r) => r.display_status === statusFilter);
  }, [data, statusFilter]);

  const stats = data?.stats;

  return (
    <section
      aria-label={scope === 'district' ? copy.monitoringDistrictTitle : copy.monitoringDeptTitle}
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Handshake className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {scope === 'district' ? copy.monitoringDistrictTitle : copy.monitoringDeptTitle}
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{copy.monitoringSubtitle}</p>
        </div>

        {scope === 'district' && canRunSweep && (
          <button
            type="button"
            disabled={sweeping}
            onClick={() => void handleSweep()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${sweeping ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{sweeping ? copy.sweeping : copy.runSweepBtn}</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-700/40 dark:bg-emerald-950/45 dark:text-emerald-200"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-600/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-800 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
          >
            {copy.retryBtn}
          </button>
        </div>
      ) : stats ? (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
            {[
              { label: copy.totalLabel, value: stats.total_confirmed, accent: 'border-l-[#0F172A]' },
              { label: copy.fulfilmentRate, value: fmtPct(stats.fulfilment_rate_pct), accent: 'border-l-[#0F766E]' },
              { label: copy.originalCompliance, value: fmtPct(stats.original_deadline_compliance_pct), accent: 'border-l-amber-600' },
              { label: copy.currentCompliance, value: fmtPct(stats.current_deadline_compliance_pct), accent: 'border-l-sky-600' },
              { label: copy.overdueWithinSlaMetric, value: stats.overdue_within_grievance_sla_count, accent: 'border-l-rose-600' },
            ].map((k) => (
              <div
                key={k.label}
                className={`rounded-xl border border-l-4 border-slate-200 bg-[#F8F7F4] px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900 ${k.accent}`}
              >
                <p className="text-lg font-bold text-[#0F172A] dark:text-white">{k.value}</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">{k.label}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span>{copy.pendingLabel}: <strong>{stats.pending_count}</strong></span>
            <span>· {copy.approachingLabel}: <strong>{stats.approaching_count}</strong></span>
            <span>· {copy.overdueLabel}: <strong className="text-rose-700 dark:text-rose-300">{stats.overdue_count}</strong></span>
            <span>· {copy.fulfilledLabel}: <strong className="text-emerald-700 dark:text-emerald-300">{stats.fulfilled_count}</strong></span>
            <span>· {copy.revisedLabel}: <strong>{stats.revised_count}</strong></span>
            <span>· {copy.repeatedRevisionsLabel}: <strong>{stats.repeated_revision_count}</strong></span>
            <span>· {copy.cancelledLabel}: <strong>{stats.cancelled_count}</strong></span>
          </div>

          {/* District Department Breakdown Table */}
          {scope === 'district' && data.department_breakdown.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                {copy.deptBreakdownTitle}
              </h3>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Department</th>
                      <th className="px-3 py-2 font-semibold">{copy.totalLabel}</th>
                      <th className="px-3 py-2 font-semibold">{copy.overdueLabel}</th>
                      <th className="px-3 py-2 font-semibold">{copy.fulfilmentRate}</th>
                      <th className="px-3 py-2 font-semibold">{copy.originalCompliance}</th>
                      <th className="px-3 py-2 font-semibold">{copy.overdueWithinSlaMetric}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.department_breakdown.map((row) => (
                      <tr key={row.department_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-semibold text-[#0F172A] dark:text-white">
                          {row.department_name}
                        </td>
                        <td className="px-3 py-2">{row.stats.total_confirmed}</td>
                        <td className="px-3 py-2 font-semibold text-rose-700 dark:text-rose-300">
                          {row.stats.overdue_count}
                        </td>
                        <td className="px-3 py-2">{fmtPct(row.stats.fulfilment_rate_pct)}</td>
                        <td className="px-3 py-2">{fmtPct(row.stats.original_deadline_compliance_pct)}</td>
                        <td className="px-3 py-2">{row.stats.overdue_within_grievance_sla_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Overdue & Approaching Attention Queue */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                {copy.attentionQueueTitle} ({filteredQueue.length})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'OVERDUE', 'APPROACHING_DEADLINE'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      statusFilter === st
                        ? 'bg-[#0F172A] text-white dark:bg-teal-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {st === 'ALL' ? copy.allFilter : copy.statusLabels[st]}
                  </button>
                ))}
              </div>
            </div>

            {filteredQueue.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 px-4 py-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                {copy.noAttentionItems}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Case</th>
                      <th className="px-3 py-2 font-semibold">{copy.actionFieldLabel}</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">{copy.currentDeadline}</th>
                      <th className="px-3 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredQueue.map((p) => (
                      <tr key={p.promise_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono font-semibold text-[#0F172A] dark:text-teal-300">
                          {p.public_reference}
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium text-[#0F172A] dark:text-white">
                            {p.action_text}
                          </p>
                          {p.indicators.overdue_within_grievance_sla && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              {copy.overdueWithinSlaBadge}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <PromiseStatusBadge status={p.display_status} copy={copy} />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[11px]">
                          {formatIstDateTime(p.due_at)}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              to={`/officer/grievance-details/${encodeURIComponent(p.public_reference)}`}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F172A] hover:border-teal-600 hover:text-[#0F766E] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              {copy.inspectGrievance}
                            </Link>
                            {canCancel && p.status === 'PENDING' && (
                              <button
                                type="button"
                                onClick={() => setCancelTarget(p)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-900 hover:bg-rose-100 dark:border-rose-700/40 dark:bg-rose-950/45 dark:text-rose-200"
                              >
                                <XCircle className="h-3 w-3" aria-hidden="true" />
                                {copy.cancelBtn}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {copy.simulatedDeliveryNote}
          </p>
        </>
      ) : null}

      {cancelTarget && (
        <PromiseActionModal
          mode="cancel"
          promise={cancelTarget}
          authRole={authRole}
          copy={copy}
          onClose={() => setCancelTarget(null)}
          onSuccess={(msg) => {
            setCancelTarget(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
    </section>
  );
}
