import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  GitBranch,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type {
  EscalationEvent,
  EscalationOverview,
  GrievanceDispute,
} from '../../types/grievance';

export function formatEscalationLevel(level?: string | null): string {
  return (level || 'DUTY_OFFICER').replace(/_/g, ' ');
}

export function EscalationLevelBadge({ level }: { level?: string | null }) {
  const norm = level || 'DUTY_OFFICER';
  const styles =
    norm === 'HUMAN_INTERVENTION'
      ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/50 dark:bg-rose-950/50 dark:text-rose-200'
      : norm === 'SENIOR_OFFICER'
        ? 'border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-500/50 dark:bg-orange-950/50 dark:text-orange-200'
        : norm === 'SUPERVISOR'
          ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/50 dark:text-amber-200'
          : 'border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${styles}`}
    >
      <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{formatEscalationLevel(norm)}</span>
    </span>
  );
}

export function DisputeStatusBadge({ status }: { status: string }) {
  const norm = status.toUpperCase();
  const styles =
    norm === 'APPROVED'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-600/50 dark:bg-emerald-950/45 dark:text-emerald-200'
      : norm === 'REJECTED'
        ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/50 dark:bg-rose-950/45 dark:text-rose-200'
        : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/50 dark:bg-amber-950/45 dark:text-amber-200';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${styles}`}
    >
      {norm}
    </span>
  );
}

export function EscalationOverviewStrip({
  overview,
  title,
}: {
  overview: EscalationOverview;
  title?: string;
}) {
  return (
    <section aria-label={title ?? 'Extension 07 Escalation Overview'} className="space-y-2.5">
      {title && (
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          {title}
        </h2>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-amber-500 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            <span>Pending Disputes</span>
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-amber-700 dark:text-amber-300">
            {overview.pending_disputes_count}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0F766E] bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <RotateCcw className="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
            <span>Reopened Cases</span>
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0F766E] dark:text-teal-300">
            {overview.reopened_count}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-slate-400 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Level 1 · Duty Officer
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A] dark:text-white">
            {overview.duty_officer_pending}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-amber-600 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Level 2 · Supervisor
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-amber-800 dark:text-amber-300">
            {overview.supervisor_pending}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-orange-500 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Level 3 · Senior Officer
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-orange-700 dark:text-orange-300">
            {overview.senior_officer_pending}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-rose-600 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <ShieldAlert className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
            <span>Human Intervention</span>
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-rose-700 dark:text-rose-300">
            {overview.human_intervention_required_count}
          </p>
        </div>
      </div>
    </section>
  );
}

export function EscalationHistorySection({
  disputes = [],
  events = [],
  title = 'Dispute & Escalation History',
}: {
  disputes?: GrievanceDispute[];
  events?: EscalationEvent[];
  title?: string;
}) {
  if (disputes.length === 0 && events.length === 0) return null;

  return (
    <section
      aria-label={title}
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 dark:border-slate-800 dark:bg-[#111C33]"
    >
      <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <GitBranch className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
        <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">{title}</h3>
      </div>

      {disputes.length > 0 && (
        <div className="space-y-2.5">
          {disputes.map((d) => (
            <div
              key={d.dispute_id}
              className="rounded-xl border border-slate-200/90 bg-[#F8F7F4] p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#0F172A] dark:text-white">
                    Dispute: {d.dispute_reason.replace(/_/g, ' ')}
                  </span>
                  <DisputeStatusBadge status={d.status} />
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {new Date(d.created_at).toLocaleString()}
                </span>
              </div>
              <p className="leading-relaxed text-slate-700 dark:text-slate-200">{d.explanation}</p>
              {d.evidence_reference && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Evidence ref: <span className="font-mono font-medium">{d.evidence_reference}</span>
                </p>
              )}
              {d.review_decision_note && (
                <p className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  Review decision ({d.reviewed_by || 'Staff'}): {d.review_decision_note}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div className="space-y-2.5">
          {events.map((ev) => (
            <div
              key={ev.id}
              className="rounded-xl border border-slate-200/90 bg-[#F8F7F4] p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F766E] dark:text-teal-300">
                  <span>{formatEscalationLevel(ev.from_level)}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatEscalationLevel(ev.to_level)}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                    {ev.trigger_type}
                  </span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {new Date(ev.created_at).toLocaleString()}
                </span>
              </div>
              <p className="text-slate-700 dark:text-slate-200">{ev.reason}</p>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  Status: {ev.from_status} → {ev.to_status}
                </span>
                {ev.new_officer_id && <span>Assigned: {ev.new_officer_id}</span>}
                {ev.new_deadline && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    New Deadline: {new Date(ev.new_deadline).toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function PendingDisputesReviewPanel({
  disputes,
  title = 'Citizen Disputes Awaiting Authorized Review',
  canApproveException = false,
  onApprove,
  onReject,
}: {
  disputes: GrievanceDispute[];
  title?: string;
  canApproveException?: boolean;
  onApprove: (dispute: GrievanceDispute, reason: string, allowException: boolean) => Promise<void>;
  onReject: (dispute: GrievanceDispute, reason: string) => Promise<void>;
}) {
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [exceptionById, setExceptionById] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const pending = disputes.filter((d) => d.status === 'PENDING');

  const handleDecision = async (dispute: GrievanceDispute, action: 'approve' | 'reject') => {
    const rationale = (notesById[dispute.dispute_id] ?? '').trim();
    if (rationale.length < 3) {
      setFeedback({ type: 'err', text: 'Please enter at least 3 characters of review rationale.' });
      return;
    }
    setBusyId(dispute.dispute_id);
    setFeedback(null);
    try {
      if (action === 'approve') {
        await onApprove(dispute, rationale, Boolean(exceptionById[dispute.dispute_id]));
        setFeedback({
          type: 'ok',
          text: `Approved dispute on ${dispute.public_reference ?? dispute.grievance_id}; grievance reopened cleanly.`,
        });
      } else {
        await onReject(dispute, rationale);
        setFeedback({
          type: 'ok',
          text: `Rejected dispute on ${dispute.public_reference ?? dispute.grievance_id}; prior status preserved.`,
        });
      }
      setNotesById((prev) => ({ ...prev, [dispute.dispute_id]: '' }));
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to record dispute review decision.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">{title}</h2>
        <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
          {pending.length} pending
        </span>
      </div>

      {feedback && (
        <p
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg px-3 py-2 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {pending.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          No pending citizen resolution disputes require action right now.
        </p>
      ) : (
        <div className="space-y-3">
          {pending.map((d) => {
            const busy = busyId === d.dispute_id;
            const refLabel = d.public_reference || d.grievance_id;
            return (
              <div
                key={d.dispute_id}
                className="space-y-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/officer/grievance-details/${encodeURIComponent(refLabel)}`}
                        className="font-mono text-xs font-bold text-[#0F766E] hover:underline dark:text-teal-300"
                      >
                        {refLabel}
                      </Link>
                      <DisputeStatusBadge status={d.status} />
                      {d.escalation_level && <EscalationLevelBadge level={d.escalation_level} />}
                      {typeof d.reopened_count === 'number' && d.reopened_count > 0 && (
                        <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          Reopened ×{d.reopened_count}
                        </span>
                      )}
                    </div>
                    <p className="font-semibold text-[#0F172A] dark:text-white">
                      Reason: {d.dispute_reason.replace(/_/g, ' ')}
                    </p>
                    <p className="leading-relaxed text-slate-700 dark:text-slate-200">{d.explanation}</p>
                    {d.evidence_reference && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Evidence: <span className="font-mono">{d.evidence_reference}</span>
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {new Date(d.created_at).toLocaleString()}
                  </span>
                </div>

                <div className="space-y-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Review Rationale (required)
                  </label>
                  <input
                    type="text"
                    value={notesById[d.dispute_id] ?? ''}
                    onChange={(e) =>
                      setNotesById((prev) => ({ ...prev, [d.dispute_id]: e.target.value }))
                    }
                    placeholder="Enter verification outcome or rejection rationale..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  {canApproveException && (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={Boolean(exceptionById[d.dispute_id])}
                        onChange={(e) =>
                          setExceptionById((prev) => ({
                            ...prev,
                            [d.dispute_id]: e.target.checked,
                          }))
                        }
                        className="rounded accent-[#0F766E]"
                      />
                      <span>Allow policy window/limit exception (Human Reviewer / District Admin only)</span>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecision(d, 'approve')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0D5F59] disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Approve & Reopen</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecision(d, 'reject')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reject Dispute</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
