/**
 * Isolated Extension 6 frontend API service connecting the Recurring Hotspots
 * UI to the protected Phase 3 FastAPI endpoints.
 *
 * Strictly reuses apiClient.ts (configured base URL, JWT auth, error parsing,
 * and dev-preview blocking) without modifying apiClient.ts or grievanceService.ts.
 * Never swallows errors or returns synthetic fixtures on failure.
 */

import { apiRequest } from './apiClient';
import type { ActorType, CategoryMasterRecord, DepartmentRecord } from '../types/grievance';
import {
  RECURRENCE_API_PATHS,
  type HotspotAnalysisRequest,
  type HotspotDetailResponse,
  type HotspotListResponse,
  type HotspotRootCauseAnalysisOut,
  type RecurrenceStatus,
} from '../types/recurrence';

export interface ListRecurringHotspotsParams {
  department_id?: string | null;
  taluka?: string | null;
  category_id?: string | null;
  status?: RecurrenceStatus | null;
  include_non_recurring?: boolean;
  include_historical?: boolean;
  include_live?: boolean;
  lookback_days?: number | null;
  min_distinct_incidents?: number;
  limit?: number;
  offset?: number;
}

export interface GetRecurringHotspotDetailParams {
  lookback_days?: number | null;
  min_distinct_incidents?: number;
  include_historical?: boolean;
  include_live?: boolean;
}

function buildHotspotListQuery(params: ListRecurringHotspotsParams): string {
  const query = new URLSearchParams();
  if (params.department_id && params.department_id.trim()) {
    query.set('department_id', params.department_id.trim());
  }
  if (params.taluka && params.taluka.trim()) {
    query.set('taluka', params.taluka.trim());
  }
  if (params.category_id && params.category_id.trim()) {
    query.set('category_id', params.category_id.trim());
  }
  if (params.status) {
    query.set('status', params.status);
  }
  if (params.include_non_recurring !== undefined) {
    query.set('include_non_recurring', String(params.include_non_recurring));
  }
  if (params.include_historical !== undefined) {
    query.set('include_historical', String(params.include_historical));
  }
  if (params.include_live !== undefined) {
    query.set('include_live', String(params.include_live));
  }
  if (params.lookback_days !== undefined && params.lookback_days !== null) {
    query.set('lookback_days', String(params.lookback_days));
  }
  if (params.min_distinct_incidents !== undefined) {
    query.set('min_distinct_incidents', String(params.min_distinct_incidents));
  }
  if (params.limit !== undefined) {
    query.set('limit', String(params.limit));
  }
  if (params.offset !== undefined) {
    query.set('offset', String(params.offset));
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : '';
}

function buildDetailQuery(params: GetRecurringHotspotDetailParams): string {
  const query = new URLSearchParams();
  if (params.lookback_days !== undefined && params.lookback_days !== null) {
    query.set('lookback_days', String(params.lookback_days));
  }
  if (params.min_distinct_incidents !== undefined) {
    query.set('min_distinct_incidents', String(params.min_distinct_incidents));
  }
  if (params.include_historical !== undefined) {
    query.set('include_historical', String(params.include_historical));
  }
  if (params.include_live !== undefined) {
    query.set('include_live', String(params.include_live));
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : '';
}

export const recurrenceService = {
  async listRecurringHotspots(
    params: ListRecurringHotspotsParams = {},
    authRole: ActorType = 'SUPERVISOR',
    signal?: AbortSignal
  ): Promise<HotspotListResponse> {
    const qs = buildHotspotListQuery(params);
    return apiRequest<HotspotListResponse>(`${RECURRENCE_API_PATHS.list}${qs}`, {
      method: 'GET',
      requiresAuth: true,
      authRole,
      signal,
    });
  },

  async getRecurringHotspotDetail(
    hotspotId: string,
    params: GetRecurringHotspotDetailParams = {},
    authRole: ActorType = 'SUPERVISOR',
    signal?: AbortSignal
  ): Promise<HotspotDetailResponse> {
    const qs = buildDetailQuery(params);
    return apiRequest<HotspotDetailResponse>(`${RECURRENCE_API_PATHS.detail(hotspotId)}${qs}`, {
      method: 'GET',
      requiresAuth: true,
      authRole,
      signal,
    });
  },

  async analyzeRecurringHotspot(
    hotspotId: string,
    payload: HotspotAnalysisRequest = {},
    authRole: ActorType = 'SUPERVISOR',
    signal?: AbortSignal
  ): Promise<HotspotRootCauseAnalysisOut> {
    return apiRequest<HotspotRootCauseAnalysisOut>(RECURRENCE_API_PATHS.analyze(hotspotId), {
      method: 'POST',
      requiresAuth: true,
      authRole,
      body: JSON.stringify(payload),
      signal,
    });
  },

  async listReferenceDepartments(signal?: AbortSignal): Promise<DepartmentRecord[]> {
    return apiRequest<DepartmentRecord[]>('/api/departments', {
      method: 'GET',
      signal,
    });
  },

  async listReferenceCategories(signal?: AbortSignal): Promise<CategoryMasterRecord[]> {
    return apiRequest<CategoryMasterRecord[]>('/api/categories', {
      method: 'GET',
      signal,
    });
  },
};
