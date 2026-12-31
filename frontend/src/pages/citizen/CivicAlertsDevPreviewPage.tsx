import { useEffect, useMemo, useState } from 'react';
import { LANGUAGE_OPTIONS, useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { CivicAlertsSection } from '../../components/civic-alerts/CivicAlertsSection';
import type { PreviewScenarioId } from '../../components/civic-alerts/civicAlertPreviewFixtures';

type FixtureModule = typeof import('../../components/civic-alerts/civicAlertPreviewFixtures');

const SCENARIO_LABELS: Array<{ id: PreviewScenarioId; label: string }> = [
  { id: 'water-disruption', label: 'A: Water Disruption (Taroda Naka)' },
  { id: 'already-affected', label: 'B: Already Affected' },
  { id: 'progress-open', label: 'C: Progress Drawer Open' },
  { id: 'multiple-alerts', label: 'D: Multiple Active Alerts' },
  { id: 'empty', label: 'E: No Relevant Alerts' },
  { id: 'loading-and-error', label: 'F: API Error State' },
];

/**
 * Strictly development-only visual preview page for Zero-Complaint Civic Alerts
 * (/dev-preview/citizen/civic-alerts). Dynamically imports synthetic fixtures
 * under import.meta.env.DEV && !import.meta.env.PROD and NEVER calls live APIs.
 */
export function CivicAlertsDevPreviewPage() {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [scenario, setScenario] = useState<PreviewScenarioId>('water-disruption');
  const [fixtureMod, setFixtureMod] = useState<FixtureModule | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || import.meta.env.PROD) return;
    let active = true;
    void import('../../components/civic-alerts/civicAlertPreviewFixtures').then((mod) => {
      if (active) setFixtureMod(mod);
    });
    return () => {
      active = false;
    };
  }, []);

  const provider = useMemo(
    () => (fixtureMod ? fixtureMod.buildPreviewDataProvider(scenario) : undefined),
    [fixtureMod, scenario]
  );

  if (!import.meta.env.DEV || import.meta.env.PROD) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[#F5F3FF] px-4 py-6 text-[#0B1026] sm:px-8 dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-indigo-200 bg-white p-5 dark:border-violet-400/25 dark:bg-[#121638]">
          <div>
            <span className="inline-block rounded-full border border-amber-400 bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-950 dark:bg-amber-500/20 dark:text-amber-100">
              Development Preview Only · Zero Live Backend Calls
            </span>
            <h1 className="mt-2 text-xl font-bold sm:text-2xl">
              Zero-Complaint Civic Alerts — Citizen Dashboard Preview
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-[#D8DCEB]/80">
              Switch scenarios, languages (EN/MR/HI), and theme to visually verify all states.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLanguage(opt.code)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  language === opt.code
                    ? 'border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#061318]'
                    : 'border-indigo-200 bg-white text-slate-700 dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-[#D8DCEB]'
                }`}
              >
                {opt.nativeLabel}
              </button>
            ))}
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-[#D8DCEB]"
            >
              Theme: {theme}
            </button>
          </div>
        </header>

        <nav aria-label="Preview scenarios" className="flex flex-wrap gap-2">
          {SCENARIO_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScenario(item.id)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                scenario === item.id
                  ? 'border-indigo-600 bg-indigo-600 text-white dark:border-violet-400 dark:bg-violet-500 dark:text-white'
                  : 'border-indigo-200 bg-white text-slate-700 hover:bg-indigo-50 dark:border-violet-400/25 dark:bg-[#121638] dark:text-[#D8DCEB]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <CivicAlertsSection
          key={scenario}
          dataProvider={provider}
          isDevPreview
          autoOpenProgressAlertId={
            scenario === 'progress-open' && fixtureMod
              ? fixtureMod.SYNTHETIC_ALERT_WATER.alert_id
              : null
          }
        />
      </div>
    </div>
  );
}
