import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { getFieldVerificationCopy } from '../../i18n/fieldVerificationCopy';
import {
  fieldVerificationService,
  formatBytesCompact,
  generateIdempotencyKey,
  validateEvidenceFileClient,
} from '../../services/fieldVerificationService';
import type { EvidenceMode, EvidencePublicOut } from '../../types/fieldVerification';
import { EvidenceImagePreview } from './EvidenceImagePreview';

interface CitizenEvidenceUploadProps {
  /**
   * 'deferred': used inside CitizenIntakePage Stage 1/2 before grievance creation.
   * 'track': used inside CitizenTrackingPage (or receipt) for an existing grievance ID/ref.
   */
  mode: 'deferred' | 'track';
  /** Required when mode === 'track' or when showing partial-failure retry inside receipt stage. */
  grievanceIdOrRef?: string;
  /** Controlled file selection for deferred intake flow. */
  selectedFile?: File | null;
  onFileSelected?: (file: File | null) => void;
  /** Policy mode badge when known from draft/case policy snapshot. */
  evidenceMode?: EvidenceMode | null;
  /** Optional externally-tracked upload failure state (e.g., after grievance creation). */
  uploadErrorExternal?: string | null;
  uploadBusyExternal?: boolean;
  uploadedEvidenceExternal?: EvidencePublicOut | null;
  onRetryExternal?: () => void;
  /** Callback when a direct upload in 'track' mode succeeds. */
  onUploaded?: (record: EvidencePublicOut) => void;
}

export function CitizenEvidenceUpload({
  mode,
  grievanceIdOrRef,
  selectedFile = null,
  onFileSelected,
  evidenceMode = null,
  uploadErrorExternal = null,
  uploadBusyExternal = false,
  uploadedEvidenceExternal = null,
  onRetryExternal,
  onUploaded,
}: CitizenEvidenceUploadProps) {
  const { language } = useLanguage();
  const copy = getFieldVerificationCopy(language);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [localFile, setLocalFile] = useState<File | null>(selectedFile);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const [existing, setExisting] = useState<EvidencePublicOut[]>([]);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingIdemKey, setPendingIdemKey] = useState<string | null>(null);

  const activeFile = mode === 'deferred' ? selectedFile : localFile;

  useEffect(() => {
    if (!activeFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(activeFile);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [activeFile]);

  const loadExisting = async (idOrRef: string) => {
    setLoadingExisting(true);
    try {
      const items = await fieldVerificationService.listEvidence(idOrRef, 'CITIZEN', false);
      setExisting(Array.isArray(items) ? items : []);
    } catch {
      setExisting([]);
    } finally {
      setLoadingExisting(false);
    }
  };

  useEffect(() => {
    if (mode === 'track' && grievanceIdOrRef) {
      void loadExisting(grievanceIdOrRef);
    }
  }, [grievanceIdOrRef, mode]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    setClientError(null);
    setUploadError(null);
    setUploadSuccess(null);

    if (!file) return;
    const check = validateEvidenceFileClient(file);
    if (!check.valid && check.errorCode) {
      setClientError(copy.citizen.errors[check.errorCode]);
      return;
    }

    setPendingIdemKey(generateIdempotencyKey('cit-before'));
    if (mode === 'deferred') {
      onFileSelected?.(file);
    } else {
      setLocalFile(file);
    }
  };

  const handleRemove = () => {
    setClientError(null);
    setUploadError(null);
    setUploadSuccess(null);
    setPendingIdemKey(null);
    if (mode === 'deferred') {
      onFileSelected?.(null);
    } else {
      setLocalFile(null);
    }
  };

  const handleDirectUpload = async () => {
    if (!grievanceIdOrRef || !localFile || uploading) return;
    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    const key = pendingIdemKey || generateIdempotencyKey('cit-before');
    setPendingIdemKey(key);
    try {
      const saved = await fieldVerificationService.uploadEvidence(
        grievanceIdOrRef,
        'BEFORE',
        localFile,
        'CITIZEN',
        key
      );
      setLocalFile(null);
      setPendingIdemKey(null);
      setUploadSuccess(copy.citizen.uploadSuccess);
      onUploaded?.(saved);
      await loadExisting(grievanceIdOrRef);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : copy.officer.uploadErrorFallback);
    } finally {
      setUploading(false);
    }
  };

  const activeBeforeItems = existing.filter((x) => x.evidence_role === 'BEFORE' && x.is_active);
  const policyText =
    evidenceMode === 'before_after'
      ? copy.citizen.requiredNote
      : evidenceMode
        ? copy.citizen.optionalNote
        : null;

  return (
    <section
      aria-label={copy.citizen.title}
      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 dark:border-slate-700/80 dark:bg-slate-900/50"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">
            <Camera className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              {copy.citizen.title}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              {copy.citizen.subtitle}
            </p>
            <p className="mt-1 text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {copy.citizen.maxConstraints}
            </p>
          </div>
        </div>
        {evidenceMode ? (
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
              evidenceMode === 'before_after'
                ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-200'
                : 'border-slate-300 bg-white text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {copy.evidencePolicyBadge[evidenceMode]}
          </span>
        ) : null}
      </div>

      {policyText ? (
        <p className="text-[11px] font-medium text-indigo-800 dark:text-indigo-200">{policyText}</p>
      ) : null}

      {uploadErrorExternal ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950 space-y-2 dark:border-amber-500/50 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-bold">{copy.citizen.partialFailureTitle}</p>
              <p className="mt-0.5">{copy.citizen.partialFailureBody}</p>
              <p className="mt-1 font-mono text-[10px] opacity-85">{uploadErrorExternal}</p>
            </div>
          </div>
          {onRetryExternal ? (
            <button
              type="button"
              disabled={uploadBusyExternal}
              onClick={onRetryExternal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
            >
              {uploadBusyExternal ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{uploadBusyExternal ? copy.citizen.uploading : copy.citizen.retryUploadBtn}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {uploadedEvidenceExternal ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {copy.citizen.uploadSuccess} ({copy.versionLabel} v{uploadedEvidenceExternal.evidence_version})
          </span>
        </div>
      ) : null}

      {clientError || uploadError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{clientError || uploadError}</span>
        </div>
      ) : null}

      {uploadSuccess ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{uploadSuccess}</span>
        </div>
      ) : null}

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        className="sr-only"
      />

      {activeFile && previewUrl ? (
        <div className="flex flex-col gap-3 rounded-xl border border-indigo-200 bg-white p-3 sm:flex-row sm:items-center dark:border-indigo-500/30 dark:bg-slate-950/70">
          <img
            src={previewUrl}
            alt={copy.beforeLabel}
            className="h-24 w-24 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
          />
          <div className="min-w-0 flex-1 space-y-1 text-xs">
            <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
              {activeFile.name}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatBytesCompact(activeFile.size)} · {activeFile.type || 'image'}
            </p>
            {mode === 'deferred' ? (
              <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                {copy.citizen.deferredHint}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
            >
              {copy.citizen.replaceBtn}
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>{copy.citizen.removeBtn}</span>
            </button>
            {mode === 'track' && grievanceIdOrRef ? (
              <button
                type="button"
                disabled={uploading}
                onClick={() => void handleDirectUpload()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{uploading ? copy.citizen.uploading : copy.citizen.uploadBtn}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-50 dark:border-indigo-500/40 dark:bg-slate-800 dark:text-indigo-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.citizen.selectBtn}</span>
          </button>
          {mode === 'deferred' ? (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {copy.citizen.deferredHint}
            </span>
          ) : null}
        </div>
      )}

      {mode === 'track' && grievanceIdOrRef ? (
        <div className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-700/70">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {copy.citizen.existingTitle}
          </p>
          {loadingExisting ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{copy.loadingImage}</span>
            </div>
          ) : activeBeforeItems.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{copy.citizen.noExisting}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {activeBeforeItems.map((ev) => (
                <div
                  key={ev.evidence_id}
                  className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 dark:border-slate-700 dark:bg-slate-950/60"
                >
                  <EvidenceImagePreview
                    evidenceId={ev.evidence_id}
                    authRole="CITIZEN"
                    alt={`${copy.beforeLabel} v${ev.evidence_version}`}
                    className="h-36 w-full object-cover"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="font-semibold">
                      {copy.beforeLabel} · v{ev.evidence_version}
                    </span>
                    <span className="font-mono text-[10px]">
                      {ev.width}×{ev.height}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
