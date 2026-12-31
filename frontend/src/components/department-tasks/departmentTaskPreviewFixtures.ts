/**
 * Development-only SYNTHETIC fixtures for visually inspecting Extension 03 UI components
 * without starting the backend or modifying App.tsx.
 *
 * SECURITY: Never imported by production pages. Runtime guard ensures synthetic data
 * is unavailable when import.meta.env.PROD is true.
 */

import type {
  CitizenGrievanceTaskProgressOut,
  DepartmentOption,
  DepartmentTaskOut,
  HandoffEscalationDetailOut,
  StaffOwnerOption,
  TaskTransferRecordOut,
} from '../../types/departmentTask';

export function isExtension03PreviewAllowed(): boolean {
  return Boolean(import.meta.env.DEV && !import.meta.env.PROD);
}

export const PREVIEW_DEPARTMENTS: DepartmentOption[] = [
  { department_id: 'D002', department_name: 'Water Supply (Synthetic)' },
  { department_id: 'D004', department_name: 'Electricity (Synthetic)' },
  { department_id: 'D001', department_name: 'Roads & Works (Synthetic)' },
];

export const PREVIEW_OWNERS: StaffOwnerOption[] = [
  { staff_id: 'preview-water-1', full_name: 'R. Deshmukh (Demo)', department_id: 'D002' },
  { staff_id: 'preview-elec-1', full_name: 'S. Kulkarni (Demo)', department_id: 'D004' },
  { staff_id: 'preview-roads-1', full_name: 'A. Patil (Demo)', department_id: 'D001' },
];

export const PREVIEW_GRIEVANCE_ID = 'preview-grv-burst-001';
export const PREVIEW_GRIEVANCE_REF = 'DEMO-GRV-2026-001';

export const PREVIEW_GRIEVANCE_REFS: Record<string, string> = {
  [PREVIEW_GRIEVANCE_ID]: PREVIEW_GRIEVANCE_REF,
};

export function buildPreviewTasks(): DepartmentTaskOut[] {
  const base = '2026-12-28T09:00:00Z';
  return [
    {
      task_id: 'preview-task-water',
      grievance_id: PREVIEW_GRIEVANCE_ID,
      plan_key: 'burst-pipe:water',
      title: 'Repair burst water pipeline',
      description: 'Isolate main valve and repair cracked joint near Taroda Naka.',
      department_id: 'D002',
      owner_staff_id: 'preview-water-1',
      deadline_at: '2026-12-31T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: 'READY',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: [],
      unmet_prerequisite_ids: [],
      dependent_task_ids: ['preview-task-roads'],
      completed_at: null,
      created_by_actor_id: 'preview-admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
    {
      task_id: 'preview-task-elec',
      grievance_id: PREVIEW_GRIEVANCE_ID,
      plan_key: 'burst-pipe:elec',
      title: 'Inspect streetlight pole',
      description: 'Check wiring safety on adjacent pole after waterlogging.',
      department_id: 'D004',
      owner_staff_id: 'preview-elec-1',
      deadline_at: '2026-12-31T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: 'READY',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: [],
      unmet_prerequisite_ids: [],
      dependent_task_ids: [],
      completed_at: null,
      created_by_actor_id: 'preview-admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
    {
      task_id: 'preview-task-roads',
      grievance_id: PREVIEW_GRIEVANCE_ID,
      plan_key: 'burst-pipe:roads',
      title: 'Repair damaged road surface',
      description: 'Resurface asphalt only after the underground leak is repaired.',
      department_id: 'D001',
      owner_staff_id: 'preview-roads-1',
      deadline_at: '2027-01-02T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: 'BLOCKED',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: ['preview-task-water'],
      unmet_prerequisite_ids: ['preview-task-water'],
      dependent_task_ids: [],
      completed_at: null,
      created_by_actor_id: 'preview-admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
  ];
}

export function buildPreviewLoopTransfers(): TaskTransferRecordOut[] {
  return [
    {
      transfer_id: 'preview-tr-1',
      task_id: 'preview-task-water',
      grievance_id: PREVIEW_GRIEVANCE_ID,
      seq_num: 1,
      from_department_id: 'D002',
      to_department_id: 'D001',
      from_owner_staff_id: 'preview-water-1',
      to_owner_staff_id: 'preview-roads-1',
      reason: 'Road sub-base subsidence observed around leak site.',
      progress_epoch_at_transfer: 0,
      outcome: 'TRANSFERRED',
      actor_type: 'OFFICER',
      actor_id: 'preview-water-officer',
      created_at: '2026-12-28T10:15:00Z',
    },
    {
      transfer_id: 'preview-tr-2',
      task_id: 'preview-task-water',
      grievance_id: PREVIEW_GRIEVANCE_ID,
      seq_num: 2,
      from_department_id: 'D001',
      to_department_id: 'D002',
      from_owner_staff_id: 'preview-roads-1',
      to_owner_staff_id: 'preview-water-1',
      reason: 'No road work possible until Water Supply confirms valve repair.',
      progress_epoch_at_transfer: 0,
      outcome: 'BLOCKED_LOOP_DETECTED',
      actor_type: 'OFFICER',
      actor_id: 'preview-roads-officer',
      created_at: '2026-12-28T11:40:00Z',
    },
  ];
}

export function buildPreviewEscalations(): HandoffEscalationDetailOut[] {
  return [
    {
      escalation: {
        escalation_id: 'preview-esc-1',
        task_id: 'preview-task-water',
        grievance_id: PREVIEW_GRIEVANCE_ID,
        cycle_path: ['D002', 'D001', 'D002'],
        progress_epoch_at_loop: 0,
        status: 'OPEN',
        assigned_senior_actor_id: 'collector_nanded (District Collector — Synthetic)',
        assignment_pending: false,
        resolution_decision: null,
        resolution_department_id: null,
        resolution_owner_staff_id: null,
        resolution_reason: null,
        resolved_by_actor_id: null,
        resolved_at: null,
        created_at: '2026-12-28T11:40:00Z',
      },
      task_title: 'Repair burst water pipeline',
      current_department_id: 'D001',
      handoff_frozen: true,
      transfer_history: buildPreviewLoopTransfers(),
    },
  ];
}

export function buildPreviewCitizenProgress(
  tasks: DepartmentTaskOut[]
): CitizenGrievanceTaskProgressOut {
  const deptLookup = Object.fromEntries(
    PREVIEW_DEPARTMENTS.map((d) => [d.department_id, d.department_name])
  );
  return {
    public_reference: PREVIEW_GRIEVANCE_REF,
    has_linked_tasks: tasks.length > 0,
    total_task_count: tasks.length,
    completed_task_count: tasks.filter((t) => t.stored_status === 'COMPLETED').length,
    items: tasks.map((t) => ({
      department_name: deptLookup[t.department_id] ?? t.department_id,
      title: t.title,
      public_status: t.effective_status,
      is_required: t.is_required,
      updated_at: t.updated_at,
    })),
  };
}
