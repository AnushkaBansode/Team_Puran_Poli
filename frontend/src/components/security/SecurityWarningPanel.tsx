import { useState } from 'react';
import { ChevronDown, ChevronUp, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { SecurityReasonCode, SecuritySource, SecurityWarning } from '../../types/grievance';

interface SecurityWarningPanelProps {
  warnings?: SecurityWarning[] | null;
  adversarialDetected?: boolean;
  /** Actual verified actor role returned by /api/auth/me (never guessed or hardcoded). */
  verifiedRole?: string | null;
  /** Stage context so next-step guidance matches review vs submitted receipt view. */
  stage?: 'review' | 'receipt';
  className?: string;
}

export function isSecurityAuditAction(action: string): boolean {
  const normalized = (action || '').toUpperCase();
  return (
    normalized === 'PROMPT_INJECTION_BLOCKED' ||
    normalized === 'RAG_INDIRECT_INJECTION_BLOCKED' ||
    normalized === 'LLM_OUTPUT_DIRECTIVE_SANITIZED' ||
    normalized.startsWith('ATTEMPT_UNAUTHORIZED_') ||
    normalized.startsWith('ATTEMPT_AUTO_CLOSE_')
  );
}

export function getAuditResultBadgeClasses(result: string): string {
  const normalized = (result || '').toUpperCase();
  if (normalized === 'BLOCKED' || normalized === 'DENIED') {
    return 'border border-rose-300 bg-rose-100 text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/70 dark:text-rose-200';
  }
  if (normalized === 'PENDING_REVIEW' || normalized === 'DEGRADED') {
    return 'border border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-500/45 dark:bg-amber-950/60 dark:text-amber-200';
  }
  return 'border border-emerald-300/70 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-200';
}

export function SecurityWarningPanel({
  warnings,
  adversarialDetected = false,
  verifiedRole = null,
  stage = 'review',
  className = '',
}: SecurityWarningPanelProps) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);

  const safeWarnings = Array.isArray(warnings)
    ? warnings.filter((w): w is SecurityWarning => Boolean(w && Array.isArray(w.reason_codes)))
    : [];

  if (!adversarialDetected && safeWarnings.length === 0) {
    return null;
  }

  const hasEmptyGenuine =
    safeWarnings.length > 0 && safeWarnings.every((w) => w.preserved_genuine_content === false);

  const uniqueReasonCodes = Array.from(
    new Set<SecurityReasonCode>(safeWarnings.flatMap((w) => w.reason_codes))
  );

  const formatCategory = (code: SecurityReasonCode): string => {
    return t.security.categories[code] ?? code.replace(/_/g, ' ');
  };

  const formatSource = (source: SecuritySource): string => {
    return t.security.sources[source] ?? source.replace(/_/g, ' ');
  };

  const toneClasses = hasEmptyGenuine
    ? 'border-rose-300 bg-rose-50/90 text-rose-950 dark:border-rose-500/45 dark:bg-rose-950/40 dark:text-rose-100'
    : 'border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-500/45 dark:bg-amber-950/35 dark:text-amber-100';

  const iconClasses = hasEmptyGenuine
    ? 'text-rose-700 dark:text-rose-300'
    : 'text-amber-700 dark:text-amber-300';

  const chipClasses = hasEmptyGenuine
    ? 'border-rose-300/80 bg-white/80 text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-200'
    : 'border-amber-300/80 bg-white/80 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-amber-200';

  const detailCardClasses = hasEmptyGenuine
    ? 'border-rose-200/90 bg-white/75 dark:border-rose-500/30 dark:bg-slate-900/60'
    : 'border-amber-200/90 bg-white/75 dark:border-amber-500/30 dark:bg-slate-900/60';

  const mutedTextClasses = hasEmptyGenuine
    ? 'text-rose-900/85 dark:text-rose-100/85'
    : 'text-amber-900/85 dark:text-amber-100/85';

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="security-warning-panel"
      className={`rounded-xl border p-4 text-xs shadow-xs ${toneClasses} ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {hasEmptyGenuine ? (
            <ShieldAlert className={`mt-0.5 h-5 w-5 shrink-0 ${iconClasses}`} aria-hidden="true" />
          ) : (
            <ShieldCheck className={`mt-0.5 h-5 w-5 shrink-0 ${iconClasses}`} aria-hidden="true" />
          )}
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold leading-snug">
              {hasEmptyGenuine ? t.security.noGenuineTitle : t.security.warningTitle}
            </h3>
            <p className={`leading-relaxed ${mutedTextClasses}`}>
              {hasEmptyGenuine ? t.security.subtitleEmpty : t.security.subtitlePreserved}
            </p>
          </div>
        </div>

        {verifiedRole ? (
          <span
            data-testid="security-verified-role"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-300 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] dark:border-slate-600 dark:bg-slate-900/85 dark:text-slate-100"
          >
            <span className="font-normal text-slate-600 dark:text-slate-300">
              {t.security.activeRoleLabel}:
            </span>
            <span className="font-mono">{verifiedRole}</span>
          </span>
        ) : null}
      </div>

      {uniqueReasonCodes.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {uniqueReasonCodes.map((code) => (
            <span
              key={code}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${chipClasses}`}
            >
              {formatCategory(code)}
            </span>
          ))}
        </div>
      ) : null}

      <p className={`mt-3 text-xs font-medium leading-relaxed ${mutedTextClasses}`}>
        {hasEmptyGenuine
          ? t.security.nextStepEmpty
          : stage === 'receipt'
            ? t.security.nextStepReceipt
            : t.security.nextStepPreserved}
      </p>

      {safeWarnings.length > 0 ? (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 text-[11px] font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <span>
              {expanded ? t.security.detailsToggleHide : t.security.detailsToggleShow}
            </span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {expanded ? (
            <div className="mt-2.5 space-y-2">
              {safeWarnings.map((item, idx) => (
                <div
                  key={`${item.source}-${idx}`}
                  className={`rounded-lg border p-3 ${detailCardClasses}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
                    <span>
                      {t.security.sourceLabel}: {formatSource(item.source)}
                    </span>
                    <span className="font-mono text-[10px]">
                      {item.action_taken === 'DIRECTIVE_NEUTRALIZED'
                        ? t.security.actionNeutralized
                        : t.security.actionFramed}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-700 dark:text-slate-200">
                    {item.summary}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-[10px] text-slate-600 dark:text-slate-300">
                    <span>
                      {t.security.matchedCountLabel}: {item.matched_count}
                    </span>
                  </div>
                  {item.trust_boundary_note ? (
                    <p className="mt-1.5 text-[10px] italic text-slate-600 dark:text-slate-300">
                      {item.trust_boundary_note}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
