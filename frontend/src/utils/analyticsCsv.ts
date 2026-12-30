/**
 * RFC-4180 aggregate CSV serializer with spreadsheet formula-injection neutralization.
 *
 * Security invariants:
 * - Only serializes pre-aggregated tables from `/api/analytics/export-bundle` (or explicit dev preview bundles).
 * - Neutralizes leading =, +, -, @, tab, and CR characters to prevent CSV formula injection.
 * - Preserves null/suppressed values as empty strings or explicit `suppressed` markers — never 0.
 * - Includes metadata comment lines documenting data origin, timezone, date-filter semantics,
 *   coverage window (when preview static), and privacy notices.
 */

import type {
  AnalyticsExportBundle,
  AnalyticsExportCell,
  AnalyticsExportSection,
  AnalyticsExportTable,
  AnalyticsPreviewModeConfig,
} from '../types/analytics';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export interface CsvExportOptions {
  includeMetadataComments?: boolean;
  previewConfig?: AnalyticsPreviewModeConfig;
  selectedControls?: Record<string, string | null>;
}

export function neutralizeFormulaCell(raw: string): string {
  return FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
}

export function escapeCsvCell(value: AnalyticsExportCell | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  const safe = typeof value === 'number' ? str : neutralizeFormulaCell(str);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeExportTableToCsv(
  table: AnalyticsExportTable,
  options: CsvExportOptions = {}
): string {
  const { includeMetadataComments = true, previewConfig } = options;
  const lines: string[] = [];

  if (includeMetadataComments) {
    lines.push(`# ${neutralizeFormulaCell(table.title)}`);
    lines.push(`# data_source: ${previewConfig ? previewConfig.exportOriginLabel : table.data_source}`);
    if (previewConfig) {
      lines.push(`# preview_mode: true`);
      lines.push(`# is_synthetic_data: true`);
      lines.push(`# fixture_coverage_period: ${neutralizeFormulaCell(previewConfig.fixtureCoveragePeriod)}`);
      lines.push(`# filter_note: ${neutralizeFormulaCell(previewConfig.filterStaticNote)}`);
    }
    lines.push(`# timezone: ${table.timezone}`);
    lines.push(`# generated_at: ${table.generated_at}`);
    for (const note of table.metadata_notes) {
      const cleaned = note.replace(/[\r\n]+/g, ' ').trim();
      lines.push(`# note: ${neutralizeFormulaCell(cleaned)}`);
    }
  }

  lines.push(table.columns.map((col) => escapeCsvCell(col)).join(','));
  for (const row of table.rows) {
    lines.push(table.columns.map((col) => escapeCsvCell(row[col])).join(','));
  }

  return `${lines.join('\r\n')}\r\n`;
}

export function serializeExportBundleToCsv(
  bundle: AnalyticsExportBundle,
  options: CsvExportOptions = {}
): string {
  const { previewConfig, selectedControls } = options;
  const orderedSections: AnalyticsExportSection[] = [
    'summary',
    'statuses',
    'departments',
    'talukas',
    'localities',
    'categories',
    'monthly_trends',
    'sla_performance',
  ];

  const slaNote = bundle.is_synthetic_data
    ? 'Historical archive: confirmed_overdue_resolved_count = Resolved Past SLA (completed cases); live open overdue and predicted at-risk are unavailable (blank).'
    : 'Live-format SLA metrics: confirmed_overdue_open_count = Confirmed Overdue (open past deadline); confirmed_overdue_resolved_count = Resolved Past SLA; predicted_at_risk_open_non_overdue_count = advisory ML risk.';

  const blocks: string[] = [
    previewConfig
      ? `# MASTERmind AI — Static Preview Aggregate Export (NOT LIVE DATA)`
      : `# MASTERmind AI — Aggregate Grievance Analytics Export`,
    `# data_source: ${previewConfig ? previewConfig.exportOriginLabel : bundle.data_source}`,
    `# is_synthetic_data: ${previewConfig || bundle.is_synthetic_data ? 'true' : 'false'}`,
    ...(previewConfig
      ? [
          `# preview_mode: true`,
          `# fixture_coverage_period: ${neutralizeFormulaCell(previewConfig.fixtureCoveragePeriod)}`,
          `# filter_note: ${neutralizeFormulaCell(previewConfig.filterStaticNote)}`,
        ]
      : []),
    `# timezone: ${bundle.timezone}`,
    `# date_filter_semantics: ${neutralizeFormulaCell(bundle.date_filter_semantics)}`,
    `# sla_terminology: ${neutralizeFormulaCell(slaNote)}`,
    `# applied_filters: ${neutralizeFormulaCell(JSON.stringify(bundle.applied_filters))}`,
    ...(selectedControls
      ? [`# preview_selected_controls_not_applied: ${neutralizeFormulaCell(JSON.stringify(selectedControls))}`]
      : []),
    `# min_group_size: ${bundle.privacy.min_group_size}`,
  ];

  for (const notice of bundle.privacy.notices) {
    blocks.push(`# privacy_notice: ${neutralizeFormulaCell(notice.replace(/[\r\n]+/g, ' ').trim())}`);
  }

  for (const section of orderedSections) {
    const table = bundle.tables[section];
    if (!table) continue;
    blocks.push('');
    blocks.push(`# === ${neutralizeFormulaCell(table.title)} (${section}) ===`);
    blocks.push(serializeExportTableToCsv(table, { includeMetadataComments: false }).trimEnd());
  }

  return `${blocks.join('\r\n')}\r\n`;
}

export function buildExportFilename(
  bundle: AnalyticsExportBundle,
  section: AnalyticsExportSection | 'all',
  previewConfig?: AnalyticsPreviewModeConfig
): string {
  const sourceTag = previewConfig
    ? previewConfig.exportFilenameTag
    : bundle.is_synthetic_data
      ? 'synthetic-demo'
      : 'live';
  const from = bundle.applied_filters.date_from || 'all-start';
  const to = bundle.applied_filters.date_to || 'all-end';
  return `mastermind-analytics-${sourceTag}-${section}-${from}-to-${to}.csv`;
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  // Prepend UTF-8 BOM for clean Devanagari (Hindi/Marathi) rendering in Excel
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
