import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquarePlus,
  Send,
} from 'lucide-react';
import type {
  CitizenFollowUpRecord,
  GrievanceCase,
  PolicyFieldDefinition,
  SupportedLanguage,
} from '../../types/grievance';
import { grievanceService } from '../../services/grievanceService';
import { ApiError } from '../../services/apiClient';
import { getExtension05Copy } from '../../i18n/extension05Copy';
import { useConnectivity } from '../../hooks/useConnectivity';
import { DynamicPolicyFieldsSection } from '../policy/DynamicPolicyFieldsSection';

interface CitizenClarificationCardProps {
  grievance: GrievanceCase;
  language: SupportedLanguage;
  onGrievanceUpdated: (updated: GrievanceCase) => void;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `resp-${crypto.randomUUID()}`;
  }
  return `resp-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function extractClarificationPrompt(grievance: GrievanceCase, fallbackPrompt: string): string {
  const history = Array.isArray(grievance.status_history) ? grievance.status_history : [];
  for (let idx = history.length - 1; idx >= 0; idx -= 1) {
    const entry = history[idx] as unknown as Record<string, unknown>;
    const entryStatus = entry?.status ?? entry?.new_status;
    const rawNote =
      typeof entry?.note === 'string' && entry.note.trim().length > 0
        ? entry.note
        : typeof entry?.reason_note === 'string'
          ? entry.reason_note
          : '';
    if (entryStatus === 'WAITING_FOR_CITIZEN' && rawNote.trim().length > 0) {
      return rawNote.trim();
    }
  }
  return fallbackPrompt;
}

export function CitizenClarificationCard({
  grievance,
  language,
  onGrievanceUpdated,
}: CitizenClarificationCardProps) {
  const copy = getExtension05Copy(language).clarification;
  const { isOnline } = useConnectivity();
  const [message, setMessage] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const attemptSignatureRef = useRef<string>('');

  useEffect(() => {
    setAnswers((grievance.answers as Record<string, unknown>) ?? {});
  }, [grievance.grievance_id, grievance.answers]);

  const followUps: CitizenFollowUpRecord[] = useMemo(
    () => (Array.isArray(grievance.follow_ups) ? grievance.follow_ups : []),
    [grievance.follow_ups]
  );

  const isWaiting = grievance.status === 'WAITING_FOR_CITIZEN';
  if (!isWaiting && followUps.length === 0 && !successNote) {
    return null;
  }

  const officerPrompt = extractClarificationPrompt(grievance, copy.defaultPrompt);
  const isProlonged = grievance.silence_status === 'PROLONGED_SILENCE';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError(copy.validationMinLength);
      return;
    }

    const nextSignature = JSON.stringify({
      id: grievance.grievance_id,
      message: trimmed,
      evidenceRef: evidenceRef.trim(),
      answers,
    });
    if (attemptSignatureRef.current !== nextSignature) {
      attemptSignatureRef.current = nextSignature;
      idempotencyKeyRef.current = createIdempotencyKey();
    }

    if (!isOnline) {
      setError(copy.offlineBlockedHint);
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessNote(null);

    try {
      const result = await grievanceService.submitCitizenClarificationResponse(
        grievance.public_reference || grievance.grievance_id,
        {
          message: trimmed,
          answers,
          evidence_reference: evidenceRef.trim() || null,
          client_captured_at: new Date().toISOString(),
        },
        idempotencyKeyRef.current
      );
      onGrievanceUpdated(result.grievance);
      const statusText = `${copy.submittedBanner} ${copy.resumedStatusLabel}: ${result.new_status}${
        result.replayed ? ` (${copy.replayedNotice})` : ''
      }`;
      setSuccessNote(statusText);
      setMessage('');
      setEvidenceRef('');
      attemptSignatureRef.current = '';
      idempotencyKeyRef.current = createIdempotencyKey();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message || copy.submitErrorFallback);
      } else {
        setError(copy.submitErrorFallback);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label={copy.sectionTitle}
      className="mt-5 rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-700/60 dark:bg-amber-950/25 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <MessageSquarePlus
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">{copy.sectionTitle}</h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {copy.sectionSubtitle}
            </p>
          </div>
        </div>
        {grievance.follow_up_stage ? (
          <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200">
            {copy.stagePrefix} {grievance.follow_up_stage}
          </span>
        ) : null}
      </div>

      {isWaiting ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
          <p className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {copy.officerPromptLabel}
          </p>
          <p className="mt-1 font-medium text-[#0F172A] dark:text-slate-100">{officerPrompt}</p>
          <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            {grievance.waiting_for_citizen_since ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {copy.requestedSinceLabel}:{' '}
                {new Date(grievance.waiting_for_citizen_since).toLocaleString()}
              </span>
            ) : null}
            {grievance.next_follow_up_at ? (
              <span>
                {copy.nextFollowUpLabel}: {new Date(grievance.next_follow_up_at).toLocaleString()}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {isProlonged ? (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{copy.prolongedNotice}</span>
        </div>
      ) : null}

      {successNote ? (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{successNote}</span>
        </div>
      ) : null}

      {isWaiting ? (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div>
            <label
              htmlFor={`citizen-clarification-response-${grievance.grievance_id}`}
              className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
            >
              {copy.responseLabel}
            </label>
            <textarea
              id={`citizen-clarification-response-${grievance.grievance_id}`}
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={copy.responsePlaceholder}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          {grievance.missing_required_fields && grievance.missing_required_fields.length > 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-2 text-xs font-semibold text-[#0F172A] dark:text-white">
                {copy.additionalFieldsTitle}
              </p>
              <DynamicPolicyFieldsSection
                requiredFieldIds={grievance.missing_required_fields.map((m) => m.field_id)}
                fieldDefs={grievance.missing_required_fields.map((m) => ({
                  field_id: m.field_id,
                  prompt: m.prompt,
                  field_type: (m.field_type as PolicyFieldDefinition['field_type']) || 'text',
                  constraint_spec: m.constraint_spec ?? null,
                }))}
                answers={answers}
                onChange={setAnswers}
              />
            </div>
          ) : null}

          <div>
            <label
              htmlFor={`citizen-clarification-ref-${grievance.grievance_id}`}
              className="block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {copy.evidenceNoteLabel}
            </label>
            <input
              id={`citizen-clarification-ref-${grievance.grievance_id}`}
              type="text"
              value={evidenceRef}
              onChange={(e) => setEvidenceRef(e.target.value)}
              placeholder={copy.evidenceNotePlaceholder}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#0F766E] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? copy.submittingButton : copy.submitButton}</span>
            </button>
          </div>
        </form>
      ) : null}

      <div className="mt-4 border-t border-amber-200/80 pt-3 dark:border-slate-700">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          {copy.historyTitle}
        </p>
        {followUps.length === 0 ? (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{copy.noHistoryYet}</p>
        ) : (
          <ul className="mt-2 space-y-1.5 text-xs">
            {followUps.map((row) => (
              <li
                key={row.follow_up_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {copy.stagePrefix} {row.reminder_stage}
                  </span>
                  <span className="font-medium text-[#0F172A] dark:text-white">
                    {copy.eventLabels[row.event_type] ?? row.event_type}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {row.citizen_responded_at
                    ? `${copy.respondedLabel}: ${new Date(row.citizen_responded_at).toLocaleString()}`
                    : new Date(row.notified_at ?? row.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
