import { AlertOctagon, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { TaskTransferRecordOut, TransferOutcome } from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

export interface TaskTransferHistoryProps {
  transfers: TaskTransferRecordOut[];
  departmentNames?: Record<string, string>;
  ownerNames?: Record<string, string>;
  compact?: boolean;
}

export function TaskTransferHistory({
  transfers,
  departmentNames = {},
  ownerNames = {},
  compact = false,
}: TaskTransferHistoryProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const ordered = [...transfers].sort((a, b) => a.seq_num - b.seq_num);

  if (ordered.length === 0) {
    return (
      <p className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
        {copy.historyEmpty}
      </p>
    );
  }

  const outcomeStyle: Record<TransferOutcome, string> = {
    TRANSFERRED:
      'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
    BLOCKED_LOOP_DETECTED:
      'border-red-300 bg-red-50 text-red-900 dark:border-red-700/70 dark:bg-red-950/50 dark:text-red-200',
    RESOLVED_BY_SENIOR_OFFICER:
      'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/50 dark:text-emerald-200',
  };

  const renderIcon = (outcome: TransferOutcome) => {
    if (outcome === 'BLOCKED_LOOP_DETECTED') {
      return <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />;
    }
    if (outcome === 'RESOLVED_BY_SENIOR_OFFICER') {
      return <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />;
    }
    return <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />;
  };

  return (
    <section aria-label={copy.historyTitle} className="space-y-1.5">
      {!compact && (
        <h5 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
          {copy.historyTitle}
        </h5>
      )}
      <div className="overflow-x-auto rounded border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900">
        <table className="w-full min-w-[600px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <th className="px-2.5 py-1.5">{copy.historySeqLabel}</th>
              <th className="px-2.5 py-1.5">{copy.departmentLabel}</th>
              <th className="px-2.5 py-1.5">{copy.statusLabel}</th>
              <th className="px-2.5 py-1.5">{copy.transferReasonLabel}</th>
              <th className="px-2.5 py-1.5">{copy.historyActorLabel}</th>
              <th className="px-2.5 py-1.5">{copy.historyEpochLabel}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/80">
            {ordered.map((record) => {
              const fromDept = departmentNames[record.from_department_id] ?? record.from_department_id;
              const toDept = departmentNames[record.to_department_id] ?? record.to_department_id;
              const toOwner = record.to_owner_staff_id
                ? ownerNames[record.to_owner_staff_id] ?? record.to_owner_staff_id
                : null;
              const timestamp = new Date(record.created_at);
              const formattedTime = Number.isNaN(timestamp.getTime())
                ? record.created_at
                : timestamp.toLocaleString(undefined, {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });

              return (
                <tr
                  key={record.transfer_id}
                  data-testid={`transfer-record-${record.seq_num}`}
                  className={
                    record.outcome === 'BLOCKED_LOOP_DETECTED'
                      ? 'bg-red-50/55 dark:bg-red-950/25'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }
                >
                  <td className="px-2.5 py-2 font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                    #{record.seq_num}
                  </td>
                  <td className="px-2.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span>{fromDept}</span>
                      <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                      <span>{toDept}</span>
                    </span>
                    {toOwner && (
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {toOwner}
                      </div>
                    )}
                  </td>
                  <td className="px-2.5 py-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${outcomeStyle[record.outcome]}`}
                    >
                      {renderIcon(record.outcome)}
                      {copy.transferOutcomeLabels[record.outcome]}
                    </span>
                  </td>
                  <td className="px-2.5 py-2 text-slate-700 dark:text-slate-300">
                    <div>{record.reason}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formattedTime}
                    </div>
                  </td>
                  <td className="px-2.5 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                    {record.actor_id} ({record.actor_type})
                  </td>
                  <td className="px-2.5 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {record.progress_epoch_at_transfer}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
