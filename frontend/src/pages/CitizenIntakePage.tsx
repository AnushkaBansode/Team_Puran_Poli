import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  HelpCircle,
  Lock,
  MapPin,
  Mic,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { NANDED_TALUKAS } from '../constants/nandedMedia';
import { useOfflineOutbox } from '../hooks/useOfflineOutbox';
import {
  ApiError,
  getActiveIntakeRequestId,
  getAuthIdentity,
  getCitizenPortalAuthRole,
  setActiveIntakeRequestId,
} from '../services/apiClient';
import { grievanceService } from '../services/grievanceService';
import {
  cacheOfflineCatalogData,
  clearIntakeDraft,
  isDraftMeaningfullyPopulated,
  loadCachedOfflineCatalogData,
  loadIntakeDraft,
  saveIntakeDraft,
} from '../services/offlineDraftService';
import { isOfflineNetworkError } from '../services/offlineOutboxService';
import type {
  ActivePolicySchema,
  CategoryMasterRecord,
  GrievanceCase,
  IntakeDraftFields,
  IntakeDraftResponse,
  OfflineIntakeDraftData,
  UrgencyLevel,
} from '../types/grievance';
import { OfflineStatusIndicator } from '../components/offline/OfflineStatusIndicator';
import {
  DynamicPolicyFieldsSection,
  validateDynamicAnswersMap,
} from '../components/policy/DynamicPolicyFieldsSection';
import {
  AiRecommendationTag,
  ConfidenceBadge,
  SensitiveLockBadge,
  StatusChip,
} from '../components/common/StatusBadges';
import { VoiceCapturePanel } from '../components/intake/VoiceCapturePanel';
import {
  DuplicateClusterCard,
  PrecedentEvidenceList,
} from '../components/explainability/ExplainabilityWidgets';
import {
  fieldVerificationService,
  generateIdempotencyKey,
} from '../services/fieldVerificationService';
import type { EvidencePublicOut } from '../types/fieldVerification';
import { CitizenEvidenceUpload } from '../components/field-verification/CitizenEvidenceUpload';
import { SecurityWarningPanel } from '../components/security/SecurityWarningPanel';
import { Breadcrumbs } from '../components/ui';

type IntakeMode = 'text' | 'voice';
type IntakeStage = 'input' | 'review' | 'receipt';

export function CitizenIntakePage() {
  const { language, t } = useLanguage();
  const {
    isOnline,
    items: outboxItems,
    pendingCount,
    syncing: outboxSyncing,
    lastSyncMessage,
    lastSyncError,
    syncNow,
    retryItem,
    discardFailedItem,
    enqueueSubmission,
  } = useOfflineOutbox();
  const [stage, setStage] = useState<IntakeStage>('input');
  const [mode, setMode] = useState<IntakeMode>('text');

  const [rawText, setRawText] = useState('');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [capturedAudio, setCapturedAudio] = useState<Blob | null>(null);

  const [categories, setCategories] = useState<CategoryMasterRecord[]>([]);
  const [policySchema, setPolicySchema] = useState<ActivePolicySchema | null>(null);
  const [dynamicAnswers, setDynamicAnswers] = useState<Record<string, unknown>>({});
  const [draftResponse, setDraftResponse] = useState<IntakeDraftResponse | null>(null);
  const [editableDraft, setEditableDraft] = useState<IntakeDraftFields | null>(null);
  const [explicitlyConfirmed, setExplicitlyConfirmed] = useState(false);
  const [createdCase, setCreatedCase] = useState<GrievanceCase | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const confirmInFlightRef = useRef(false);
  const [isClarifying, setIsClarifying] = useState(false);
  const [clarificationReply, setClarificationReply] = useState('');
  const [landmarkNote, setLandmarkNote] = useState('');
  const [shareGpsConsent, setShareGpsConsent] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [verifiedRole, setVerifiedRole] = useState<string | null>(null);

  // Extension 05 offline draft & poor-connectivity metadata (stored safely without credentials)
  const [offlineCategoryId, setOfflineCategoryId] = useState<string>('');
  const [offlineTaluka, setOfflineTaluka] = useState<string>('Nanded');
  const [offlineLocality, setOfflineLocality] = useState<string>('');
  const [offlineUrgency, setOfflineUrgency] = useState<UrgencyLevel>('medium');
  const [offlineConfirmed, setOfflineConfirmed] = useState<boolean>(false);
  const [localCaptureAt, setLocalCaptureAt] = useState<string | null>(null);
  const [localDraftRecord, setLocalDraftRecord] = useState<OfflineIntakeDraftData | null>(null);
  const draftHydratedRef = useRef(false);

  const shouldFetchVerifiedRole = Boolean(
    draftResponse?.adversarial_detected ||
      (draftResponse?.security_warnings && draftResponse.security_warnings.length > 0) ||
      createdCase?.adversarial_detected ||
      (createdCase?.security_warnings && createdCase.security_warnings.length > 0)
  );

  useEffect(() => {
    if (!shouldFetchVerifiedRole) {
      setVerifiedRole(null);
      return;
    }
    let active = true;
    getAuthIdentity(getCitizenPortalAuthRole())
      .then((identity) => {
        if (active && identity?.actor_type) {
          setVerifiedRole(identity.actor_type);
        }
      })
      .catch(() => {
        if (active) setVerifiedRole(null);
      });
    return () => {
      active = false;
    };
  }, [shouldFetchVerifiedRole]);

  const [selectedEvidenceFile, setSelectedEvidenceFile] = useState<File | null>(null);
  const [evidenceIdemKey, setEvidenceIdemKey] = useState<string | null>(null);
  const [evidenceUploadBusy, setEvidenceUploadBusy] = useState(false);
  const [evidenceUploadError, setEvidenceUploadError] = useState<string | null>(null);
  const [uploadedEvidence, setUploadedEvidence] = useState<EvidencePublicOut | null>(null);

  const uploadPendingEvidence = async (grievanceIdOrRef: string, file: File) => {
    setEvidenceUploadBusy(true);
    setEvidenceUploadError(null);
    const key = evidenceIdemKey || generateIdempotencyKey('cit-intake-before');
    setEvidenceIdemKey(key);
    try {
      const saved = await fieldVerificationService.uploadEvidence(
        grievanceIdOrRef,
        'BEFORE',
        file,
        'CITIZEN',
        key
      );
      setUploadedEvidence(saved);
      setSelectedEvidenceFile(null);
      setEvidenceIdemKey(null);
    } catch (err) {
      setEvidenceUploadError(
        err instanceof Error ? err.message : 'Unable to upload evidence photograph.'
      );
    } finally {
      setEvidenceUploadBusy(false);
    }
  };

  useEffect(() => {
    Promise.all([
      grievanceService.listCategories().catch(() => [] as CategoryMasterRecord[]),
      grievanceService.getActivePolicySchema().catch(() => null),
    ]).then(([cats, schemaRes]) => {
      if (cats.length > 0 || schemaRes) {
        if (cats.length > 0) setCategories(cats);
        if (schemaRes) setPolicySchema(schemaRes);
        void cacheOfflineCatalogData({ categories: cats, policySchema: schemaRes });
      } else {
        void loadCachedOfflineCatalogData().then((cached) => {
          if (cached.categories.length > 0) setCategories(cached.categories);
          if (cached.policySchema) setPolicySchema(cached.policySchema);
        });
      }
    });

    const activeRequestId = getActiveIntakeRequestId();
    if (activeRequestId) {
      grievanceService
        .getIntakeSession(activeRequestId)
        .then((restored) => {
          if (restored.status === 'SUBMITTED') {
            setActiveIntakeRequestId(null);
            return;
          }
          setDraftResponse(restored);
          setEditableDraft({ ...restored.draft });
          setExplicitlyConfirmed(false);
          setStage('review');
          setSessionNotice(t.intake.sessionRestoredNotice);
        })
        .catch((err) => {
          setActiveIntakeRequestId(null);
          if (err instanceof ApiError && err.status === 410) {
            setErrorMessage(t.intake.sessionExpiredError);
          }
        })
        .finally(() => {
          draftHydratedRef.current = true;
        });
    } else {
      void loadIntakeDraft()
        .then((savedDraft) => {
          if (!savedDraft) return;
          setMode(savedDraft.mode);
          setRawText(savedDraft.rawText);
          setVoiceTranscript(savedDraft.voiceTranscript);
          setOfflineCategoryId(savedDraft.categoryId ?? '');
          setOfflineTaluka(savedDraft.broadLocationTaluka || 'Nanded');
          setOfflineLocality(savedDraft.broadLocationLocality || '');
          setOfflineUrgency(savedDraft.urgency || 'medium');
          setLandmarkNote(savedDraft.landmarkNote || '');
          setDynamicAnswers(savedDraft.answers || {});
          setLocalCaptureAt(savedDraft.clientCapturedAt || null);
          setLocalDraftRecord(savedDraft);
          setSessionNotice('Restored your locally saved offline grievance draft (SAVED_LOCALLY).');
        })
        .finally(() => {
          draftHydratedRef.current = true;
        });
    }
  }, [t.intake.sessionExpiredError, t.intake.sessionRestoredNotice]);

  useEffect(() => {
    if (!draftHydratedRef.current || stage === 'receipt') return;
    const effectiveRawText = stage === 'review' && editableDraft ? editableDraft.description : rawText;
    const effectiveCategory = stage === 'review' && editableDraft ? editableDraft.category_id : offlineCategoryId || null;
    const effectiveTaluka = stage === 'review' && editableDraft ? editableDraft.broad_location_taluka : offlineTaluka;
    const effectiveLocality = stage === 'review' && editableDraft ? editableDraft.broad_location_locality : offlineLocality;
    const effectiveUrgency = stage === 'review' && editableDraft ? editableDraft.urgency : offlineUrgency;

    const candidate = {
      mode,
      rawText: effectiveRawText,
      voiceTranscript,
      languageHint: language,
      categoryId: effectiveCategory,
      broadLocationTaluka: effectiveTaluka,
      broadLocationLocality: effectiveLocality,
      urgency: effectiveUrgency,
      landmarkNote,
      answers: dynamicAnswers,
      clientCapturedAt: localCaptureAt,
    };

    const timer = window.setTimeout(() => {
      if (isDraftMeaningfullyPopulated(candidate)) {
        void saveIntakeDraft(candidate).then((saved) => {
          setLocalDraftRecord(saved);
          if (!localCaptureAt) {
            setLocalCaptureAt(saved.clientCapturedAt);
          }
        });
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [
    dynamicAnswers,
    editableDraft,
    landmarkNote,
    language,
    localCaptureAt,
    mode,
    offlineCategoryId,
    offlineLocality,
    offlineTaluka,
    offlineUrgency,
    rawText,
    stage,
    voiceTranscript,
  ]);

  const handleAnalyze = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (mode === 'text' && !rawText.trim()) {
      setErrorMessage(t.intake.validationEmpty);
      return;
    }
    if (mode === 'voice' && !voiceTranscript.trim() && !capturedAudio) {
      setErrorMessage(t.intake.validationEmpty);
      return;
    }

    setIsLoading(true);
    setSessionNotice(null);
    try {
      const response =
        mode === 'text'
          ? await grievanceService.parseTextIntake(rawText, language)
          : await grievanceService.parseVoiceIntake(capturedAudio, voiceTranscript, language);

      if (response.transcript) {
        setVoiceTranscript(response.transcript);
      }
      setDraftResponse(response);
      setEditableDraft({ ...response.draft });
      setClarificationReply('');
      setExplicitlyConfirmed(false);
      setStage('review');
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setActiveIntakeRequestId(null);
        setErrorMessage(t.intake.sessionExpiredError);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to analyze complaint.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleClarifySubmit = async () => {
    if (!draftResponse) return;
    setErrorMessage(null);
    if (!clarificationReply.trim()) {
      setErrorMessage(t.intake.clarifyValidationEmpty);
      return;
    }

    setIsClarifying(true);
    try {
      const updated = await grievanceService.submitClarification(
        draftResponse.request_id,
        clarificationReply.trim()
      );
      setDraftResponse(updated);
      setEditableDraft({ ...updated.draft });
      setClarificationReply('');
      setSessionNotice(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setActiveIntakeRequestId(null);
        setStage('input');
        setErrorMessage(t.intake.sessionExpiredError);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to process clarification.');
      }
    } finally {
      setIsClarifying(false);
    }
  };

  const handleCategoryChange = (categoryId: string) => {
    if (!editableDraft) return;
    const found = categories.find((c) => c.category_id === categoryId);
    setDynamicAnswers({});
    setEditableDraft({
      ...editableDraft,
      category_id: categoryId || null,
      category_label: found ? `${found.category} — ${found.subcategory}` : editableDraft.category_label,
    });
  };

  const activeCategorySchema = policySchema?.categories.find(
    (c) =>
      c.category_id ===
      ((stage === 'input' ? offlineCategoryId : editableDraft?.category_id) ?? '')
  );
  const activeRequiredFieldIds = activeCategorySchema?.required_fields ?? [];

  const handleSaveDraftLocally = async () => {
    setErrorMessage(null);
    const saved = await saveIntakeDraft({
      mode,
      rawText,
      voiceTranscript,
      languageHint: language,
      categoryId: offlineCategoryId || null,
      broadLocationTaluka: offlineTaluka,
      broadLocationLocality: offlineLocality,
      urgency: offlineUrgency,
      landmarkNote,
      answers: dynamicAnswers,
      clientCapturedAt: localCaptureAt,
    });
    setLocalDraftRecord(saved);
    setLocalCaptureAt(saved.clientCapturedAt);
    setSessionNotice('Grievance draft saved locally in IndexedDB (SAVED_LOCALLY).');
  };

  const handleQueueOfflineSubmit = async () => {
    setErrorMessage(null);
    const complaintText = (mode === 'voice' ? voiceTranscript : rawText).trim();
    if (!complaintText || complaintText.length < 3) {
      setErrorMessage(t.intake.validationEmpty);
      return;
    }
    if (!offlineConfirmed) {
      setErrorMessage(t.intake.validationConfirmRequired);
      return;
    }

    let cleanedAnswers: Record<string, unknown> | null = null;
    if (offlineCategoryId && activeRequiredFieldIds.length > 0 && policySchema) {
      const check = validateDynamicAnswersMap(
        activeRequiredFieldIds,
        policySchema.fields,
        dynamicAnswers,
        language
      );
      if (!check.valid) {
        setErrorMessage(check.error ?? 'Please fill all required policy fields.');
        return;
      }
      cleanedAnswers = check.cleaned;
    }

    setIsLoading(true);
    try {
      const capturedAt = localCaptureAt || new Date().toISOString();
      await enqueueSubmission({
        text: complaintText,
        languageHint: language,
        intakeMode: mode,
        clientCapturedAt: capturedAt,
        confirmed: true,
        draft: {
          category_id: offlineCategoryId || null,
          description: landmarkNote.trim()
            ? `${complaintText} [Landmark: ${landmarkNote.trim()}]`
            : complaintText,
          broad_location_taluka: offlineTaluka.trim() || 'Nanded',
          broad_location_locality: offlineLocality.trim() || null,
          urgency: offlineUrgency,
          answers: cleanedAnswers,
        },
      });
      await clearIntakeDraft();
      setLocalDraftRecord(null);
      setLocalCaptureAt(null);
      setRawText('');
      setVoiceTranscript('');
      setOfflineLocality('');
      setLandmarkNote('');
      setDynamicAnswers({});
      setOfflineConfirmed(false);
      setSessionNotice(
        'Saved to offline outbox (PENDING_SYNC). It will automatically synchronize when internet connectivity returns.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draftResponse || !editableDraft || confirmInFlightRef.current || isLoading) return;
    setErrorMessage(null);

    if (!editableDraft.description.trim()) {
      setErrorMessage(t.intake.validationMissingDescription);
      return;
    }
    if (!editableDraft.broad_location_locality.trim()) {
      setErrorMessage(t.intake.validationMissingLocation);
      return;
    }
    if (!explicitlyConfirmed) {
      setErrorMessage(t.intake.validationConfirmRequired);
      return;
    }

    let cleanedAnswers: Record<string, unknown> | undefined = undefined;
    if (activeRequiredFieldIds.length > 0 && policySchema) {
      const check = validateDynamicAnswersMap(
        activeRequiredFieldIds,
        policySchema.fields,
        dynamicAnswers,
        language
      );
      if (!check.valid) {
        setErrorMessage(check.error ?? 'Please fill all required policy fields.');
        return;
      }
      cleanedAnswers = check.cleaned;
    }

    confirmInFlightRef.current = true;
    setIsLoading(true);
    try {
      const cleanedLandmark = landmarkNote.trim();
      const baseDraft = cleanedAnswers ? { ...editableDraft, answers: cleanedAnswers } : editableDraft;
      const draftToSubmit = cleanedLandmark
        ? {
            ...baseDraft,
            description: `${baseDraft.description.trim()} [Landmark: ${cleanedLandmark}]`,
          }
        : baseDraft;
      const submitted = await grievanceService.confirmAndSubmitDraft(
        draftResponse.request_id,
        draftToSubmit,
        draftResponse.language,
        explicitlyConfirmed
      );
      void clearIntakeDraft();
      setLocalDraftRecord(null);
      setCreatedCase(submitted);
      setStage('receipt');
      if (selectedEvidenceFile) {
        await uploadPendingEvidence(
          submitted.public_reference || submitted.grievance_id,
          selectedEvidenceFile
        );
      }
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        const queuedText =
          (mode === 'voice' ? voiceTranscript : rawText).trim() || editableDraft.description.trim();
        await enqueueSubmission({
          text: queuedText,
          languageHint: draftResponse.language,
          intakeMode: mode,
          clientCapturedAt: localCaptureAt || new Date().toISOString(),
          confirmed: true,
          draft: {
            category_id: editableDraft.category_id,
            description: editableDraft.description,
            broad_location_taluka: editableDraft.broad_location_taluka,
            broad_location_locality: editableDraft.broad_location_locality,
            urgency: editableDraft.urgency,
            answers: cleanedAnswers ?? null,
          },
        });
        await clearIntakeDraft();
        setLocalDraftRecord(null);
        setActiveIntakeRequestId(null);
        setStage('input');
        setSessionNotice(
          'Network connection lost during confirmation. Grievance queued safely in offline outbox (PENDING_SYNC).'
        );
      } else if (err instanceof ApiError && err.status === 410) {
        setActiveIntakeRequestId(null);
        setStage('input');
        setErrorMessage(t.intake.sessionExpiredError);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Submission failed.');
      }
    } finally {
      confirmInFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const resetAll = () => {
    setActiveIntakeRequestId(null);
    void clearIntakeDraft();
    setLocalDraftRecord(null);
    setLocalCaptureAt(null);
    setOfflineCategoryId('');
    setOfflineTaluka('Nanded');
    setOfflineLocality('');
    setOfflineUrgency('medium');
    setOfflineConfirmed(false);
    setStage('input');
    setRawText('');
    setVoiceTranscript('');
    setCapturedAudio(null);
    setLandmarkNote('');
    setShareGpsConsent(false);
    setGpsCoords(null);
    setDraftResponse(null);
    setEditableDraft(null);
    setClarificationReply('');
    setSessionNotice(null);
    setExplicitlyConfirmed(false);
    setCreatedCase(null);
    setDynamicAnswers({});
    setErrorMessage(null);
    setSelectedEvidenceFile(null);
    setEvidenceIdemKey(null);
    setEvidenceUploadBusy(false);
    setEvidenceUploadError(null);
    setUploadedEvidence(null);
  };

  const stepIndex = stage === 'input' ? 1 : stage === 'review' ? 2 : 3;

  const fieldClass =
    'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 transition focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 focus:outline-none dark:border-violet-400/35 dark:!bg-[#0B1026] dark:text-white dark:placeholder:text-slate-400 dark:[color-scheme:dark]';

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.citizen.name, to: '/citizen/dashboard' },
          { label: t.portals.citizen.nav.register },
        ]}
      />

      {/* Civic Guided Application Header & 3-Stage Progress */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-[#111C33]">
        <div className="max-w-3xl">
          <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-3 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200">
            {t.portalHeroes.districtBadge}
          </span>
          <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl dark:text-white">
            {t.intake.heroTitle}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {t.intake.heroSubtitle}
          </p>
        </div>

        {/* 3-Step Guided Progress Indicator */}
        <ol className="mt-6 grid gap-3 sm:grid-cols-3" aria-label="Intake progress">
          {[
            { idx: 1, label: t.intake.step1Label },
            { idx: 2, label: t.intake.step2Label },
            { idx: 3, label: t.intake.step3Label },
          ].map((item) => {
            const active = stepIndex === item.idx;
            const done = stepIndex > item.idx;
            return (
              <li
                key={item.idx}
                className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[#0F172A] bg-[#0F172A] text-white dark:border-violet-600 dark:bg-violet-700'
                    : done
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/45 dark:text-indigo-200'
                      : 'border-slate-200 bg-[#F8F7F4] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    active
                      ? 'bg-white text-[#0F172A] dark:text-violet-900'
                      : done
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {done ? '✓' : item.idx}
                </span>
                <span className="truncate">{item.label}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <OfflineStatusIndicator
        isOnline={isOnline}
        items={outboxItems}
        pendingCount={pendingCount}
        syncing={outboxSyncing}
        hasLocalDraft={Boolean(localDraftRecord)}
        lastSyncMessage={lastSyncMessage}
        lastSyncError={lastSyncError}
        language={language}
        onSyncNow={() => void syncNow(true)}
        onRetryItem={(itemId) => void retryItem(itemId)}
        onDiscardItem={(itemId) => void discardFailedItem(itemId)}
      />

      {sessionNotice ? (
        <div
          role="status"
          className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-xs font-medium text-violet-950 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100"
        >
          {sessionNotice}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {/* STAGE 1: TEXT OR VOICE INPUT */}
      {stage === 'input' ? (
        <form
          onSubmit={handleAnalyze}
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-[#111C33]"
        >
          <div className="mb-5 inline-flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-[#F8F7F4] p-1.5 dark:border-slate-800 dark:bg-slate-900" role="tablist" aria-label="Input method">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'text'}
              onClick={() => setMode('text')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                mode === 'text'
                  ? 'bg-[#0F172A] text-white shadow-xs dark:bg-violet-700'
                  : 'text-slate-700 hover:bg-white hover:text-[#0F172A] dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>{t.intake.inputModeText}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === 'voice'}
              onClick={() => setMode('voice')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                mode === 'voice'
                  ? 'bg-[#0F172A] text-white shadow-xs dark:bg-violet-700'
                  : 'text-slate-700 hover:bg-white hover:text-[#0F172A] dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>{t.intake.inputModeVoice}</span>
            </button>
          </div>

          {mode === 'text' ? (
            <div>
              <label
                htmlFor="citizen-complaint-text"
                className="mb-2 block text-sm font-semibold text-[#0F172A] dark:text-white"
              >
                {t.intake.complaintLabel}
              </label>
              <textarea
                id="citizen-complaint-text"
                rows={6}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={t.intake.complaintPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-slate-50/50 px-4 py-3 text-sm leading-relaxed text-[#0F172A] placeholder:text-slate-400 transition focus:border-violet-600 focus:bg-white focus:ring-2 focus:ring-violet-600/15 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                {t.intake.sampleHint}
              </p>
            </div>
          ) : (
            <VoiceCapturePanel
              transcript={voiceTranscript}
              onTranscriptChange={setVoiceTranscript}
              onAudioCaptured={(blob) => setCapturedAudio(blob)}
              onTranscribeAudio={(blob) => grievanceService.transcribeVoiceAudio(blob, language)}
            />
          )}

          <div className="mt-5">
            <CitizenEvidenceUpload
              mode="deferred"
              selectedFile={selectedEvidenceFile}
              onFileSelected={(file) => {
                setSelectedEvidenceFile(file);
                setEvidenceIdemKey(file ? generateIdempotencyKey('cit-intake-before') : null);
                setEvidenceUploadError(null);
                setUploadedEvidence(null);
              }}
            />
          </div>

          {!isOnline ? (
            <div className="mt-5 space-y-4 rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-700/60 dark:bg-amber-950/30">
              <div className="space-y-1 text-xs text-amber-950 dark:text-amber-100">
                <p className="font-bold">Offline Grievance Preparation & Outbox Queue</p>
                <p>
                  You are currently offline. Complete optional classification/location details below and queue your grievance safely; it will sync automatically when connectivity returns.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-white">
                    {t.intake.fieldCategory}
                  </label>
                  <select
                    aria-label="Offline category"
                    value={offlineCategoryId}
                    onChange={(e) => {
                      setOfflineCategoryId(e.target.value);
                      setDynamicAnswers({});
                    }}
                    className={fieldClass}
                  >
                    <option value="">Auto-detect upon sync</option>
                    {categories.map((cat) => (
                      <option key={cat.category_id} value={cat.category_id}>
                        {cat.category} — {cat.subcategory}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-white">
                    {t.intake.fieldUrgency}
                  </label>
                  <select
                    aria-label="Offline urgency"
                    value={offlineUrgency}
                    onChange={(e) => setOfflineUrgency(e.target.value as UrgencyLevel)}
                    className={fieldClass}
                  >
                    <option value="low">{t.urgency.low}</option>
                    <option value="medium">{t.urgency.medium}</option>
                    <option value="high">{t.urgency.high}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-white">
                    {t.intake.fieldTaluka}
                  </label>
                  <select
                    aria-label="Offline taluka"
                    value={offlineTaluka}
                    onChange={(e) => setOfflineTaluka(e.target.value)}
                    className={fieldClass}
                  >
                    {NANDED_TALUKAS.map((taluka) => (
                      <option key={taluka} value={taluka}>
                        {taluka}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-white">
                    {t.intake.fieldLocality}
                  </label>
                  <input
                    type="text"
                    aria-label="Offline locality"
                    value={offlineLocality}
                    onChange={(e) => setOfflineLocality(e.target.value)}
                    placeholder="e.g. Station Road, Vazirabad"
                    className={fieldClass}
                  />
                </div>
              </div>

              {offlineCategoryId && policySchema && activeRequiredFieldIds.length > 0 ? (
                <DynamicPolicyFieldsSection
                  requiredFieldIds={activeRequiredFieldIds}
                  fieldDefs={policySchema.fields}
                  answers={dynamicAnswers}
                  onChange={setDynamicAnswers}
                  policyVersionLabel={policySchema.version_label}
                  language={language}
                />
              ) : null}

              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#0F172A] dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={offlineConfirmed}
                  onChange={(e) => setOfflineConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#6554D0] focus:ring-[#6554D0]"
                />
                <span>{t.intake.explicitConfirmCheckbox}</span>
              </label>
            </div>
          ) : null}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void handleSaveDraftLocally()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <span>Save Draft Locally</span>
            </button>

            {isOnline ? (
              <button
                type="submit"
                disabled={isLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-[#5141B8] disabled:opacity-60"
              >
                <span>{isLoading ? t.intake.analyzingButton : t.intake.analyzeButton}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void handleQueueOfflineSubmit()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#6D28D9] px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-[#92400E] disabled:opacity-60"
              >
                <span>Queue Offline Grievance</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </form>
      ) : null}

      {/* STAGE 2: CLARIFY, EDIT & EXPLICIT CITIZEN CONFIRMATION */}
      {stage === 'review' && draftResponse && editableDraft ? (
        <form
          onSubmit={handleConfirmSubmit}
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-[#111C33]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-bold text-[#0F172A] dark:text-white">
                {t.intake.draftTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {t.intake.draftNote}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ConfidenceBadge confidence={draftResponse.confidence} />
              {draftResponse.clarification_required ? (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-600/50 dark:bg-amber-950/50 dark:text-amber-200">
                  {t.intake.clarificationPendingBadge}
                </span>
              ) : draftResponse.clarification_complete ? (
                <span className="rounded-full border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-900 dark:border-indigo-600/40 dark:bg-indigo-950/50 dark:text-indigo-200">
                  {t.intake.clarificationCompleteBadge}
                </span>
              ) : null}
              <AiRecommendationTag />
            </div>
          </div>

          {draftResponse.adversarial_detected ||
          (draftResponse.security_warnings && draftResponse.security_warnings.length > 0) ? (
            <SecurityWarningPanel
              warnings={draftResponse.security_warnings}
              adversarialDetected={draftResponse.adversarial_detected}
              verifiedRole={verifiedRole}
            />
          ) : null}

          {draftResponse.policy?.human_review_required ? (
            <div
              role="status"
              className="rounded-xl border border-rose-300 bg-rose-50/90 p-3.5 text-xs dark:border-rose-500/45 dark:bg-rose-950/45"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-rose-900 dark:text-rose-200">
                  {t.intake.humanReviewNoticeTitle}
                </span>
                {draftResponse.policy.identity_hiding ? (
                  <SensitiveLockBadge label={t.tracking.privacyMaskBadge} />
                ) : null}
              </div>
              <p className="mt-1 text-rose-800 dark:text-rose-200/90">
                {draftResponse.policy.explanation || t.intake.humanReviewNoticeBody}
              </p>
            </div>
          ) : null}

          {draftResponse.simulated_notification ? (
            <div
              role="status"
              className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-xs font-medium text-violet-950 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100"
            >
              {draftResponse.simulated_notification}
            </div>
          ) : null}

          <div className="grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <span className="text-slate-500 dark:text-slate-400">{t.intake.originalTextLabel}</span>
              <p className="mt-0.5 font-medium text-[#0F172A] dark:text-white">
                {draftResponse.original_text}
              </p>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">{t.intake.normalisedTextLabel}</span>
              <p className="mt-0.5 font-medium text-[#0F172A] dark:text-white">
                {draftResponse.normalised_text || '—'}
              </p>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">{t.intake.fieldLanguage}</span>
              <p className="mt-0.5 font-semibold uppercase text-[#0F172A] dark:text-white">
                {draftResponse.language}
                {draftResponse.is_code_mixed ? ` · ${t.intake.codeMixedTag}` : ''}
              </p>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400">
                {t.intake.classificationConfidenceLabel}
              </span>
              <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                {Math.round(
                  (draftResponse.classification?.classification_confidence ?? draftResponse.confidence) * 100
                )}
                %
                {draftResponse.classification?.classification_uncertain ? (
                  <span className="ml-2 font-medium text-violet-700 dark:text-violet-300">
                    ({t.intake.classificationUncertainBadge})
                  </span>
                ) : null}
              </p>
            </div>
          </div>

          {editableDraft.follow_up_questions.length > 0 ? (
            <div
              role="status"
              className="rounded-xl border border-violet-300 bg-violet-50 p-4 dark:border-violet-600/45 dark:bg-violet-950/45"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-violet-900 dark:text-violet-200">
                <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.intake.followUpTitle}</span>
              </div>
              <p className="mt-1 text-xs text-violet-800 dark:text-violet-300">
                {t.intake.followUpHint}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs font-medium text-violet-900 dark:text-violet-100">
                {editableDraft.follow_up_questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
              {draftResponse.clarification_required ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    aria-label={t.intake.clarifyPlaceholder}
                    value={clarificationReply}
                    onChange={(e) => setClarificationReply(e.target.value)}
                    placeholder={t.intake.clarifyPlaceholder}
                    className="flex-1 rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-violet-600 focus:outline-none dark:border-violet-600/40 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={isClarifying || isLoading}
                    onClick={handleClarifySubmit}
                    className="rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60 dark:bg-violet-700"
                  >
                    {isClarifying ? t.intake.clarifyingButton : t.intake.clarifySubmitButton}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="draft-category"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {t.intake.fieldCategory}
              </label>
              <select
                id="draft-category"
                value={editableDraft.category_id ?? ''}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className={fieldClass}
              >
                <option value="">{t.intake.unresolvedCategoryOption}</option>
                {categories.map((cat) => (
                  <option key={cat.category_id} value={cat.category_id}>
                    {cat.category} — {cat.subcategory}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="draft-urgency"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {t.intake.fieldUrgency}
              </label>
              <select
                id="draft-urgency"
                value={editableDraft.urgency}
                onChange={(e) =>
                  setEditableDraft({
                    ...editableDraft,
                    urgency: e.target.value as UrgencyLevel,
                  })
                }
                className={fieldClass}
              >
                <option value="low">{t.urgency.low}</option>
                <option value="medium">{t.urgency.medium}</option>
                <option value="high">{t.urgency.high}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="draft-taluka"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {t.intake.fieldTaluka}
              </label>
              <input
                id="draft-taluka"
                type="text"
                list="nanded-talukas-list"
                value={editableDraft.broad_location_taluka}
                onChange={(e) =>
                  setEditableDraft({ ...editableDraft, broad_location_taluka: e.target.value })
                }
                className={fieldClass}
              />
              <datalist id="nanded-talukas-list">
                {NANDED_TALUKAS.map((taluka) => (
                  <option key={taluka} value={taluka} />
                ))}
              </datalist>
            </div>

            <div>
              <label
                htmlFor="draft-locality"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {t.intake.fieldLocality} *
              </label>
              <input
                id="draft-locality"
                type="text"
                value={editableDraft.broad_location_locality}
                onChange={(e) =>
                  setEditableDraft({ ...editableDraft, broad_location_locality: e.target.value })
                }
                className={fieldClass}
              />
            </div>

            <div>
              <label
                htmlFor="draft-landmark"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {t.portalHeroes.landmarkLabel}
              </label>
              <input
                id="draft-landmark"
                type="text"
                value={landmarkNote}
                onChange={(e) => setLandmarkNote(e.target.value)}
                placeholder={t.portalHeroes.landmarkPlaceholder}
                className={fieldClass}
              />
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3 text-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-white">
                  <MapPin className="h-3.5 w-3.5 text-[#6554D0]" />
                  {t.portalHeroes.districtBadge}
                </span>
              </div>
              <label className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={shareGpsConsent}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setShareGpsConsent(checked);
                    if (!checked) {
                      setGpsCoords(null);
                      return;
                    }
                    if (typeof navigator !== 'undefined' && navigator.geolocation) {
                      navigator.geolocation.getCurrentPosition(
                        (pos) =>
                          setGpsCoords(
                            `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`
                          ),
                        () => setGpsCoords(t.portalHeroes.gpsDeniedNote)
                      );
                    } else {
                      setGpsCoords(t.portalHeroes.gpsDeniedNote);
                    }
                  }}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-violet-700"
                />
                <span>{t.portalHeroes.gpsConsentLabel}</span>
              </label>
              {gpsCoords && (
                <p className="font-mono text-[10px] text-[#6554D0] dark:text-violet-300">
                  {gpsCoords}
                </p>
              )}
            </div>
          </div>

          {activeRequiredFieldIds.length > 0 && policySchema ? (
            <DynamicPolicyFieldsSection
              requiredFieldIds={activeRequiredFieldIds}
              fieldDefs={policySchema.fields}
              answers={dynamicAnswers}
              onChange={setDynamicAnswers}
              language={language}
              policyVersionLabel={policySchema.version_label}
              evidenceMode={activeCategorySchema?.evidence_mode}
              escalationHours={activeCategorySchema?.escalation_hours}
            />
          ) : null}

          <div>
            <label
              htmlFor="draft-description"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
            >
              {t.intake.fieldDescription} *
            </label>
            <textarea
              id="draft-description"
              rows={4}
              value={editableDraft.description}
              onChange={(e) =>
                setEditableDraft({ ...editableDraft, description: e.target.value })
              }
              className={fieldClass}
            />
          </div>

          <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-4 dark:border-violet-800 dark:bg-violet-950/35">
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-[#0F172A] dark:text-white">
              <input
                type="checkbox"
                checked={explicitlyConfirmed}
                onChange={(e) => setExplicitlyConfirmed(e.target.checked)}
                className="mt-1 h-4 w-4 rounded accent-violet-700"
              />
              <span>{t.intake.explicitConfirmCheckbox}</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setStage('input')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{t.intake.backToEdit}</span>
            </button>

            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#5141B8] disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{isLoading ? t.intake.submittingButton : t.intake.confirmSubmitButton}</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* STAGE 3: RECEIPT & TRACKING DETAILS */}
      {stage === 'receipt' && createdCase ? (
        <div className="space-y-5">
          <section className="rounded-2xl border border-indigo-300 bg-white p-6 shadow-xs sm:p-7 dark:border-indigo-700/60 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-[#6554D0] dark:text-violet-300">
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  <h2 className="text-lg font-bold">{t.intake.receiptTitle}</h2>
                </div>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {t.intake.receiptReferenceLabel}
                </p>
                <p className="mt-0.5 font-mono text-2xl font-bold text-[#0F172A] dark:text-violet-300">
                  {createdCase.public_reference}
                </p>
                <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  ID: {createdCase.grievance_id}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={createdCase.status} />
                {createdCase.identity_hiding ? (
                  <SensitiveLockBadge label={t.tracking.privacyMaskBadge} />
                ) : null}
              </div>
            </div>

            <div className="mt-5 grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <span className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDepartment}</span>
                <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {createdCase.department_name}
                </p>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">{t.tracking.summarySubmitted}</span>
                <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {new Date(createdCase.created_at).toLocaleString()}
                </p>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDeadline}</span>
                <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                  {createdCase.due_at ? new Date(createdCase.due_at).toLocaleString() : '—'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                to={`/citizen/track-grievance/${createdCase.public_reference}`}
                className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5141B8]"
              >
                <span>{t.intake.receiptTrackCta}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={resetAll}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {t.intake.receiptNewCta}
              </button>
            </div>
          </section>

          {createdCase.adversarial_detected ||
          (createdCase.security_warnings && createdCase.security_warnings.length > 0) ? (
            <SecurityWarningPanel
              warnings={createdCase.security_warnings}
              adversarialDetected={createdCase.adversarial_detected}
              verifiedRole={verifiedRole}
              stage="receipt"
            />
          ) : null}

          <CitizenEvidenceUpload
            mode="track"
            grievanceIdOrRef={createdCase.public_reference || createdCase.grievance_id}
            uploadErrorExternal={evidenceUploadError}
            uploadBusyExternal={evidenceUploadBusy}
            uploadedEvidenceExternal={uploadedEvidence}
            onRetryExternal={
              selectedEvidenceFile
                ? () =>
                    void uploadPendingEvidence(
                      createdCase.public_reference || createdCase.grievance_id,
                      selectedEvidenceFile
                    )
                : undefined
            }
          />

          <div className="flex items-start gap-2.5 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-xs text-violet-950 dark:border-violet-800/50 dark:bg-violet-950/30 dark:text-violet-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-300" />
            <span>{t.portalHeroes.citizenPrivacyNote}</span>
          </div>

          {createdCase.precedents.length > 0 ? (
            <PrecedentEvidenceList precedents={createdCase.precedents} />
          ) : null}
          {createdCase.root_incident_id || createdCase.duplicate_candidates.length > 0 ? (
            <DuplicateClusterCard
              rootIncidentId={createdCase.root_incident_id}
              candidates={createdCase.duplicate_candidates}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
