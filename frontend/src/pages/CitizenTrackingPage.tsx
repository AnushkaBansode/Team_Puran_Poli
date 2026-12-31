import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  FileSearch,
  History,
  Lock,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  getLastPublicReference,
  hasActiveCitizenSession,
  isDemoPreviewEnabled,
} from '../services/apiClient';
import { grievanceService } from '../services/grievanceService';
import type { GrievanceCase, PolicyFieldDefinition } from '../types/grievance';
import {
  DynamicPolicyFieldsSection,
  validateDynamicAnswersMap,
} from '../components/policy/DynamicPolicyFieldsSection';
import { SensitiveLockBadge, StatusChip } from '../components/common/StatusBadges';
import {
  EscalationHistorySection,
  EscalationLevelBadge,
} from '../components/escalation/Extension07Widgets';
import {
  DuplicateClusterCard,
  ExplainabilityPanel,
  PrecedentEvidenceList,
} from '../components/explainability/ExplainabilityWidgets';
import { SlaRiskCard } from '../components/sla/SlaRiskCard';
import { CitizenEvidenceUpload } from '../components/field-verification/CitizenEvidenceUpload';
import { CitizenClarificationCard } from '../components/silent-citizens/CitizenClarificationCard';
import { ConnectedCitizenTaskProgressSummary } from '../components/department-tasks/ConnectedCitizenTaskProgressSummary';
import { createCitizenTaskProgressProvider } from '../services/departmentTaskService';
import { Breadcrumbs, EmptyState, LoadingSkeleton, UnavailableBanner } from '../components/ui';

const PREVIEW_REFERENCES = ['GRV-PREVIEW-001', 'GRV-PREVIEW-002', 'GRV-PREVIEW-003'];

export function CitizenTrackingPage() {
  const { referenceId } = useParams<{ referenceId?: string }>();
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const showPreviewRefs = isDemoPreviewEnabled();

  const [query, setQuery] = useState(
    referenceId ?? getLastPublicReference() ?? (showPreviewRefs ? 'GRV-PREVIEW-001' : '')
  );
  const [grievance, setGrievance] = useState<GrievanceCase | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('PROBLEM_NOT_FIXED');
  const [disputeExplanation, setDisputeExplanation] = useState('');
  const [disputeEvidence, setDisputeEvidence] = useState('');
  const [disputeConfirmed, setDisputeConfirmed] = useState(false);
  const [disputeBusy, setDisputeBusy] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeSuccess, setDisputeSuccess] = useState<string | null>(null);
  const disputeInFlightRef = useRef(false);
  const disputeIdempotencyRef = useRef<string | null>(null);
  const [supplementAnswers, setSupplementAnswers] = useState<Record<string, unknown>>({});
  const [supplementBusy, setSupplementBusy] = useState(false);
  const [supplementError, setSupplementError] = useState<string | null>(null);
  const [supplementSuccess, setSupplementSuccess] = useState<string | null>(null);
  const citizenTaskProvider = useMemo(() => createCitizenTaskProgressProvider(), []);

  const fetchCase = async (ref: string) => {
    if (!ref.trim()) return;
    setLoading(true);
    setSearched(true);
    setErrorMessage(null);
    try {
      const result = await grievanceService.getGrievanceByReference(ref);
      setGrievance(result);
      setSupplementAnswers({});
      setSupplementError(null);
      setSupplementSuccess(null);
    } catch (err) {
      setGrievance(null);
      setErrorMessage(err instanceof Error ? err.message : 'Unable to retrieve grievance status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initialRef =
      referenceId ?? getLastPublicReference() ?? (showPreviewRefs ? 'GRV-PREVIEW-001' : '');
    setQuery(initialRef);
    if (initialRef) {
      void fetchCase(initialRef);
    } else {
      setSearched(false);
      setGrievance(null);
    }
  }, [referenceId, showPreviewRefs]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    navigate(`/citizen/track-grievance/${encodeURIComponent(query.trim())}`);
  };

  const handleDisputeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!grievance || disputeInFlightRef.current || disputeBusy) return;
    const cleaned = disputeExplanation.trim();
    if (cleaned.length < 5) {
      setDisputeError(t.tracking.disputeExplanationError);
      return;
    }
    if (!disputeConfirmed) {
      setDisputeError(t.tracking.disputeConfirmError);
      return;
    }
    disputeInFlightRef.current = true;
    setDisputeBusy(true);
    setDisputeError(null);
    setDisputeSuccess(null);
    if (!disputeIdempotencyRef.current) {
      disputeIdempotencyRef.current = `disp-${grievance.grievance_id}-${Date.now()}`;
    }
    try {
      const updated = await grievanceService.disputeGrievanceResolution(
        grievance.public_reference,
        {
          dispute_reason: disputeReason,
          explanation: cleaned,
          evidence_reference: disputeEvidence.trim() || undefined,
        },
        disputeIdempotencyRef.current
      );
      setGrievance(updated);
      setDisputeOpen(false);
      setDisputeExplanation('');
      setDisputeEvidence('');
      setDisputeConfirmed(false);
      disputeIdempotencyRef.current = null;
      setDisputeSuccess(t.tracking.disputePendingNotice);
    } catch (err) {
      setDisputeError(err instanceof Error ? err.message : 'Unable to submit dispute.');
    } finally {
      disputeInFlightRef.current = false;
      setDisputeBusy(false);
    }
  };

  const handleSupplementSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!grievance || !grievance.missing_required_fields?.length || supplementBusy) return;
    setSupplementError(null);
    setSupplementSuccess(null);
    const defs: PolicyFieldDefinition[] = grievance.missing_required_fields.map((m) => ({
      field_id: m.field_id,
      prompt: m.prompt,
      field_type: (m.field_type as PolicyFieldDefinition['field_type']) || 'text',
      constraint_spec: m.constraint_spec ?? null,
    }));
    const reqIds = grievance.missing_required_fields.map((m) => m.field_id);
    const check = validateDynamicAnswersMap(reqIds, defs, supplementAnswers);
    if (!check.valid) {
      setSupplementError(check.error ?? 'Please fill all requested policy fields.');
      return;
    }
    setSupplementBusy(true);
    try {
      const updated = await grievanceService.supplementGrievanceMissingInfo(
        grievance.public_reference,
        check.cleaned
      );
      setGrievance(updated);
      setSupplementAnswers({});
      setSupplementSuccess('Additional information saved to your existing grievance.');
    } catch (err) {
      setSupplementError(err instanceof Error ? err.message : 'Unable to save additional details.');
    } finally {
      setSupplementBusy(false);
    }
  };

  const hasPendingDispute = Boolean(grievance?.disputes?.some((d) => d.status === 'PENDING'));

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.citizen.name, to: '/citizen/dashboard' },
          { label: t.portals.citizen.nav.track },
        ]}
      />

      {/* Search & Reference Instructions */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold text-[#0F172A] dark:text-white">
            {t.tracking.pageTitle}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {t.tracking.pageSubtitle}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="tracking-ref-input" className="sr-only">
            {t.tracking.searchPlaceholder}
          </label>
          <input
            id="tracking-ref-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.tracking.searchPlaceholder}
            className="flex-1 rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-2.5 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-slate-400 transition focus:border-violet-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#6554D0] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#5141B8] disabled:opacity-60"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>{t.tracking.searchButton}</span>
          </button>
        </form>

        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {t.tracking.instructionsNote}
        </p>

        {showPreviewRefs ? (
          <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">{t.tracking.quickSamplesLabel}</span>
            {PREVIEW_REFERENCES.map((ref) => (
              <button
                key={ref}
                type="button"
                onClick={() => navigate(`/track/${ref}`)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {ref}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {loading ? <LoadingSkeleton variant="detail" /> : null}

      {/* Polished Pre-Lookup Empty State */}
      {!loading && !errorMessage && !searched && !grievance ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-[#111C33]">
          <div className="mx-auto max-w-2xl text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50 text-[#6554D0] dark:bg-violet-950/50 dark:text-violet-300">
              <FileSearch className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
              {t.tracking.emptyGuideTitle}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t.tracking.emptyGuideBody}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Link
                to="/citizen/grievance-history"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <span>{t.tracking.emptyGuideHistoryLink}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                to="/citizen/register-grievance"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5141B8]"
              >
                <span>{t.citizenPortal.quickRegisterTitle}</span>
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {!loading && !errorMessage && searched && !grievance ? (
        <EmptyState title={t.tracking.notFoundTitle} description={t.tracking.notFoundBody} />
      ) : null}

      {!loading && grievance ? (
        <div className="space-y-6">
          {/* Structured Case Summary */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-[#6554D0] dark:text-violet-300">
                  {t.tracking.summaryReference}
                </span>
                <h2 className="mt-0.5 font-mono text-xl font-bold text-[#0F172A] dark:text-white">
                  {grievance.public_reference}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {grievance.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={grievance.status} />
                <EscalationLevelBadge level={grievance.escalation_level} />
                {grievance.identity_hiding ? (
                  <SensitiveLockBadge label={t.tracking.privacyMaskBadge} />
                ) : null}
              </div>
            </div>

            <dl className="mt-5 grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDepartment}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.department_name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summarySubmitted}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {new Date(grievance.created_at).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDeadline}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.due_at ? new Date(grievance.due_at).toLocaleString() : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.intake.fieldLocality}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.broad_location_locality || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryIncident}</dt>
                <dd className="mt-1 font-mono font-semibold text-[#6554D0] dark:text-violet-300">
                  {grievance.root_incident_id ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.escalationLevelLabel}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {(grievance.escalation_level ?? 'DUTY_OFFICER').replace(/_/g, ' ')}
                  {grievance.reopened_count
                    ? ` · ${t.tracking.reopenedCountLabel} (${grievance.reopened_count})`
                    : ''}
                </dd>
              </div>
              {grievance.original_due_at && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    {t.tracking.originalDeadlineLabel}
                  </dt>
                  <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                    {new Date(grievance.original_due_at).toLocaleString()}
                  </dd>
                </div>
              )}
              {grievance.policy_version_number ? (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Active Policy Version</dt>
                  <dd className="mt-1 font-mono font-semibold text-[#6554D0] dark:text-violet-300">
                    V{grievance.policy_version_number}
                    {grievance.evidence_mode && grievance.evidence_mode !== 'standard'
                      ? ` · Evidence: ${grievance.evidence_mode}`
                      : ''}
                  </dd>
                </div>
              ) : null}
            </dl>

            {supplementSuccess ? (
              <div
                role="status"
                className="mt-4 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-200"
              >
                {supplementSuccess}
              </div>
            ) : null}

            {grievance.missing_required_fields &&
            grievance.missing_required_fields.length > 0 &&
            grievance.status !== 'RESOLVED' &&
            grievance.status !== 'CLOSED' ? (
              <form
                onSubmit={handleSupplementSubmit}
                className="mt-4 space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-700 dark:bg-amber-950/30"
              >
                <div className="flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-bold">
                      Updated Policy V{grievance.policy_version_number ?? 1} Requires Additional Details
                    </p>
                    <p className="mt-0.5">
                      Please supply the newly required details below to keep processing your existing ticket {grievance.public_reference}.
                    </p>
                  </div>
                </div>
                {supplementError ? (
                  <p role="alert" className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                    {supplementError}
                  </p>
                ) : null}
                <DynamicPolicyFieldsSection
                  requiredFieldIds={grievance.missing_required_fields.map((m) => m.field_id)}
                  fieldDefs={grievance.missing_required_fields.map((m) => ({
                    field_id: m.field_id,
                    prompt: m.prompt,
                    field_type: (m.field_type as PolicyFieldDefinition['field_type']) || 'text',
                    constraint_spec: m.constraint_spec ?? null,
                  }))}
                  answers={supplementAnswers}
                  onChange={setSupplementAnswers}
                  policyVersionLabel={`V${grievance.policy_version_number ?? 1}`}
                  title="Provide Requested Policy Details"
                />
                <button
                  type="submit"
                  disabled={supplementBusy}
                  className="rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5141B8] disabled:opacity-60"
                >
                  {supplementBusy ? 'Saving...' : 'Submit Missing Details'}
                </button>
              </form>
            ) : null}

            {grievance.policy_history && grievance.policy_history.length > 0 ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                <p className="font-semibold text-[#0F172A] dark:text-white">
                  Policy Re-Evaluation History ({grievance.policy_history.length})
                </p>
                <ul className="mt-1.5 space-y-1 text-slate-600 dark:text-slate-300">
                  {grievance.policy_history.map((snap, idx) => (
                    <li key={idx}>
                      V{snap.policy_version_number ?? '?'} (Dept: {snap.department_id ?? '—'}) → superseded by{' '}
                      <span className="font-mono font-semibold">{snap.replaced_by_version ?? 'latest'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <CitizenClarificationCard
              grievance={grievance}
              language={language}
              onGrievanceUpdated={(updated) => setGrievance(updated)}
            />

            {grievance.human_intervention_required && (
              <div
                role="status"
                className="mt-4 flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.tracking.humanInterventionNotice}</span>
              </div>
            )}

            {disputeSuccess && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900 dark:border-indigo-500/45 dark:bg-indigo-950/50 dark:text-indigo-200"
              >
                {disputeSuccess}
              </div>
            )}

            {(grievance.status === 'RESOLVED' || grievance.status === 'CLOSED') && !hasPendingDispute && (
              <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                {!disputeOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDisputeOpen(true);
                      setDisputeError(null);
                      setDisputeSuccess(null);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 dark:border-amber-500/45 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>{t.tracking.disputeButton}</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleDisputeSubmit}
                    className="space-y-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                      {t.tracking.disputeFormTitle} — {grievance.public_reference}
                    </h3>
                    {disputeError && (
                      <p role="alert" className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                        {disputeError}
                      </p>
                    )}
                    <div>
                      <label htmlFor="dispute-reason" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                        {t.tracking.disputeReasonLabel} *
                      </label>
                      <select
                        id="dispute-reason"
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="PROBLEM_NOT_FIXED">{t.tracking.disputeReasons.PROBLEM_NOT_FIXED}</option>
                        <option value="PROBLEM_PARTIALLY_FIXED">{t.tracking.disputeReasons.PROBLEM_PARTIALLY_FIXED}</option>
                        <option value="PROBLEM_RETURNED">{t.tracking.disputeReasons.PROBLEM_RETURNED}</option>
                        <option value="INCORRECT_RESOLUTION">{t.tracking.disputeReasons.INCORRECT_RESOLUTION}</option>
                        <option value="INSUFFICIENT_EVIDENCE">{t.tracking.disputeReasons.INSUFFICIENT_EVIDENCE}</option>
                        <option value="OTHER">{t.tracking.disputeReasons.OTHER}</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="dispute-explanation" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                        {t.tracking.disputeExplanationLabel} *
                      </label>
                      <textarea
                        id="dispute-explanation"
                        rows={3}
                        value={disputeExplanation}
                        onChange={(e) => setDisputeExplanation(e.target.value)}
                        placeholder={t.tracking.disputeExplanationPlaceholder}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="dispute-evidence" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                        {t.tracking.disputeEvidenceLabel}
                      </label>
                      <input
                        id="dispute-evidence"
                        type="text"
                        value={disputeEvidence}
                        onChange={(e) => setDisputeEvidence(e.target.value)}
                        placeholder={t.tracking.disputeEvidencePlaceholder}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={disputeConfirmed}
                        onChange={(e) => setDisputeConfirmed(e.target.checked)}
                        className="mt-0.5 rounded accent-[#6554D0]"
                      />
                      <span>{t.tracking.disputeConfirmLabel}</span>
                    </label>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={disputeBusy}
                        className="rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-60"
                      >
                        {disputeBusy ? t.tracking.disputeSubmittingBtn : t.tracking.disputeSubmitBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDisputeOpen(false)}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        {t.tracking.disputeCancelBtn}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>

          {/* SLA Deadline & Escalation Card */}
          <SlaRiskCard prediction={grievance.sla_prediction} />

          {/* Status Timeline + Notifications */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <History className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {t.tracking.timelineTitle}
                </h3>
              </div>
              {grievance.status_history.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
              ) : (
                <ol className="relative space-y-4 border-l-2 border-slate-200 pl-4 dark:border-slate-700">
                  {grievance.status_history.map((entry, idx) => (
                    <li key={`${entry.status}-${idx}`} className="relative">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#6554D0] dark:border-[#111C33]"
                      />
                      <div className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusChip status={entry.status} />
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(entry.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-2 text-slate-700 dark:text-slate-200">{entry.note}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <Bell className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {t.tracking.notificationsTitle}
                </h3>
              </div>
              {grievance.notifications.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
              ) : (
                <ul className="space-y-2.5">
                  {grievance.notifications.map((notif) => (
                    <li
                      key={notif.notification_id}
                      className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {notif.channel}
                          </span>
                          {notif.event_type ? (
                            <span className="rounded border border-violet-200 bg-violet-50 px-2 py-0.5 font-mono text-[10px] font-medium text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200">
                              {notif.event_type}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(notif.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-2 text-slate-700 dark:text-slate-200">
                        {notif.payload_redacted}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <EscalationHistorySection
            disputes={grievance.disputes}
            events={grievance.escalation_events}
            title={t.tracking.disputeHistoryTitle}
          />

          {hasActiveCitizenSession() ? (
            <ConnectedCitizenTaskProgressSummary
              grievanceIdOrRef={grievance.public_reference || grievance.grievance_id}
              grievanceStatus={grievance.status}
              provider={citizenTaskProvider}
            />
          ) : null}

          <CitizenEvidenceUpload
            mode="track"
            grievanceIdOrRef={grievance.public_reference || grievance.grievance_id}
          />

          <ExplainabilityPanel data={grievance.explainability} />

          {grievance.precedents.length > 0 ? (
            <PrecedentEvidenceList precedents={grievance.precedents} />
          ) : null}
          {grievance.root_incident_id || grievance.duplicate_candidates.length > 0 ? (
            <DuplicateClusterCard
              rootIncidentId={grievance.root_incident_id}
              candidates={grievance.duplicate_candidates}
            />
          ) : null}

          <div className="flex items-start gap-2.5 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-xs text-violet-950 dark:border-violet-800/50 dark:bg-violet-950/30 dark:text-violet-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
            <span>{t.portalHeroes.citizenPrivacyNote}</span>
          </div>

          <UnavailableBanner
            title={t.citizenPortal.feedbackTitle}
            detail={t.citizenPortal.feedbackUnavailable}
          />
        </div>
      ) : null}
    </div>
  );
}
