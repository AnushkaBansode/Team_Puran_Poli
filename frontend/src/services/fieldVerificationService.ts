/**
 * Authenticated API client for Extension 04 — Field Verification & Anti-Spoofing.
 *
 * Security notes:
 * - Reuses existing `apiClient` authentication helpers (zero parallel auth).
 * - Never appends JWT tokens to image query strings; streams bytes via `Authorization: Bearer`
 *   into a revocable object Blob URL that callers MUST revoke on replace/unmount.
 */

import {
  ApiError,
  apiRequest,
  clearRoleAuthToken,
  ensureRoleAuthToken,
  getApiBaseUrl,
} from './apiClient';
import type { ActorType } from '../types/grievance';
import type {
  AdditionalEvidenceResponse,
  ClientEvidenceValidationResult,
  EvidencePublicOut,
  EvidenceRequestTarget,
  EvidenceReviewDecision,
  EvidenceRole,
  FieldVerificationResult,
  ResolutionGateEvaluation,
  ReviewApprovalRecord,
} from '../types/fieldVerification';

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_EVIDENCE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_EVIDENCE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

export function generateIdempotencyKey(prefix = 'e04'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function validateEvidenceFileClient(file: File): ClientEvidenceValidationResult {
  if (!file || file.size === 0) {
    return { valid: false, errorCode: 'EMPTY_FILE' };
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    return { valid: false, errorCode: 'FILE_TOO_LARGE' };
  }
  const lowerType = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();
  const typeOk = (ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(lowerType);
  const extOk = ALLOWED_EVIDENCE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!typeOk && !extOk) {
    return { valid: false, errorCode: 'UNSUPPORTED_TYPE' };
  }
  return { valid: true };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface EvidenceBlobHandle {
  url: string;
  revoke: () => void;
}

export const fieldVerificationService = {
  async uploadEvidence(
    idOrRef: string,
    role: EvidenceRole,
    file: File,
    authRole: ActorType,
    idempotencyKey?: string
  ): Promise<EvidencePublicOut> {
    const form = new FormData();
    form.append('evidence_role', role);
    form.append('file', file);
    return apiRequest<EvidencePublicOut>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/evidence`,
      {
        method: 'POST',
        body: form,
        requiresAuth: true,
        authRole,
        idempotencyKey: idempotencyKey || generateIdempotencyKey('ev-up'),
      }
    );
  },

  async listEvidence(
    idOrRef: string,
    authRole: ActorType,
    activeOnly = false
  ): Promise<EvidencePublicOut[]> {
    const query = activeOnly ? '?active_only=true' : '';
    return apiRequest<EvidencePublicOut[]>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/evidence${query}`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },

  async fetchEvidenceBlobUrl(
    evidenceId: string,
    authRole: ActorType,
    signal?: AbortSignal
  ): Promise<EvidenceBlobHandle> {
    const url = `${getApiBaseUrl()}/api/evidence/${encodeURIComponent(evidenceId)}/content`;

    const doFetch = async (forceRefresh: boolean): Promise<Response> => {
      const token = await ensureRoleAuthToken(authRole, forceRefresh);
      return fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal,
      });
    };

    let response = await doFetch(false);
    if (response.status === 401) {
      clearRoleAuthToken(authRole);
      response = await doFetch(true);
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { detail?: string; message?: string };
        detail = body.detail ?? body.message ?? detail;
      } catch {
        // Keep status message
      }
      throw new ApiError(response.status, detail);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    let revoked = false;
    return {
      url: objectUrl,
      revoke: () => {
        if (!revoked) {
          revoked = true;
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(objectUrl);
          }
        }
      },
    };
  },

  async runVerification(
    idOrRef: string,
    officerRemarks: string,
    authRole: ActorType,
    idempotencyKey?: string
  ): Promise<FieldVerificationResult> {
    return apiRequest<FieldVerificationResult>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification/run`,
      {
        method: 'POST',
        body: JSON.stringify({ officer_remarks: officerRemarks }),
        requiresAuth: true,
        authRole,
        idempotencyKey: idempotencyKey || generateIdempotencyKey('fv-run'),
      }
    );
  },

  async getVerifications(
    idOrRef: string,
    authRole: ActorType,
    latestOnly = false
  ): Promise<FieldVerificationResult[]> {
    const query = latestOnly ? '?latest_only=true' : '';
    return apiRequest<FieldVerificationResult[]>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification${query}`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },

  async getReviewApprovals(
    idOrRef: string,
    authRole: ActorType
  ): Promise<ReviewApprovalRecord[]> {
    return apiRequest<ReviewApprovalRecord[]>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification/approvals`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },

  async requestAdditionalEvidence(
    idOrRef: string,
    reason: string,
    requestedItems: string[],
    authRole: ActorType
  ): Promise<AdditionalEvidenceResponse> {
    return apiRequest<AdditionalEvidenceResponse>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification/request-evidence`,
      {
        method: 'POST',
        body: JSON.stringify({ reason, requested_items: requestedItems }),
        requiresAuth: true,
        authRole,
      }
    );
  },

  async submitEvidenceReviewDecision(
    idOrRef: string,
    verificationId: string,
    decision: EvidenceReviewDecision,
    reason: string,
    authRole: ActorType,
    evidenceTarget?: EvidenceRequestTarget
  ): Promise<ReviewApprovalRecord> {
    const body: Record<string, string> = { decision, reason };
    if (evidenceTarget && decision === 'INFO_REQUESTED') {
      body.evidence_target = evidenceTarget;
    }
    return apiRequest<ReviewApprovalRecord>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification/${encodeURIComponent(verificationId)}/review-decision`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        requiresAuth: true,
        authRole,
      }
    );
  },

  async getResolutionGate(
    idOrRef: string,
    authRole: ActorType
  ): Promise<ResolutionGateEvaluation> {
    return apiRequest<ResolutionGateEvaluation>(
      `/api/grievances/${encodeURIComponent(idOrRef)}/field-verification/resolution-gate`,
      {
        method: 'GET',
        requiresAuth: true,
        authRole,
      }
    );
  },
};
