import type { SupportedLanguage } from '../../types/grievance';
import type {
  DisputeResolutionDecision,
  EffectiveTaskStatus,
  ProgressMilestoneType,
  TransferOutcome,
} from '../../types/departmentTask';

export interface DepartmentTaskCopy {
  panelTitle: string;
  panelSubtitle: string;
  grievanceRefLabel: string;
  closureBlockedTitle: string;
  closureBlockedBody: string;
  closureEligibleTitle: string;
  closureEligibleBody: string;
  closureGrievanceOpenNote: string;
  requiredBadge: string;
  optionalBadge: string;
  frozenBadge: string;
  unassignedOwner: string;
  departmentLabel: string;
  ownerLabel: string;
  deadlineLabel: string;
  noDeadline: string;
  statusLabel: string;
  prerequisitesLabel: string;
  unmetPrerequisitesLabel: string;
  dependentsLabel: string;
  noPrerequisites: string;
  progressEpochLabel: string;
  evidenceCountLabel: string;
  adminWaiverApproved: string;
  waiverPending: string;
  // Actions
  startTaskBtn: string;
  recordProgressBtn: string;
  completeTaskBtn: string;
  transferTaskBtn: string;
  viewHistoryBtn: string;
  hideHistoryBtn: string;
  createPlanBtn: string;
  hidePlanFormBtn: string;
  confirmBtn: string;
  cancelBtn: string;
  submitting: string;
  // Dialogs
  startConfirmTitle: string;
  startConfirmDesc: string;
  progressModalTitle: string;
  progressMilestoneLabel: string;
  progressEvidenceLabel: string;
  progressEvidencePlaceholder: string;
  progressEvidenceError: string;
  progressVerifiedLabel: string;
  completeModalTitle: string;
  completeNoteLabel: string;
  completeNotePlaceholder: string;
  transferModalTitle: string;
  transferTargetDeptLabel: string;
  transferTargetOwnerLabel: string;
  transferReasonLabel: string;
  transferReasonPlaceholder: string;
  transferReasonError: string;
  transferDeptError: string;
  // Loop alerts
  loopDetectedTitle: string;
  loopDetectedBody: string;
  alreadyFrozenTitle: string;
  alreadyFrozenBody: string;
  transferSuccessTitle: string;
  // Dependency graph
  graphTitle: string;
  graphSubtitle: string;
  graphViewVisual: string;
  graphViewList: string;
  graphEmpty: string;
  graphParallelNote: string;
  graphLayerLabel: string;
  graphWaitingOn: string;
  graphNoDeps: string;
  graphA11ySummary: string;
  // Plan builder
  planFormTitle: string;
  planFormSubtitle: string;
  planNamespaceLabel: string;
  planAddTaskBtn: string;
  planRemoveTaskBtn: string;
  planTaskKeyLabel: string;
  planTaskTitleLabel: string;
  planTaskDescLabel: string;
  planTaskRequiredLabel: string;
  planTaskPrereqsLabel: string;
  planReviewHeading: string;
  planSubmitBtn: string;
  planAiSuggestBtn: string;
  planAiLoading: string;
  planAiAdvisoryTitle: string;
  planAiAdvisoryBody: string;
  planAiApplyBtn: string;
  planAiDismissBtn: string;
  planAiSourceGemini: string;
  planAiSourceFallback: string;
  planValidationEmpty: string;
  planValidationTitle: string;
  planValidationDept: string;
  planValidationDuplicateKey: string;
  planValidationCycle: string;
  // Transfer history
  historyTitle: string;
  historyEmpty: string;
  historySeqLabel: string;
  historyEpochLabel: string;
  historyActorLabel: string;
  // Department board
  boardTitle: string;
  boardSubtitle: string;
  boardSummaryScopeNote: string;
  boardTotalReturned: string;
  boardReadyCount: string;
  boardBlockedCount: string;
  boardInProgressCount: string;
  boardDisputedCount: string;
  filterStatusLabel: string;
  filterAllStatuses: string;
  filterOwnerLabel: string;
  filterAllOwners: string;
  filterDeadlineLabel: string;
  filterGrievanceLabel: string;
  filterGrievancePlaceholder: string;
  filterResetBtn: string;
  boardBlockedByLabel: string;
  boardOpenGrievanceBtn: string;
  // Escalations
  escalationsTitle: string;
  escalationsSubtitle: string;
  escalationsFilterOpen: string;
  escalationsFilterResolved: string;
  escalationsFilterAll: string;
  escalationCycleLabel: string;
  escalationFreezeActive: string;
  escalationFreezeCleared: string;
  escalationAssignedLabel: string;
  escalationAssignmentPending: string;
  escalationAttemptedLabel: string;
  escalationRaisedLabel: string;
  escalationResolvedLabel: string;
  escalationNoAutoUnfreezeNote: string;
  resolveDisputeBtn: string;
  resolveModalTitle: string;
  resolveDecisionLabel: string;
  resolveWinningDeptLabel: string;
  resolveWinningOwnerLabel: string;
  resolveReasonLabel: string;
  resolveReasonPlaceholder: string;
  resolveReasonError: string;
  resolveDeptError: string;
  // Citizen progress
  citizenTitle: string;
  citizenSubtitle: string;
  citizenCompletedLabel: string;
  citizenNoTasks: string;
  citizenGrievanceStillOpenNote: string;
  citizenGrievanceResolvedNote: string;
  // States
  emptyTitle: string;
  emptyDesc: string;
  forbiddenTitle: string;
  forbiddenDesc: string;
  errorTitle: string;
  retryBtn: string;
  previewBadge: string;
  previewNotice: string;
  // Maps
  statusLabels: Record<EffectiveTaskStatus, string>;
  citizenStatusLabels: Record<EffectiveTaskStatus, string>;
  transferOutcomeLabels: Record<TransferOutcome, string>;
  milestoneLabels: Record<ProgressMilestoneType, string>;
  decisionLabels: Record<DisputeResolutionDecision, string>;
}

const EN: DepartmentTaskCopy = {
  panelTitle: 'Linked Department Tasks',
  panelSubtitle: 'Coordinated multi-team tasks under this single grievance.',
  grievanceRefLabel: 'Grievance Reference',
  closureBlockedTitle: 'Grievance must remain open',
  closureBlockedBody: 'Required departmental tasks are still incomplete, blocked, disputed, or pending admin waiver.',
  closureEligibleTitle: 'All required tasks complete',
  closureEligibleBody: 'No required task blocks closure; authorized staff may verify and resolve the grievance.',
  closureGrievanceOpenNote: 'Completing tasks never auto-closes the parent grievance.',
  requiredBadge: 'Required',
  optionalBadge: 'Optional',
  frozenBadge: 'Transfers frozen',
  unassignedOwner: 'Unassigned',
  departmentLabel: 'Department',
  ownerLabel: 'Owner',
  deadlineLabel: 'Deadline',
  noDeadline: 'No task deadline set',
  statusLabel: 'Status',
  prerequisitesLabel: 'Prerequisites',
  unmetPrerequisitesLabel: 'Waiting for',
  dependentsLabel: 'Unlocks',
  noPrerequisites: 'None',
  progressEpochLabel: 'Progress epoch',
  evidenceCountLabel: 'Evidence entries',
  adminWaiverApproved: 'Cancelled (Admin waived)',
  waiverPending: 'Cancelled (Admin waiver pending)',
  startTaskBtn: 'Start Task',
  recordProgressBtn: 'Update Progress',
  completeTaskBtn: 'Complete Task',
  transferTaskBtn: 'Request Transfer',
  viewHistoryBtn: 'Transfer History',
  hideHistoryBtn: 'Hide History',
  createPlanBtn: 'Create Task Plan',
  hidePlanFormBtn: 'Close Builder',
  confirmBtn: 'Confirm',
  cancelBtn: 'Cancel',
  submitting: 'Submitting...',
  startConfirmTitle: 'Start this task?',
  startConfirmDesc: 'All prerequisite tasks are complete. Starting records active work under your department.',
  progressModalTitle: 'Record meaningful work progress',
  progressMilestoneLabel: 'Milestone type',
  progressEvidenceLabel: 'Concrete evidence summary',
  progressEvidencePlaceholder: 'Describe inspection findings, work order number, or deployed material (min 10 characters).',
  progressEvidenceError: 'Please enter at least 10 characters of concrete work evidence.',
  progressVerifiedLabel: 'Independently verified (supervisors only)',
  completeModalTitle: 'Complete task',
  completeNoteLabel: 'Completion note (optional)',
  completeNotePlaceholder: 'Summarize completed work or verification checks.',
  transferModalTitle: 'Transfer task to another department',
  transferTargetDeptLabel: 'Destination department',
  transferTargetOwnerLabel: 'Destination owner (optional)',
  transferReasonLabel: 'Transfer reason',
  transferReasonPlaceholder: 'Explain why this department should take ownership (min 5 characters).',
  transferReasonError: 'Please provide a transfer reason of at least 5 characters.',
  transferDeptError: 'Select a destination department different from the current department.',
  loopDetectedTitle: 'Hand-off loop detected.',
  loopDetectedBody: 'Further ordinary transfers are blocked. The task is on hold pending authorized senior-officer review.',
  alreadyFrozenTitle: 'Further ordinary transfers are blocked.',
  alreadyFrozenBody: 'This task already has an active ownership dispute awaiting senior-officer resolution.',
  transferSuccessTitle: 'Task transferred successfully.',
  graphTitle: 'Task Dependency Graph',
  graphSubtitle: 'Directional prerequisite order computed from live task relationships.',
  graphViewVisual: 'Graph view',
  graphViewList: 'Accessible list',
  graphEmpty: 'No linked tasks to display.',
  graphParallelNote: 'Tasks in the same layer can run in parallel once their prerequisites are complete.',
  graphLayerLabel: 'Stage',
  graphWaitingOn: 'Waiting on',
  graphNoDeps: 'Can start independently',
  graphA11ySummary: 'Directional task dependency graph showing stages, parallel tasks, and unmet prerequisites.',
  planFormTitle: 'Create Multi-Department Task Plan',
  planFormSubtitle: 'Tasks remain linked under this single grievance. No duplicate grievances are created.',
  planNamespaceLabel: 'Plan namespace (optional)',
  planAddTaskBtn: 'Add Task',
  planRemoveTaskBtn: 'Remove',
  planTaskKeyLabel: 'Task key',
  planTaskTitleLabel: 'Task title',
  planTaskDescLabel: 'Description',
  planTaskRequiredLabel: 'Required before grievance closure',
  planTaskPrereqsLabel: 'Must wait for',
  planReviewHeading: 'Proposed task plan summary',
  planSubmitBtn: 'Save Task Plan',
  planAiSuggestBtn: 'Request AI Suggestion (Advisory)',
  planAiLoading: 'Requesting advisory suggestion...',
  planAiAdvisoryTitle: 'Advisory AI Suggestion — Not Saved',
  planAiAdvisoryBody: 'Review carefully before adopting. AI suggestions are never saved or approved automatically.',
  planAiApplyBtn: 'Load into Draft',
  planAiDismissBtn: 'Dismiss',
  planAiSourceGemini: 'Validated AI Suggestion',
  planAiSourceFallback: 'Deterministic Fallback',
  planValidationEmpty: 'Add at least one task before submitting.',
  planValidationTitle: 'Every task needs a title of at least 3 characters.',
  planValidationDept: 'Every task must be assigned to a valid department.',
  planValidationDuplicateKey: 'Each task key in the plan must be unique.',
  planValidationCycle: 'Prerequisite relationships contain a cycle. Remove the circular dependency.',
  historyTitle: 'Transfer History',
  historyEmpty: 'No transfers have been recorded for this task.',
  historySeqLabel: 'Seq',
  historyEpochLabel: 'Epoch',
  historyActorLabel: 'By',
  boardTitle: 'Department Task Board',
  boardSubtitle: 'Monitor tasks assigned to your department, blocking dependencies, and active disputes.',
  boardSummaryScopeNote: 'Counts reflect currently loaded records within your authorized department scope.',
  boardTotalReturned: 'Loaded tasks',
  boardReadyCount: 'Ready',
  boardBlockedCount: 'Blocked',
  boardInProgressCount: 'In progress',
  boardDisputedCount: 'Disputed',
  filterStatusLabel: 'Status',
  filterAllStatuses: 'All statuses',
  filterOwnerLabel: 'Owner',
  filterAllOwners: 'All owners',
  filterDeadlineLabel: 'Due on or before',
  filterGrievanceLabel: 'Grievance ID',
  filterGrievancePlaceholder: 'Filter by reference...',
  filterResetBtn: 'Reset',
  boardBlockedByLabel: 'Blocked by',
  boardOpenGrievanceBtn: 'Inspect',
  escalationsTitle: 'Hand-off Escalations',
  escalationsSubtitle: 'Ownership disputes raised when unchanged tasks cycle between departments.',
  escalationsFilterOpen: 'Open',
  escalationsFilterResolved: 'Resolved',
  escalationsFilterAll: 'All',
  escalationCycleLabel: 'Detected cycle',
  escalationFreezeActive: 'Transfer freeze active',
  escalationFreezeCleared: 'Resolved / unfrozen',
  escalationAssignedLabel: 'Responsible senior officer',
  escalationAssignmentPending: 'Assignment pending — no active senior officer resolved',
  escalationAttemptedLabel: 'Current owner department',
  escalationRaisedLabel: 'Escalated',
  escalationResolvedLabel: 'Resolved',
  escalationNoAutoUnfreezeNote: 'Viewing this dispute does not unfreeze the task. An explicit authorized decision is required.',
  resolveDisputeBtn: 'Resolve Dispute',
  resolveModalTitle: 'Resolve ownership dispute',
  resolveDecisionLabel: 'Resolution decision',
  resolveWinningDeptLabel: 'Assigned department',
  resolveWinningOwnerLabel: 'Assigned owner (optional)',
  resolveReasonLabel: 'Resolution rationale',
  resolveReasonPlaceholder: 'Record the binding ownership decision and justification (min 5 characters).',
  resolveReasonError: 'Provide a rationale of at least 5 characters.',
  resolveDeptError: 'Select a valid winning department when reassigning.',
  citizenTitle: 'Work Progress Across Departments',
  citizenSubtitle: 'High-level status of the teams working on your grievance.',
  citizenCompletedLabel: 'tasks completed',
  citizenNoTasks: 'Your grievance is being handled directly without separate linked department tasks.',
  citizenGrievanceStillOpenNote: 'All listed tasks are complete, and final grievance resolution awaits official confirmation.',
  citizenGrievanceResolvedNote: 'Official resolution has been recorded for this grievance.',
  emptyTitle: 'No tasks linked yet',
  emptyDesc: 'Authorized staff can create a multi-department task plan when more than one team is needed.',
  forbiddenTitle: 'Access restricted',
  forbiddenDesc: 'You do not have permission to view or modify these department tasks.',
  errorTitle: 'Unable to load department task data',
  retryBtn: 'Retry',
  previewBadge: 'Synthetic Preview Data',
  previewNotice: 'Development-only UI preview using synthetic records. Zero live backend API calls are made.',
  statusLabels: {
    READY: 'Ready to start',
    BLOCKED: 'Blocked',
    IN_PROGRESS: 'In progress',
    COMPLETED: 'Completed',
    ON_HOLD_DISPUTE: 'On hold (Ownership dispute)',
    CANCELLED: 'Cancelled',
  },
  citizenStatusLabels: {
    READY: 'Queued to start',
    BLOCKED: 'Waiting for earlier work',
    IN_PROGRESS: 'In progress',
    COMPLETED: 'Completed',
    ON_HOLD_DISPUTE: 'Under review',
    CANCELLED: 'Closed',
  },
  transferOutcomeLabels: {
    TRANSFERRED: 'Transferred',
    BLOCKED_LOOP_DETECTED: 'Blocked — loop detected',
    RESOLVED_BY_SENIOR_OFFICER: 'Resolved by senior officer',
  },
  milestoneLabels: {
    SITE_INSPECTION_RECORDED: 'Site inspection recorded',
    WORK_ORDER_ISSUED: 'Work order issued',
    MATERIAL_DEPLOYED: 'Material deployed',
    REPAIR_PROGRESS_LOGGED: 'Repair progress logged',
    FIELD_VERIFICATION_RECORDED: 'Field verification recorded',
    TESTING_COMPLETED: 'Testing completed',
  },
  decisionLabels: {
    REASSIGN_AND_UNFREEZE: 'Reassign department & unfreeze',
    CONFIRM_CURRENT_OWNER: 'Confirm current owner & unfreeze',
    CANCEL_TASK: 'Cancel task (admin waived)',
  },
};

const HI: DepartmentTaskCopy = {
  ...EN,
  panelTitle: 'संबद्ध विभाग कार्य',
  panelSubtitle: 'इस एक शिकायत के अंतर्गत समन्वित बहु-विभागीय कार्य।',
  grievanceRefLabel: 'शिकायत संदर्भ',
  closureBlockedTitle: 'शिकायत खुली रहनी चाहिए',
  closureBlockedBody: 'आवश्यक विभागीय कार्य अभी अपूर्ण, अवरुद्ध, विवादित या व्यवस्थापक छूट के लिए लंबित हैं।',
  closureEligibleTitle: 'सभी आवश्यक कार्य पूर्ण',
  closureEligibleBody: 'कोई आवश्यक कार्य बंद करने से नहीं रोक रहा; अधिकृत अधिकारी सत्यापन कर समाधान दर्ज कर सकते हैं।',
  closureGrievanceOpenNote: 'कार्य पूर्ण होने पर शिकायत स्वतः बंद नहीं होती।',
  requiredBadge: 'आवश्यक',
  optionalBadge: 'वैकल्पिक',
  frozenBadge: 'हस्तांतरण स्थगित',
  unassignedOwner: 'अनियुक्त',
  departmentLabel: 'विभाग',
  ownerLabel: 'जिम्मेदार अधिकारी',
  deadlineLabel: 'समय-सीमा',
  noDeadline: 'कार्य समय-सीमा तय नहीं',
  statusLabel: 'स्थिति',
  prerequisitesLabel: 'पूर्व-आवश्यक कार्य',
  unmetPrerequisitesLabel: 'प्रतीक्षा में',
  dependentsLabel: 'अनलॉक होने वाले कार्य',
  noPrerequisites: 'कोई नहीं',
  startTaskBtn: 'कार्य प्रारंभ करें',
  recordProgressBtn: 'प्रगति दर्ज करें',
  completeTaskBtn: 'कार्य पूर्ण करें',
  transferTaskBtn: 'हस्तांतरण करें',
  viewHistoryBtn: 'हस्तांतरण इतिहास',
  hideHistoryBtn: 'इतिहास छिपाएँ',
  createPlanBtn: 'कार्य योजना बनाएँ',
  hidePlanFormBtn: 'निर्माता बंद करें',
  confirmBtn: 'पुष्टि करें',
  cancelBtn: 'रद्द करें',
  submitting: 'जमा किया जा रहा है...',
  loopDetectedTitle: 'हैंड-ऑफ लूप पाया गया।',
  loopDetectedBody: 'आगे के सामान्य हस्तांतरण रोक दिए गए हैं। कार्य अधिकृत वरिष्ठ अधिकारी की समीक्षा के लिए होल्ड पर है।',
  alreadyFrozenTitle: 'आगे के सामान्य हस्तांतरण रोक दिए गए हैं।',
  alreadyFrozenBody: 'इस कार्य पर स्वामित्व विवाद पहले से वरिष्ठ अधिकारी के निर्णय हेतु लंबित है।',
  graphTitle: 'कार्य निर्भरता ग्राफ',
  graphSubtitle: 'वास्तविक कार्य संबंधों के आधार पर दिशात्मक पूर्व-आवश्यकता क्रम।',
  graphViewVisual: 'ग्राफ दृश्य',
  graphViewList: 'सुगम सूची',
  graphEmpty: 'दिखाने के लिए कोई संबद्ध कार्य नहीं है।',
  graphParallelNote: 'पूर्व-आवश्यक कार्य पूर्ण होने पर एक ही चरण के कार्य समानांतर चल सकते हैं।',
  graphWaitingOn: 'प्रतीक्षा में',
  graphNoDeps: 'स्वतंत्र रूप से शुरू हो सकता है',
  planFormTitle: 'बहु-विभागीय कार्य योजना बनाएँ',
  planFormSubtitle: 'सभी कार्य इसी एक शिकायत से जुड़े रहेंगे। कोई नई शिकायत नहीं बनाई जाएगी।',
  planAddTaskBtn: 'कार्य जोड़ें',
  planRemoveTaskBtn: 'हटाएँ',
  planSubmitBtn: 'कार्य योजना सहेजें',
  planAiSuggestBtn: 'AI सुझाव माँगें (परामर्श)',
  planAiAdvisoryTitle: 'परामर्शात्मक AI सुझाव — सहेजा नहीं गया',
  historyTitle: 'हस्तांतरण इतिहास',
  historyEmpty: 'इस कार्य के लिए कोई हस्तांतरण दर्ज नहीं है।',
  boardTitle: 'विभागीय कार्य बोर्ड',
  boardSubtitle: 'अपने विभाग के कार्य, अवरोधक निर्भरताएँ और विवाद देखें।',
  boardSummaryScopeNote: 'गणना आपके अधिकृत विभाग दायरे में लोड किए गए रिकॉर्ड दर्शाती है।',
  filterStatusLabel: 'स्थिति',
  filterAllStatuses: 'सभी स्थितियाँ',
  filterOwnerLabel: 'अधिकारी',
  filterAllOwners: 'सभी अधिकारी',
  filterResetBtn: 'रीसेट',
  escalationsTitle: 'हैंड-ऑफ एस्केलेशन',
  escalationsSubtitle: 'बिना प्रगति के विभागों के बीच घूमते कार्यों के स्वामित्व विवाद।',
  escalationsFilterOpen: 'खुले',
  escalationsFilterResolved: 'निपटारा हुए',
  escalationsFilterAll: 'सभी',
  escalationCycleLabel: 'पाया गया चक्र',
  escalationFreezeActive: 'हस्तांतरण फ्रीज़ सक्रिय',
  escalationFreezeCleared: 'निपटारा / अनफ्रीज़',
  escalationAssignedLabel: 'जिम्मेदार वरिष्ठ अधिकारी',
  escalationAssignmentPending: 'नियुक्ति लंबित — कोई सक्रिय वरिष्ठ अधिकारी नहीं मिला',
  escalationNoAutoUnfreezeNote: 'इस विवाद को देखने से कार्य अनफ्रीज़ नहीं होता। अधिकृत निर्णय आवश्यक है।',
  resolveDisputeBtn: 'विवाद सुलझाएँ',
  resolveModalTitle: 'स्वामित्व विवाद का समाधान',
  citizenTitle: 'विभागों में कार्य की प्रगति',
  citizenSubtitle: 'आपकी शिकायत पर काम कर रही टीमों की संक्षिप्त स्थिति।',
  citizenCompletedLabel: 'कार्य पूर्ण',
  citizenNoTasks: 'आपकी शिकायत पर बिना अलग संबद्ध विभाग कार्यों के सीधे कार्यवाही की जा रही है।',
  citizenGrievanceStillOpenNote: 'सूचीबद्ध कार्य पूर्ण हो चुके हैं; अंतिम समाधान की आधिकारिक पुष्टि शेष है।',
  citizenGrievanceResolvedNote: 'इस शिकायत का आधिकारिक समाधान दर्ज हो चुका है।',
  emptyTitle: 'अभी कोई कार्य संबद्ध नहीं',
  forbiddenTitle: 'पहुँच प्रतिबंधित',
  errorTitle: 'विभागीय कार्य डेटा लोड करने में असमर्थ',
  retryBtn: 'पुनः प्रयास करें',
  previewBadge: 'कृत्रिम पूर्वावलोकन डेटा',
  previewNotice: 'केवल विकास पूर्वावलोकन हेतु कृत्रिम डेटा। कोई लाइव API कॉल नहीं की जाती।',
  statusLabels: {
    READY: 'शुरू करने हेतु तैयार',
    BLOCKED: 'अवरुद्ध',
    IN_PROGRESS: 'प्रगति पर',
    COMPLETED: 'पूर्ण',
    ON_HOLD_DISPUTE: 'होल्ड (स्वामित्व विवाद)',
    CANCELLED: 'रद्द',
  },
  citizenStatusLabels: {
    READY: 'शुरू होने की कतार में',
    BLOCKED: 'पिछले कार्य की प्रतीक्षा',
    IN_PROGRESS: 'प्रगति पर',
    COMPLETED: 'पूर्ण',
    ON_HOLD_DISPUTE: 'समीक्षाधीन',
    CANCELLED: 'बंद',
  },
  transferOutcomeLabels: {
    TRANSFERRED: 'हस्तांतरित',
    BLOCKED_LOOP_DETECTED: 'अवरुद्ध — लूप पाया गया',
    RESOLVED_BY_SENIOR_OFFICER: 'वरिष्ठ अधिकारी द्वारा सुलझाया गया',
  },
  decisionLabels: {
    REASSIGN_AND_UNFREEZE: 'विभाग पुनः सौंपें और अनफ्रीज़ करें',
    CONFIRM_CURRENT_OWNER: 'वर्तमान विभाग की पुष्टि करें और अनफ्रीज़ करें',
    CANCEL_TASK: 'कार्य रद्द करें (व्यवस्थापक छूट)',
  },
};

const MR: DepartmentTaskCopy = {
  ...EN,
  panelTitle: 'संलग्न विभाग कामे',
  panelSubtitle: 'या एका तक्रारीअंतर्गत समन्वित बहु-विभागीय कामे.',
  grievanceRefLabel: 'तक्रार संदर्भ',
  closureBlockedTitle: 'तक्रार खुली राहणे आवश्यक आहे',
  closureBlockedBody: 'आवश्यक विभागीय कामे अद्याप अपूर्ण, अवरोधित, विवादित किंवा प्रशासकीय सवलतीसाठी प्रलंबित आहेत.',
  closureEligibleTitle: 'सर्व आवश्यक कामे पूर्ण',
  closureEligibleBody: 'कोणतेही आवश्यक काम बंद करण्यास अडवत नाही; अधिकृत अधिकारी पडताळणी करून निपटारा करू शकतात.',
  closureGrievanceOpenNote: 'कामे पूर्ण झाल्यास मूळ तक्रार आपोआप बंद होत नाही.',
  requiredBadge: 'आवश्यक',
  optionalBadge: 'ऐच्छिक',
  frozenBadge: 'हस्तांतरण गोठवले',
  unassignedOwner: 'नेमणूक बाकी',
  departmentLabel: 'विभाग',
  ownerLabel: 'जबाबदार अधिकारी',
  deadlineLabel: 'मुदत',
  noDeadline: 'कामाची मुदत निश्चित नाही',
  statusLabel: 'स्थिती',
  prerequisitesLabel: 'पूर्व-आवश्यक कामे',
  unmetPrerequisitesLabel: 'प्रतीक्षेत',
  dependentsLabel: 'पुढील कामे',
  noPrerequisites: 'काही नाही',
  startTaskBtn: 'काम सुरू करा',
  recordProgressBtn: 'प्रगती नोंदवा',
  completeTaskBtn: 'काम पूर्ण करा',
  transferTaskBtn: 'हस्तांतरण करा',
  viewHistoryBtn: 'हस्तांतरण इतिहास',
  hideHistoryBtn: 'इतिहास लपवा',
  createPlanBtn: 'कार्य योजना तयार करा',
  hidePlanFormBtn: 'फॉर्म बंद करा',
  confirmBtn: 'पुष्टी करा',
  cancelBtn: 'रद्द करा',
  submitting: 'सबमिट होत आहे...',
  loopDetectedTitle: 'हँड-ऑफ लूप आढळला.',
  loopDetectedBody: 'पुढील सामान्य हस्तांतरणे थांबविली आहेत. काम अधिकृत वरिष्ठ अधिकाऱ्याच्या निर्णयासाठी होल्डवर आहे.',
  alreadyFrozenTitle: 'पुढील सामान्य हस्तांतरणे थांबविली आहेत.',
  alreadyFrozenBody: 'या कामावरील मालकी वाद आधीच वरिष्ठ अधिकाऱ्याच्या निर्णयासाठी प्रलंबित आहे.',
  graphTitle: 'कार्य अवलंबित्व आलेख',
  graphSubtitle: 'खऱ्या कार्य संबंधांनुसार दिशात्मक पूर्व-अट क्रम.',
  graphViewVisual: 'आलेख दृश्य',
  graphViewList: 'सुलभ यादी',
  graphEmpty: 'दाखवण्यासाठी संलग्न कामे नाहीत.',
  graphParallelNote: 'पूर्व-अटी पूर्ण झाल्यानंतर एकाच टप्प्यातील कामे समांतर सुरू राहू शकतात.',
  graphWaitingOn: 'प्रतीक्षेत',
  graphNoDeps: 'स्वतंत्रपणे सुरू करता येते',
  planFormTitle: 'बहु-विभागीय कार्य योजना तयार करा',
  planFormSubtitle: 'सर्व कामे याच एका तक्रारीखाली राहतील. स्वतंत्र तक्रार तयार होणार नाही.',
  planAddTaskBtn: 'काम जोडा',
  planRemoveTaskBtn: 'काढा',
  planSubmitBtn: 'कार्य योजना जतन करा',
  planAiSuggestBtn: 'AI सूचना मागवा (सल्ला)',
  planAiAdvisoryTitle: 'सल्लागार AI सूचना — जतन केलेली नाही',
  historyTitle: 'हस्तांतरण इतिहास',
  historyEmpty: 'या कामासाठी कोणतेही हस्तांतरण नोंदलेले नाही.',
  boardTitle: 'विभागीय कार्य फलक',
  boardSubtitle: 'आपल्या विभागातील कामे, अडथळे आणि वाद पहा.',
  boardSummaryScopeNote: 'संख्या आपल्या अधिकृत विभागाच्या लोड केलेल्या नोंदी दर्शवतात.',
  filterStatusLabel: 'स्थिती',
  filterAllStatuses: 'सर्व स्थिती',
  filterOwnerLabel: 'अधिकारी',
  filterAllOwners: 'सर्व अधिकारी',
  filterResetBtn: 'रीसेट',
  escalationsTitle: 'हँड-ऑफ एस्केलेशन',
  escalationsSubtitle: 'प्रगतीशिवाय विभागांमध्ये फिरणाऱ्या कामांवरील मालकी वाद.',
  escalationsFilterOpen: 'खुले',
  escalationsFilterResolved: 'निकाली',
  escalationsFilterAll: 'सर्व',
  escalationCycleLabel: 'आढळलेले चक्र',
  escalationFreezeActive: 'हस्तांतरण फ्रीझ सक्रिय',
  escalationFreezeCleared: 'निकाली / अनफ्रीझ',
  escalationAssignedLabel: 'जबाबदार वरिष्ठ अधिकारी',
  escalationAssignmentPending: 'नेमणूक प्रलंबित — सक्रिय वरिष्ठ अधिकारी आढळला नाही',
  escalationNoAutoUnfreezeNote: 'हा वाद पाहिल्याने काम अनफ्रीझ होत नाही. अधिकृत निर्णय आवश्यक आहे.',
  resolveDisputeBtn: 'वाद सोडवा',
  resolveModalTitle: 'मालकी वादाचा निर्णय',
  citizenTitle: 'विभागांमधील कामाची प्रगती',
  citizenSubtitle: 'तुमच्या तक्रारीवर कार्यरत असलेल्या विभागांची संक्षिप्त स्थिती.',
  citizenCompletedLabel: 'कामे पूर्ण',
  citizenNoTasks: 'तुमच्या तक्रारीवर वेगळ्या संलग्न विभाग कामांशिवाय थेट कार्यवाही सुरू आहे.',
  citizenGrievanceStillOpenNote: 'सूचीतील सर्व कामे पूर्ण आहेत; अंतिम निपटारा अधिकृत पुष्टीनंतर नोंदवला जाईल.',
  citizenGrievanceResolvedNote: 'या तक्रारीचा अधिकृत निपटारा नोंदविला गेला आहे.',
  emptyTitle: 'अद्याप कोणतेही काम संलग्न नाही',
  forbiddenTitle: 'प्रवेश मर्यादित',
  errorTitle: 'विभागीय कार्य माहिती लोड करता आली नाही',
  retryBtn: 'पुन्हा प्रयत्न करा',
  previewBadge: 'कृत्रिम पूर्वावलोकन डेटा',
  previewNotice: 'केवळ विकास पूर्वावलोकनासाठी कृत्रिम डेटा. कोणताही लाइव्ह API कॉल केला जात नाही.',
  statusLabels: {
    READY: 'सुरू करण्यास तयार',
    BLOCKED: 'अवरोधित',
    IN_PROGRESS: 'प्रगतीपथावर',
    COMPLETED: 'पूर्ण',
    ON_HOLD_DISPUTE: 'होल्ड (मालकी वाद)',
    CANCELLED: 'रद्द',
  },
  citizenStatusLabels: {
    READY: 'सुरू होण्याच्या रांगेत',
    BLOCKED: 'आधीच्या कामाची प्रतीक्षा',
    IN_PROGRESS: 'प्रगतीपथावर',
    COMPLETED: 'पूर्ण',
    ON_HOLD_DISPUTE: 'तपासणीअंतर्गत',
    CANCELLED: 'बंद',
  },
  transferOutcomeLabels: {
    TRANSFERRED: 'हस्तांतरित',
    BLOCKED_LOOP_DETECTED: 'अवरोधित — लूप आढळला',
    RESOLVED_BY_SENIOR_OFFICER: 'वरिष्ठ अधिकाऱ्याने सोडवले',
  },
  decisionLabels: {
    REASSIGN_AND_UNFREEZE: 'विभाग बदलून अनफ्रीझ करा',
    CONFIRM_CURRENT_OWNER: 'सध्याचा विभाग निश्चित करून अनफ्रीझ करा',
    CANCEL_TASK: 'काम रद्द करा (प्रशासकीय सवलत)',
  },
};

export const DEPARTMENT_TASK_COPY: Record<SupportedLanguage, DepartmentTaskCopy> = {
  en: EN,
  hi: HI,
  mr: MR,
};

export function getDepartmentTaskCopy(lang: SupportedLanguage): DepartmentTaskCopy {
  return DEPARTMENT_TASK_COPY[lang] ?? EN;
}
