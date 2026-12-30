import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Lock, ShieldAlert, Sparkles, X } from 'lucide-react';
import type { ActorType, SupportedLanguage } from '../../types/grievance';
import type {
  ConfirmPromiseItem,
  ExtractPromisesResponse,
  ExtractedPromiseCandidate,
} from '../../types/promise';
import { promiseService } from '../../services/promiseService';
import type { PromiseCopy } from './promiseCopy';

interface EditableDraft extends ExtractedPromiseCandidate {
  selected: boolean;
  dueLocal: string;
}

interface PromiseExtractionModalProps {
  grievanceRef: string;
  grievanceId: string;
  language: SupportedLanguage;
  authRole: ActorType;
  copy: PromiseCopy;
  onClose: () => void;
  onConfirmed: (message: string) => void;
}

function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PromiseExtractionModal({
  grievanceRef,
  grievanceId,
  language,
  authRole,
  copy,
  onClose,
  onConfirmed,
}: PromiseExtractionModalProps) {
  const [responseText, setResponseText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractPromisesResponse | null>(null);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !extracting && !confirming) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [extracting, confirming, onClose]);

  const handleExtract = async () => {
    const cleaned = responseText.trim();
    if (cleaned.length < 5) {
      setError(copy.responseLabel);
      return;
    }
    setExtracting(true);
    setError(null);
    idempotencyKeyRef.current = null;
    try {
      const res = await promiseService.extractPromises(
        grievanceRef,
        {
          response_text: cleaned,
          language_hint: language,
        },
        authRole
      );
      setResult(res);
      setDrafts(
        res.candidates.map((c) => ({
          ...c,
          selected: c.kind === 'ACTIONABLE' && Boolean(c.proposed_due_at),
          dueLocal: toLocalInput(c.proposed_due_at),
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setExtracting(false);
    }
  };

  const updateDraft = (tempId: string, patch: Partial<EditableDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.temp_id === tempId ? { ...d, ...patch } : d)));
  };

  const handleConfirm = async () => {
    if (!result) return;
    setError(null);
    const selected = drafts.filter((d) => d.selected);
    if (selected.length === 0) {
      setError(copy.noCandidatesSelected);
      return;
    }
    const items: ConfirmPromiseItem[] = [];
    for (const d of selected) {
      if (!d.dueLocal) {
        setError(copy.clarificationRequiredError);
        return;
      }
      const parsedDue = new Date(d.dueLocal);
      if (Number.isNaN(parsedDue.getTime())) {
        setError(copy.clarificationRequiredError);
        return;
      }
      items.push({
        action_text: d.action_text.trim(),
        source_quote: d.source_quote.trim(),
        deadline_phrase: d.deadline_phrase ?? null,
        due_at: parsedDue.toISOString(),
        responsible_authority: d.responsible_authority.trim() || null,
        assigned_staff_id: d.assigned_staff_id ?? null,
        source_method: result.extraction_source,
      });
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = `prm-batch-${grievanceId}-${Date.now()}`;
    }

    setConfirming(true);
    try {
      await promiseService.confirmPromises(
        grievanceRef,
        {
          items,
          reference_timestamp: result.reference_timestamp,
          officer_confirmed: true,
        },
        idempotencyKeyRef.current,
        authRole
      );
      idempotencyKeyRef.current = null;
      onConfirmed(copy.successConfirmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="promise-extract-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111C33]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
              <h3
                id="promise-extract-modal-title"
                className="text-base font-bold text-[#0F172A] dark:text-white"
              >
                {copy.extractModalTitle}
              </h3>
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/45 dark:text-amber-200">
                {copy.advisoryBadge}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {copy.extractModalSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={extracting || confirming}
            aria-label={copy.closeBtn}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="promise-extract-textarea"
                className="font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.responseLabel}
              </label>
              {import.meta.env.DEV && (
                <button
                  type="button"
                  onClick={() => setResponseText(copy.sampleResponse)}
                  className="text-[11px] font-semibold text-[#0F766E] hover:underline dark:text-teal-300"
                >
                  {copy.loadSampleBtn}
                </button>
              )}
            </div>
            <textarea
              id="promise-extract-textarea"
              rows={3}
              value={responseText}
              onChange={(e) => setResponseText(e.target.value)}
              placeholder={copy.responsePlaceholder}
              className="w-full rounded-xl border border-slate-300 bg-slate-50/50 px-3 py-2.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={extracting || responseText.trim().length < 5}
                onClick={() => void handleExtract()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 py-2 font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{extracting ? copy.analyzing : copy.analyzeBtn}</span>
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-900 dark:border-rose-600/40 dark:bg-rose-950/45 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-3">
              {/* Source / Privacy / Fallback Status Bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3 text-[11px] dark:border-slate-800 dark:bg-slate-900">
                <span className="rounded-full bg-teal-100 px-2.5 py-0.5 font-semibold text-teal-900 dark:bg-teal-950/60 dark:text-teal-200">
                  {result.extraction_source === 'GEMINI_EXTRACTED'
                    ? copy.geminiSource
                    : copy.fallbackSource}
                </span>
                {result.privacy_mode_local_only && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 font-semibold text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    {copy.privacyLocalBadge}
                  </span>
                )}
                {result.fallback_reason && !result.privacy_mode_local_only && (
                  <span className="text-slate-600 dark:text-slate-300">
                    ({result.fallback_reason})
                  </span>
                )}
                {result.rejected_count > 0 && (
                  <span className="text-amber-800 dark:text-amber-200">
                    · {result.rejected_count} {copy.rejectedCountLabel}
                  </span>
                )}
              </div>

              {result.security_warnings.length > 0 && (
                <div
                  role="status"
                  className="rounded-xl border border-rose-300 bg-rose-50/80 p-3 text-[11px] text-rose-900 dark:border-rose-600/45 dark:bg-rose-950/45 dark:text-rose-200"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-bold">{copy.securityWarningTitle}</p>
                      {result.security_warnings.map((w, i) => (
                        <p key={i}>{w.summary}</p>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {drafts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  No actionable commitments detected in the text.
                </div>
              ) : (
                <div className="space-y-3">
                  {drafts.map((d) => (
                    <div
                      key={d.temp_id}
                      className={`rounded-xl border p-3.5 transition ${
                        d.needs_clarification && !d.dueLocal
                          ? 'border-amber-300 bg-amber-50/50 dark:border-amber-600/40 dark:bg-amber-950/25'
                          : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900/70'
                      }`}
                    >
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[#0F172A] dark:text-white">
                          <input
                            type="checkbox"
                            checked={d.selected}
                            onChange={(e) => updateDraft(d.temp_id, { selected: e.target.checked })}
                            className="h-4 w-4 rounded border-slate-300 accent-[#0F766E]"
                          />
                          <span>{copy.selectToConfirm}</span>
                        </label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {d.kind === 'VAGUE' && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/60 dark:text-amber-200">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              {copy.clarificationBadge}
                            </span>
                          )}
                          {d.deadline_interpretation && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {d.deadline_interpretation}
                            </span>
                          )}
                        </div>
                      </div>

                      {d.clarification_prompt && !d.dueLocal && (
                        <p className="mb-2 rounded-lg bg-amber-100/80 px-2.5 py-1.5 text-[11px] text-amber-950 dark:bg-amber-950/50 dark:text-amber-200">
                          {d.clarification_prompt}
                        </p>
                      )}

                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label className="mb-0.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {copy.actionFieldLabel}
                          </label>
                          <input
                            type="text"
                            value={d.action_text}
                            onChange={(e) => updateDraft(d.temp_id, { action_text: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {copy.deadlineFieldLabel}
                          </label>
                          <input
                            type="datetime-local"
                            value={d.dueLocal}
                            onChange={(e) => updateDraft(d.temp_id, { dueLocal: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {copy.authorityFieldLabel}
                          </label>
                          <input
                            type="text"
                            value={d.responsible_authority}
                            onChange={(e) =>
                              updateDraft(d.temp_id, { responsible_authority: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                      </div>
                      <p className="mt-2 text-[11px] italic text-slate-500 dark:text-slate-400">
                        {copy.quoteFieldLabel}: &ldquo;{d.source_quote}&rdquo;
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3.5 text-xs dark:border-slate-800">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {copy.independentNotice}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={extracting || confirming}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {copy.cancelBtn}
            </button>
            {result && drafts.length > 0 && (
              <button
                type="button"
                disabled={confirming}
                onClick={() => void handleConfirm()}
                className="rounded-xl bg-[#0F172A] px-4 py-2 font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-50 dark:bg-teal-700 dark:hover:bg-teal-600"
              >
                {confirming ? copy.confirming : copy.confirmBtn}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
