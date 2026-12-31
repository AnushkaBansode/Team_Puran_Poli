import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type {
  AiTaskPlanSuggestionOut,
  CreateTaskPlanRequest,
  DepartmentOption,
  StaffOwnerOption,
  TaskPlanItemInput,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

interface DraftTaskRow {
  client_key: string;
  title: string;
  description: string;
  department_id: string;
  owner_staff_id: string;
  deadline_at: string;
  is_required: boolean;
  prerequisite_keys: string[];
}

function hasCycle(rows: DraftTaskRow[]): boolean {
  const validKeys = new Set(rows.map((r) => r.client_key.trim()));
  const state = new Map<string, 0 | 1 | 2>();
  const adj = new Map<string, string[]>();
  for (const r of rows) {
    const key = r.client_key.trim();
    adj.set(
      key,
      r.prerequisite_keys.filter((p) => validKeys.has(p))
    );
  }
  const dfs = (node: string): boolean => {
    const s = state.get(node) ?? 0;
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(node, 1);
    for (const prereq of adj.get(node) ?? []) {
      if (prereq === node || dfs(prereq)) return true;
    }
    state.set(node, 2);
    return false;
  };
  return Array.from(validKeys).some((k) => dfs(k));
}

const INPUT_CLS =
  'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F2747] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export interface TaskPlanFormProps {
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  canAssignCrossDepartment: boolean;
  defaultDepartmentId?: string | null;
  submitting?: boolean;
  onSubmit: (payload: CreateTaskPlanRequest) => Promise<void>;
  onRequestAiSuggestion?: () => Promise<AiTaskPlanSuggestionOut>;
  onCancel?: () => void;
}

export function TaskPlanForm({
  departments,
  staffOwners,
  canAssignCrossDepartment,
  defaultDepartmentId = null,
  submitting = false,
  onSubmit,
  onRequestAiSuggestion,
  onCancel,
}: TaskPlanFormProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const allowedDepartments = useMemo(
    () =>
      canAssignCrossDepartment || !defaultDepartmentId
        ? departments
        : departments.filter((d) => d.department_id === defaultDepartmentId),
    [departments, canAssignCrossDepartment, defaultDepartmentId]
  );

  const makeRow = (index: number): DraftTaskRow => ({
    client_key: `task_${index}`,
    title: '',
    description: '',
    department_id: defaultDepartmentId ?? allowedDepartments[0]?.department_id ?? '',
    owner_staff_id: '',
    deadline_at: '',
    is_required: true,
    prerequisite_keys: [],
  });

  const [planNamespace, setPlanNamespace] = useState('');
  const [rows, setRows] = useState<DraftTaskRow[]>([makeRow(1)]);
  const [error, setError] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<AiTaskPlanSuggestionOut | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const updateRow = (idx: number, patch: Partial<DraftTaskRow>) => {
    setRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const togglePrereq = (idx: number, key: string) => {
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const exists = row.prerequisite_keys.includes(key);
        return {
          ...row,
          prerequisite_keys: exists
            ? row.prerequisite_keys.filter((k) => k !== key)
            : [...row.prerequisite_keys, key],
        };
      })
    );
  };

  const addRow = () => {
    let nextIdx = rows.length + 1;
    const used = new Set(rows.map((r) => r.client_key));
    while (used.has(`task_${nextIdx}`)) nextIdx += 1;
    setRows((prev) => [...prev, makeRow(nextIdx)]);
  };

  const removeRow = (idx: number) => {
    const removedKey = rows[idx]?.client_key;
    setRows((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((r) => ({
          ...r,
          prerequisite_keys: r.prerequisite_keys.filter((k) => k !== removedKey),
        }))
    );
  };

  const handleAskAi = async () => {
    if (!onRequestAiSuggestion || aiBusy) return;
    setAiBusy(true);
    setError(null);
    try {
      const suggestion = await onRequestAiSuggestion();
      setAiSuggestion(suggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setAiBusy(false);
    }
  };

  const applyAiSuggestion = () => {
    if (!aiSuggestion) return;
    setRows(
      aiSuggestion.suggested_tasks.map((item) => ({
        client_key: item.client_key,
        title: item.title,
        description: item.description,
        department_id: item.department_id,
        owner_staff_id: '',
        deadline_at: '',
        is_required: item.is_required,
        prerequisite_keys: [...item.prerequisite_keys],
      }))
    );
    setAiSuggestion(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (rows.length === 0) {
      setError(copy.planValidationEmpty);
      return;
    }
    const keys = rows.map((r) => r.client_key.trim());
    if (keys.some((k) => !k) || new Set(keys).size !== keys.length) {
      setError(copy.planValidationDuplicateKey);
      return;
    }
    if (rows.some((r) => r.title.trim().length < 3)) {
      setError(copy.planValidationTitle);
      return;
    }
    if (rows.some((r) => !r.department_id.trim())) {
      setError(copy.planValidationDept);
      return;
    }
    if (hasCycle(rows)) {
      setError(copy.planValidationCycle);
      return;
    }

    const tasks: TaskPlanItemInput[] = rows.map((r) => ({
      client_key: r.client_key.trim(),
      title: r.title.trim(),
      description: r.description.trim(),
      department_id: r.department_id.trim(),
      owner_staff_id: r.owner_staff_id || null,
      deadline_at: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
      is_required: r.is_required,
      prerequisite_keys: r.prerequisite_keys.filter((k) => keys.includes(k)),
    }));

    try {
      await onSubmit({
        plan_namespace: planNamespace.trim() || null,
        tasks,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorTitle);
    }
  };

  const deptLabel = (id: string) =>
    departments.find((d) => d.department_id === id)?.department_name ?? id;

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-md border border-slate-300 bg-white p-4 space-y-3.5 dark:border-slate-700 dark:bg-slate-900"
      noValidate
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-700">
        <div>
          <h4 className="text-sm font-semibold text-[#0F2747] dark:text-slate-100">
            {copy.planFormTitle}
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-400">{copy.planFormSubtitle}</p>
        </div>
        {onRequestAiSuggestion && (
          <button
            type="button"
            disabled={aiBusy || submitting}
            onClick={handleAskAi}
            className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-[#0F2747] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            {aiBusy ? copy.planAiLoading : copy.planAiSuggestBtn}
          </button>
        )}
      </div>

      {aiSuggestion && (
        <div
          role="region"
          aria-label={copy.planAiAdvisoryTitle}
          className="rounded border border-slate-300 border-l-4 border-l-[#1D6F72] bg-slate-50 p-3 text-xs space-y-2 dark:border-slate-700 dark:bg-slate-800/70"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[#0F2747] dark:text-slate-100">
              {copy.planAiAdvisoryTitle}
            </p>
            <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300">
              {aiSuggestion.source === 'GEMINI_VALIDATED'
                ? copy.planAiSourceGemini
                : copy.planAiSourceFallback}
            </span>
          </div>
          <p className="text-slate-600 dark:text-slate-300">{copy.planAiAdvisoryBody}</p>
          <ul className="space-y-0.5 pl-4 list-disc text-slate-800 dark:text-slate-200">
            {aiSuggestion.suggested_tasks.map((t) => (
              <li key={t.client_key}>
                <span className="font-semibold">{t.title}</span> — {deptLabel(t.department_id)}
                {t.prerequisite_keys.length > 0 &&
                  ` (${copy.planTaskPrereqsLabel}: ${t.prerequisite_keys.join(', ')})`}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={applyAiSuggestion}
              className="rounded border border-[#1D6F72] bg-[#1D6F72] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#17595C]"
            >
              {copy.planAiApplyBtn}
            </button>
            <button
              type="button"
              onClick={() => setAiSuggestion(null)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
            >
              {copy.planAiDismissBtn}
            </button>
          </div>
        </div>
      )}

      <label className="block max-w-xs space-y-1 text-xs">
        <span className="font-semibold text-slate-700 dark:text-slate-300">
          {copy.planNamespaceLabel}
        </span>
        <input
          type="text"
          value={planNamespace}
          onChange={(e) => setPlanNamespace(e.target.value)}
          maxLength={40}
          className={INPUT_CLS}
        />
      </label>

      <div className="space-y-2.5">
        {rows.map((row, idx) => {
          const deptOwners = staffOwners.filter((s) => s.department_id === row.department_id);
          const otherKeys = rows
            .filter((_, otherIdx) => otherIdx !== idx)
            .map((r) => ({ key: r.client_key, label: r.title.trim() || r.client_key }));

          return (
            <div
              key={`${idx}-${row.client_key}`}
              className="rounded border border-slate-300 bg-slate-50/70 p-3 text-xs space-y-2.5 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.planTaskKeyLabel}
                  </span>
                  <input
                    type="text"
                    value={row.client_key}
                    onChange={(e) => updateRow(idx, { client_key: e.target.value })}
                    className={`${INPUT_CLS} font-mono`}
                  />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.planTaskTitleLabel}
                  </span>
                  <input
                    type="text"
                    value={row.title}
                    onChange={(e) => updateRow(idx, { title: e.target.value })}
                    className={INPUT_CLS}
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {copy.planTaskDescLabel}
                </span>
                <input
                  type="text"
                  value={row.description}
                  onChange={(e) => updateRow(idx, { description: e.target.value })}
                  className={INPUT_CLS}
                />
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.departmentLabel}
                  </span>
                  <select
                    value={row.department_id}
                    onChange={(e) =>
                      updateRow(idx, { department_id: e.target.value, owner_staff_id: '' })
                    }
                    className={INPUT_CLS}
                  >
                    <option value="">--</option>
                    {allowedDepartments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.ownerLabel}
                  </span>
                  <select
                    value={row.owner_staff_id}
                    onChange={(e) => updateRow(idx, { owner_staff_id: e.target.value })}
                    className={INPUT_CLS}
                  >
                    <option value="">{copy.unassignedOwner}</option>
                    {deptOwners.map((s) => (
                      <option key={s.staff_id} value={s.staff_id}>
                        {s.full_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.deadlineLabel}
                  </span>
                  <input
                    type="datetime-local"
                    value={row.deadline_at}
                    onChange={(e) => updateRow(idx, { deadline_at: e.target.value })}
                    className={INPUT_CLS}
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={row.is_required}
                    onChange={(e) => updateRow(idx, { is_required: e.target.checked })}
                  />
                  <span>{copy.planTaskRequiredLabel}</span>
                </label>
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-800 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    {copy.planRemoveTaskBtn}
                  </button>
                )}
              </div>

              {otherKeys.length > 0 && (
                <fieldset className="space-y-1 pt-0.5">
                  <legend className="font-semibold text-slate-700 dark:text-slate-300">
                    {copy.planTaskPrereqsLabel}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {otherKeys.map((other) => (
                      <label
                        key={other.key}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] dark:border-slate-600 dark:bg-slate-900"
                      >
                        <input
                          type="checkbox"
                          checked={row.prerequisite_keys.includes(other.key)}
                          onChange={() => togglePrereq(idx, other.key)}
                        />
                        <span>{other.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800/50">
        <p className="font-semibold text-[#0F2747] dark:text-slate-100">
          {copy.planReviewHeading} ({rows.length})
        </p>
        <ul className="mt-1 space-y-0.5 text-slate-600 dark:text-slate-300">
          {rows.map((r, i) => (
            <li key={i}>
              {i + 1}. <span className="font-semibold">{r.title.trim() || r.client_key}</span> —{' '}
              {deptLabel(r.department_id)} ({r.is_required ? copy.requiredBadge : copy.optionalBadge})
              {r.prerequisite_keys.length > 0 &&
                ` — ${copy.graphWaitingOn}: ${r.prerequisite_keys.join(', ')}`}
            </li>
          ))}
        </ul>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded border border-red-300 border-l-4 border-l-red-700 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-800 dark:bg-red-950/35 dark:text-red-200"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
        <button
          type="button"
          onClick={addRow}
          disabled={submitting}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2747] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {copy.planAddTaskBtn}
        </button>

        <div className="flex flex-wrap gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
            >
              {copy.cancelBtn}
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="rounded border border-[#0F2747] bg-[#0F2747] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#16355E] disabled:opacity-50 dark:border-sky-600 dark:bg-sky-700 dark:hover:bg-sky-600"
          >
            {submitting ? copy.submitting : copy.planSubmitBtn}
          </button>
        </div>
      </div>
    </form>
  );
}
