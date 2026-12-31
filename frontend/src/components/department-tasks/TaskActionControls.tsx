import { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { ConfirmationModal } from '../ui/ConfirmationModal';
import type {
  CompleteTaskRequest,
  DepartmentOption,
  DepartmentTaskOut,
  ProgressMilestoneType,
  RecordProgressRequest,
  StaffOwnerOption,
  TaskActorCapabilities,
  TransferTaskRequest,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

const MILESTONE_OPTIONS: ProgressMilestoneType[] = [
  'SITE_INSPECTION_RECORDED',
  'WORK_ORDER_ISSUED',
  'MATERIAL_DEPLOYED',
  'REPAIR_PROGRESS_LOGGED',
  'FIELD_VERIFICATION_RECORDED',
  'TESTING_COMPLETED',
];

const INPUT_CLS =
  'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F2747] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export interface TaskActionControlsProps {
  task: DepartmentTaskOut;
  capabilities: TaskActorCapabilities;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  busyAction?: boolean;
  historyOpen?: boolean;
  onStart?: (taskId: string) => Promise<void>;
  onRecordProgress?: (taskId: string, payload: RecordProgressRequest) => Promise<void>;
  onComplete?: (taskId: string, payload: CompleteTaskRequest) => Promise<void>;
  onTransfer?: (taskId: string, payload: TransferTaskRequest) => Promise<void>;
  onToggleHistory?: (taskId: string) => void;
}

export function TaskActionControls({
  task,
  capabilities,
  departments,
  staffOwners,
  busyAction = false,
  historyOpen = false,
  onStart,
  onRecordProgress,
  onComplete,
  onTransfer,
  onToggleHistory,
}: TaskActionControlsProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const [activeDialog, setActiveDialog] = useState<'start' | 'progress' | 'complete' | 'transfer' | null>(null);
  const [localBusy, setLocalBusy] = useState(false);

  const [milestone, setMilestone] = useState<ProgressMilestoneType>('SITE_INSPECTION_RECORDED');
  const [evidenceSummary, setEvidenceSummary] = useState('');
  const [verified, setVerified] = useState(false);
  const [completionNote, setCompletionNote] = useState('');
  const [targetDeptId, setTargetDeptId] = useState('');
  const [targetOwnerId, setTargetOwnerId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const isBusy = busyAction || localBusy;
  const inDeptScope =
    capabilities.isDistrictAdmin ||
    (capabilities.departmentId !== null && capabilities.departmentId === task.department_id);
  const isTerminal = task.stored_status === 'COMPLETED' || task.stored_status === 'CANCELLED';
  const isDisputed = task.handoff_frozen || task.effective_status === 'ON_HOLD_DISPUTE';
  const isBlocked = task.effective_status === 'BLOCKED';

  const canStartNow =
    Boolean(onStart) &&
    capabilities.canStartTask &&
    inDeptScope &&
    task.effective_status === 'READY' &&
    Boolean(task.owner_staff_id) &&
    !isDisputed;

  const canRecordNow =
    Boolean(onRecordProgress) &&
    capabilities.canRecordProgress &&
    inDeptScope &&
    task.stored_status === 'IN_PROGRESS' &&
    !isDisputed;

  const canCompleteNow =
    Boolean(onComplete) &&
    capabilities.canCompleteTask &&
    inDeptScope &&
    (task.effective_status === 'READY' || task.stored_status === 'IN_PROGRESS') &&
    !isBlocked &&
    !isDisputed &&
    Boolean(task.owner_staff_id);

  const canTransferNow =
    Boolean(onTransfer) &&
    capabilities.canTransferTask &&
    inDeptScope &&
    !isTerminal &&
    !isDisputed;

  const closeDialog = () => {
    if (localBusy) return;
    setActiveDialog(null);
    setFormError(null);
  };

  const runAction = async (fn: () => Promise<void>) => {
    if (isBusy) return;
    setLocalBusy(true);
    setFormError(null);
    try {
      await fn();
      setActiveDialog(null);
      setEvidenceSummary('');
      setCompletionNote('');
      setTargetDeptId('');
      setTargetOwnerId('');
      setTransferReason('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : copy.errorTitle);
    } finally {
      setLocalBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (activeDialog === 'start' && onStart) {
      await runAction(() => onStart(task.task_id));
      return;
    }
    if (activeDialog === 'progress' && onRecordProgress) {
      if (evidenceSummary.trim().length < 10) {
        setFormError(copy.progressEvidenceError);
        return;
      }
      await runAction(() =>
        onRecordProgress(task.task_id, {
          milestone_type: milestone,
          evidence_summary: evidenceSummary.trim(),
          independently_verified: capabilities.actorType === 'SUPERVISOR' ? verified : false,
        })
      );
      return;
    }
    if (activeDialog === 'complete' && onComplete) {
      await runAction(() =>
        onComplete(task.task_id, {
          completion_note: completionNote.trim() || undefined,
        })
      );
      return;
    }
    if (activeDialog === 'transfer' && onTransfer) {
      if (!targetDeptId || targetDeptId === task.department_id) {
        setFormError(copy.transferDeptError);
        return;
      }
      if (transferReason.trim().length < 5) {
        setFormError(copy.transferReasonError);
        return;
      }
      await runAction(() =>
        onTransfer(task.task_id, {
          to_department_id: targetDeptId,
          to_owner_staff_id: targetOwnerId || null,
          reason: transferReason.trim(),
        })
      );
    }
  };

  const eligibleTransferOwners = staffOwners.filter((s) => s.department_id === targetDeptId);

  return (
    <>
      {canStartNow && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setFormError(null);
            setActiveDialog('start');
          }}
          className="rounded border border-[#0F2747] bg-[#0F2747] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#16355E] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0F2747] disabled:opacity-50 dark:border-sky-600 dark:bg-sky-700 dark:hover:bg-sky-600"
        >
          {isBusy ? copy.submitting : copy.startTaskBtn}
        </button>
      )}

      {canRecordNow && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setFormError(null);
            setActiveDialog('progress');
          }}
          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F2747] hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0F2747] disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          {copy.recordProgressBtn}
        </button>
      )}

      {canCompleteNow && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setFormError(null);
            setActiveDialog('complete');
          }}
          className="rounded border border-emerald-700 bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:opacity-50"
        >
          {copy.completeTaskBtn}
        </button>
      )}

      {canTransferNow && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setFormError(null);
            setActiveDialog('transfer');
          }}
          className="rounded border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-600 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50"
        >
          {copy.transferTaskBtn}
        </button>
      )}

      {onToggleHistory && inDeptScope && (
        <button
          type="button"
          onClick={() => onToggleHistory(task.task_id)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {historyOpen ? copy.hideHistoryBtn : copy.viewHistoryBtn}
        </button>
      )}

      <ConfirmationModal
        isOpen={activeDialog === 'start'}
        title={copy.startConfirmTitle}
        description={`${task.title} — ${copy.startConfirmDesc}`}
        confirmLabel={copy.startTaskBtn}
        cancelLabel={copy.cancelBtn}
        busy={localBusy}
        onConfirm={handleConfirm}
        onClose={closeDialog}
      >
        {formError && (
          <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
            {formError}
          </p>
        )}
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={activeDialog === 'progress'}
        title={copy.progressModalTitle}
        description={task.title}
        confirmLabel={copy.confirmBtn}
        cancelLabel={copy.cancelBtn}
        busy={localBusy}
        onConfirm={handleConfirm}
        onClose={closeDialog}
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.progressMilestoneLabel}
            </span>
            <select
              value={milestone}
              onChange={(e) => setMilestone(e.target.value as ProgressMilestoneType)}
              className={INPUT_CLS}
            >
              {MILESTONE_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {copy.milestoneLabels[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.progressEvidenceLabel}
            </span>
            <textarea
              rows={3}
              value={evidenceSummary}
              onChange={(e) => setEvidenceSummary(e.target.value)}
              placeholder={copy.progressEvidencePlaceholder}
              className={INPUT_CLS}
            />
          </label>
          {capabilities.actorType === 'SUPERVISOR' && (
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              <span>{copy.progressVerifiedLabel}</span>
            </label>
          )}
          {formError && (
            <p role="alert" className="font-medium text-red-700 dark:text-red-300">
              {formError}
            </p>
          )}
        </div>
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={activeDialog === 'complete'}
        title={copy.completeModalTitle}
        description={`${task.title} — ${copy.closureGrievanceOpenNote}`}
        confirmLabel={copy.completeTaskBtn}
        cancelLabel={copy.cancelBtn}
        busy={localBusy}
        onConfirm={handleConfirm}
        onClose={closeDialog}
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.completeNoteLabel}
            </span>
            <textarea
              rows={3}
              value={completionNote}
              onChange={(e) => setCompletionNote(e.target.value)}
              placeholder={copy.completeNotePlaceholder}
              className={INPUT_CLS}
            />
          </label>
          {formError && (
            <p role="alert" className="font-medium text-red-700 dark:text-red-300">
              {formError}
            </p>
          )}
        </div>
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={activeDialog === 'transfer'}
        title={copy.transferModalTitle}
        description={task.title}
        confirmLabel={copy.transferTaskBtn}
        cancelLabel={copy.cancelBtn}
        confirmTone="amber"
        busy={localBusy}
        onConfirm={handleConfirm}
        onClose={closeDialog}
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.transferTargetDeptLabel}
            </span>
            <select
              value={targetDeptId}
              onChange={(e) => {
                setTargetDeptId(e.target.value);
                setTargetOwnerId('');
              }}
              className={INPUT_CLS}
            >
              <option value="">--</option>
              {departments
                .filter((d) => d.department_id !== task.department_id)
                .map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.department_name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.transferTargetOwnerLabel}
            </span>
            <select
              value={targetOwnerId}
              onChange={(e) => setTargetOwnerId(e.target.value)}
              disabled={!targetDeptId}
              className={`${INPUT_CLS} disabled:opacity-60`}
            >
              <option value="">{copy.unassignedOwner}</option>
              {eligibleTransferOwners.map((s) => (
                <option key={s.staff_id} value={s.staff_id}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.transferReasonLabel}
            </span>
            <textarea
              rows={3}
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              placeholder={copy.transferReasonPlaceholder}
              className={INPUT_CLS}
            />
          </label>
          {formError && (
            <p role="alert" className="font-medium text-red-700 dark:text-red-300">
              {formError}
            </p>
          )}
        </div>
      </ConfirmationModal>
    </>
  );
}
