import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  History,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { NANDED_TALUKAS } from '../../constants/nandedMedia';
import { grievanceService } from '../../services/grievanceService';
import type {
  ActivePolicySchema,
  AvailablePolicyDatasets,
  PolicyCaseCheckResponse,
  PolicyFieldDefinition,
  PolicyFieldType,
  PolicyLocalRule,
  PolicyVersionRecord,
} from '../../types/grievance';
import {
  DynamicPolicyFieldsSection,
  validateDynamicAnswersMap,
} from '../../components/policy/DynamicPolicyFieldsSection';
import { Breadcrumbs, LoadingSkeleton } from '../../components/ui';

type AdminPolicyTab = 'datasets' | 'editor' | 'import' | 'preview' | 'history';

export function AdminPolicyManagementPage() {
  const { language, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<AdminPolicyTab>('datasets');
  const [schema, setSchema] = useState<ActivePolicySchema | null>(null);
  const [versions, setVersions] = useState<PolicyVersionRecord[]>([]);
  const [datasets, setDatasets] = useState<AvailablePolicyDatasets | null>(null);
  const [caseCheckResult, setCaseCheckResult] = useState<PolicyCaseCheckResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [activatingVersion, setActivatingVersion] = useState<'V2' | 'V3' | 'V4' | null>(null);
  const [testingInvalidFile, setTestingInvalidFile] = useState<string | null>(null);
  const activationInFlightRef = useRef(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Category & Rule Editor State
  const [catSearch, setCatSearch] = useState('');
  const [selectedCatId, setSelectedCatId] = useState('C001');
  const [editDeptId, setEditDeptId] = useState('');
  const [editSlaDays, setEditSlaDays] = useState<number>(3);
  const [editSensitive, setEditSensitive] = useState(false);
  const [editIdentityHiding, setEditIdentityHiding] = useState(false);
  const [editAutoClose, setEditAutoClose] = useState(true);
  const [editEvidenceMode, setEditEvidenceMode] = useState<'standard' | 'before_after' | 'officer_note'>('standard');
  const [editEscalationHours, setEditEscalationHours] = useState('24|12');
  const [editPolicyNote, setEditPolicyNote] = useState('');
  const [editRequiredFields, setEditRequiredFields] = useState<string[]>([]);
  const [editVersionLabel, setEditVersionLabel] = useState('');
  const [editDescription, setEditDescription] = useState('');

  // Dynamic Field Builder State
  const [newFieldId, setNewFieldId] = useState('');
  const [newFieldPrompt, setNewFieldPrompt] = useState('');
  const [newFieldType, setNewFieldType] = useState<PolicyFieldType>('text');
  const [newFieldConstraint, setNewFieldConstraint] = useState('');
  const [draftFields, setDraftFields] = useState<PolicyFieldDefinition[]>([]);

  // Local Taluka Override State
  const [draftLocalRules, setDraftLocalRules] = useState<PolicyLocalRule[]>([]);
  const [newRuleCatId, setNewRuleCatId] = useState('C001');
  const [newRuleTaluka, setNewRuleTaluka] = useState('Nanded');
  const [newRuleDeptId, setNewRuleDeptId] = useState('');
  const [newRuleSla, setNewRuleSla] = useState(2);
  const [newRuleReview, setNewRuleReview] = useState(false);

  // CSV Bundle Import State
  const [csvLabel, setCsvLabel] = useState('');
  const [csvDesc, setCsvDesc] = useState('');
  const [deptCsv, setDeptCsv] = useState('');
  const [catCsv, setCatCsv] = useState('');
  const [fieldsCsv, setFieldsCsv] = useState('');
  const [localRulesCsv, setLocalRulesCsv] = useState('');

  // Live Citizen Form Preview State
  const [previewCatId, setPreviewCatId] = useState('C001');
  const [previewTaluka, setPreviewTaluka] = useState('Nanded');
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, unknown>>({});
  const [previewValidationMsg, setPreviewValidationMsg] = useState<string | null>(null);

  const loadPolicyState = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const [activeSchema, versionList, datasetInfo] = await Promise.all([
        grievanceService.getActivePolicySchema(),
        grievanceService.listPolicyVersions(),
        grievanceService.listAvailablePolicyDatasets(),
      ]);
      setSchema(activeSchema);
      setVersions(versionList);
      setDatasets(datasetInfo);
      setDraftFields(activeSchema.fields);
      setDraftLocalRules(activeSchema.local_rules);
      if (activeSchema.departments.length > 0 && !newRuleDeptId) {
        setNewRuleDeptId(activeSchema.departments[0].department_id);
      }
      const initialCat =
        activeSchema.categories.find((c) => c.category_id === selectedCatId) ??
        activeSchema.categories[0];
      if (initialCat) {
        setSelectedCatId(initialCat.category_id);
        setEditDeptId(initialCat.responsible_department_id);
        setEditSlaDays(initialCat.sla_days);
        setEditSensitive(initialCat.sensitive);
        setEditIdentityHiding(initialCat.identity_hiding);
        setEditAutoClose(initialCat.auto_resolution_allowed);
        setEditEvidenceMode((initialCat.evidence_mode as 'standard' | 'before_after' | 'officer_note') || 'standard');
        setEditEscalationHours(initialCat.escalation_hours || '24|12');
        setEditPolicyNote(initialCat.policy_note);
        setEditRequiredFields(initialCat.required_fields);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load active policy configuration.');
    } finally {
      setLoading(false);
    }
  }, [newRuleDeptId, selectedCatId]);

  useEffect(() => {
    void loadPolicyState();
  }, [loadPolicyState]);

  const syncEditorCategory = (catId: string) => {
    setSelectedCatId(catId);
    const cat = schema?.categories.find((c) => c.category_id === catId);
    if (!cat) return;
    setEditDeptId(cat.responsible_department_id);
    setEditSlaDays(cat.sla_days);
    setEditSensitive(cat.sensitive);
    setEditIdentityHiding(cat.identity_hiding);
    setEditAutoClose(cat.auto_resolution_allowed);
    setEditEvidenceMode((cat.evidence_mode as 'standard' | 'before_after' | 'officer_note') || 'standard');
    setEditEscalationHours(cat.escalation_hours || '24|12');
    setEditPolicyNote(cat.policy_note);
    setEditRequiredFields(cat.required_fields);
  };

  const activatePolicy = async (versionName: 'V2' | 'V3' | 'V4') => {
    if (activationInFlightRef.current) return;
    activationInFlightRef.current = true;
    setActivatingVersion(versionName);
    setBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const idemp = `admin-ds-${versionName}-valid-${Date.now()}`;
      const res = await grievanceService.activatePolicyDataset(
        {
          version_name: versionName,
          invalid_scenario: null,
        },
        idemp
      );
      setBannerSuccess(
        `${res.message} (Active: ${res.version.version_label}, Open cases re-evaluated: ${res.re_evaluated_count})`
      );
      await loadPolicyState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Dataset activation rejected.');
    } finally {
      activationInFlightRef.current = false;
      setActivatingVersion(null);
      setBusy(false);
    }
  };

  const handleTestInvalidScenario = async (invalidScenario: string) => {
    if (activationInFlightRef.current) return;
    activationInFlightRef.current = true;
    setTestingInvalidFile(invalidScenario);
    setBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const idemp = `admin-ds-V3-${invalidScenario}-${Date.now()}`;
      const res = await grievanceService.activatePolicyDataset(
        {
          version_name: 'V3',
          invalid_scenario: invalidScenario,
        },
        idemp
      );
      setBannerSuccess(
        `${res.message} (Active: ${res.version.version_label}, Open cases re-evaluated: ${res.re_evaluated_count})`
      );
      await loadPolicyState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Dataset activation rejected.');
    } finally {
      activationInFlightRef.current = false;
      setTestingInvalidFile(null);
      setBusy(false);
    }
  };

  const handleActivateV2 = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void activatePolicy('V2');
  };

  const handleActivateV3 = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void activatePolicy('V3');
  };

  const handleActivateV4 = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void activatePolicy('V4');
  };

  const activationButtonHandlers: Record<'V2' | 'V3' | 'V4', (event: MouseEvent<HTMLButtonElement>) => void> = {
    V2: handleActivateV2,
    V3: handleActivateV3,
    V4: handleActivateV4,
  };

  const handleCheckPolicyCases = async (versionName: 'V2' | 'V3' | 'V4') => {
    setBusy(true);
    setBannerError(null);
    try {
      const res = await grievanceService.evaluatePolicyCases({
        version_name: versionName,
        limit: 12,
      });
      setCaseCheckResult(res);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to evaluate policy test cases.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomField = () => {
    setBannerError(null);
    const cleanedId = newFieldId.trim().toLowerCase().replace(/\s+/g, '_');
    if (!cleanedId || !newFieldPrompt.trim()) {
      setBannerError('Provide both a field_id and prompt before adding a field.');
      return;
    }
    if (draftFields.some((f) => f.field_id === cleanedId)) {
      setBannerError(`Field '${cleanedId}' already exists in this draft schema.`);
      return;
    }
    setDraftFields((prev) => [
      ...prev,
      {
        field_id: cleanedId,
        prompt: newFieldPrompt.trim(),
        field_type: newFieldType,
        constraint_spec: newFieldConstraint.trim() || null,
      },
    ]);
    setEditRequiredFields((prev) => (prev.includes(cleanedId) ? prev : [...prev, cleanedId]));
    setNewFieldId('');
    setNewFieldPrompt('');
    setNewFieldConstraint('');
  };

  const handleAddLocalRule = () => {
    setBannerError(null);
    if (!newRuleTaluka.trim() || !newRuleDeptId) {
      setBannerError('Provide taluka and department for local rule override.');
      return;
    }
    setDraftLocalRules((prev) => {
      const filtered = prev.filter(
        (r) =>
          !(
            r.category_id === newRuleCatId &&
            r.taluka.toLowerCase() === newRuleTaluka.trim().toLowerCase()
          )
      );
      return [
        ...filtered,
        {
          category_id: newRuleCatId,
          taluka: newRuleTaluka.trim(),
          department_id: newRuleDeptId,
          sla_days: Number(newRuleSla) || 1,
          require_review: newRuleReview,
        },
      ];
    });
  };

  const handleSaveManualUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!schema) return;
    setBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await grievanceService.applyManualPolicyUpdate({
        version_label: editVersionLabel.trim() || undefined,
        description: editDescription.trim() || `Live policy update for ${selectedCatId}`,
        expected_base_version: schema.version_number,
        category_updates: [
          {
            category_id: selectedCatId,
            responsible_department_id: editDeptId,
            sla_days: Number(editSlaDays),
            sensitive: editSensitive,
            identity_hiding: editIdentityHiding,
            auto_resolution_allowed: editAutoClose,
            policy_note: editPolicyNote,
            required_fields: editRequiredFields,
            evidence_mode: editEvidenceMode,
            escalation_hours: editEscalationHours.trim() || '24|12',
          },
        ],
        field_updates: draftFields,
        local_rule_updates: draftLocalRules,
      });
      setBannerSuccess(
        `${res.message} Active version is now ${res.version.version_label} (re-evaluated ${res.re_evaluated_count} open grievance(s)).`
      );
      setEditVersionLabel('');
      setEditDescription('');
      await loadPolicyState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Manual policy update failed validation.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsvSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await grievanceService.importPolicyCsvBundle({
        version_label: csvLabel.trim(),
        description: csvDesc.trim() || `Custom CSV bundle ${csvLabel.trim()}`,
        department_directory_csv: deptCsv,
        category_master_csv: catCsv,
        fields_csv: fieldsCsv,
        local_rules_csv: localRulesCsv,
      });
      setBannerSuccess(
        `${res.message} (Active: ${res.version.version_label}, Open cases re-evaluated: ${res.re_evaluated_count})`
      );
      await loadPolicyState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'CSV bundle failed validation and was rejected.');
    } finally {
      setBusy(false);
    }
  };

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return (schema?.categories ?? []).filter(
      (c) =>
        !q ||
        c.category_id.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.subcategory.toLowerCase().includes(q)
    );
  }, [catSearch, schema]);

  const previewEvaluation = useMemo(() => {
    if (!schema) return null;
    const cat = schema.categories.find((c) => c.category_id === previewCatId) ?? schema.categories[0];
    if (!cat) return null;
    const localRule = schema.local_rules.find(
      (r) =>
        r.category_id === cat.category_id &&
        r.taluka.toLowerCase() === previewTaluka.trim().toLowerCase()
    );
    const deptId = localRule?.department_id ?? cat.responsible_department_id;
    const deptName =
      schema.departments.find((d) => d.department_id === deptId)?.department_name ??
      cat.responsible_department;
    return {
      category: cat,
      localRule,
      effectiveDeptId: deptId,
      effectiveDeptName: deptName,
      effectiveSlaDays: localRule?.sla_days ?? cat.sla_days,
      reviewRequired: Boolean(localRule?.require_review || cat.sensitive || cat.identity_hiding || !cat.auto_resolution_allowed),
    };
  }, [previewCatId, previewTaluka, schema]);

  const headingTitle =
    language === 'mr'
      ? 'थेट धोरण व फॉर्म व्यवस्थापन'
      : language === 'hi'
        ? 'लाइव नीति एवं फ़ॉर्म प्रबंधन'
        : 'Live Policy & Schema Governance';

  const headingSubtitle =
    language === 'mr'
      ? 'बॅकएंड रीस्टार्ट न करता सक्रिय धोरणे, SLA मर्यादा, तालुका नियम आणि नागरिक फॉर्म फील्ड्स अद्यतनित करा.'
      : language === 'hi'
        ? 'सिस्टम रीस्टार्ट किए बिना सक्रिय नीतियां, SLA समयसीमा, तालुका नियम और नागरिक फ़ॉर्म फ़ील्ड लाइव अपडेट करें।'
        : 'Update grievance routing policies, SLA rules, local taluka overrides, and dynamic citizen registration schemas without restarts.';

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.admin.name, to: '/admin/dashboard' },
          { label: headingTitle },
        ]}
      />

      {/* Executive Civic Header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 py-0.5 text-[11px] font-semibold text-[#6554D0] dark:border-violet-800 dark:bg-violet-950/45 dark:text-violet-200">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              {schema ? `Active Policy: ${schema.version_label}` : 'Loading Policy Engine...'}
            </span>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#0F172A] dark:text-white">
              {headingTitle}
            </h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
              {headingSubtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadPolicyState()}
            disabled={loading || busy}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{language === 'mr' ? 'रिफ्रेश करा' : language === 'hi' ? 'रिफ्रेश करें' : 'Refresh'}</span>
          </button>
        </div>

        {schema ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Active Snapshot
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-[#6554D0] dark:text-violet-300">
                {schema.version_label}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Categories / Depts
              </p>
              <p className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">
                {schema.categories.length} / {schema.departments.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Dynamic Schema Fields
              </p>
              <p className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">
                {schema.fields.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Taluka Local Rules
              </p>
              <p className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">
                {schema.local_rules.length}
              </p>
            </div>
          </div>
        ) : null}

        {/* Sub-navigation tabs */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800" role="tablist">
          {[
            { id: 'datasets' as const, label: 'Dataset Rollout (V2 → V3 → V4)', icon: <Play className="h-3.5 w-3.5" /> },
            { id: 'editor' as const, label: 'Rules & Field Builder', icon: <Sliders className="h-3.5 w-3.5" /> },
            { id: 'import' as const, label: 'CSV Bundle Import', icon: <FileSpreadsheet className="h-3.5 w-3.5" /> },
            { id: 'preview' as const, label: 'Live Citizen Form Preview', icon: <Eye className="h-3.5 w-3.5" /> },
            { id: 'history' as const, label: 'Version History', icon: <History className="h-3.5 w-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-[#0F172A] text-white shadow-xs dark:bg-violet-700'
                  : 'border border-slate-200 bg-[#F8F7F4] text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </section>

      {bannerError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{bannerError}</span>
        </div>
      ) : null}

      {bannerSuccess ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-3 text-sm text-indigo-950 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{bannerSuccess}</span>
        </div>
      ) : null}

      {loading && !schema ? (
        <LoadingSkeleton variant="table" />
      ) : null}

      {/* TAB 1: DATASET ROLLOUT & INVALID SAFETY CHECKS */}
      {activeTab === 'datasets' && schema ? (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
              Sequential Supplied Policy Packs
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Activate official policy snapshots sequentially (V1 → V2 → V3 → V4). Each activation validates every foreign key, SLA bound, field constraint, and protection invariant atomically before re-evaluating open grievances.
            </p>

            {datasets?.dataset_root_available ? (
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                {datasets.valid_versions.map((ds) => {
                  const isCurrent = schema.version_label === ds.version_name;
                  const verTyped = ds.version_name as 'V2' | 'V3' | 'V4';
                  const isActivatingThis = activatingVersion === verTyped;
                  const handleButtonClick = activationButtonHandlers[verTyped];
                  return (
                    <div
                      key={ds.version_name}
                      className={`rounded-xl border p-4 ${
                        isCurrent
                          ? 'border-indigo-400 bg-indigo-50/40 dark:border-indigo-700 dark:bg-indigo-950/20'
                          : 'border-slate-200 bg-[#F8F7F4] dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-base font-bold text-[#0F172A] dark:text-white">
                          Policy {ds.version_name}
                        </span>
                        {isCurrent ? (
                          <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
                            ACTIVE
                          </span>
                        ) : null}
                      </div>
                      <dl className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <div className="flex justify-between">
                          <dt>Departments:</dt>
                          <dd className="font-semibold">{ds.departments_count}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>Categories:</dt>
                          <dd className="font-semibold">{ds.categories_count}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>Schema Fields:</dt>
                          <dd className="font-semibold">{ds.fields_count}</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt>Local Rules:</dt>
                          <dd className="font-semibold">{ds.local_rules_count}</dd>
                        </div>
                      </dl>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy || activatingVersion !== null}
                          aria-busy={isActivatingThis}
                          onClick={handleButtonClick}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#6554D0] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#5141B8] disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isActivatingThis
                              ? `Activating ${ds.version_name}…`
                              : `Activate ${ds.version_name}`}
                          </span>
                        </button>
                        {ds.has_policy_cases ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleCheckPolicyCases(verTyped);
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          >
                            Verify Cases
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">Supplied HackFusion dataset directory is unavailable in this environment.</p>
            )}
          </section>

          {datasets && datasets.invalid_v3_scenarios.length > 0 ? (
            <section className="rounded-2xl border border-amber-200 bg-white p-6 shadow-xs dark:border-amber-800/50 dark:bg-[#111C33]">
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-bold">Pre-Activation Safety Guard Tests (`invalid_V3`)</h3>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                Test each intentionally defective V3 file. Validations will fail explicitly with row-level diagnostics while keeping the current active policy untouched.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {datasets.invalid_v3_scenarios.map((file) => (
                  <button
                    key={file}
                    type="button"
                    disabled={busy || testingInvalidFile !== null}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleTestInvalidScenario(file);
                    }}
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-200"
                  >
                    {testingInvalidFile === file ? `Testing ${file}…` : `Test Reject: ${file}`}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {caseCheckResult ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Verification Sample ({caseCheckResult.version_name} cases against active {caseCheckResult.active_version_label})
              </h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-2 pr-3">Test ID</th>
                      <th className="py-2 pr-3">Category</th>
                      <th className="py-2 pr-3">Taluka</th>
                      <th className="py-2 pr-3">Dept</th>
                      <th className="py-2 pr-3">SLA</th>
                      <th className="py-2 pr-3">Evidence</th>
                      <th className="py-2">Issues</th>
                    </tr>
                  </thead>
                  <tbody>
                    {caseCheckResult.samples.map((s) => (
                      <tr key={s.test_id} className="border-b border-slate-100 dark:border-slate-800/70">
                        <td className="py-2 pr-3 font-mono font-semibold">{s.test_id}</td>
                        <td className="py-2 pr-3 font-mono">{s.category_id}</td>
                        <td className="py-2 pr-3">{s.taluka}</td>
                        <td className="py-2 pr-3 font-mono">{s.effective_department_id ?? '—'}</td>
                        <td className="py-2 pr-3">{s.effective_sla_days ?? '—'}d</td>
                        <td className="py-2 pr-3">{s.evidence_mode ?? 'standard'}</td>
                        <td className="py-2 font-mono text-rose-700 dark:text-rose-300">
                          {s.missing_or_invalid_fields.length > 0 ? s.missing_or_invalid_fields.join(', ') : 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: MANUAL RULES, FIELDS & TALUKA OVERRIDE EDITOR */}
      {activeTab === 'editor' && schema ? (
        <form onSubmit={handleSaveManualUpdate} className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                Category Policy Configuration
              </h2>

              <div className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="policy-cat-search" className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Filter Categories
                  </label>
                  <input
                    id="policy-cat-search"
                    type="text"
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder="Search C001, pothole, water..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label htmlFor="policy-cat-select" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                    Select Category
                  </label>
                  <select
                    id="policy-cat-select"
                    value={selectedCatId}
                    onChange={(e) => syncEditorCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {filteredCategories.map((c) => (
                      <option key={c.category_id} value={c.category_id}>
                        {c.category_id} — {c.category}: {c.subcategory} ({c.sla_days}d)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="policy-dept-select" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                      Responsible Department
                    </label>
                    <select
                      id="policy-dept-select"
                      value={editDeptId}
                      onChange={(e) => setEditDeptId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {schema.departments.map((d) => (
                        <option key={d.department_id} value={d.department_id}>
                          {d.department_id} — {d.department_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="policy-sla-days" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                      Resolution SLA (Days)
                    </label>
                    <input
                      id="policy-sla-days"
                      type="number"
                      min={1}
                      max={365}
                      value={editSlaDays}
                      onChange={(e) => setEditSlaDays(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="policy-evidence-mode" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                      Evidence Requirement
                    </label>
                    <select
                      id="policy-evidence-mode"
                      value={editEvidenceMode}
                      onChange={(e) =>
                        setEditEvidenceMode(e.target.value as 'standard' | 'before_after' | 'officer_note')
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="standard">standard</option>
                      <option value="officer_note">officer_note</option>
                      <option value="before_after">before_after</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="policy-esc-hours" className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                      Escalation Windows (Sup|Sen Hrs)
                    </label>
                    <input
                      id="policy-esc-hours"
                      type="text"
                      value={editEscalationHours}
                      onChange={(e) => setEditEscalationHours(e.target.value)}
                      placeholder="24|12 or 12|6"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={editSensitive} onChange={(e) => setEditSensitive(e.target.checked)} />
                    <span>Sensitive</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={editIdentityHiding}
                      onChange={(e) => setEditIdentityHiding(e.target.checked)}
                    />
                    <span>Identity Hiding</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={editAutoClose} onChange={(e) => setEditAutoClose(e.target.checked)} />
                    <span>Auto Resolution Allowed</span>
                  </label>
                </div>

                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200">
                    Required Registration Fields for {selectedCatId}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {draftFields.map((f) => {
                      const selected = editRequiredFields.includes(f.field_id);
                      return (
                        <button
                          key={f.field_id}
                          type="button"
                          onClick={() =>
                            setEditRequiredFields((prev) =>
                              prev.includes(f.field_id)
                                ? prev.filter((x) => x !== f.field_id)
                                : [...prev, f.field_id]
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            selected
                              ? 'border-[#6554D0] bg-[#6554D0] text-white'
                              : 'border-slate-300 bg-[#F8F7F4] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {f.field_id}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Right Column: Dynamic Field Builder & Taluka Overrides */}
            <div className="space-y-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Add Dynamic Schema Field
                </h3>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="field_id (e.g. landmark)"
                    value={newFieldId}
                    onChange={(e) => setNewFieldId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    placeholder="Citizen prompt label"
                    value={newFieldPrompt}
                    onChange={(e) => setNewFieldPrompt(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <select
                    value={newFieldType}
                    onChange={(e) => setNewFieldType(e.target.value as PolicyFieldType)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="text">text</option>
                    <option value="integer">integer (a..b)</option>
                    <option value="boolean">boolean</option>
                    <option value="enum">enum (a|b|c)</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Constraint (e.g. 1..100 or a|b)"
                    value={newFieldConstraint}
                    onChange={(e) => setNewFieldConstraint(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddCustomField}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-violet-600 px-3 py-1.5 text-xs font-semibold text-[#6554D0] hover:bg-violet-50 dark:text-violet-300"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add & Attach Field</span>
                </button>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Taluka Local Rule Overrides ({draftLocalRules.length})
                </h3>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  <select
                    value={newRuleCatId}
                    onChange={(e) => setNewRuleCatId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    {schema.categories.map((c) => (
                      <option key={c.category_id} value={c.category_id}>
                        {c.category_id}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    list="admin-policy-talukas"
                    value={newRuleTaluka}
                    onChange={(e) => setNewRuleTaluka(e.target.value)}
                    placeholder="Taluka (e.g. Bhokar)"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <datalist id="admin-policy-talukas">
                    {NANDED_TALUKAS.map((tName) => (
                      <option key={tName} value={tName} />
                    ))}
                  </datalist>
                  <select
                    value={newRuleDeptId}
                    onChange={(e) => setNewRuleDeptId(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    {schema.departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_id} — {d.department_name}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={newRuleSla}
                      onChange={(e) => setNewRuleSla(Number(e.target.value))}
                      className="w-20 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={newRuleReview}
                        onChange={(e) => setNewRuleReview(e.target.checked)}
                      />
                      <span>Require Review</span>
                    </label>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleAddLocalRule}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:text-white"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add / Update Taluka Rule</span>
                </button>
              </section>
            </div>
          </div>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-1 flex-wrap gap-3">
              <input
                type="text"
                placeholder="Optional Version Label (auto if blank)"
                value={editVersionLabel}
                onChange={(e) => setEditVersionLabel(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Change summary (audit trail)"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="min-w-[260px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#5141B8] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Publish Live Policy Update</span>
            </button>
          </section>
        </form>
      ) : null}

      {/* TAB 3: CSV BUNDLE IMPORT */}
      {activeTab === 'import' ? (
        <form
          onSubmit={handleImportCsvSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]"
        >
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            Import & Validate 4-CSV Policy Bundle
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Version Label (e.g. V5)"
              value={csvLabel}
              onChange={(e) => setCsvLabel(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
            />
            <input
              type="text"
              required
              placeholder="Description"
              value={csvDesc}
              onChange={(e) => setCsvDesc(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold">department_directory.csv</label>
              <textarea
                rows={4}
                required
                value={deptCsv}
                onChange={(e) => setDeptCsv(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-[#F8F7F4] p-2.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">grievance_category_master.csv</label>
              <textarea
                rows={4}
                required
                value={catCsv}
                onChange={(e) => setCatCsv(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-[#F8F7F4] p-2.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">fields.csv</label>
              <textarea
                rows={4}
                required
                value={fieldsCsv}
                onChange={(e) => setFieldsCsv(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-[#F8F7F4] p-2.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">local_rules.csv</label>
              <textarea
                rows={4}
                required
                value={localRulesCsv}
                onChange={(e) => setLocalRulesCsv(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-[#F8F7F4] p-2.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Validate & Activate CSV Bundle</span>
          </button>
        </form>
      ) : null}

      {/* TAB 4: LIVE CITIZEN REGISTRATION FORM PREVIEW */}
      {activeTab === 'preview' && schema && previewEvaluation ? (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                Live Citizen Registration Form Preview
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Inspect exactly how {schema.version_label} configures dynamic fields, routing department, SLA days, and human review checks per category and taluka.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="preview-category" className="mb-1 block text-xs font-semibold">
                Test Category
              </label>
              <select
                id="preview-category"
                value={previewEvaluation.category.category_id}
                onChange={(e) => {
                  setPreviewCatId(e.target.value);
                  setPreviewAnswers({});
                  setPreviewValidationMsg(null);
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                {schema.categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.category}: {c.subcategory}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="preview-taluka" className="mb-1 block text-xs font-semibold">
                Test Taluka
              </label>
              <input
                id="preview-taluka"
                type="text"
                list="preview-taluka-list"
                value={previewTaluka}
                onChange={(e) => setPreviewTaluka(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <datalist id="preview-taluka-list">
                {NANDED_TALUKAS.map((tal) => (
                  <option key={tal} value={tal} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <span className="text-slate-500">Routed Department</span>
              <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                {previewEvaluation.effectiveDeptId} ({previewEvaluation.effectiveDeptName})
              </p>
            </div>
            <div>
              <span className="text-slate-500">Effective SLA</span>
              <p className="mt-0.5 font-semibold text-[#6554D0] dark:text-violet-300">
                {previewEvaluation.effectiveSlaDays} day(s)
                {previewEvaluation.localRule ? ' (Local Override)' : ''}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Human Review Gate</span>
              <p className="mt-0.5 font-semibold text-[#0F172A] dark:text-white">
                {previewEvaluation.reviewRequired ? 'Mandatory Review' : 'Auto-Eligible'}
              </p>
            </div>
            <div>
              <span className="text-slate-500">Evidence / Escalation</span>
              <p className="mt-0.5 font-mono font-semibold text-[#0F172A] dark:text-white">
                {previewEvaluation.category.evidence_mode || 'standard'} · {previewEvaluation.category.escalation_hours || '24|12'}h
              </p>
            </div>
          </div>

          <DynamicPolicyFieldsSection
            requiredFieldIds={previewEvaluation.category.required_fields}
            fieldDefs={schema.fields}
            answers={previewAnswers}
            onChange={(next) => {
              setPreviewAnswers(next);
              setPreviewValidationMsg(null);
            }}
            policyVersionLabel={schema.version_label}
            evidenceMode={previewEvaluation.category.evidence_mode}
            escalationHours={previewEvaluation.category.escalation_hours}
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                const check = validateDynamicAnswersMap(
                  previewEvaluation.category.required_fields,
                  schema.fields,
                  previewAnswers
                );
                setPreviewValidationMsg(
                  check.valid
                    ? `Validation passed for ${previewEvaluation.category.category_id} under ${schema.version_label}.`
                    : check.error
                );
              }}
              className="rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B] dark:bg-violet-700"
            >
              Test Citizen Form Validation
            </button>
            {previewValidationMsg ? (
              <span className="text-xs font-semibold text-[#6554D0] dark:text-violet-300">
                {previewValidationMsg}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* TAB 5: VERSION HISTORY */}
      {activeTab === 'history' ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            Sequential Policy Version Ledger
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-3">Version</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Description</th>
                  <th className="py-2 pr-3">Re-Evaluated</th>
                  <th className="py-2 pr-3">Hash</th>
                  <th className="py-2 pr-3">Activated By</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.version_id} className="border-b border-slate-100 dark:border-slate-800/70">
                    <td className="py-2.5 pr-3 font-mono font-bold text-[#0F172A] dark:text-white">
                      {v.version_label} (#{v.version_number})
                    </td>
                    <td className="py-2.5 pr-3">{v.source_type}</td>
                    <td className="py-2.5 pr-3 max-w-xs truncate">{v.description}</td>
                    <td className="py-2.5 pr-3 font-semibold">{v.re_evaluated_count}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{v.snapshot_hash.slice(0, 12)}…</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{v.activated_by}</td>
                    <td className="py-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          v.is_active
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
