import { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { ConfirmationModal } from '../ui/ConfirmationModal';
import type {
  DepartmentOption,
  DisputeResolutionDecision,
  HandoffEscalationDetailOut,
  ResolveHandoffDisputeRequest,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

const DECISION_OPTIONS: DisputeResolutionDecision[] = [
  'CONFIRM_CURRENT_OWNER',
  'REASSIGN_AND_UNFREEZE',
  'CANCEL_TASK',
];

const INPUT_CLS =
  'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F2747] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export interface HandoffResolutionModalProps {
  detail: HandoffEscalationDetailOut | null;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  busy?: boolean;
  onConfirm: (escalationId: string, payload: ResolveHandoffDisputeRequest) => Promise<void>;
  onClose: () => void;
}

export function HandoffResolutionModal({
  detail,
  departments,
  staffOwners,
  busy = false,
  onConfirm,
  onClose,
}: HandoffResolutionModalProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const [decision, setDecision] = useState<DisputeResolutionDecision>('CONFIRM_CURRENT_OWNER');
  const [winningDeptId, setWinningDeptId] = useState('');
  const [winningOwnerId, setWinningOwnerId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!detail) return;
    setDecision('CONFIRM_CURRENT_OWNER');
    setWinningDeptId(detail.current_department_id);
    setWinningOwnerId('');
    setReason('');
    setError(null);
  }, [detail]);

  if (!detail) return null;

  const targetDeptForOwners =
    decision === 'REASSIGN_AND_UNFREEZE' ? winningDeptId : detail.current_department_id;
  const eligibleOwners = staffOwners.filter((s) => s.department_id === targetDeptForOwners);

  const handleSubmit = async () => {
    if (busy) return;
    setError(null);
    if (decision === 'REASSIGN_AND_UNFREEZE' && !winningDeptId) {
      setError(copy.resolveDeptError);
      return;
    }
    if (reason.trim().length < 5) {
      setError(copy.resolveReasonError);
      return;
    }
    try {
      await onConfirm(detail.escalation.escalation_id, {
        decision,
        winning_department_id: decision === 'REASSIGN_AND_UNFREEZE' ? winningDeptId : null,
        winning_owner_staff_id: decision === 'CANCEL_TASK' ? null : winningOwnerId || null,
        reason: reason.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorTitle);
    }
  };

  return (
    <ConfirmationModal
      isOpen={Boolean(detail)}
      title={copy.resolveModalTitle}
      description={detail.task_title}
      confirmLabel={copy.resolveDisputeBtn}
      cancelLabel={copy.cancelBtn}
      confirmTone={decision === 'CANCEL_TASK' ? 'danger' : 'primary'}
      busy={busy}
      onConfirm={handleSubmit}
      onClose={onClose}
    >
      <div className="space-y-3 text-xs">
        <label className="block space-y-1">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            {copy.resolveDecisionLabel}
          </span>
          <select
            value={decision}
            onChange={(e) => {
              const next = e.target.value as DisputeResolutionDecision;
              setDecision(next);
              setWinningOwnerId('');
            }}
            className={INPUT_CLS}
          >
            {DECISION_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {copy.decisionLabels[opt]}
              </option>
            ))}
          </select>
        </label>

        {decision === 'REASSIGN_AND_UNFREEZE' && (
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.resolveWinningDeptLabel}
            </span>
            <select
              value={winningDeptId}
              onChange={(e) => {
                setWinningDeptId(e.target.value);
                setWinningOwnerId('');
              }}
              className={INPUT_CLS}
            >
              <option value="">--</option>
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_name}
                </option>
              ))}
            </select>
          </label>
        )}

        {decision !== 'CANCEL_TASK' && (
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {copy.resolveWinningOwnerLabel}
            </span>
            <select
              value={winningOwnerId}
              onChange={(e) => setWinningOwnerId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">{copy.unassignedOwner}</option>
              {eligibleOwners.map((s) => (
                <option key={s.staff_id} value={s.staff_id}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block space-y-1">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            {copy.resolveReasonLabel}
          </span>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={copy.resolveReasonPlaceholder}
            className={INPUT_CLS}
          />
        </label>

        {error && (
          <p role="alert" className="font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
      </div>
    </ConfirmationModal>
  );
}
