import type { ActorType } from '../types/grievance';
import type {
  CancelPromisePayload,
  CivicPromise,
  ConfirmPromisesPayload,
  ExtractPromisesPayload,
  ExtractPromisesResponse,
  FulfillPromisePayload,
  GrievancePromisesListResponse,
  PromiseMonitoringResponse,
  PromiseSweepSummary,
  RevisePromiseDeadlinePayload,
} from '../types/promise';
import { apiRequest } from './apiClient';

export const promiseService = {
  extractPromises(
    idOrRef: string,
    payload: ExtractPromisesPayload,
    authRole: ActorType = 'OFFICER'
  ): Promise<ExtractPromisesResponse> {
    return apiRequest<ExtractPromisesResponse>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/promises/extract`,
      {
        method: 'POST',
        requiresAuth: true,
        authRole,
        body: JSON.stringify(payload),
      }
    );
  },

  confirmPromises(
    idOrRef: string,
    payload: ConfirmPromisesPayload,
    idempotencyKey?: string,
    authRole: ActorType = 'OFFICER'
  ): Promise<GrievancePromisesListResponse> {
    return apiRequest<GrievancePromisesListResponse>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/promises/confirm`,
      {
        method: 'POST',
        requiresAuth: true,
        authRole,
        idempotencyKey,
        body: JSON.stringify(payload),
      }
    );
  },

  listGrievancePromises(
    idOrRef: string,
    authRole: ActorType = 'CITIZEN'
  ): Promise<GrievancePromisesListResponse> {
    return apiRequest<GrievancePromisesListResponse>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/promises`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },

  reviseDeadline(
    promiseId: string,
    payload: RevisePromiseDeadlinePayload,
    authRole: ActorType = 'OFFICER'
  ): Promise<CivicPromise> {
    return apiRequest<CivicPromise>(
      `/api/promises/${encodeURIComponent(promiseId)}/revise-deadline`,
      {
        method: 'PATCH',
        requiresAuth: true,
        authRole,
        body: JSON.stringify(payload),
      }
    );
  },

  fulfillPromise(
    promiseId: string,
    payload: FulfillPromisePayload,
    authRole: ActorType = 'OFFICER'
  ): Promise<CivicPromise> {
    return apiRequest<CivicPromise>(
      `/api/promises/${encodeURIComponent(promiseId)}/fulfill`,
      {
        method: 'PATCH',
        requiresAuth: true,
        authRole,
        body: JSON.stringify(payload),
      }
    );
  },

  cancelPromise(
    promiseId: string,
    payload: CancelPromisePayload,
    authRole: ActorType = 'SUPERVISOR'
  ): Promise<CivicPromise> {
    return apiRequest<CivicPromise>(
      `/api/promises/${encodeURIComponent(promiseId)}/cancel`,
      {
        method: 'PATCH',
        requiresAuth: true,
        authRole,
        body: JSON.stringify(payload),
      }
    );
  },

  getDepartmentMonitoring(
    params: { department_id?: string; limit?: number; offset?: number } = {},
    authRole: ActorType = 'SUPERVISOR'
  ): Promise<PromiseMonitoringResponse> {
    const query = new URLSearchParams();
    if (params.department_id) query.set('department_id', params.department_id);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const qs = query.toString();
    return apiRequest<PromiseMonitoringResponse>(
      `/api/promises/monitoring/department${qs ? `?${qs}` : ''}`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },

  getDistrictMonitoring(
    params: { department_id?: string; limit?: number; offset?: number } = {}
  ): Promise<PromiseMonitoringResponse> {
    const query = new URLSearchParams();
    if (params.department_id) query.set('department_id', params.department_id);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const qs = query.toString();
    return apiRequest<PromiseMonitoringResponse>(
      `/api/promises/monitoring/district${qs ? `?${qs}` : ''}`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole: 'SUPERVISOR',
      }
    );
  },

  triggerSweep(): Promise<PromiseSweepSummary> {
    return apiRequest<PromiseSweepSummary>('/api/promises/monitoring/sweep', {
      method: 'POST',
      requiresAuth: true,
      authRole: 'SUPERVISOR',
    });
  },
};
