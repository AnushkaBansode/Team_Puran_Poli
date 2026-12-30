/**
 * Phase 5B — Dev-only CONNECTED analytics test harness.
 *
 * Talks EXCLUSIVELY to the isolated local FastAPI analytics server on http://127.0.0.1:8001
 * backed by local SQLite (departments=20, categories=30, historical=800, operational_test=30).
 * ZERO fallback to static fixtures: if the backend is down or returns 401/403/500, real errors show.
 */

import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Database, Globe, Moon, ShieldAlert, Sun } from 'lucide-react';
import '../index.css';
import { LANGUAGE_OPTIONS, LanguageProvider, useLanguage } from '../context/LanguageContext';
import { ThemeProvider, useTheme } from '../context/ThemeContext';
import { AnalyticsDashboardPanel } from '../components/analytics/AnalyticsDashboardPanel';
import { getAnalyticsCopy } from '../i18n/analyticsCopy';
import { ApiError } from '../services/apiClient';
import {
  buildAnalyticsQueryString,
  type AnalyticsServiceClient,
} from '../services/analyticsService';
import type { AnalyticsExportBundle, AnalyticsSummary } from '../types/analytics';
import type { SupportedLanguage } from '../types/grievance';

const LOCAL_API_BASE =
  ((import.meta.env.VITE_PHASE5B_API_BASE_URL as string | undefined) || 'http://127.0.0.1:8001').replace(
    /\/+$/,
    ''
  );

type TestActorKey =
  | 'district_admin'
  | 'officer_d001'
  | 'officer_d002'
  | 'officer_unassigned'
  | 'supervisor'
  | 'human_reviewer'
  | 'citizen'
  | 'anonymous';

const ACTOR_LABELS: Record<TestActorKey, string> = {
  district_admin: 'DISTRICT_ADMIN_TEST (Full District)',
  officer_d001: 'OFFICER · D001 (Scoped)',
  officer_d002: 'OFFICER · D002 (Scoped)',
  officer_unassigned: 'OFFICER · Missing Dept (Expect 403)',
  supervisor: 'SUPERVISOR (Expect 403 — Unapproved)',
  human_reviewer: 'HUMAN_REVIEWER (Expect 403)',
  citizen: 'CITIZEN (Expect 403)',
  anonymous: 'Unauthenticated (Expect 401)',
};

async function localFetch<T>(path: string, actor: TestActorKey, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (actor !== 'anonymous') {
    headers['X-Phase5B-Test-Actor'] = actor;
  }
  const resp = await fetch(`${LOCAL_API_BASE}${path}`, {
    method: 'GET',
    headers,
    signal,
  });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
      else if (body.detail) detail = JSON.stringify(body.detail);
    } catch {
      // Keep HTTP status fallback
    }
    throw new ApiError(resp.status, detail);
  }
  return (await resp.json()) as T;
}

function ConnectedHarness() {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const copy = getAnalyticsCopy(language);
  const [actor, setActor] = useState<TestActorKey>('district_admin');

  const client = useMemo<AnalyticsServiceClient>(
    () => ({
      async fetchSummary(filters, options) {
        const qs = buildAnalyticsQueryString(filters);
        return localFetch<AnalyticsSummary>(`/api/analytics/summary?${qs}`, actor, options?.signal);
      },
      async fetchExportBundle(filters, options) {
        const qs = buildAnalyticsQueryString(filters);
        return localFetch<AnalyticsExportBundle>(
          `/api/analytics/export-bundle?${qs}`,
          actor,
          options?.signal
        );
      },
    }),
    [actor]
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F4F6FA] text-[#0B1026] transition-colors dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      <div className="sticky top-0 z-40 border-b border-teal-500/50 bg-[#0F172A] text-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-6">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-teal-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-teal-300">
              <Database className="h-3 w-3" aria-hidden="true" />
              Phase 5B · Local SQLite API
            </span>
            <label htmlFor="p5b-actor" className="hidden shrink-0 text-slate-300 sm:inline">
              Test Actor:
            </label>
            <select
              id="p5b-actor"
              name="p5b_actor"
              value={actor}
              onChange={(e) => setActor(e.target.value as TestActorKey)}
              className="min-w-0 flex-1 rounded border border-slate-600 bg-[#0B1026] px-2 py-1 text-xs font-medium text-white [color-scheme:dark] focus:outline-none sm:flex-none sm:min-w-[270px]"
            >
              {(Object.keys(ACTOR_LABELS) as TestActorKey[]).map((key) => (
                <option key={key} value={key}>
                  {ACTOR_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded border border-slate-600 bg-[#0B1026] px-2 py-1">
              <label htmlFor="p5b-language" className="sr-only">
                {copy.preview.languageAria}
              </label>
              <Globe className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              <select
                id="p5b-language"
                name="p5b_language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                className="bg-transparent text-xs text-white [color-scheme:dark] focus:outline-none"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="bg-[#0B1026] text-white">
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={copy.preview.themeAria}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-[#0B1026] px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {theme === 'dark' ? copy.preview.themeToLight : copy.preview.themeToDark}
              </span>
            </button>
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-[1400px] px-3 py-3.5 sm:px-6 sm:py-4 lg:px-8">
        <AnalyticsDashboardPanel
          key={actor}
          client={client}
          onSignInClick={() => setActor('district_admin')}
          previewBanner={
            <div className="flex items-start gap-2 rounded-lg border border-teal-500/40 bg-teal-50/90 px-3 py-2 text-[11px] leading-snug text-teal-950 dark:border-teal-400/35 dark:bg-teal-950/35 dark:text-teal-100">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" />
              <p>
                <strong>ISOLATED LOCAL TEST ENVIRONMENT ({LOCAL_API_BASE}):</strong> Connected to local
                SQLite only — no Supabase/production data, zero static fallbacks. Live dataset holds{' '}
                <strong>30 deterministic synthetic test grievances</strong>; Historical Archive holds{' '}
                <strong>800 official mock records</strong>.
              </p>
            </div>
          }
        />
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <ConnectedHarness />
      </LanguageProvider>
    </ThemeProvider>
  </StrictMode>
);
