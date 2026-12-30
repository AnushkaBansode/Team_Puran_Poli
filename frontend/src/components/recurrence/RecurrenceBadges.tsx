import {
  AlertCircle,
  AlertTriangle,
  HelpCircle,
  Layers,
  Repeat,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type {
  EvidenceQuality,
  RecurrenceStatus,
  RecurrenceStrengthIndicator,
} from '../../types/recurrence';
import type { RecurrenceCopy } from './recurrenceCopy';

const STATUS_STYLE: Record<RecurrenceStatus, string> = {
  RECURRING_AFTER_REPAIR:
    'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-200',
  DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200',
  SINGLE_INCIDENT_CLUSTER:
    'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-200',
  REOPENED_SINGLE_INCIDENT:
    'border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-200',
  UNCERTAIN_BOUNDARY:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200',
  INSUFFICIENT_EVIDENCE:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-500/40 dark:bg-slate-500/15 dark:text-slate-300',
};

export function RecurrenceStatusBadge({
  status,
  copy,
}: {
  status: RecurrenceStatus;
  copy: RecurrenceCopy;
}) {
  const Icon =
    status === 'RECURRING_AFTER_REPAIR'
      ? Repeat
      : status === 'SINGLE_INCIDENT_CLUSTER'
        ? Layers
        : status === 'REOPENED_SINGLE_INCIDENT'
          ? RotateCcw
          : status === 'UNCERTAIN_BOUNDARY' || status === 'DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION'
            ? AlertTriangle
            : HelpCircle;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STATUS_STYLE[status]}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{copy.statusLabels[status]}</span>
    </span>
  );
}

const QUALITY_STYLE: Record<EvidenceQuality, string> = {
  HIGH: 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-200',
  MEDIUM: 'border-violet-200 bg-violet-50 text-[#6554D0] dark:border-violet-500/35 dark:bg-violet-500/15 dark:text-violet-200',
  LOW: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200',
  INSUFFICIENT: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-500/35 dark:bg-slate-500/15 dark:text-slate-300',
};

export function EvidenceQualityBadge({ quality }: { quality: EvidenceQuality }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${QUALITY_STYLE[quality]}`}
    >
      {quality === 'HIGH' ? (
        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>Evidence: {quality}</span>
    </span>
  );
}

export function StrengthIndicatorBadge({
  indicator,
}: {
  indicator: RecurrenceStrengthIndicator;
}) {
  if (indicator === 'NONE') return null;
  const cls =
    indicator === 'HIGH'
      ? 'border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/20 dark:text-rose-200'
      : indicator === 'MODERATE'
        ? 'border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/20 dark:text-amber-200'
        : 'border border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/20 dark:text-sky-200';
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cls}`}>
      {indicator} pattern
    </span>
  );
}

export function DataOriginBadge({ origin }: { origin: string }) {
  const isSynthetic = /synthetic|demo|mock/i.test(origin);
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
        isSynthetic
          ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200'
          : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200'
      }`}
    >
      {origin}
    </span>
  );
}
