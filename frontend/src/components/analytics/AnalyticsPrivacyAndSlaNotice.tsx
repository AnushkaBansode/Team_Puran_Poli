import { AlertTriangle, Clock3, ShieldCheck } from 'lucide-react';
import { localizeKnownWarning, type AnalyticsCopy } from '../../i18n/analyticsCopy';
import type { PrivacyMetadata, SlaPerformanceSummary } from '../../types/analytics';

interface AnalyticsPrivacyAndSlaNoticeProps {
  copy: AnalyticsCopy;
  sla: SlaPerformanceSummary;
  privacy: PrivacyMetadata;
  isSyntheticData: boolean;
  enforcedDepartmentId: string | null;
  warnings: string[];
}

function fmt(val: number | null, na: string): string {
  return val === null ? na : val.toLocaleString('en-IN');
}

export function AnalyticsPrivacyAndSlaNotice({
  copy,
  sla,
  privacy,
  isSyntheticData,
  enforcedDepartmentId,
  warnings,
}: AnalyticsPrivacyAndSlaNoticeProps) {
  const na = sla.suppressed ? copy.kpis.suppressedLabel : copy.kpis.notAvailable;

  // Build localized notices strictly from structured privacy metadata (never unsafe string replacement)
  const localizedNotices: string[] = [
    copy.privacyPanel.noticeNoPii,
    `${copy.privacyPanel.thresholdLabel}: ${privacy.min_group_size} ${copy.privacyPanel.recordsUnit}.`,
    copy.privacyPanel.noticeRareOmitted,
  ];
  if (privacy.has_masked_identity_records) {
    localizedNotices.push(
      `${copy.privacyPanel.noticeMaskedPrefix} ${copy.charts.protectedLocationLabel} (${privacy.masked_identity_display_count}).`
    );
  }
  if (enforcedDepartmentId) {
    localizedNotices.push(`${copy.privacyPanel.noticeDeptScopePrefix} ${enforcedDepartmentId}.`);
  }
  if (privacy.complementary_suppression_applied) {
    localizedNotices.push(copy.privacyPanel.noticeComplementary);
  }
  if (privacy.suppression_applied) {
    localizedNotices.push(copy.privacyPanel.noticeResidualRisk);
  }

  const hasSeededTestModel = sla.model_versions.some((v) =>
    /^(seeded-test|test-|mock-)/i.test(v.trim())
  );
  const hasUnknownModel = sla.model_versions.some((v) => {
    const clean = v.trim();
    return (
      !clean.startsWith('sklearn-sla-predictor-v1') &&
      clean !== 'deterministic-sla-fallback-v1' &&
      !/^(seeded-test|test-|mock-)/i.test(clean)
    );
  });

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
      {/* SLA Compliance & Provenance */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#0B1026] dark:text-white">
            <Clock3 className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-400" aria-hidden="true" />
            {copy.slaPanel.title}
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {sla.has_fallback_predictions ? (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                {copy.slaPanel.fallbackBadge}
              </span>
            ) : null}
            {sla.is_synthetic_model ? (
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {copy.slaPanel.syntheticModelBadge}
              </span>
            ) : null}
            {hasSeededTestModel ? (
              <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-200">
                {copy.slaPanel.seededTestModelBadge}
              </span>
            ) : null}
            {hasUnknownModel ? (
              <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-800 dark:bg-slate-700 dark:text-slate-100">
                {copy.slaPanel.unknownModelBadge}
              </span>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200/80 border-l-2 border-l-rose-700 bg-slate-50/70 p-3 text-xs dark:border-slate-700 dark:border-l-rose-400 dark:bg-[#0D132B]">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-rose-800 dark:text-rose-300">
              {copy.slaPanel.confirmedGroup}
            </p>
            <dl className="space-y-1.5 tabular-nums">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.overdueOpen}</dt>
                <dd className="shrink-0 font-mono font-semibold text-rose-800 dark:text-rose-300">
                  {fmt(sla.confirmed_overdue_open_count, na)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.overdueResolved}</dt>
                <dd className="shrink-0 font-mono font-semibold text-[#0B1026] dark:text-white">
                  {fmt(sla.confirmed_overdue_resolved_count, na)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.withinSlaResolved}</dt>
                <dd className="shrink-0 font-mono font-semibold text-teal-700 dark:text-teal-300">
                  {fmt(sla.resolved_within_sla_count, na)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.withinDeadlineOpen}</dt>
                <dd className="shrink-0 font-mono font-semibold text-[#0B1026] dark:text-white">
                  {fmt(sla.open_within_deadline_count, na)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.missingBaselineResolved}</dt>
                <dd className="shrink-0 font-mono text-slate-700 dark:text-slate-200">
                  {fmt(sla.resolved_missing_sla_baseline_count, na)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.missingDueOpen}</dt>
                <dd className="shrink-0 font-mono text-slate-700 dark:text-slate-200">
                  {fmt(sla.open_missing_due_at_count, na)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-dashed border-amber-500/50 bg-amber-50/30 p-3 text-xs dark:border-amber-400/35 dark:bg-amber-950/15">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-900 dark:text-amber-300">
              {copy.slaPanel.predictedGroup}
            </p>
            <dl className="space-y-1.5 tabular-nums">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.atRiskNonOverdue}</dt>
                <dd className="shrink-0 font-mono font-semibold text-amber-900 dark:text-amber-300">
                  {sla.predicted_at_risk_available ? fmt(sla.predicted_at_risk_open_non_overdue_count, na) : copy.kpis.notAvailable}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.highRiskInclOverdue}</dt>
                <dd className="shrink-0 font-mono text-slate-700 dark:text-slate-200">
                  {sla.predicted_at_risk_available ? fmt(sla.predicted_high_risk_open_including_overdue_count, na) : copy.kpis.notAvailable}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600 dark:text-slate-300">{copy.slaPanel.openWithoutPred}</dt>
                <dd className="shrink-0 font-mono text-slate-700 dark:text-slate-200">
                  {sla.predicted_at_risk_available ? fmt(sla.open_without_prediction_count, na) : copy.kpis.notAvailable}
                </dd>
              </div>
            </dl>

            {sla.risk_band_counts_open_non_overdue ? (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((band) => (
                  <span
                    key={band}
                    className="rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-[#0D132B] dark:text-slate-200 dark:ring-slate-700"
                  >
                    {copy.riskBandLabels[band]}: {sla.risk_band_counts_open_non_overdue?.[band] ?? 0}
                  </span>
                ))}
              </div>
            ) : null}

            <p className="mt-2.5 break-all text-[10px] text-slate-600 dark:text-slate-300">
              {copy.slaPanel.modelVersions}:{' '}
              <span className="font-mono">
                {sla.model_versions.length > 0 ? sla.model_versions.join(', ') : copy.slaPanel.noPredictions}
              </span>
            </p>
          </div>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          {isSyntheticData ? copy.slaPanel.disclaimerHistorical : copy.slaPanel.disclaimerLive}
        </p>
      </section>

      {/* Privacy & Data Governance */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#0B1026] dark:text-white">
            <ShieldCheck className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            {copy.privacyPanel.title}
          </h2>
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {copy.privacyPanel.thresholdLabel}: {privacy.min_group_size} {copy.privacyPanel.recordsUnit}
          </span>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-[#0D132B]">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300">
              {copy.privacyPanel.maskedRecordsLabel}
            </p>
            <p className="mt-0.5 font-mono font-bold tabular-nums text-[#0B1026] dark:text-white">
              {privacy.masked_identity_display_count}
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-[#0D132B]">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300">
              {copy.privacyPanel.suppressedGroupsLabel}
            </p>
            <p className="mt-0.5 font-mono font-bold tabular-nums text-[#0B1026] dark:text-white">
              {privacy.suppressed_taluka_groups_count + privacy.suppressed_locality_groups_count}
            </p>
          </div>
        </div>

        {warnings.length > 0 ? (
          <div
            role="status"
            className="mb-3 rounded-lg border border-amber-300/80 bg-amber-50/70 p-3 text-xs text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-100"
          >
            <p className="mb-1 inline-flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {copy.privacyPanel.warningsTitle}
            </p>
            <ul className="list-disc space-y-0.5 break-words pl-4 text-[11px]">
              {warnings.map((w) => (
                <li key={w}>{localizeKnownWarning(copy, w)}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <ul className="space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          {localizedNotices.map((notice) => (
            <li key={notice} className="flex gap-1.5">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-teal-600 dark:bg-teal-400" />
              <span>{notice}</span>
            </li>
          ))}
        </ul>

        <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
          <p className="font-semibold text-slate-800 dark:text-slate-100">
            {copy.privacyPanel.semanticsTitle}
          </p>
          <p className="mt-0.5 leading-relaxed">{copy.privacyPanel.semanticsText}</p>
        </div>
      </section>
    </div>
  );
}
