import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ActorType } from '../../types/grievance';
import type { CivicPromise } from '../../types/promise';
import { promiseService } from '../../services/promiseService';
import { formatIstDateTime, type PromiseCopy } from './promiseCopy';

export type PromiseActionMode = 'revise' | 'fulfill' | 'cancel';

interface PromiseActionModalProps {
  mode: PromiseActionMode;
  promise: CivicPromise;
  authRole: ActorType;
  copy: PromiseCopy;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PromiseActionModal({
  mode,
  promise,
  authRole,
  copy,
  onClose,
  onSuccess,
}: PromiseActionModalProps) {
  const [newDeadline, setNewDeadline] = useState(() => {
    const suggested = new Date(Math.max(Date.now() + 86400000, new Date(promise.due_at).getTime() + 86400000));
    return toDatetimeLocalValue(suggested.toISOString());
  });
  const [reason, setReason] = useState('');
  const [completionNote, setCompletionNote] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const title =
    mode === 'revise'
      ? copy.reviseModalTitle
      : mode === 'fulfill'
        ? copy.fulfillModalTitle
        : copy.cancelModalTitle;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'revise') {
      if (!newDeadline) {
        setError(copy.newDeadlineLabel);
        return;
      }
      const parsed = new Date(newDeadline);
      if (Number.isNaN(parsed.getTime())) {
        setError(copy.newDeadlineLabel);
        return;
      }
      if (reason.trim().length < 10) {
        setError(copy.reasonMinError);
        return;
      }
      setBusy(true);
      try {
        await promiseService.reviseDeadline(
          promise.promise_id,
          {
            new_due_at: parsed.toISOString(),
            reason: reason.trim(),
            expected_version: promise.version,
          },
          authRole
        );
        onSuccess(copy.successRevised);
      } catch (err) {
        setError(err instanceof Error ? err.message : copy.loadError);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === 'fulfill') {
      if (completionNote.trim().length < 5) {
        setError(copy.completionNoteLabel);
        return;
      }
      setBusy(true);
      try {
        await promiseService.fulfillPromise(
          promise.promise_id,
          {
            completion_note: completionNote.trim(),
            evidence_reference: evidenceRef.trim() || null,
            expected_version: promise.version,
          },
          authRole
        );
        onSuccess(copy.successFulfilled);
      } catch (err) {
        setError(err instanceof Error ? err.message : copy.loadError);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (reason.trim().length < 10) {
      setError(copy.reasonMinError);
      return;
    }
    setBusy(true);
    try {
      await promiseService.cancelPromise(
        promise.promise_id,
        {
          reason: reason.trim(),
          expected_version: promise.version,
        },
        authRole
      );
      onSuccess(copy.successCancelled);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="promise-action-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111C33]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3
              id="promise-action-modal-title"
              className="text-base font-bold text-[#0F172A] dark:text-white"
            >
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {promise.public_reference} · {promise.action_text}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={copy.closeBtn}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-rose-900 dark:border-rose-600/40 dark:bg-rose-950/45 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {mode === 'revise' && (
            <>
              <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-900">
                <span className="text-slate-500 dark:text-slate-400">{copy.originalDeadline}: </span>
                <strong className="text-[#0F172A] dark:text-white">
                  {formatIstDateTime(promise.original_due_at)}
                </strong>
              </div>
              <div>
                <label
                  htmlFor="promise-new-deadline"
                  className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                >
                  {copy.newDeadlineLabel}
                </label>
                <input
                  id="promise-new-deadline"
                  type="datetime-local"
                  value={newDeadline}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </>
          )}

          {(mode === 'revise' || mode === 'cancel') && (
            <div>
              <label
                htmlFor="promise-action-reason"
                className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
              >
                {copy.reasonLabel}
              </label>
              <textarea
                id="promise-action-reason"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={10}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          )}

          {mode === 'fulfill' && (
            <>
              <div>
                <label
                  htmlFor="promise-completion-note"
                  className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                >
                  {copy.completionNoteLabel}
                </label>
                <textarea
                  id="promise-completion-note"
                  rows={3}
                  value={completionNote}
                  onChange={(e) => setCompletionNote(e.target.value)}
                  placeholder={copy.completionNotePlaceholder}
                  required
                  minLength={5}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="promise-evidence-ref"
                  className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                >
                  {copy.evidenceRefLabel}
                </label>
                <input
                  id="promise-evidence-ref"
                  type="text"
                  value={evidenceRef}
                  onChange={(e) => setEvidenceRef(e.target.value)}
                  placeholder={copy.evidenceRefPlaceholder}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  {copy.evidenceDisclaimer}
                </p>
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {copy.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`rounded-xl px-4 py-2 font-semibold text-white transition disabled:opacity-50 ${
                mode === 'cancel'
                  ? 'bg-rose-700 hover:bg-rose-800'
                  : 'bg-[#0F766E] hover:bg-[#0D5F59]'
              }`}
            >
              {busy ? copy.savingBtn : copy.submitBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
