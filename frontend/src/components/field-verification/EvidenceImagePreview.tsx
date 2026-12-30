import { useEffect, useState } from 'react';
import { ImageOff, Loader2, Maximize2, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { getFieldVerificationCopy } from '../../i18n/fieldVerificationCopy';
import { fieldVerificationService } from '../../services/fieldVerificationService';
import type { ActorType } from '../../types/grievance';

interface EvidenceImagePreviewProps {
  evidenceId: string;
  authRole: ActorType;
  alt: string;
  className?: string;
  allowEnlarge?: boolean;
}

/**
 * Fetches protected evidence bytes with `Authorization: Bearer` header into a revocable Blob URL.
 * Never embeds JWT tokens in query strings and always revokes Blob URLs on change/unmount.
 */
export function EvidenceImagePreview({
  evidenceId,
  authRole,
  alt,
  className = 'h-48 w-full object-cover',
  allowEnlarge = true,
}: EvidenceImagePreviewProps) {
  const { language } = useLanguage();
  const copy = getFieldVerificationCopy(language);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enlarged, setEnlarged] = useState(false);

  useEffect(() => {
    let active = true;
    let revokeFn: (() => void) | null = null;
    const controller = new AbortController();

    setLoading(true);
    setError(null);
    setBlobUrl(null);

    fieldVerificationService
      .fetchEvidenceBlobUrl(evidenceId, authRole, controller.signal)
      .then((handle) => {
        if (!active) {
          handle.revoke();
          return;
        }
        revokeFn = handle.revoke;
        setBlobUrl(handle.url);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : copy.imageUnavailable);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (revokeFn) {
        revokeFn();
      }
    };
  }, [authRole, copy.imageUnavailable, evidenceId]);

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 ${className}`}
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>{copy.loadingImage}</span>
      </div>
    );
  }

  if (error || !blobUrl) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400 ${className}`}
      >
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span>{error || copy.imageUnavailable}</span>
      </div>
    );
  }

  return (
    <>
      <div className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-950">
        <img src={blobUrl} alt={alt} className={className} />
        {allowEnlarge ? (
          <button
            type="button"
            onClick={() => setEnlarged(true)}
            aria-label={copy.enlargeBtn}
            className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-lg border border-white/30 bg-slate-900/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm transition hover:bg-slate-900"
          >
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            <span>{copy.enlargeBtn}</span>
          </button>
        ) : null}
      </div>

      {enlarged ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => setEnlarged(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setEnlarged(false)}
              aria-label={copy.closePreviewBtn}
              className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-lg bg-slate-900/85 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{copy.closePreviewBtn}</span>
            </button>
            <img src={blobUrl} alt={alt} className="max-h-[84vh] w-auto rounded-xl object-contain" />
          </div>
        </div>
      ) : null}
    </>
  );
}
