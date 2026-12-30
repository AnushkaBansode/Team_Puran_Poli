import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MapPin,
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
  EvidencePublicOut,
  EvidenceRequestTarget,
  EvidenceReviewDecision,
  FieldVerificationResult,
  ResolutionGateEvaluation,
  ReviewApprovalRecord,
} from '../../types/fieldVerification';
import { EvidenceImagePreview } from './EvidenceImagePreview';

interface FieldVerificationReviewCardProps {
  grievanceIdOrRef: string;
  authRole: ActorType;
  isSensitiveOrProtected?: boolean;
  reviewId?: string;
  isHistorical?: boolean;
  onDecisionRecorded?: () => void;
  onGateChange?: (gate: ResolutionGateEvaluation | null) => void;
}

export function FieldVerificationReviewCard({
  grievanceIdOrRef,
  authRole,
  isSensitiveOrProtected = false,
  reviewId,
  isHistorical = false,
  onDecisionRecorded,
  onGateChange,
}: FieldVerificationReviewCardProps) {
  const { language } = useLanguage();
  const copy = getFieldVerificationCopy(language);
  const onGateChangeRef = useRef(onGateChange);
  onGateChangeRef.current = onGateChange;

  const [latest, setLatest] = useState<FieldVerificationResult | null>(null);
  const [evidenceMap, setEvidenceMap] = useState<Record<string, EvidencePublicOut>>({});
  const [existingDecision, setExistingDecision] = useState<ReviewApprovalRecord | null>(null);
  const [requestTarget, setRequestTarget] = useState<EvidenceRequestTarget>('OFFICER_AFTER');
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
      const [rows, approvalRows, evRows, gateRes] = await Promise.all([
        fieldVerificationService.getVerifications(grievanceIdOrRef, authRole, !reviewId),
        fieldVerificationService.getReviewApprovals(grievanceIdOrRef, authRole).catch(() => [] as ReviewApprovalRecord[]),
        fieldVerificationService.listEvidence(grievanceIdOrRef, authRole, false).catch(() => [] as EvidencePublicOut[]),
        isHistorical
          ? Promise.resolve(null)
          : fieldVerificationService.getResolutionGate(grievanceIdOrRef, authRole).catch(() => null),
      ]);
      if (!isHistorical) {
        onGateChangeRef.current?.(gateRes);
      }
      const map: Record<string, EvidencePublicOut> = {};
      if (Array.isArray(evRows)) {
        for (const ev of evRows) {
          map[ev.evidence_id] = ev;
        }
      }
      setEvidenceMap(map);
      const safeRows = Array.isArray(rows) ? rows : [];
      const safeApprovals = Array.isArray(approvalRows) ? approvalRows : [];

      let pinnedVer: FieldVerificationResult | null = null;
      if (reviewId) {
        const linkedVers = safeRows.filter((v) => v.linked_review_id === reviewId);
        if (linkedVers.length > 0) {
          pinnedVer = linkedVers[linkedVers.length - 1];
        } else {
          const linkedApproval = [...safeApprovals]
            .reverse()
            .find((a) => a.linked_review_id === reviewId);
          if (linkedApproval) {
            pinnedVer = safeRows.find((v) => v.verification_id === linkedApproval.verification_id) ?? null;
          }
        }
        if (!pinnedVer && !isHistorical && safeRows.length > 0) {
          pinnedVer = safeRows[safeRows.length - 1];
        }
      } else if (safeRows.length > 0) {
        pinnedVer = safeRows[safeRows.length - 1];
      }

      setLatest(pinnedVer);
      if (pinnedVer) {
        if (!pinnedVer.before_evidence_id) {
          setRequestTarget('CITIZEN_BEFORE');
        } else {
          setRequestTarget('OFFICER_AFTER');
        }
        const reviewApprovalMatch = reviewId
          ? [...safeApprovals].reverse().find((a) => a.linked_review_id === reviewId)
          : undefined;
        const exactMatch = [...safeApprovals]
          .reverse()
          .find(
            (a) =>
              a.verification_id === pinnedVer.verification_id &&
              a.before_evidence_id === pinnedVer.before_evidence_id &&
              a.after_evidence_id === pinnedVer.after_evidence_id
          );
        const pairMatch = !isHistorical
          ? [...safeApprovals]
              .reverse()
              .find(
                (a) =>
                  a.before_evidence_id === pinnedVer.before_evidence_id &&
                  a.after_evidence_id === pinnedVer.after_evidence_id &&
                  (a.decision === 'REJECTED' || a.decision === 'INFO_REQUESTED')
              )
          : undefined;
        setExistingDecision(reviewApprovalMatch ?? exactMatch ?? pairMatch ?? null);
      } else {
        setExistingDecision(null);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setError(copy.reviewer.unauthorizedNotice);
      } else {
        setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
      }
    } finally {
      setLoading(false);
    }
  }, [
    authRole,
    copy.officer.verificationErrorFallback,
    copy.reviewer.unauthorizedNotice,
    grievanceIdOrRef,
    isHistorical,
    reviewId,
  ]);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest]);

  const handleDecision = async (decision: EvidenceReviewDecision) => {
    if (!latest || busyDecision || isHistorical) return;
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
        authRole,
        decision === 'INFO_REQUESTED' ? requestTarget : undefined
      );
      setSuccess(
        decision === 'INFO_REQUESTED'
          ? `${copy.reviewer.decisionSaved} (${decision} · ${requestTarget})`
          : `${copy.reviewer.decisionSaved} (${decision})`
      );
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

  const canDecide = !isHistorical && (authRole === 'HUMAN_REVIEWER' || authRole === 'SUPERVISOR');

  return (
    <div
      className={`rounded-xl border p-4 space-y-3 ${
        isHistorical
          ? 'border-slate-300 bg-slate-50/75 dark:border-slate-700 dark:bg-slate-900/50'
          : 'border-amber-300 bg-amber-50/55 dark:border-amber-500/40 dark:bg-amber-950/25'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                isHistorical
                  ? 'text-slate-800 dark:text-slate-100'
                  : 'text-amber-950 dark:text-amber-100'
              }`}
            >
              <ShieldAlert
                className={`h-4 w-4 ${
                  isHistorical
                    ? 'text-slate-500 dark:text-slate-400'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
                aria-hidden="true"
              />
              {copy.reviewer.cardTitle}
            </h3>
            {isHistorical ? (
              <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {copy.reviewer.historicalReviewBadge}
              </span>
            ) : null}
          </div>
          <p
            className={`mt-0.5 text-[11px] ${
              isHistorical
                ? 'text-slate-600 dark:text-slate-300'
                : 'text-amber-900/80 dark:text-amber-200/80'
            }`}
          >
            {isHistorical ? copy.reviewer.historicalReadOnlyNote : copy.reviewer.cardSubtitle}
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
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {isHistorical ? copy.reviewer.historicalNoLinkedSnapshot : copy.reviewer.noVerificationFound}
        </p>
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
            {([
              { role: 'BEFORE' as const, evId: latest.before_evidence_id, verNum: latest.before_evidence_version, label: copy.beforeLabel },
              { role: 'AFTER' as const, evId: latest.after_evidence_id, verNum: latest.after_evidence_version, label: copy.afterLabel },
            ]).map((slot) => {
              const meta = slot.evId ? evidenceMap[slot.evId] : undefined;
              return (
                <div key={slot.role} className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">{slot.label}</p>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {slot.verNum !== null ? `v${slot.verNum}` : copy.missingBadge}
                    </span>
                  </div>
                  {slot.evId ? (
                    <EvidenceImagePreview
                      evidenceId={slot.evId}
                      authRole={authRole}
                      alt={`${slot.label} v${slot.verNum ?? 1}`}
                      className="h-44 w-full bg-slate-100 object-contain dark:bg-slate-950"
                    />
                  ) : (
                    <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900">
                      {copy.missingBadge}
                    </div>
                  )}
                  {meta ? (
                    <div className="space-y-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                      <p className="flex items-center gap-1">
                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {meta.metadata_masked
                            ? copy.maskedMetadataNotice
                            : meta.has_capture_timestamp && meta.captured_at
                              ? `${copy.capturedLabel}: ${new Date(meta.captured_at).toLocaleString()}`
                              : copy.noTimestampLabel}
                        </span>
                      </p>
                      <p className="flex items-center gap-1">
                        <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {meta.metadata_masked
                            ? copy.maskedMetadataNotice
                            : meta.has_gps && meta.gps_lat !== null && meta.gps_lon !== null
                              ? `${copy.gpsLabel}: ${meta.gps_lat.toFixed(4)}, ${meta.gps_lon.toFixed(4)}`
                              : copy.noGpsLabel}
                        </span>
                      </p>
                    </div>
                  ) : null}
                </div>
              );
            })}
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

          {existingDecision ? (
            <div
              role="status"
              className={`rounded-lg border p-3 text-xs space-y-1 ${
                existingDecision.decision === 'APPROVED'
                  ? 'border-emerald-300 bg-emerald-50/90 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-100'
                  : existingDecision.decision === 'REJECTED'
                    ? 'border-rose-300 bg-rose-50/90 text-rose-950 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-100'
                    : 'border-amber-300 bg-amber-100/80 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">
                  {copy.reviewer.decisionLockedTitle}: {existingDecision.decision}
                </p>
                <span className="font-mono text-[10px]">
                  {new Date(existingDecision.decided_at).toLocaleString()}
                </span>
              </div>
              <p>{existingDecision.reason}</p>
              <p className="text-[11px] opacity-85">
                {existingDecision.reviewer_actor_id} · {copy.reviewer.decisionLockedHint}
              </p>
            </div>
          ) : isHistorical ? (
            <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300">
              {copy.reviewer.historicalReadOnlyNote}
            </p>
          ) : canDecide ? (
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
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <label
                  htmlFor={`fv-req-target-${grievanceIdOrRef}`}
                  className="font-semibold text-slate-700 dark:text-slate-300"
                >
                  {copy.reviewer.requestTargetLabel}:
                </label>
                <select
                  id={`fv-req-target-${grievanceIdOrRef}`}
                  value={requestTarget}
                  onChange={(e) => setRequestTarget(e.target.value as EvidenceRequestTarget)}
                  className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] text-slate-900 dark:border-amber-500/40 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="OFFICER_AFTER">{copy.reviewer.requestTargetOfficerAfter}</option>
                  <option value="CITIZEN_BEFORE">{copy.reviewer.requestTargetCitizenBefore}</option>
                  <option value="BOTH">{copy.reviewer.requestTargetBoth}</option>
                </select>
              </div>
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
