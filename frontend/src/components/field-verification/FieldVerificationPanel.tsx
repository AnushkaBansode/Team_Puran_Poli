import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HelpCircle,
  History,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  formatAiAssessmentStatus,
  formatVerificationReasonCode,
  getFieldVerificationCopy,
} from '../../i18n/fieldVerificationCopy';
import {
  fieldVerificationService,
  formatBytesCompact,
  generateIdempotencyKey,
  validateEvidenceFileClient,
} from '../../services/fieldVerificationService';
import type { ActorType } from '../../types/grievance';
import type {
  EvidencePublicOut,
  EvidenceRole,
  FieldVerificationResult,
  ResolutionGateEvaluation,
  ReviewApprovalRecord,
  VerificationFinding,
} from '../../types/fieldVerification';
import { EvidenceImagePreview } from './EvidenceImagePreview';

interface FieldVerificationPanelProps {
  grievanceIdOrRef: string;
  authRole: ActorType;
  officerRemarks?: string;
  onGateChange?: (gate: ResolutionGateEvaluation | null) => void;
  onStatusRefreshNeeded?: () => void;
}

function FindingGroup({
  title,
  items,
  tone,
}: {
  title: string;
  items: VerificationFinding[];
  tone: 'emerald' | 'sky' | 'amber' | 'slate';
}) {
  if (items.length === 0) return null;
  const styles: Record<typeof tone, string> = {
    emerald:
      'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-500/35 dark:bg-emerald-950/35 dark:text-emerald-100',
    sky: 'border-sky-200 bg-sky-50/70 text-sky-950 dark:border-sky-500/35 dark:bg-sky-950/35 dark:text-sky-100',
    amber:
      'border-amber-300 bg-amber-50/80 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100',
    slate:
      'border-slate-200 bg-slate-50/80 text-slate-900 dark:border-slate-600/50 dark:bg-slate-900/55 dark:text-slate-100',
  };
  return (
    <div className={`rounded-xl border p-3 text-xs space-y-1.5 ${styles[tone]}`}>
      <p className="font-bold">{title}</p>
      <ul className="space-y-1">
        {items.map((f, idx) => (
          <li key={`${f.code}-${idx}`} className="flex items-start gap-2">
            <span className="mt-0.5 rounded bg-white/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold dark:bg-slate-950/60">
              {f.code}
            </span>
            <span className="leading-snug">{f.summary}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FieldVerificationPanel({
  grievanceIdOrRef,
  authRole,
  officerRemarks = '',
  onGateChange,
  onStatusRefreshNeeded,
}: FieldVerificationPanelProps) {
  const { language } = useLanguage();
  const copy = getFieldVerificationCopy(language);
  const beforeInputId = useId();
  const afterInputId = useId();
  const beforeInputRef = useRef<HTMLInputElement | null>(null);
  const afterInputRef = useRef<HTMLInputElement | null>(null);
  const verifyInFlightRef = useRef(false);

  const [evidence, setEvidence] = useState<EvidencePublicOut[]>([]);
  const [verifications, setVerifications] = useState<FieldVerificationResult[]>([]);
  const [approvals, setApprovals] = useState<ReviewApprovalRecord[]>([]);
  const [gate, setGate] = useState<ResolutionGateEvaluation | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadingRole, setUploadingRole] = useState<EvidenceRole | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [moreReason, setMoreReason] = useState('');
  const [requestingMore, setRequestingMore] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evRows, verRows, gateRes, approvalRows] = await Promise.all([
        fieldVerificationService.listEvidence(grievanceIdOrRef, authRole, false),
        fieldVerificationService.getVerifications(grievanceIdOrRef, authRole, false),
        fieldVerificationService.getResolutionGate(grievanceIdOrRef, authRole),
        fieldVerificationService.getReviewApprovals(grievanceIdOrRef, authRole).catch(() => [] as ReviewApprovalRecord[]),
      ]);
      setEvidence(Array.isArray(evRows) ? evRows : []);
      setVerifications(Array.isArray(verRows) ? verRows : []);
      setGate(gateRes);
      setApprovals(Array.isArray(approvalRows) ? approvalRows : []);
      onGateChange?.(gateRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
      onGateChange?.(null);
    } finally {
      setLoading(false);
    }
  }, [authRole, copy.officer.verificationErrorFallback, grievanceIdOrRef, onGateChange]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const activeBefore = evidence
    .filter((e) => e.evidence_role === 'BEFORE' && e.is_active)
    .slice(-1)[0];
  const activeAfter = evidence
    .filter((e) => e.evidence_role === 'AFTER' && e.is_active)
    .slice(-1)[0];
  const latestVerification =
    verifications.length > 0 ? verifications[verifications.length - 1] : null;

  const handleUpload = async (role: EvidenceRole, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadingRole) return;
    setError(null);
    setSuccess(null);

    const check = validateEvidenceFileClient(file);
    if (!check.valid && check.errorCode) {
      setError(copy.citizen.errors[check.errorCode]);
      return;
    }

    setUploadingRole(role);
    try {
      await fieldVerificationService.uploadEvidence(
        grievanceIdOrRef,
        role,
        file,
        authRole,
        generateIdempotencyKey(`off-${role.toLowerCase()}`)
      );
      setSuccess(`${role} ${copy.uploadedBadge.toLowerCase()}`);
      await loadState();
      onStatusRefreshNeeded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.officer.uploadErrorFallback);
    } finally {
      setUploadingRole(null);
    }
  };

  const handleRunVerification = async () => {
    if (verifying || verifyInFlightRef.current) return;
    verifyInFlightRef.current = true;
    setVerifying(true);
    setError(null);
    setSuccess(null);
    try {
      await fieldVerificationService.runVerification(
        grievanceIdOrRef,
        officerRemarks,
        authRole,
        generateIdempotencyKey('fv-run')
      );
      await loadState();
      onStatusRefreshNeeded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
    } finally {
      setVerifying(false);
      verifyInFlightRef.current = false;
    }
  };

  const handleRequestMore = async () => {
    const clean = moreReason.trim();
    if (clean.length < 5) {
      setError(copy.reviewer.reasonTooShort);
      return;
    }
    setRequestingMore(true);
    setError(null);
    setSuccess(null);
    try {
      await fieldVerificationService.requestAdditionalEvidence(
        grievanceIdOrRef,
        clean,
        ['CLEAR_PHOTO_OR_METADATA'],
        authRole
      );
      setMoreReason('');
      setSuccess(copy.officer.requestMoreSuccess);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.officer.verificationErrorFallback);
    } finally {
      setRequestingMore(false);
    }
  };

  const renderEvidenceSlot = (role: EvidenceRole, rec: EvidencePublicOut | undefined) => {
    const isBefore = role === 'BEFORE';
    const label = isBefore ? copy.beforeLabel : copy.afterLabel;
    const inputRef = isBefore ? beforeInputRef : afterInputRef;
    const inputId = isBefore ? beforeInputId : afterInputId;
    const btnText = rec
      ? copy.officer.replacePhotoBtn
      : isBefore
        ? copy.officer.uploadBeforeBtn
        : copy.officer.uploadAfterBtn;

    return (
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 dark:border-slate-700/80 dark:bg-slate-950/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
            <Camera className="h-3.5 w-3.5 text-indigo-600 dark:text-violet-300" aria-hidden="true" />
            {label}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              rec
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {rec ? `${copy.uploadedBadge} · v${rec.evidence_version}` : copy.missingBadge}
          </span>
        </div>

        {rec ? (
          <>
            <EvidenceImagePreview
              evidenceId={rec.evidence_id}
              authRole={authRole}
              alt={`${label} v${rec.evidence_version}`}
              className="h-48 w-full bg-slate-100 object-contain dark:bg-slate-950"
            />
            <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px]">
                <span>
                  {rec.image_format} · {rec.width}×{rec.height} · {formatBytesCompact(rec.file_size_bytes)}
                </span>
                <span>sha256:{rec.sha256_prefix}</span>
              </div>
              <p className="flex items-center gap-1.5">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {copy.uploadedAtLabel}: {new Date(rec.uploaded_at).toLocaleString()}
                </span>
              </p>
              <p className="flex items-center gap-1.5">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {rec.metadata_masked
                    ? copy.maskedMetadataNotice
                    : rec.has_capture_timestamp && rec.captured_at
                      ? `${copy.capturedLabel}: ${new Date(rec.captured_at).toLocaleString()}`
                      : copy.noTimestampLabel}
                </span>
              </p>
              <p className="flex items-center gap-1.5">
                <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {rec.metadata_masked
                    ? copy.maskedMetadataNotice
                    : rec.has_gps && rec.gps_lat !== null && rec.gps_lon !== null
                      ? `${copy.gpsLabel}: ${rec.gps_lat.toFixed(4)}, ${rec.gps_lon.toFixed(4)}`
                      : copy.noGpsLabel}
                </span>
              </p>
              {rec.quality_issues.length > 0 ? (
                <p className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  {copy.qualityIssuesLabel}: {rec.quality_issues.join(', ')}
                </p>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400">
            <Camera className="mb-1.5 h-6 w-6 opacity-60" aria-hidden="true" />
            <span>{copy.missingBadge}</span>
          </div>
        )}

        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => void handleUpload(role, e)}
          className="sr-only"
        />
        <button
          type="button"
          disabled={Boolean(uploadingRole)}
          onClick={() => inputRef.current?.click()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-900 transition hover:bg-indigo-100 disabled:opacity-60 dark:border-violet-400/35 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25"
        >
          {uploadingRole === role ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{uploadingRole === role ? copy.officer.uploadingPhoto : btnText}</span>
        </button>
      </div>
    );
  };

  return (
    <section
      aria-label={copy.officer.panelTitle}
      className="midnights-card rounded-2xl border border-slate-200 p-5 space-y-4 dark:border-violet-400/25"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1026] dark:text-[#F5F3FF]">
            <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-violet-300" aria-hidden="true" />
            {copy.officer.panelTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-[#D8DCEB]/80">
            {copy.officer.panelSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadState()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{copy.officer.refreshBtn}</span>
          </button>
          <button
            type="button"
            disabled={verifying || loading}
            onClick={() => void handleRunVerification()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1026] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#171B3D] disabled:opacity-60 dark:bg-violet-500 dark:text-[#0B1026] dark:hover:bg-violet-400"
          >
            {verifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {verifying ? copy.officer.runningVerification : copy.officer.runVerificationBtn}
            </span>
          </button>
        </div>
      </div>

      {/* Resolution Gate Status */}
      {gate ? (
        <div
          role="status"
          className={`rounded-xl border p-3 text-xs space-y-1 ${
            gate.allowed
              ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/35 dark:text-emerald-100'
              : 'border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-500/45 dark:bg-amber-950/45 dark:text-amber-100'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-bold">
            {gate.allowed ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            )}
            <span>
              {gate.allowed ? copy.officer.gateAllowedTitle : copy.officer.gateBlockedTitle}
            </span>
            {gate.blocking_reason_code ? (
              <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[10px] dark:bg-slate-950/60">
                {formatVerificationReasonCode(gate.blocking_reason_code, language)}
              </span>
            ) : null}
          </div>
          <p>{gate.message}</p>
          {gate.approval_invalidated_by_new_evidence ? (
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              {copy.officer.gateInvalidatedNote}
            </p>
          ) : null}
          {gate.blocking_reason_code === 'FIELD_VERIFICATION_REJECTED' ? (
            <p className="font-semibold text-rose-800 dark:text-rose-200">
              {copy.officer.gateRejectedNote}
            </p>
          ) : gate.blocking_reason_code === 'ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER' ? (
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              {copy.officer.gateInfoRequestedNote}
            </p>
          ) : gate.blocking_reason_code === 'FIELD_VERIFICATION_REASSIGNED' ? (
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              {copy.officer.gateReassignedNote}
            </p>
          ) : gate.allowed && gate.latest_review_decision === 'APPROVED' ? (
            <p className="font-semibold text-emerald-800 dark:text-emerald-200">
              {copy.officer.gateApprovedNote}
            </p>
          ) : gate.requires_human_review ? (
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              {copy.officer.gateReviewPendingNote}
            </p>
          ) : null}
          {gate.latest_review_decision ? (
            <p className="text-[11px] opacity-90">
              <strong>{gate.latest_review_decision}</strong>
              {gate.latest_review_actor_id ? ` · ${gate.latest_review_actor_id}` : ''}
              {gate.latest_review_reason ? ` — ${gate.latest_review_reason}` : ''}
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {success ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/45 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{success}</span>
        </div>
      ) : null}

      {/* Side-by-side BEFORE / AFTER */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {renderEvidenceSlot('BEFORE', activeBefore)}
        {renderEvidenceSlot('AFTER', activeAfter)}
      </div>

      {/* Latest Verification Findings */}
      {latestVerification ? (
        <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                latestVerification.outcome === 'PLAUSIBLE_EVIDENCE'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/45 dark:text-emerald-200'
                  : latestVerification.outcome === 'HUMAN_REVIEW_REQUIRED'
                    ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/45 dark:text-amber-200'
              }`}
            >
              {latestVerification.outcome === 'PLAUSIBLE_EVIDENCE' ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : latestVerification.outcome === 'HUMAN_REVIEW_REQUIRED' ? (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copy.outcomes[latestVerification.outcome]}
            </span>

            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              {copy.officer.aiStatusLabel}:{' '}
              <strong>
                {formatAiAssessmentStatus(latestVerification.ai_assessment_status, language)}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono dark:bg-slate-800">
              policy:{latestVerification.policy_version} ({latestVerification.evidence_mode})
            </span>
            {latestVerification.distance_km_before_after !== null ? (
              <span className="rounded bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                {copy.officer.distanceBeforeAfterLabel}:{' '}
                {latestVerification.distance_km_before_after.toFixed(2)} km
              </span>
            ) : null}
            {latestVerification.distance_km_from_reference !== null ? (
              <span className="rounded bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                {copy.officer.distanceReferenceLabel}:{' '}
                {latestVerification.distance_km_from_reference.toFixed(2)} km
              </span>
            ) : null}
          </div>

          <div className="grid gap-2.5">
            <FindingGroup title={copy.officer.matchedTitle} items={latestVerification.matched} tone="emerald" />
            <FindingGroup title={copy.officer.changedTitle} items={latestVerification.appeared_changed} tone="sky" />
            <FindingGroup title={copy.officer.suspiciousTitle} items={latestVerification.suspicious} tone="amber" />
            <FindingGroup title={copy.officer.uncertainTitle} items={latestVerification.uncertain} tone="slate" />
          </div>

          {latestVerification.missing_evidence.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs dark:border-amber-500/35 dark:bg-amber-950/35">
              <p className="font-bold text-amber-900 dark:text-amber-200">{copy.officer.missingTitle}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {latestVerification.missing_evidence.map((code) => (
                  <span
                    key={code}
                    className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-900 dark:border-amber-500/40 dark:bg-slate-950 dark:text-amber-200"
                  >
                    {formatVerificationReasonCode(code, language)}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {(() => {
            const shownSuspiciousCodes = new Set(latestVerification.suspicious.map((s) => s.code));
            const uniqueSimilarity = latestVerification.similarity_matches.filter((m) => {
              // Avoid repeating identical BEFORE_AFTER_IDENTICAL / EXACT_SHA256 / POTENTIAL_CROP_NCC
              // warnings verbatim when already shown in the Suspicious findings group above,
              // unless the match adds cross-case / region context.
              const alreadyListed = shownSuspiciousCodes.has(m.match_kind);
              return !alreadyListed || Boolean(m.matched_region) || (!m.same_grievance && m.is_redacted);
            });
            if (uniqueSimilarity.length === 0) return null;
            return (
              <div className="rounded-xl border border-amber-300 bg-amber-50/75 p-3 text-xs space-y-1.5 dark:border-amber-500/40 dark:bg-amber-950/40">
                <p className="font-bold text-amber-950 dark:text-amber-100">
                  {copy.officer.similarityTitle}
                </p>
                <ul className="space-y-1">
                  {uniqueSimilarity.map((m, idx) => (
                    <li key={`${m.match_kind}-${idx}`} className="text-amber-950/90 dark:text-amber-100/90">
                      <span className="mr-1.5 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold dark:bg-slate-950/60">
                        {m.match_kind}
                      </span>
                      <span>{m.explanation}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}

          <p className="text-xs text-slate-700 dark:text-slate-200">
            <strong>{copy.officer.recommendedActionLabel}:</strong>{' '}
            {latestVerification.recommended_next_action}
          </p>
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">{copy.officer.noVerificationYet}</p>
      )}

      {/* Request Additional Evidence */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2 dark:border-slate-700 dark:bg-slate-900/50">
        <label
          htmlFor={`more-ev-${grievanceIdOrRef}`}
          className="block text-xs font-bold text-slate-800 dark:text-slate-200"
        >
          {copy.officer.requestMoreTitle}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`more-ev-${grievanceIdOrRef}`}
            type="text"
            value={moreReason}
            onChange={(e) => setMoreReason(e.target.value)}
            placeholder={copy.officer.requestMorePlaceholder}
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={requestingMore}
            onClick={() => void handleRequestMore()}
            className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200"
          >
            {requestingMore ? copy.officer.uploadingPhoto : copy.officer.requestMoreBtn}
          </button>
        </div>
      </div>

      {/* Expandable Evidence & Verification History */}
      <div className="border-t border-slate-200 pt-3 dark:border-slate-700/70">
        <button
          type="button"
          onClick={() => setHistoryOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-indigo-700 dark:text-slate-300 dark:hover:text-violet-300"
        >
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {copy.officer.historyTitle} ({evidence.length} / {verifications.length} / {approvals.length})
          </span>
          {historyOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {historyOpen ? (
          <div className="mt-2.5 space-y-2 text-[11px]">
            {evidence.length === 0 && verifications.length === 0 ? (
              <p className="text-slate-500">{copy.officer.historyEmpty}</p>
            ) : (
              <>
                {evidence.map((ev) => (
                  <div
                    key={ev.evidence_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950/60"
                  >
                    <span className="font-mono">
                      {ev.evidence_role} v{ev.evidence_version} · {ev.sha256_prefix}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-slate-500">
                        {new Date(ev.uploaded_at).toLocaleString()}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          ev.is_active
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {ev.is_active ? copy.officer.activeTag : copy.officer.supersededTag}
                      </span>
                    </span>
                  </div>
                ))}
                {verifications.map((v) => (
                  <div
                    key={v.verification_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/40 px-3 py-1.5 dark:border-violet-400/20 dark:bg-violet-950/25"
                  >
                    <span className="font-mono text-[10px]">
                      {v.verification_id.slice(0, 8)} · B:v{v.before_evidence_version ?? '—'} / A:v
                      {v.after_evidence_version ?? '—'}
                    </span>
                    <span className="font-semibold">{copy.outcomes[v.outcome]}</span>
                  </div>
                ))}
                {approvals.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {copy.officer.reviewHistoryTitle}
                    </p>
                    {approvals.map((a) => (
                      <div
                        key={a.approval_id}
                        className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 space-y-0.5 dark:border-amber-500/30 dark:bg-amber-950/30"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[10px]">
                            {a.verification_id.slice(0, 8)} · B:v{a.before_evidence_version ?? '—'} / A:v
                            {a.after_evidence_version ?? '—'}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              a.decision === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200'
                                : a.decision === 'REJECTED'
                                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
                            }`}
                          >
                            {a.decision}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700 dark:text-slate-200">
                          {a.reason}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {a.reviewer_actor_id} · {new Date(a.decided_at).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>

      {/* Advisory Disclaimer */}
      <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
        <span>{copy.advisoryDisclaimer}</span>
      </p>
    </section>
  );
}
