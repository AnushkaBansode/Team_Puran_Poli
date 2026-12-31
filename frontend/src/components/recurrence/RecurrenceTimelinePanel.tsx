import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  History,
  Layers,
  MapPin,
  MessageSquare,
  Repeat,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type {
  CrossCategoryAssociation,
  IncidentEpisode,
  RecurringHotspotResult,
  SupportingCaseReference,
} from '../../types/recurrence';
import { DataOriginBadge } from './RecurrenceBadges';
import type { RecurrenceCopy } from './recurrenceCopy';

function formatDate(iso: string | null, granularity?: 'timestamp' | 'date_only'): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  if (granularity === 'date_only') {
    return parsed.toISOString().slice(0, 10);
  }
  return parsed.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatMonthYear(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
  });
}

function EvidenceRecordCard({
  record,
  episodeNumber,
  highlighted,
  copy,
}: {
  record: SupportingCaseReference;
  episodeNumber: number;
  highlighted: boolean;
  copy: RecurrenceCopy;
}) {
  return (
    <li
      className={`ext6-card-hover rounded-xl border p-4 sm:p-5 text-xs space-y-3 transition ${
        highlighted
          ? 'border-[#6554D0] bg-violet-50/40 ring-1 ring-[#6554D0]/25 dark:border-violet-500 dark:bg-violet-950/25'
          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111C33]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-[#F8F7F4] px-2 py-0.5 text-[11px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {copy.episodeLabel} {episodeNumber}
          </span>
          <span className="font-mono text-xs font-bold text-[#6554D0] dark:text-violet-300">
            {record.public_reference}
          </span>
          <span className="rounded-full border border-slate-300 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            {record.status}
          </span>
          <DataOriginBadge origin={record.data_origin} />
          {record.date_granularity === 'date_only' && (
            <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
              (date-only)
            </span>
          )}
          {record.invalid_chronology && (
            <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
              Invalid date order excluded
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {record.locality}, {record.taluka}
        </span>
      </div>

      <p className="text-[13px] leading-relaxed text-[#0F172A] dark:text-slate-100">
        {record.summary_excerpt || 'No complaint summary provided.'}
      </p>

      <div className="grid grid-cols-1 gap-2 rounded-xl bg-[#F8F7F4] px-3 py-2.5 text-xs text-slate-700 sm:grid-cols-2 dark:bg-slate-900/70 dark:text-slate-200">
        <span className="inline-flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          Submitted: <strong className="font-semibold text-[#0F172A] dark:text-white">{formatDate(record.submitted_at, record.date_granularity)}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          Resolved:{' '}
          <strong className="font-semibold text-[#0F172A] dark:text-white">
            {record.resolution_recorded && record.resolved_at
              ? formatDate(record.resolved_at, record.date_granularity)
              : 'Not recorded'}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5 sm:col-span-2">
          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          Category: <span className="font-semibold text-[#0F172A] dark:text-slate-100">{record.category_label}</span>
        </span>
        {record.citizen_feedback && (
          <span className="inline-flex items-center gap-1.5 sm:col-span-2">
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
            Feedback: <span className="font-medium text-amber-900 dark:text-amber-200">{record.citizen_feedback}</span>
          </span>
        )}
      </div>

      {record.resolution_excerpt && (
        <p className="rounded-xl border border-indigo-200/90 bg-indigo-50/80 px-3 py-2 text-xs text-indigo-950 dark:border-indigo-800/50 dark:bg-indigo-950/30 dark:text-indigo-200">
          Recorded resolution note: {record.resolution_excerpt}
        </p>
      )}

      {record.status_history.length > 0 && (
        <details className="pt-0.5">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300">
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            {copy.statusHistoryLabel} ({record.status_history.length})
          </summary>
          <ul className="mt-2 space-y-1.5 border-l-2 border-violet-200 pl-3.5 dark:border-violet-800">
            {record.status_history.map((h, i) => (
              <li key={i} className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                <span className="font-semibold text-[#0F172A] dark:text-white">
                  {h.from_status ? `${h.from_status} → ` : ''}
                  {h.to_status}
                </span>{' '}
                · {formatDate(h.created_at, 'timestamp')} · {h.actor_type}
                {h.note_excerpt ? ` — ${h.note_excerpt}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function TimelineEpisodeNode({
  episode,
  isSelected,
  onToggleSelect,
  copy,
}: {
  episode: IncidentEpisode;
  isSelected: boolean;
  onToggleSelect: () => void;
  copy: RecurrenceCopy;
}) {
  const isDuplicateGroup = episode.grievance_count > 1;
  const dateGranularity = episode.has_date_only_records ? 'date_only' : 'timestamp';

  const nodeColor = episode.is_post_resolution_recurrence
    ? 'border-rose-500 bg-rose-50 text-rose-700 dark:border-rose-400 dark:bg-rose-950/60 dark:text-rose-200'
    : episode.resolution_recorded
      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-200'
      : 'border-[#6554D0] bg-violet-50 text-[#6554D0] dark:border-violet-400 dark:bg-violet-950/60 dark:text-violet-200';

  return (
    <button
      type="button"
      onClick={onToggleSelect}
      aria-pressed={isSelected}
      className={`ext6-card-hover flex w-full flex-col justify-between md:w-[220px] md:shrink-0 md:self-stretch text-left rounded-2xl border p-4 space-y-3 transition focus-visible:outline-2 focus-visible:outline-[#6554D0] ${
        isSelected
          ? 'border-[#6554D0] bg-white ring-2 ring-[#6554D0]/25 shadow-sm dark:border-violet-400 dark:bg-[#111C33]'
          : 'border-slate-200 bg-white shadow-2xs hover:border-violet-600/50 dark:border-slate-800 dark:bg-[#111C33]'
      }`}
    >
      <div className="w-full space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-extrabold ${nodeColor}`}
              >
                {episode.episode_number}
              </span>
              <p className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                {copy.episodeLabel} {episode.episode_number}
              </p>
            </div>
            <span className="shrink-0 rounded-md border border-slate-200 bg-[#F8F7F4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#6554D0] dark:border-slate-700 dark:bg-slate-800 dark:text-violet-300">
              {episode.persisted_incident_id ?? episode.episode_id}
            </span>
          </div>
          <p className="text-base font-bold leading-tight text-[#0F172A] dark:text-white">
            {formatMonthYear(episode.first_submitted_at)}
          </p>
        </div>

        {/* Dates & Resolution Milestone Indicator */}
        <div className="space-y-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
          <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
            {formatDate(episode.first_submitted_at, dateGranularity)}
            {episode.latest_submitted_at !== episode.first_submitted_at
              ? ` → ${formatDate(episode.latest_submitted_at, dateGranularity)}`
              : ''}
          </p>

          {episode.resolution_recorded && episode.latest_resolved_at ? (
            <div className="flex w-full items-start gap-2 rounded-xl border border-indigo-300/90 bg-indigo-50/90 px-3 py-2 text-xs font-semibold leading-snug text-indigo-950 dark:border-indigo-700/60 dark:bg-indigo-950/40 dark:text-indigo-200">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-700 dark:text-indigo-300" aria-hidden="true" />
              <span>
                {copy.resolutionRecordedLabel}:{' '}
                {formatDate(episode.latest_resolved_at, dateGranularity)}
              </span>
            </div>
          ) : (
            <div className="flex w-full items-start gap-2 rounded-xl border border-amber-300/90 bg-amber-50/90 px-3 py-2 text-xs font-semibold leading-snug text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <span>{copy.noResolutionRecorded}</span>
            </div>
          )}
        </div>

        {/* Compact Duplicate / Post-Repair / Reopen Badges */}
        <div className="flex flex-wrap gap-1.5">
          {isDuplicateGroup && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-900 dark:border-sky-700/50 dark:bg-sky-950/40 dark:text-sky-200">
              <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
              {episode.grievance_count} reports ({episode.duplicate_report_count} {copy.duplicateBadge})
            </span>
          )}
          {episode.is_post_resolution_recurrence && (
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-900 dark:border-rose-700/50 dark:bg-rose-950/40 dark:text-rose-200">
              {copy.postRepairBadge}
            </span>
          )}
          {episode.has_reopened_grievance && (
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-900 dark:border-violet-700/50 dark:bg-violet-950/40 dark:text-violet-200">
              <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
              {copy.reopenedBadge}
            </span>
          )}
        </div>
      </div>

      {!episode.physical_repair_verified && episode.resolution_recorded && (
        <p className="w-full rounded-lg border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-amber-900 dark:border-amber-700/40 dark:bg-amber-950/25 dark:text-amber-200">
          {copy.repairNotVerified}
        </p>
      )}
    </button>
  );
}

function TimelineConnector({
  nextEpisode,
  copy,
}: {
  nextEpisode: IncidentEpisode;
  copy: RecurrenceCopy;
}) {
  const hasInterval =
    nextEpisode.is_post_resolution_recurrence && nextEpisode.days_since_prior_resolution !== null;

  return (
    <div className="flex flex-col md:w-[144px] md:shrink-0 md:self-center items-center justify-center gap-2 py-2 md:py-0 md:px-1.5">
      {/* Vertical accent line on mobile, horizontal line on desktop */}
      <div
        className={`h-4 w-0.5 md:h-0.5 md:w-full ${
          hasInterval ? 'bg-rose-400/85 dark:bg-rose-500/65' : 'bg-slate-300 dark:bg-slate-700'
        }`}
        aria-hidden="true"
      />
      {hasInterval ? (
        <span
          role="note"
          className="inline-flex max-w-full flex-col items-center justify-center gap-1 rounded-xl border border-rose-300 border-l-4 border-l-rose-600 bg-rose-50/95 px-3 py-2 text-center text-xs font-bold leading-snug text-rose-950 shadow-xs ring-1 ring-rose-200/70 dark:border-rose-500/50 dark:border-l-rose-400 dark:bg-rose-950/55 dark:text-rose-100 dark:ring-rose-500/20"
        >
          <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300" aria-hidden="true">
            <Repeat className="h-3.5 w-3.5" />
            <ArrowRight className="hidden h-3.5 w-3.5 md:inline" />
            <ArrowDown className="h-3.5 w-3.5 md:hidden" />
          </span>
          <span>
            {copy.returnGapPrefix} {nextEpisode.days_since_prior_resolution} {copy.returnGapSuffix}
          </span>
        </span>
      ) : nextEpisode.is_uncertain_boundary ? (
        <span
          role="note"
          className="inline-flex max-w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-center text-[11px] font-semibold leading-snug text-amber-950 shadow-2xs dark:border-amber-600/40 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{copy.boundaryBadge}</span>
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-600 shadow-2xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          <ArrowRight className="hidden h-3.5 w-3.5 md:inline" aria-hidden="true" />
          <ArrowDown className="h-3.5 w-3.5 md:hidden" aria-hidden="true" />
          <span>Next episode</span>
        </span>
      )}
      <div
        className={`h-4 w-0.5 md:h-0.5 md:w-full ${
          hasInterval ? 'bg-rose-400/85 dark:bg-rose-500/65' : 'bg-slate-300 dark:bg-slate-700'
        }`}
        aria-hidden="true"
      />
    </div>
  );
}

function CrossCategoryGraph({
  hotspot,
  copy,
}: {
  hotspot: RecurringHotspotResult;
  copy: RecurrenceCopy;
}) {
  const [selectedAssocIdx, setSelectedAssocIdx] = useState(0);
  const associations: CrossCategoryAssociation[] = hotspot.cross_category_associations;
  const activeAssoc = associations[selectedAssocIdx] ?? associations[0];

  if (associations.length === 0) return null;

  return (
    <section
      aria-label={copy.crossCategoryTitle}
      className="rounded-2xl border border-slate-200 bg-[#F8F7F4] p-4 sm:p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900/55"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
            <GitBranch className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
            {copy.crossCategoryTitle}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {copy.crossCategoryNote}
          </p>
        </div>
        <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
          {copy.causalityUnconfirmed}
        </span>
      </div>

      {/* Connected Node Relationship Graph */}
      <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1.35fr]">
        {/* Primary Hotspot Node */}
        <div className="rounded-xl border-2 border-[#6554D0] bg-white p-3.5 shadow-2xs dark:border-violet-500 dark:bg-[#111C33]">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#6554D0] dark:text-violet-300">
            Primary Hotspot Category
          </p>
          <p className="mt-1 text-sm font-bold text-[#0F172A] dark:text-white">
            {hotspot.primary_category_label}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <span className="rounded bg-[#F8F7F4] px-1.5 py-0.5 font-mono font-semibold text-[#0F172A] dark:bg-slate-800 dark:text-slate-200">
              {hotspot.primary_category_id}
            </span>
            {hotspot.departments_involved.map((d) => (
              <span
                key={d}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Dept: {d}
              </span>
            ))}
          </div>
        </div>

        {/* Dashed Unconfirmed Relationship Bridge */}
        <div className="flex md:flex-col items-center justify-center gap-1.5 px-2 py-1 text-center">
          <div
            className="h-6 w-0.5 border-l-2 border-dashed border-amber-500 md:h-0.5 md:w-24 md:border-l-0 md:border-t-2"
            aria-hidden="true"
          />
          <span className="rounded-full border border-dashed border-amber-400 bg-amber-50/90 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/40 dark:text-amber-200">
            Possible association
            {activeAssoc ? ` · ${activeAssoc.min_temporal_gap_days}d gap` : ''}
          </span>
          <div
            className="h-6 w-0.5 border-l-2 border-dashed border-amber-500 md:h-0.5 md:w-24 md:border-l-0 md:border-t-2"
            aria-hidden="true"
          />
        </div>

        {/* Related Category Nodes */}
        <div className="space-y-2.5">
          {associations.map((assoc, idx) => {
            const active = idx === selectedAssocIdx;
            return (
              <button
                key={`${assoc.related_category_id}-${assoc.relationship_label}`}
                type="button"
                onClick={() => setSelectedAssocIdx(idx)}
                aria-pressed={active}
                className={`ext6-card-hover w-full rounded-xl border p-3.5 text-left text-xs space-y-1.5 transition ${
                  active
                    ? 'border-amber-400 bg-white ring-2 ring-amber-400/20 shadow-2xs dark:border-amber-500 dark:bg-[#111C33]'
                    : 'border-slate-200 bg-white/85 hover:border-amber-300 dark:border-slate-800 dark:bg-[#111C33]/80'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#0F172A] dark:text-white">
                    {assoc.related_category_label}
                  </span>
                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
                    {assoc.related_category_id}
                    {assoc.related_department_id ? ` · ${assoc.related_department_id}` : ''}
                  </span>
                </div>
                <p className="font-semibold text-[#6554D0] dark:text-violet-300">
                  {assoc.relationship_label}
                </p>
                <p className="text-slate-600 dark:text-slate-300">{assoc.rationale}</p>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Refs: {assoc.supporting_grievance_refs.join(', ')} · Min gap:{' '}
                  {assoc.min_temporal_gap_days}d
                  {assoc.related_department_id ? ` · Dept: ${assoc.related_department_id}` : ''}
                </p>
                <p className="text-[11px] italic text-amber-800 dark:text-amber-300">
                  {assoc.uncertainty_note}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function RecurrenceTimelinePanel({
  hotspot,
  copy,
}: {
  hotspot: RecurringHotspotResult;
  copy: RecurrenceCopy;
}) {
  const [focusedEpisodeNumber, setFocusedEpisodeNumber] = useState<number | null>(null);

  useEffect(() => {
    setFocusedEpisodeNumber(null);
  }, [hotspot.hotspot_id]);

  const evidenceRecords = useMemo(() => {
    const flattened: Array<{ episodeNumber: number; record: SupportingCaseReference }> = [];
    for (const ep of hotspot.chronological_incidents) {
      if (focusedEpisodeNumber !== null && ep.episode_number !== focusedEpisodeNumber) {
        continue;
      }
      for (const rec of ep.grievances) {
        flattened.push({ episodeNumber: ep.episode_number, record: rec });
      }
    }
    return flattened;
  }, [focusedEpisodeNumber, hotspot.chronological_incidents]);

  return (
    <div className="space-y-6">
      {/* Section 2: Interactive Visual Incident Timeline */}
      <section className="space-y-3" aria-label={copy.timelineHeading}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {copy.timelineHeading}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {copy.timelineSub}
            </p>
          </div>
          {focusedEpisodeNumber !== null && (
            <button
              type="button"
              onClick={() => setFocusedEpisodeNumber(null)}
              className="text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
            >
              Show all episodes ({hotspot.chronological_incidents.length})
            </button>
          )}
        </div>

        {hotspot.recurrence_status === 'SINGLE_INCIDENT_CLUSTER' && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-900 dark:border-sky-700/50 dark:bg-sky-950/35 dark:text-sky-200">
            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.singleIncidentNote}</span>
          </div>
        )}

        {/* Horizontal Diagram on md+ / Vertical Diagram on Mobile */}
        <div className="rounded-2xl border border-slate-200 bg-[#F8F7F4] p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900/55">
          <div className="md:overflow-x-auto md:pb-1">
            <div className="flex flex-col gap-1.5 md:mx-auto md:w-fit md:flex-row md:items-stretch md:gap-0">
              {hotspot.chronological_incidents.map((ep, idx) => (
                <div
                  key={ep.episode_id}
                  className="flex flex-col md:flex-row md:items-stretch md:shrink-0"
                >
                  <TimelineEpisodeNode
                    episode={ep}
                    isSelected={focusedEpisodeNumber === ep.episode_number}
                    onToggleSelect={() =>
                      setFocusedEpisodeNumber((cur) =>
                        cur === ep.episode_number ? null : ep.episode_number
                      )
                    }
                    copy={copy}
                  />
                  {idx < hotspot.chronological_incidents.length - 1 && (
                    <TimelineConnector
                      nextEpisode={hotspot.chronological_incidents[idx + 1]}
                      copy={copy}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Compact Evidence Records */}
      <section className="space-y-3" aria-label="Supporting grievance evidence records">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Evidence Records ({evidenceRecords.length})
          </h3>
          {hotspot.chronological_incidents.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter evidence by episode">
              <button
                type="button"
                onClick={() => setFocusedEpisodeNumber(null)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  focusedEpisodeNumber === null
                    ? 'bg-[#0F172A] text-white dark:bg-violet-600'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                All episodes
              </button>
              {hotspot.chronological_incidents.map((ep) => (
                <button
                  key={ep.episode_id}
                  type="button"
                  onClick={() =>
                    setFocusedEpisodeNumber((cur) =>
                      cur === ep.episode_number ? null : ep.episode_number
                    )
                  }
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    focusedEpisodeNumber === ep.episode_number
                      ? 'bg-[#6554D0] text-white dark:bg-violet-600'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {copy.episodeLabel} {ep.episode_number} ({ep.grievance_count})
                </button>
              ))}
            </div>
          )}
        </div>

        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {evidenceRecords.map(({ episodeNumber, record }) => (
            <EvidenceRecordCard
              key={`${record.source_kind}-${record.grievance_id}`}
              record={record}
              episodeNumber={episodeNumber}
              highlighted={focusedEpisodeNumber === episodeNumber}
              copy={copy}
            />
          ))}
        </ul>
      </section>

      {/* Section 6: Potential Cross-Category Associations Graph */}
      <CrossCategoryGraph hotspot={hotspot} copy={copy} />

      {/* Section 4 & 5: Observed Facts vs Inferred Grouping + Uncertainty Panel */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs space-y-3 dark:border-slate-800 dark:bg-[#111C33]">
          <div className="space-y-1.5">
            <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
              <span className="h-2 w-2 rounded-full bg-[#6554D0]" aria-hidden="true" />
              {copy.observedFactsTitle}
            </p>
            <ul className="list-disc space-y-1 pl-4 text-slate-700 dark:text-slate-300">
              {hotspot.evidence.observed_facts.map((fact, idx) => (
                <li key={idx}>{fact}</li>
              ))}
            </ul>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-1.5 dark:border-slate-800">
            <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
              <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden="true" />
              {copy.inferredTitle}
            </p>
            <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
              {hotspot.evidence.inferred_relationships.map((rel, idx) => (
                <li key={idx}>{rel}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-300/80 bg-amber-50/65 p-4 text-xs space-y-3 dark:border-amber-600/35 dark:bg-amber-950/25">
          <div className="space-y-1.5">
            <p className="inline-flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              {copy.uncertaintyTitle}
            </p>
            {hotspot.evidence.uncertainty_explanations.length > 0 ? (
              <ul className="list-disc space-y-1 pl-4 text-amber-900/90 dark:text-amber-100/85">
                {hotspot.evidence.uncertainty_explanations.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-amber-900/80 dark:text-amber-100/80">
                No timestamp or linkage uncertainty flags raised on current records.
              </p>
            )}
          </div>

          <div className="border-t border-amber-200/80 pt-3 space-y-1.5 dark:border-amber-700/40">
            <p className="font-bold text-amber-950 dark:text-amber-200">
              {copy.missingEvidenceTitle}
            </p>
            <ul className="list-disc space-y-1 pl-4 text-amber-900/90 dark:text-amber-100/85">
              {hotspot.evidence.missing_evidence.map((m, idx) => (
                <li key={idx}>{m}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
