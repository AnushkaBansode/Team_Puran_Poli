import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown, ChevronUp, FlaskConical, Globe, Moon, Sun } from 'lucide-react';
import '../index.css';
import { LANGUAGE_OPTIONS, LanguageProvider, useLanguage } from '../context/LanguageContext';
import { ThemeProvider, useTheme } from '../context/ThemeContext';
import { AnalyticsDashboardPanel } from '../components/analytics/AnalyticsDashboardPanel';
import { getAnalyticsCopy } from '../i18n/analyticsCopy';
import { ApiError } from '../services/apiClient';
import type { AnalyticsServiceClient } from '../services/analyticsService';
import type { SupportedLanguage } from '../types/grievance';
import {
  buildPreviewExportBundle,
  PREVIEW_EMPTY_SUMMARY,
  PREVIEW_LIVE_SUMMARY,
  PREVIEW_SUPPRESSED_SUMMARY,
  PREVIEW_SYNTHETIC_SUMMARY,
} from './analyticsPreviewFixtures';

type PreviewScenario =
  | 'normal'
  | 'synthetic'
  | 'suppressed'
  | 'empty'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'loading';

function PreviewHarness() {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const copy = getAnalyticsCopy(language);
  const [scenario, setScenario] = useState<PreviewScenario>('normal');
  const [bannerExpanded, setBannerExpanded] = useState(false);

  const client = useMemo<AnalyticsServiceClient>(() => {
    const getSummaryFor = () => {
      if (scenario === 'synthetic') return PREVIEW_SYNTHETIC_SUMMARY;
      if (scenario === 'suppressed') return PREVIEW_SUPPRESSED_SUMMARY;
      if (scenario === 'empty') return PREVIEW_EMPTY_SUMMARY;
      return PREVIEW_LIVE_SUMMARY;
    };

    return {
      async fetchSummary(filters) {
        if (scenario === 'loading') {
          return new Promise(() => undefined);
        }
        if (scenario === 'unauthorized') {
          throw new ApiError(401, 'AUTHENTICATION_REQUIRED: Preview simulated 401.');
        }
        if (scenario === 'forbidden') {
          throw new ApiError(403, 'ANALYTICS_ACCESS_DENIED: Preview simulated 403.');
        }
        if (scenario === 'unavailable') {
          throw new TypeError('Failed to fetch (Preview simulated offline backend).');
        }
        if (filters.dataset === 'synthetic_history') {
          return PREVIEW_SYNTHETIC_SUMMARY;
        }
        return getSummaryFor();
      },
      async fetchExportBundle(filters) {
        if (filters.dataset === 'synthetic_history') {
          return buildPreviewExportBundle(PREVIEW_SYNTHETIC_SUMMARY);
        }
        return buildPreviewExportBundle(getSummaryFor());
      },
    };
  }, [scenario]);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F4F6FA] text-[#0B1026] transition-colors dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      {/* Dev-only harness toolbar */}
      <div className="sticky top-0 z-40 border-b border-amber-400/50 bg-[#171B3D] text-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-6">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-400/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-300">
              <FlaskConical className="h-3 w-3" aria-hidden="true" />
              {copy.preview.badge}
            </span>
            <label htmlFor="preview-scenario" className="hidden shrink-0 text-slate-300 sm:inline">
              {copy.preview.scenarioLabel}:
            </label>
            <select
              id="preview-scenario"
              name="preview_scenario"
              aria-label={copy.preview.scenarioLabel}
              value={scenario}
              onChange={(e) => setScenario(e.target.value as PreviewScenario)}
              className="min-w-0 flex-1 rounded border border-slate-600 bg-[#0B1026] px-2 py-1 text-xs font-medium text-white [color-scheme:dark] focus:outline-none sm:flex-none sm:min-w-[260px]"
            >
              <option value="normal">{copy.preview.scenarioNormal}</option>
              <option value="synthetic">{copy.preview.scenarioSynthetic}</option>
              <option value="suppressed">{copy.preview.scenarioSuppressed}</option>
              <option value="empty">{copy.preview.scenarioEmpty}</option>
              <option value="unauthorized">{copy.preview.scenarioUnauthorized}</option>
              <option value="forbidden">{copy.preview.scenarioForbidden}</option>
              <option value="unavailable">{copy.preview.scenarioUnavailable}</option>
              <option value="loading">{copy.preview.scenarioLoading}</option>
            </select>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded border border-slate-600 bg-[#0B1026] px-2 py-1">
              <label htmlFor="preview-language" className="sr-only">
                {copy.preview.languageAria}
              </label>
              <Globe className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              <select
                id="preview-language"
                name="preview_language"
                aria-label={copy.preview.languageAria}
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
          key={scenario}
          client={client}
          previewConfig={{
            liveFormatBadgeLabel: copy.preview.liveFormatBadge,
            syntheticFormatBadgeLabel: copy.preview.syntheticFormatBadge,
            totalKpiSubLabel: copy.preview.totalKpiSub,
            exportOriginLabel:
              scenario === 'synthetic'
                ? 'PREVIEW_STATIC_SYNTHETIC_DEMO'
                : 'PREVIEW_STATIC_LIVE_FORMAT',
            exportFilenameTag:
              scenario === 'synthetic'
                ? 'preview-static-synthetic-demo'
                : 'preview-static-live-format',
            fixtureCoveragePeriod: '2026-07-01 to 2026-12-31 (NOT an applied date filter)',
            filterStaticNote: copy.preview.filterStaticNote,
          }}
          onSignInClick={() => alert(copy.states.unauthorizedSubtitle)}
          previewBanner={
            <div className="rounded-lg border border-amber-400/60 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1">
                  <strong className="font-bold">{copy.preview.bannerTitle}:</strong>{' '}
                  <span className="sm:hidden">{copy.preview.bannerShort}</span>
                  <span className="hidden sm:inline">{copy.preview.bannerFull}</span>
                </p>
                <button
                  type="button"
                  aria-expanded={bannerExpanded}
                  onClick={() => setBannerExpanded((prev) => !prev)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-400/70 bg-amber-100/80 px-2 py-0.5 text-[10px] font-semibold text-amber-950 sm:hidden dark:border-amber-500/40 dark:bg-amber-900/50 dark:text-amber-100"
                >
                  <span>{bannerExpanded ? copy.preview.bannerHideBtn : copy.preview.bannerDetailsBtn}</span>
                  {bannerExpanded ? (
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              </div>
              {bannerExpanded ? (
                <p className="mt-1.5 border-t border-amber-300/60 pt-1.5 leading-relaxed sm:hidden dark:border-amber-500/30">
                  {copy.preview.bannerFull}
                </p>
              ) : null}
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
        <PreviewHarness />
      </LanguageProvider>
    </ThemeProvider>
  </StrictMode>
);
