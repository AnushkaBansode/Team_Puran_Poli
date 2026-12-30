/**
 * Read-only API client for the independent Analytics endpoints:
 * - GET /api/analytics/summary
 * - GET /api/analytics/export-bundle
 *
 * Integrity invariants:
 * - Reuses `apiClient` conventions (`apiRequest`, `ApiError`, auth token handling).
 * - NEVER falls back to fabricated/preview data on errors or offline backend.
 * - NEVER sends `min_group_size` or `enforced_department_id` (server-controlled).
 */

import { ApiError, apiRequest } from './apiClient';
import type {
  AnalyticsErrorState,
  AnalyticsExportBundle,
  AnalyticsFilterValues,
  AnalyticsSummary,
} from '../types/analytics';
import type { ActorType } from '../types/grievance';

export function buildAnalyticsQueryString(filters: AnalyticsFilterValues): string {
  const params = new URLSearchParams();
  params.set('dataset', filters.dataset);
  if (filters.date_from) params.set('date_from', filters.date_from);
  if (filters.date_to) params.set('date_to', filters.date_to);
  if (filters.department_id) params.set('department_id', filters.department_id);
  if (filters.category_id) params.set('category_id', filters.category_id);
  if (filters.taluka) params.set('taluka', filters.taluka);
  if (filters.locality) params.set('locality', filters.locality);
  if (filters.status) params.set('status', filters.status);
  return params.toString();
}

export function classifyAnalyticsError(error: unknown): AnalyticsErrorState {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return { kind: 'unauthorized', status: 401, message: error.detail };
    }
    if (error.status === 403) {
      return { kind: 'forbidden', status: 403, message: error.detail };
    }
    if (error.status === 422 || error.status === 400) {
      return { kind: 'validation', status: error.status, message: error.detail };
    }
    if (error.status === 404 || error.status === 503) {
      return { kind: 'unavailable', status: error.status, message: error.detail };
    }
    if (error.status >= 500) {
      return { kind: 'server', status: error.status, message: error.detail };
    }
    return { kind: 'unknown', status: error.status, message: error.detail };
  }

  if (error instanceof TypeError) {
    return {
      kind: 'unavailable',
      status: null,
      message: error.message || 'Network request failed.',
    };
  }

  return {
    kind: 'unknown',
    status: null,
    message: error instanceof Error ? error.message : 'Unexpected analytics error.',
  };
}

export interface AnalyticsServiceClient {
  fetchSummary: (
    filters: AnalyticsFilterValues,
    options?: { authRole?: ActorType; signal?: AbortSignal }
  ) => Promise<AnalyticsSummary>;
  fetchExportBundle: (
    filters: AnalyticsFilterValues,
    options?: { authRole?: ActorType; signal?: AbortSignal }
  ) => Promise<AnalyticsExportBundle>;
}

export const analyticsService: AnalyticsServiceClient = {
  async fetchSummary(filters, options = {}) {
    const query = buildAnalyticsQueryString(filters);
    return apiRequest<AnalyticsSummary>(`/api/analytics/summary?${query}`, {
      method: 'GET',
      requiresAuth: true,
      authRole: options.authRole ?? 'SUPERVISOR',
      signal: options.signal,
    });
  },

  async fetchExportBundle(filters, options = {}) {
    const query = buildAnalyticsQueryString(filters);
    return apiRequest<AnalyticsExportBundle>(`/api/analytics/export-bundle?${query}`, {
      method: 'GET',
      requiresAuth: true,
      authRole: options.authRole ?? 'SUPERVISOR',
      signal: options.signal,
    });
  },
};
