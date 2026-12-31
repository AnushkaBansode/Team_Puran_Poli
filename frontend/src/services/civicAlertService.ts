/**
 * Isolated live API service for Zero-Complaint Civic Alerts (Phase 5).
 *
 * Connects the Citizen Dashboard UI strictly to the implemented Phase 3
 * FastAPI endpoints under /api/civic-alerts:
 *   - GET    /api/civic-alerts
 *   - GET    /api/civic-alerts/{alert_id}
 *   - POST   /api/civic-alerts/{alert_id}/affected
 *   - GET    /api/civic-alerts/{alert_id}/progress
 *   - GET    /api/civic-alerts/subscriptions
 *   - POST   /api/civic-alerts/subscriptions
 *   - DELETE /api/civic-alerts/subscriptions/{subscription_id}
 *
 * Reuses apiClient.ts (configured base URL, JWT auth, error parsing) without
 * modifying apiClient.ts. Never returns synthetic fallback data on failure,
 * never trusts client-supplied citizen IDs, and never uses localStorage as the
 * source of truth for impact registration or locality subscriptions.
 */

import {
  ApiError,
  apiRequest,
  ensureRoleAuthToken,
  getApiBaseUrl,
  getEffectiveStaffRole,
} from './apiClient';
import {
  CIVIC_ALERT_API_PATHS,
  type AffectedCitizenRegistrationResult,
  type AlertLifecycleStatus,
  type ApproveCivicAlertPayload,
  type CivicAlertDataError,
  type CivicAlertDataProvider,
  type CivicAlertStaffOut,
  type DraftAlertResponse,
  type DraftCivicAlertPayload,
  type EligibleIncidentListResponse,
  type LocalitySubscription,
  type PublicAlertListResponse,
  type PublicCivicAlert,
  type PublicIncidentProgress,
  type StaffAlertListResponse,
  type UpdateCivicAlertProgressPayload,
  type WithdrawCivicAlertPayload,
} from '../types/civicAlert';

interface SubscriptionListEnvelope {
  items: LocalitySubscription[];
  total: number;
}

function toSafeCivicAlertError(err: unknown): CivicAlertDataError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    throw err;
  }
  if (err instanceof ApiError) {
    const status = err.status;
    if (status === 401) {
      return {
        status,
        isAuthError: true,
        message: 'Your citizen session has expired. Please sign in again.',
      };
    }
    if (status === 403) {
      return {
        status,
        isAuthError: true,
        message: 'You are not authorized to access this civic alert.',
      };
    }
    if (status === 404 || status === 409) {
      return {
        status,
        isExpiredOrWithdrawn: true,
        message: 'This civic alert is no longer active or available.',
      };
    }
    if (status === 422) {
      return {
        status,
        message: 'Please check the entered locality details and try again.',
      };
    }
    if (status === 429) {
      return {
        status,
        message: 'Too many requests right now. Please wait a moment and try again.',
      };
    }
    if (status >= 500) {
      return {
        status,
        message: 'Civic alert service is temporarily unavailable. Please try again later.',
      };
    }
    return { status, message: 'Unable to complete the civic alert request.' };
  }
  return {
    message: 'Unable to reach civic alert service right now. Please try again later.',
  };
}

export const civicAlertService: CivicAlertDataProvider = {
  async listAlerts(params = {}): Promise<PublicAlertListResponse> {
    const query = new URLSearchParams();
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const qs = query.toString();
    try {
      return await apiRequest<PublicAlertListResponse>(
        `${CIVIC_ALERT_API_PATHS.list}${qs ? `?${qs}` : ''}`,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: 'CITIZEN',
          signal: params.signal,
        }
      );
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async getAlertDetail(alertId: string, signal?: AbortSignal): Promise<PublicCivicAlert> {
    try {
      return await apiRequest<PublicCivicAlert>(CIVIC_ALERT_API_PATHS.detail(alertId), {
        method: 'GET',
        requiresAuth: true,
        authRole: 'CITIZEN',
        signal,
      });
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async registerAffected(
    alertId: string,
    signal?: AbortSignal
  ): Promise<AffectedCitizenRegistrationResult> {
    try {
      return await apiRequest<AffectedCitizenRegistrationResult>(
        CIVIC_ALERT_API_PATHS.affected(alertId),
        {
          method: 'POST',
          requiresAuth: true,
          authRole: 'CITIZEN',
          signal,
        }
      );
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async getProgress(alertId: string, signal?: AbortSignal): Promise<PublicIncidentProgress> {
    try {
      return await apiRequest<PublicIncidentProgress>(CIVIC_ALERT_API_PATHS.progress(alertId), {
        method: 'GET',
        requiresAuth: true,
        authRole: 'CITIZEN',
        signal,
      });
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async listSubscriptions(signal?: AbortSignal): Promise<LocalitySubscription[]> {
    try {
      const resp = await apiRequest<SubscriptionListEnvelope>(
        CIVIC_ALERT_API_PATHS.subscriptions,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: 'CITIZEN',
          signal,
        }
      );
      return Array.isArray(resp?.items) ? resp.items : [];
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async subscribeLocality(payload: {
    taluka: string;
    locality: string;
  }): Promise<LocalitySubscription> {
    try {
      return await apiRequest<LocalitySubscription>(CIVIC_ALERT_API_PATHS.subscriptions, {
        method: 'POST',
        requiresAuth: true,
        authRole: 'CITIZEN',
        body: JSON.stringify({
          taluka: payload.taluka.trim(),
          locality: payload.locality.trim(),
        }),
      });
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },

  async unsubscribeLocality(subscriptionId: string): Promise<void> {
    try {
      const token = await ensureRoleAuthToken('CITIZEN', false);
      const url = `${getApiBaseUrl()}${CIVIC_ALERT_API_PATHS.subscription(subscriptionId)}`;
      const response = await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 204 || response.ok) {
        return;
      }
      throw new ApiError(response.status, 'Unable to remove locality subscription.');
    } catch (err) {
      throw toSafeCivicAlertError(err);
    }
  },
};

function toSafeStaffCivicAlertError(err: unknown): CivicAlertDataError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    throw err;
  }
  if (err instanceof ApiError) {
    const status = err.status;
    const detail = err.detail && err.detail.trim() ? err.detail.trim() : null;
    if (status === 401 || status === 403) {
      return {
        status,
        isAuthError: true,
        message:
          detail || 'Authorized Officer or Supervisor credentials are required for this action.',
      };
    }
    if (status === 404 || status === 409) {
      return {
        status,
        isExpiredOrWithdrawn: true,
        message: detail || 'This civic alert cannot transition in its current lifecycle state.',
      };
    }
    if (status === 422) {
      return {
        status,
        message: detail || 'The submitted civic alert data failed policy or validation checks.',
      };
    }
    return {
      status,
      message: detail || 'Unable to complete the staff civic alert request.',
    };
  }
  return {
    message: 'Unable to reach civic alert service right now. Please try again later.',
  };
}

function getStaffAuthRole(): 'OFFICER' | 'SUPERVISOR' {
  const effective = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
  return effective === 'OFFICER' ? 'OFFICER' : 'SUPERVISOR';
}

export const civicAlertStaffService = {
  async listEligibleIncidents(
    params: { maxIncidents?: number; includeIneligible?: boolean; signal?: AbortSignal } = {}
  ): Promise<EligibleIncidentListResponse> {
    const query = new URLSearchParams();
    if (params.maxIncidents !== undefined) query.set('max_incidents', String(params.maxIncidents));
    if (params.includeIneligible !== undefined) {
      query.set('include_ineligible', String(params.includeIneligible));
    }
    const qs = query.toString();
    try {
      return await apiRequest<EligibleIncidentListResponse>(
        `${CIVIC_ALERT_API_PATHS.staffEligibleIncidents}${qs ? `?${qs}` : ''}`,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: getStaffAuthRole(),
          signal: params.signal,
        }
      );
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async createDraft(
    payload: DraftCivicAlertPayload,
    signal?: AbortSignal
  ): Promise<DraftAlertResponse> {
    try {
      return await apiRequest<DraftAlertResponse>(CIVIC_ALERT_API_PATHS.staffDrafts, {
        method: 'POST',
        requiresAuth: true,
        authRole: getStaffAuthRole(),
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async listStaffAlerts(
    params: {
      status?: AlertLifecycleStatus;
      limit?: number;
      offset?: number;
      signal?: AbortSignal;
    } = {}
  ): Promise<StaffAlertListResponse> {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    const qs = query.toString();
    try {
      return await apiRequest<StaffAlertListResponse>(
        `${CIVIC_ALERT_API_PATHS.staffAlerts}${qs ? `?${qs}` : ''}`,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: getStaffAuthRole(),
          signal: params.signal,
        }
      );
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async submitForApproval(alertId: string): Promise<CivicAlertStaffOut> {
    try {
      return await apiRequest<CivicAlertStaffOut>(CIVIC_ALERT_API_PATHS.staffSubmit(alertId), {
        method: 'POST',
        requiresAuth: true,
        authRole: getStaffAuthRole(),
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async approveAndPublish(
    alertId: string,
    payload: ApproveCivicAlertPayload = {}
  ): Promise<CivicAlertStaffOut> {
    try {
      return await apiRequest<CivicAlertStaffOut>(CIVIC_ALERT_API_PATHS.staffApprove(alertId), {
        method: 'POST',
        requiresAuth: true,
        authRole: 'SUPERVISOR',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async updatePublicProgress(
    alertId: string,
    payload: UpdateCivicAlertProgressPayload
  ): Promise<CivicAlertStaffOut> {
    try {
      return await apiRequest<CivicAlertStaffOut>(CIVIC_ALERT_API_PATHS.staffProgress(alertId), {
        method: 'PATCH',
        requiresAuth: true,
        authRole: getStaffAuthRole(),
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async withdrawAlert(
    alertId: string,
    payload: WithdrawCivicAlertPayload
  ): Promise<CivicAlertStaffOut> {
    try {
      return await apiRequest<CivicAlertStaffOut>(CIVIC_ALERT_API_PATHS.staffWithdraw(alertId), {
        method: 'POST',
        requiresAuth: true,
        authRole: 'SUPERVISOR',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },

  async getPublicProgress(alertId: string, signal?: AbortSignal): Promise<PublicIncidentProgress> {
    try {
      return await apiRequest<PublicIncidentProgress>(CIVIC_ALERT_API_PATHS.progress(alertId), {
        method: 'GET',
        requiresAuth: true,
        authRole: getStaffAuthRole(),
        signal,
      });
    } catch (err) {
      throw toSafeStaffCivicAlertError(err);
    }
  },
};
