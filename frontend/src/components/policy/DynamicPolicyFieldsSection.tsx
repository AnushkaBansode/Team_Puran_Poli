import { AlertTriangle, CheckSquare, ShieldCheck } from 'lucide-react';
import type { PolicyFieldDefinition, SupportedLanguage } from '../../types/grievance';

export function parseIntRangeSpec(spec?: string | null): [number, number] | null {
  if (!spec) return null;
  const match = /^\s*(-?\d+)\.\.(-?\d+)\s*$/.exec(spec);
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

export function parseEnumOptionsSpec(spec?: string | null): string[] {
  if (!spec) return [];
  return spec
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function validateDynamicAnswersMap(
  requiredFieldIds: string[],
  fieldDefs: PolicyFieldDefinition[],
  answers: Record<string, unknown>,
  language: SupportedLanguage = 'en'
): { valid: boolean; error: string | null; cleaned: Record<string, unknown> } {
  const byId = new Map(fieldDefs.map((f) => [f.field_id, f]));
  const cleaned: Record<string, unknown> = { ...answers };

  for (const fieldId of requiredFieldIds) {
    const def = byId.get(fieldId);
    const label = def?.prompt ?? fieldId.replace(/_/g, ' ');
    const val = answers[fieldId];

    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      return {
        valid: false,
        error:
          language === 'mr'
            ? `कृपया आवश्यक माहिती भरा: ${label}`
            : language === 'hi'
              ? `कृपया आवश्यक जानकारी भरें: ${label}`
              : `Please fill required field: ${label}`,
        cleaned,
      };
    }

    if (!def) continue;

    if (def.field_type === 'integer') {
      const parsed = typeof val === 'number' ? val : Number(String(val).trim());
      if (!Number.isInteger(parsed)) {
        return {
          valid: false,
          error: `${label} must be a whole number.`,
          cleaned,
        };
      }
      const range = parseIntRangeSpec(def.constraint_spec);
      if (range && (parsed < range[0] || parsed > range[1])) {
        return {
          valid: false,
          error: `${label} must be between ${range[0]} and ${range[1]}.`,
          cleaned,
        };
      }
      cleaned[fieldId] = parsed;
    } else if (def.field_type === 'boolean') {
      if (typeof val === 'boolean') {
        cleaned[fieldId] = val;
      } else if (val === 'true' || val === 'false') {
        cleaned[fieldId] = val === 'true';
      } else {
        return {
          valid: false,
          error: `${label} must be true or false.`,
          cleaned,
        };
      }
    } else if (def.field_type === 'enum') {
      const allowed = parseEnumOptionsSpec(def.constraint_spec);
      const strVal = String(val).trim();
      if (allowed.length > 0 && !allowed.includes(strVal)) {
        return {
          valid: false,
          error: `${label} must be one of: ${allowed.join(', ')}.`,
          cleaned,
        };
      }
      cleaned[fieldId] = strVal;
    } else {
      cleaned[fieldId] = String(val).trim();
    }
  }

  return { valid: true, error: null, cleaned };
}

interface DynamicPolicyFieldsSectionProps {
  requiredFieldIds: string[];
  fieldDefs: PolicyFieldDefinition[];
  answers: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  language?: SupportedLanguage;
  policyVersionLabel?: string;
  evidenceMode?: string | null;
  escalationHours?: string | null;
  disabled?: boolean;
  title?: string;
}

export function DynamicPolicyFieldsSection({
  requiredFieldIds,
  fieldDefs,
  answers,
  onChange,
  language = 'en',
  policyVersionLabel,
  evidenceMode,
  escalationHours,
  disabled = false,
  title,
}: DynamicPolicyFieldsSectionProps) {
  if (requiredFieldIds.length === 0) return null;

  const byId = new Map(fieldDefs.map((f) => [f.field_id, f]));
  const heading =
    title ??
    (language === 'mr'
      ? 'सक्रिय धोरणानुसार अतिरिक्त आवश्यक तपशील'
      : language === 'hi'
        ? 'सक्रिय नीति के अनुसार अतिरिक्त आवश्यक विवरण'
        : 'Category Policy Requirements (Live Schema)');

  const inputClass =
    'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 transition focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white';

  return (
    <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 dark:border-teal-800/70 dark:bg-teal-950/25">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
          <CheckSquare className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
          <span>{heading}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {policyVersionLabel ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-teal-300 bg-white px-2 py-0.5 font-semibold text-[#0F766E] dark:border-teal-700 dark:bg-slate-900 dark:text-teal-300">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              {policyVersionLabel}
            </span>
          ) : null}
          {evidenceMode && evidenceMode !== 'standard' ? (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              Evidence: {evidenceMode}
            </span>
          ) : null}
          {escalationHours ? (
            <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              Escalation: {escalationHours}h
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        {requiredFieldIds.map((fieldId) => {
          const def = byId.get(fieldId);
          const label = def?.prompt ?? fieldId.replace(/_/g, ' ');
          const ftype = def?.field_type ?? 'text';
          const spec = def?.constraint_spec ?? '';
          const value = answers[fieldId];
          const inputId = `policy-field-${fieldId}`;

          if (ftype === 'boolean') {
            const strVal =
              typeof value === 'boolean' ? String(value) : typeof value === 'string' ? value : '';
            return (
              <div key={fieldId}>
                <label
                  htmlFor={inputId}
                  className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  {label} *
                </label>
                <select
                  id={inputId}
                  disabled={disabled}
                  value={strVal}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    onChange({
                      ...answers,
                      [fieldId]: nextVal === '' ? undefined : nextVal === 'true',
                    });
                  }}
                  className={inputClass}
                >
                  <option value="">
                    {language === 'mr' ? 'निवडा...' : language === 'hi' ? 'चुनें...' : 'Select Yes / No...'}
                  </option>
                  <option value="true">{language === 'mr' ? 'होय (Yes)' : language === 'hi' ? 'हाँ (Yes)' : 'Yes'}</option>
                  <option value="false">{language === 'mr' ? 'नाही (No)' : language === 'hi' ? 'नहीं (No)' : 'No'}</option>
                </select>
              </div>
            );
          }

          if (ftype === 'enum') {
            const options = parseEnumOptionsSpec(spec);
            return (
              <div key={fieldId}>
                <label
                  htmlFor={inputId}
                  className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  {label} *
                </label>
                <select
                  id={inputId}
                  disabled={disabled}
                  value={typeof value === 'string' ? value : ''}
                  onChange={(e) => onChange({ ...answers, [fieldId]: e.target.value })}
                  className={inputClass}
                >
                  <option value="">
                    {language === 'mr' ? 'पर्याय निवडा...' : language === 'hi' ? 'विकल्प चुनें...' : 'Select option...'}
                  </option>
                  {options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            );
          }

          if (ftype === 'integer') {
            const range = parseIntRangeSpec(spec);
            return (
              <div key={fieldId}>
                <label
                  htmlFor={inputId}
                  className="mb-1 flex items-center justify-between text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  <span>{label} *</span>
                  {range ? (
                    <span className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                      Range: {range[0]}..{range[1]}
                    </span>
                  ) : null}
                </label>
                <input
                  id={inputId}
                  type="number"
                  disabled={disabled}
                  min={range ? range[0] : undefined}
                  max={range ? range[1] : undefined}
                  value={value === undefined || value === null ? '' : String(value)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    onChange({
                      ...answers,
                      [fieldId]: raw === '' ? undefined : Number(raw),
                    });
                  }}
                  placeholder={range ? `${range[0]} - ${range[1]}` : 'Enter number'}
                  className={inputClass}
                />
              </div>
            );
          }

          return (
            <div key={fieldId}>
              <label
                htmlFor={inputId}
                className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                {label} *
              </label>
              <input
                id={inputId}
                type="text"
                disabled={disabled}
                value={typeof value === 'string' ? value : value !== undefined && value !== null ? String(value) : ''}
                onChange={(e) => onChange({ ...answers, [fieldId]: e.target.value })}
                placeholder={label}
                className={inputClass}
              />
            </div>
          );
        })}
      </div>

      {evidenceMode === 'before_after' ? (
        <p className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            This policy version enforces before/after resolution evidence verification before closure.
          </span>
        </p>
      ) : null}
    </div>
  );
}
