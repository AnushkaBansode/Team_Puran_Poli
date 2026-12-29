import {
  AlertTriangle,
  ArrowDown,
  Calendar,
  CheckCircle2,
  GitBranch,
  History,
  Info,
  Layers,
  MapPin,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { IncidentEpisode, RecurringHotspotResult } from '../../types/recurrence';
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

function EpisodeCard({
  episode,
  copy,
}: {
  episode: IncidentEpisode;
  copy: RecurrenceCopy;
}) {
  const isDuplicateGroup = episode.grievance_count > 1;
  return (
    <div className="space-y-2.5">
      {/* Explicit divider distinguishing post-repair recurrence from same-incident duplicates */}
      {episode.is_post_resolution_recurrence && episode.days_since_prior_resolution !== null && (
        <div
          role="note"
          className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-rose-300/80 bg-rose-50/90 px-3 py-2 text-xs font-semibold text-rose-800 dark:border-rose-400/35 dark:bg-rose-950/35 dark:text-rose-200"
        >
          <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {copy.returnGapPrefix} <strong>{episode.days_since_prior_resolution}</strong>{' '}
            {copy.returnGapSuffix}
          </span>
          {episode.prior_resolved_incident_ref && (
            <span className="font-mono text-[11px] opacity-85">
              (after {episode.prior_resolved_incident_ref})
            </span>
          )}
        </div>
      )}

      {episode.is_uncertain_boundary && (
        <div
          role="note"
          className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-300/80 bg-amber-50/90 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-400/35 dark:bg-amber-950/35 dark:text-amber-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{copy.boundaryBadge}</span>
        </div>
      )}

      <article className="rounded-2xl border border-slate-200 bg-[#F8F7F4] p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900/60">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {copy.episodeLabel} {episode.episode_number}
              </h4>
              <span className="rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200">
                {episode.persisted_incident_id ?? episode.episode_id}
              </span>
              {isDuplicateGroup && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 dark:border-sky-400/35 dark:bg-sky-500/15 dark:text-sky-200">
                  <Layers className="h-3 w-3" aria-hidden="true" />
                  {episode.grievance_count} reports ({episode.duplicate_report_count} {copy.duplicateBadge})
                </span>
              )}
              {episode.has_reopened_grievance && (
                <span className="inline-flex items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:border-teal-500/35 dark:bg-teal-500/15 dark:text-teal-200">
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  {copy.reopenedBadge}
                </span>
              )}
              {episode.is_post_resolution_recurrence && (
                <span className="rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-200">
                  {copy.postRepairBadge}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-[#D8DCEB]/75">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3 w-3" aria-hidden="true" />
                {formatDate(episode.first_submitted_at, episode.has_date_only_records ? 'date_only' : 'timestamp')}
                {episode.latest_submitted_at !== episode.first_submitted_at
                  ? ` → ${formatDate(episode.latest_submitted_at, episode.has_date_only_records ? 'date_only' : 'timestamp')}`
                  : ''}
              </span>
              {episode.resolution_recorded && episode.latest_resolved_at ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  {copy.resolutionRecordedLabel}:{' '}
                  {formatDate(episode.latest_resolved_at, episode.has_date_only_records ? 'date_only' : 'timestamp')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-[#D8DCEB]/65">
                  <Info className="h-3 w-3" aria-hidden="true" />
                  {copy.noResolutionRecorded}
                </span>
              )}
            </div>
          </div>

          <span className="rounded-md border border-slate-200 bg-white/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-violet-400/20 dark:bg-[#0B1026]/60 dark:text-[#D8DCEB]/75">
            Link: {episode.link_source.replace(/_/g, ' ')}
          </span>
        </header>

        {!episode.physical_repair_verified && episode.resolution_recorded && (
          <p className="text-[11px] italic text-amber-800 dark:text-amber-300">
            {copy.repairNotVerified}
          </p>
        )}

        {/* Individual supporting grievances inside this episode (no citizen PII exposed) */}
        <ul className="space-y-2" aria-label={`Grievances in episode ${episode.episode_number}`}>
          {episode.grievances.map((g) => (
            <li
              key={`${g.source_kind}-${g.grievance_id}`}
              className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1.5 dark:border-slate-800 dark:bg-[#111C33]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-[#0F766E] dark:text-teal-300">
                    {g.public_reference}
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {g.status}
                  </span>
                  <DataOriginBadge origin={g.data_origin} />
                  {g.date_granularity === 'date_only' && (
                    <span className="text-[10px] text-amber-700 dark:text-amber-300">
                      (date-only)
                    </span>
                  )}
                  {g.invalid_chronology && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                      Invalid date order excluded
                    </span>
                  )}
                </div>

                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-[#D8DCEB]/70">
                  <MapPin className="h-3 w-3" aria-hidden="true" />
                  {g.locality}, {g.taluka}
                </span>
              </div>

              <p className="text-slate-700 dark:text-[#D8DCEB]/90">
                {g.summary_excerpt || 'No complaint summary provided.'}
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-[#D8DCEB]/70">
                <span>Submitted: {formatDate(g.submitted_at, g.date_granularity)}</span>
                <span>
                  Resolved:{' '}
                  {g.resolution_recorded && g.resolved_at
                    ? formatDate(g.resolved_at, g.date_granularity)
                    : 'Not recorded'}
                </span>
                <span>Category: {g.category_label}</span>
                {g.citizen_feedback && <span>Feedback: {g.citizen_feedback}</span>}
              </div>

              {g.resolution_excerpt && (
                <p className="rounded-lg bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                  Recorded resolution note: {g.resolution_excerpt}
                </p>
              )}

              {g.status_history.length > 0 && (
                <details className="pt-1">
                  <summary className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#0F766E] hover:underline dark:text-teal-300">
                    <History className="h-3 w-3" aria-hidden="true" />
                    {copy.statusHistoryLabel} ({g.status_history.length})
                  </summary>
                  <ul className="mt-1.5 space-y-1 border-l-2 border-teal-200 pl-3 dark:border-teal-800">
                    {g.status_history.map((h, i) => (
                      <li key={i} className="text-[11px] text-slate-600 dark:text-[#D8DCEB]/75">
                        <span className="font-semibold">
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
          ))}
        </ul>

        {episode.uncertainty_flags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {episode.uncertainty_flags.map((flag) => (
              <span
                key={flag}
                className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200"
              >
                {flag.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
        )}
      </article>
    </div>
  );
}

export function RecurrenceTimelinePanel({
  hotspot,
  copy,
}: {
  hotspot: RecurringHotspotResult;
  copy: RecurrenceCopy;
}) {
  return (
    <div className="space-y-5">
      {/* Explanation & why recurrence was (or was not) identified */}
      <div className="rounded-2xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs space-y-2 dark:border-slate-800 dark:bg-slate-900/60">
        <p className="font-semibold text-[#0F172A] dark:text-white">{hotspot.explanation}</p>
        <p className="text-slate-600 dark:text-slate-300">{hotspot.indicator_basis}</p>
        {hotspot.recurrence_status === 'SINGLE_INCIDENT_CLUSTER' && (
          <p className="inline-flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-300">
            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {copy.singleIncidentNote}
          </p>
        )}
      </div>

      {/* Chronological Episodes */}
      <section className="space-y-3" aria-label={copy.timelineHeading}>
        <div>
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            {copy.timelineHeading}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{copy.timelineSub}</p>
        </div>

        <div className="space-y-3">
          {hotspot.chronological_incidents.map((ep) => (
            <EpisodeCard key={ep.episode_id} episode={ep} copy={copy} />
          ))}
        </div>
      </section>

      {/* Cross-Category Associations */}
      {hotspot.cross_category_associations.length > 0 && (
        <section
          aria-label={copy.crossCategoryTitle}
          className="rounded-2xl border border-teal-200 bg-teal-50/45 p-4 space-y-3 dark:border-teal-800/60 dark:bg-teal-950/25"
        >
          <div>
            <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0F172A] dark:text-white">
              <GitBranch className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
              {copy.crossCategoryTitle}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {copy.crossCategoryNote}
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {hotspot.cross_category_associations.map((assoc) => (
              <div
                key={`${assoc.related_category_id}-${assoc.relationship_label}`}
                className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1.5 dark:border-slate-800 dark:bg-[#111C33]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A] dark:text-white">
                    {assoc.related_category_label}
                  </span>
                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200">
                    {copy.causalityUnconfirmed}
                  </span>
                </div>
                <p className="font-medium text-[#0F766E] dark:text-teal-300">
                  {assoc.relationship_label}
                </p>
                <p className="text-slate-600 dark:text-slate-300">{assoc.rationale}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Refs: {assoc.supporting_grievance_refs.join(', ')} · Min gap:{' '}
                  {assoc.min_temporal_gap_days}d
                  {assoc.related_department_id ? ` · Dept: ${assoc.related_department_id}` : ''}
                </p>
                <p className="text-[11px] italic text-amber-800 dark:text-amber-300">
                  {assoc.uncertainty_note}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Observed vs Inferred + Uncertainty + Missing Evidence */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900/60">
          <p className="font-bold text-[#0F172A] dark:text-white">{copy.observedFactsTitle}</p>
          <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
            {hotspot.evidence.observed_facts.map((fact, idx) => (
              <li key={idx}>{fact}</li>
            ))}
          </ul>
          <p className="pt-2 font-bold text-[#0F172A] dark:text-white">{copy.inferredTitle}</p>
          <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
            {hotspot.evidence.inferred_relationships.map((rel, idx) => (
              <li key={idx}>{rel}</li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 p-3.5 text-xs space-y-1.5 dark:border-amber-400/30 dark:bg-amber-950/25">
          <p className="inline-flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
          <p className="pt-2 font-bold text-amber-950 dark:text-amber-200">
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
  );
}
