import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import type { PromiseDisplayStatus } from '../../types/promise';
import type { PromiseCopy } from './promiseCopy';

interface PromiseStatusBadgeProps {
  status: PromiseDisplayStatus;
  copy: PromiseCopy;
}

const STYLES: Record<PromiseDisplayStatus, string> = {
  PENDING:
    'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  APPROACHING_DEADLINE:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/45 dark:text-amber-200',
  OVERDUE:
    'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-600/45 dark:bg-rose-950/50 dark:text-rose-200',
  FULFILLED:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-600/40 dark:bg-emerald-950/45 dark:text-emerald-200',
  CANCELLED:
    'border-slate-300 bg-slate-200/70 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400',
};

export function PromiseStatusBadge({ status, copy }: PromiseStatusBadgeProps) {
  const Icon =
    status === 'FULFILLED'
      ? CheckCircle2
      : status === 'OVERDUE'
        ? AlertTriangle
        : status === 'APPROACHING_DEADLINE'
          ? Clock
          : status === 'CANCELLED'
            ? XCircle
            : RefreshCw;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STYLES[status]}`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      <span>{copy.statusLabels[status] ?? status}</span>
    </span>
  );
}
