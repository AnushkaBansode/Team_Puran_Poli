import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  formatAiAssessmentStatus,
  formatVerificationReasonCode,
  getFieldVerificationCopy,
} from '../../i18n/fieldVerificationCopy';
import { ApiError } from '../../services/apiClient';
import { fieldVerificationService } from '../../services/fieldVerificationService';
import type { ActorType } from '../../types/grievance';
import type {
  EvidenceReviewDecision,
  FieldVerificationResult,
} from '../../types/fieldVerification';
import { EvidenceImagePreview } from './EvidenceImagePreview';

interface FieldVerificationReviewCardProps {
  grievanceIdOrRef: string;
  authRole: ActorType;
  isSensitiveOrProtected?: boolean;
  onDecisionRecorded?: () => void;
}

export function FieldVerificationReviewCard({
  grievanceIdOrRef,
  authRole,
  isSensitiveOrProtected = false,
  onDecisionRecorded,
}: FieldVerificationReviewCardProps) {
  const { language } = useLanguage();
  const copy = getFieldVerificationCopy(language);

  const [latest, setLatest] = useState<FieldVerificationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyDecision, setBusyDecision] = useState<EvidenceReviewDecision | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);

  const loadLatest = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await fieldVerificationService.getVerifications(grievanceIdOrRef, authRole, true);
      setLatest(rows.length > 0 ? rows[rows.length - 1] : null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setError(copy.reviewer.unauthorizedNotice);
      } else {
        setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
      }
    } finally {
      setLoading(false);
    }
  }, [authRole, copy.officer.verificationErrorFallback, copy.reviewer.unauthorizedNotice, grievanceIdOrRef]);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest]);

  const handleDecision = async (decision: EvidenceReviewDecision) => {
    if (!latest || busyDecision) return;
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setError(copy.reviewer.reasonTooShort);
      return;
    }
    setBusyDecision(decision);
    setError(null);
    setSuccess(null);
    setStaleNotice(null);

    try {
      await fieldVerificationService.submitEvidenceReviewDecision(
        grievanceIdOrRef,
        latest.verification_id,
        decision,
        trimmed,
        authRole
      );
      setSuccess(`${copy.reviewer.decisionSaved} (${decision})`);
      setReason('');
      await loadLatest();
      onDecisionRecorded?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setStaleNotice(copy.reviewer.staleConflictRefreshed);
        await loadLatest();
      } else if (err instanceof ApiError && err.status === 403) {
        setError(copy.reviewer.unauthorizedNotice);
      } else {
        setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
      }
    } finally {
      setBusyDecision(null);
    }
  };

  const canDecide = authRole === 'HUMAN_REVIEWER' || authRole === 'SUPERVISOR';

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50/55 p-4 space-y-3 dark:border-amber-500/40 dark:bg-amber-950/25">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-950 dark:text-amber-100">
            <ShieldAlert className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            {copy.reviewer.cardTitle}
          </h3>
          <p className="mt-0.5 text-[11px] text-amber-900/80 dark:text-amber-200/80">
            {copy.reviewer.cardSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLatest()}
          className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-slate-900 dark:text-amber-200"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{copy.officer.refreshBtn}</span>
        </button>
      </div>

      {isSensitiveOrProtected ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200">
          {copy.reviewer.sensitiveHoldNote}
        </p>
      ) : null}

      {staleNotice ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-500 bg-amber-100 px-3 py-2 text-xs font-medium text-amber-950 dark:bg-amber-900/45 dark:text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{staleNotice}</span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {success ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{success}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{copy.loadingImage}</span>
        </div>
      ) : !latest ? (
        <p className="text-xs text-slate-600 dark:text-slate-300">{copy.reviewer.noVerificationFound}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-700 dark:text-slate-300">
            <span className="rounded bg-white px-2 py-0.5 dark:bg-slate-900">
              {copy.reviewer.pinnedVersionLabel}: {latest.verification_id.slice(0, 12)}
            </span>
            <span className="rounded bg-white px-2 py-0.5 dark:bg-slate-900">
              BEFORE v{latest.before_evidence_version ?? '—'} · AFTER v{latest.after_evidence_version ?? '—'}
            </span>
            <span className="rounded bg-white px-2 py-0.5 font-sans font-semibold dark:bg-slate-900">
              {formatAiAssessmentStatus(latest.ai_assessment_status, language)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                {copy.beforeLabel}
              </p>
              {latest.before_evidence_id ? (
                <EvidenceImagePreview
                  evidenceId={latest.before_evidence_id}
                  authRole={authRole}
                  alt={copy.beforeLabel}
                  className="h-36 w-full object-cover"
                />
              ) : (
                <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900">
                  {copy.missingBadge}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                {copy.afterLabel}
              </p>
              {latest.after_evidence_id ? (
                <EvidenceImagePreview
                  evidenceId={latest.after_evidence_id}
                  authRole={authRole}
                  alt={copy.afterLabel}
                  className="h-36 w-full object-cover"
                />
              ) : (
                <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900">
                  {copy.missingBadge}
                </div>
              )}
            </div>
          </div>

          {latest.suspicious.length > 0 || latest.uncertain.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {latest.suspicious.map((f, i) => (
                <div
                  key={`s-${f.code}-${i}`}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-amber-950 dark:border-amber-500/40 dark:bg-slate-950 dark:text-amber-100"
                >
                  <strong className="mr-1.5">{formatVerificationReasonCode(f.code, language)}:</strong>
                  <span>{f.summary}</span>
                </div>
              ))}
              {latest.uncertain.map((f, i) => (
                <div
                  key={`u-${f.code}-${i}`}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <strong className="mr-1.5">{formatVerificationReasonCode(f.code, language)}:</strong>
                  <span>{f.summary}</span>
                </div>
              ))}
            </div>
          ) : null}

          <p className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {copy.advisoryDisclaimer} {copy.reviewer.noAutoCloseNotice}
            </span>
          </p>

          {canDecide ? (
            <div className="space-y-2 border-t border-amber-200 pt-2.5 dark:border-amber-500/30">
              <label
                htmlFor={`fv-rev-reason-${grievanceIdOrRef}`}
                className="block text-[11px] font-bold text-slate-800 dark:text-slate-200"
              >
                {copy.reviewer.reasonLabel}
              </label>
              <textarea
                id={`fv-rev-reason-${grievanceIdOrRef}`}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={copy.reviewer.reasonPlaceholder}
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-amber-500/40 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyDecision)}
                  onClick={() => void handleDecision('APPROVED')}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {busyDecision === 'APPROVED' ? '…' : copy.reviewer.approveBtn}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyDecision)}
                  onClick={() => void handleDecision('INFO_REQUESTED')}
                  className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-500/40 dark:bg-slate-900 dark:text-amber-200"
                >
                  {busyDecision === 'INFO_REQUESTED' ? '…' : copy.reviewer.infoRequestedBtn}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyDecision)}
                  onClick={() => void handleDecision('REJECTED')}
                  className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-500/40 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  {busyDecision === 'REJECTED' ? '…' : copy.reviewer.rejectBtn}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
              {copy.reviewer.unauthorizedNotice}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
