/**
 * Multilingual copy for Extension 04 — Field Verification & Anti-Spoofing (EN / HI / MR).
 *
 * Uses strictly non-accusatory, evidence-based governance terminology:
 * missing metadata or unclear imagery indicates uncertainty, never proof of misconduct.
 */

import type { SupportedLanguage } from '../types/grievance';
import type { EvidenceMode, VerificationOutcome } from '../types/fieldVerification';

export interface FieldVerificationCopy {
  sectionTitle: string;
  sectionSubtitle: string;
  beforeLabel: string;
  afterLabel: string;
  uploadedBadge: string;
  missingBadge: string;
  versionLabel: string;
  maskedMetadataNotice: string;
  noGpsLabel: string;
  noTimestampLabel: string;
  gpsLabel: string;
  capturedLabel: string;
  uploadedAtLabel: string;
  qualityIssuesLabel: string;
  imageUnavailable: string;
  loadingImage: string;
  enlargeBtn: string;
  closePreviewBtn: string;
  advisoryDisclaimer: string;
  aiUnavailableLabel: string;
  aiBlockedPrivacyLabel: string;
  aiCompletedLabel: string;
  aiMockedLabel: string;
  aiNotInvokedLabel: string;
  evidencePolicyBadge: Record<EvidenceMode, string>;
  outcomes: Record<VerificationOutcome, string>;
  citizen: {
    title: string;
    subtitle: string;
    deferredHint: string;
    requiredNote: string;
    optionalNote: string;
    selectBtn: string;
    replaceBtn: string;
    removeBtn: string;
    uploadBtn: string;
    uploading: string;
    uploadSuccess: string;
    partialFailureTitle: string;
    partialFailureBody: string;
    retryUploadBtn: string;
    existingTitle: string;
    noExisting: string;
    maxConstraints: string;
    errors: {
      UNSUPPORTED_TYPE: string;
      FILE_TOO_LARGE: string;
      EMPTY_FILE: string;
    };
  };
  officer: {
    panelTitle: string;
    panelSubtitle: string;
    uploadBeforeBtn: string;
    uploadAfterBtn: string;
    replacePhotoBtn: string;
    uploadingPhoto: string;
    runVerificationBtn: string;
    runningVerification: string;
    refreshBtn: string;
    gateAllowedTitle: string;
    gateBlockedTitle: string;
    gateInvalidatedNote: string;
    gateReviewPendingNote: string;
    gateRejectedNote: string;
    gateInfoRequestedNote: string;
    gateReassignedNote: string;
    gateApprovedNote: string;
    reviewHistoryTitle: string;
    matchedTitle: string;
    changedTitle: string;
    suspiciousTitle: string;
    uncertainTitle: string;
    missingTitle: string;
    similarityTitle: string;
    recommendedActionLabel: string;
    distanceBeforeAfterLabel: string;
    distanceReferenceLabel: string;
    aiStatusLabel: string;
    noVerificationYet: string;
    requestMoreTitle: string;
    requestMorePlaceholder: string;
    requestMoreBtn: string;
    requestMoreSuccess: string;
    historyTitle: string;
    historyEmpty: string;
    activeTag: string;
    supersededTag: string;
    verificationErrorFallback: string;
    uploadErrorFallback: string;
  };
  reviewer: {
    cardTitle: string;
    cardSubtitle: string;
    pinnedVersionLabel: string;
    reasonLabel: string;
    reasonPlaceholder: string;
    reasonTooShort: string;
    approveBtn: string;
    infoRequestedBtn: string;
    rejectBtn: string;
    decisionSaved: string;
    staleConflictRefreshed: string;
    sensitiveHoldNote: string;
    noAutoCloseNotice: string;
    noVerificationFound: string;
    unauthorizedNotice: string;
    decisionLockedTitle: string;
    decisionLockedHint: string;
    requestTargetLabel: string;
    requestTargetOfficerAfter: string;
    requestTargetCitizenBefore: string;
    requestTargetBoth: string;
    evidenceBlockedResolveNote: string;
    routingApprovedLabel: string;
    classificationConfidenceNote: string;
    currentReviewBadge: string;
    historicalReviewBadge: string;
    historicalReadOnlyNote: string;
    historicalNoLinkedSnapshot: string;
  };
  reasonCodes: Record<string, string>;
}

const EN: FieldVerificationCopy = {
  sectionTitle: 'Field Evidence & Verification',
  sectionSubtitle: 'Compare complaint context, BEFORE/AFTER photos, and available metadata.',
  beforeLabel: 'BEFORE Photo (Original Complaint)',
  afterLabel: 'AFTER Photo (Reported Repair)',
  uploadedBadge: 'Available',
  missingBadge: 'Missing',
  versionLabel: 'Version',
  maskedMetadataNotice: 'Metadata masked for privacy protection.',
  noGpsLabel: 'Location information unavailable',
  noTimestampLabel: 'Capture timestamp unavailable',
  gpsLabel: 'EXIF Location',
  capturedLabel: 'Captured (EXIF)',
  uploadedAtLabel: 'Uploaded',
  qualityIssuesLabel: 'Quality indicators',
  imageUnavailable: 'Image preview unavailable.',
  loadingImage: 'Loading protected image…',
  enlargeBtn: 'Enlarge',
  closePreviewBtn: 'Close preview',
  advisoryDisclaimer:
    'Automated checks and AI observations are advisory only and cannot independently certify that a physical repair occurred. Missing metadata or unclear imagery indicates uncertainty requiring additional evidence, not proof of misconduct.',
  aiUnavailableLabel: 'AI assessment unavailable (deterministic checks preserved)',
  aiBlockedPrivacyLabel: 'AI assessment skipped to protect sensitive evidence',
  aiCompletedLabel: 'AI visual comparison completed',
  aiMockedLabel: 'AI visual comparison (mocked test mode)',
  aiNotInvokedLabel: 'AI visual comparison not run',
  evidencePolicyBadge: {
    before_after: 'Before & After photo verification required by active policy',
    officer_note: 'Officer repair note required (photos optional)',
    legacy_optional: 'Photo evidence optional under legacy policy',
  },
  outcomes: {
    PLAUSIBLE_EVIDENCE: 'Evidence appears consistent (advisory)',
    ADDITIONAL_EVIDENCE_REQUIRED: 'Additional evidence required',
    HUMAN_REVIEW_REQUIRED: 'Human review required',
  },
  citizen: {
    title: 'Original Issue Photograph (BEFORE Evidence)',
    subtitle: 'Attach a clear JPEG, PNG, or WebP photograph of the issue. Stored privately outside public links.',
    deferredHint: 'Your selected photo will be uploaded automatically right after your grievance reference is created.',
    requiredNote: 'Required by active category policy before final closure.',
    optionalNote: 'Optional for this category, helpful for faster field verification.',
    selectBtn: 'Select Photo',
    replaceBtn: 'Replace Photo',
    removeBtn: 'Remove',
    uploadBtn: 'Upload Photo',
    uploading: 'Uploading photo…',
    uploadSuccess: 'Photo evidence saved securely.',
    partialFailureTitle: 'Grievance submitted — photo upload failed',
    partialFailureBody:
      'Your grievance record already exists. Retry uploading your photo below without creating a duplicate complaint.',
    retryUploadBtn: 'Retry Photo Upload',
    existingTitle: 'Uploaded Evidence',
    noExisting: 'No evidence photographs uploaded yet.',
    maxConstraints: 'Accepted: JPEG, PNG, WebP · Max 5 MB · Max 20 MP',
    errors: {
      UNSUPPORTED_TYPE: 'Only JPEG, PNG, and WebP images are supported.',
      FILE_TOO_LARGE: 'Image exceeds the 5 MB upload limit.',
      EMPTY_FILE: 'The selected file is empty.',
    },
  },
  officer: {
    panelTitle: 'Field Verification & Anti-Spoofing (Extension 04)',
    panelSubtitle: 'Compare BEFORE/AFTER evidence, reuse/crop indicators, and available location/time metadata.',
    uploadBeforeBtn: 'Upload BEFORE Photo',
    uploadAfterBtn: 'Upload AFTER Repair Photo',
    replacePhotoBtn: 'Replace (New Version)',
    uploadingPhoto: 'Uploading…',
    runVerificationBtn: 'Run Field Verification',
    runningVerification: 'Verifying evidence…',
    refreshBtn: 'Refresh',
    gateAllowedTitle: 'Resolution gate: evidence checks satisfied (advisory)',
    gateBlockedTitle: 'Resolution gate blocked',
    gateInvalidatedNote: 'Evidence changed since the last verification. Previous approvals are invalidated; run fresh verification.',
    gateReviewPendingNote: 'Pending authorized Human Reviewer decision for the current evidence version.',
    gateRejectedNote: 'Evidence rejected by reviewer. Upload replacement evidence and run fresh verification before resolving.',
    gateInfoRequestedNote: 'Reviewer requested additional or clearer evidence before resolution can proceed.',
    gateReassignedNote: 'Evidence review was reassigned; replacement evidence and fresh verification/review are required.',
    gateApprovedNote: 'Current evidence pair approved by authorized Human Reviewer (manual resolution still required).',
    reviewHistoryTitle: 'Reviewer Decisions',
    matchedTitle: 'Matched Evidence Indicators',
    changedTitle: 'Observed Changes',
    suspiciousTitle: 'Needs Review (Potential Reuse / Conflict)',
    uncertainTitle: 'Uncertain / Supporting Limitations',
    missingTitle: 'Missing Evidence',
    similarityTitle: 'Similarity / Potential Reuse Checks',
    recommendedActionLabel: 'Recommended next action',
    distanceBeforeAfterLabel: 'BEFORE vs AFTER GPS distance',
    distanceReferenceLabel: 'Distance from grievance reference',
    aiStatusLabel: 'Visual AI status',
    noVerificationYet: 'No field verification has been run yet for this grievance.',
    requestMoreTitle: 'Request Additional Evidence',
    requestMorePlaceholder: 'Explain what clearer photo, angle, or supporting proof is needed (min 5 chars)…',
    requestMoreBtn: 'Record Evidence Request',
    requestMoreSuccess: 'Additional evidence request recorded. Grievance was not closed.',
    historyTitle: 'Evidence & Verification History',
    historyEmpty: 'No prior versions recorded.',
    activeTag: 'Active',
    supersededTag: 'Superseded',
    verificationErrorFallback: 'Unable to run field verification right now. No fake result was generated.',
    uploadErrorFallback: 'Unable to upload evidence photo.',
  },
  reviewer: {
    cardTitle: 'Field Evidence Review (Extension 04)',
    cardSubtitle: 'Review the exact BEFORE/AFTER evidence pair pinned to this verification ID.',
    pinnedVersionLabel: 'Pinned Verification',
    reasonLabel: 'Reviewer decision reason (min 5 chars)',
    reasonPlaceholder: 'Record why this evidence pair is accepted, requires more evidence, or is rejected…',
    reasonTooShort: 'Please enter at least 5 characters explaining your decision.',
    approveBtn: 'Approve Evidence Pair',
    infoRequestedBtn: 'Request Additional Evidence',
    rejectBtn: 'Reject Insufficient Evidence',
    decisionSaved: 'Evidence review decision recorded.',
    staleConflictRefreshed:
      'Evidence or verification changed (HTTP 409). State has been refreshed — please review the latest version before deciding.',
    sensitiveHoldNote:
      'Sensitive or protected policy holds remain active. Approving evidence does not automatically clear unrelated policy holds or close the case.',
    noAutoCloseNotice: 'Approving evidence NEVER automatically closes the grievance.',
    noVerificationFound: 'No field verification snapshot is attached to this grievance yet.',
    unauthorizedNotice: 'Only an authorized HUMAN_REVIEWER or District Admin may record evidence review decisions.',
    decisionLockedTitle: 'Decision recorded for this verification snapshot',
    decisionLockedHint: 'Repeated decisions on the same verification ID are blocked. Upload replacement evidence and run fresh verification to re-review.',
    requestTargetLabel: 'Request additional evidence from',
    requestTargetOfficerAfter: 'Field Officer (replacement AFTER repair photo)',
    requestTargetCitizenBefore: 'Citizen (original BEFORE issue photo)',
    requestTargetBoth: 'Both Citizen and Field Officer',
    evidenceBlockedResolveNote: 'General routing is approved, but resolution/closure remain blocked by the field evidence gate.',
    routingApprovedLabel: 'Routing Review',
    classificationConfidenceNote: 'Classification Confidence',
    currentReviewBadge: 'Current Review',
    historicalReviewBadge: 'Previous Review · Read-Only',
    historicalReadOnlyNote:
      'Superseded by a newer review for this grievance. Displayed for audit history only; decisions are disabled.',
    historicalNoLinkedSnapshot:
      'No archived field verification snapshot is directly linked to this historical review.',
  },
  reasonCodes: {
    FIELD_EVIDENCE_REVIEW_REQUIRED: 'Field evidence requires human review',
    MANDATORY_BEFORE_AFTER_EVIDENCE_MISSING: 'Required BEFORE/AFTER photos missing',
    FIELD_VERIFICATION_NOT_RUN: 'Field verification not yet executed',
    EVIDENCE_UPDATED_REVERIFICATION_REQUIRED: 'Evidence updated — re-verification required',
    ADDITIONAL_EVIDENCE_REQUIRED: 'Additional or clearer evidence requested',
    FIELD_VERIFICATION_REVIEW_REQUIRED: 'Pending human review of doubtful evidence',
    FIELD_VERIFICATION_REJECTED: 'Evidence rejected — replacement & fresh verification required',
    ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER: 'Additional evidence requested by reviewer',
    FIELD_VERIFICATION_REASSIGNED: 'Evidence review reassigned — fresh review required',
    DETERMINISTIC_FORENSIC_OVERRIDE: 'Deterministic forensic conflict overrode advisory AI text',
    PRIOR_REJECTION_STILL_ACTIVE: 'Prior reviewer rejection remains active for this unchanged pair',
    GPS_MISMATCH_BEFORE_AFTER: 'GPS location mismatch between BEFORE and AFTER photos',
    GPS_MISMATCH_COMPLAINT_LOCATION: 'Photo GPS location differs from complaint area',
    GPS_OUTSIDE_DISTRICT_ENVELOPE: 'Photo GPS coordinates lie outside Nanded district',
    NEAR_DUPLICATE_HASH: 'Potential near-duplicate (resized or recompressed) photo',
    EXACT_SHA256: 'Exact duplicate photograph (identical file hash)',
    POTENTIAL_CROP_NCC: 'Potential cropped or zoomed copy detected',
    POTENTIAL_CROP_SUBHASH: 'Potential cropped region match detected',
    MISSING_CAPTURE_TIMESTAMP: 'Capture timestamp unavailable in photo metadata',
    MISSING_GPS_METADATA: 'GPS location unavailable in photo metadata',
    AFTER_IMAGE_QUALITY_LOW: 'AFTER photo quality or clarity appears insufficient',
    BEFORE_IMAGE_QUALITY_LOW: 'BEFORE photo quality or clarity appears insufficient',
    AI_UNCERTAINTY: 'AI visual assessment uncertainty',
    AI_VISION_BLOCKED_SENSITIVE: 'External AI skipped to protect sensitive evidence',
    AI_VISION_UNAVAILABLE: 'AI visual comparison unavailable',
    AI_VISION_FAILED: 'AI visual comparison failed safely',
    AI_REPAIR_CONSISTENT_ADVISORY: 'AI observation consistent with repair (advisory)',
    AI_VISUAL_MISMATCH: 'AI visual mismatch detected (advisory)',
    AI_NO_REPAIR_CHANGE_VISIBLE: 'AI did not observe visible repair changes',
    PROMPT_INJECTION_IN_EVIDENCE: 'Instruction-like text detected inside complaint or photo',
    SENSITIVE_CATEGORY: 'Sensitive category — mandatory human review',
    IDENTITY_HIDING_ENABLED: 'Identity masking enabled for citizen protection',
    LOW_CLASSIFICATION_CONFIDENCE: 'Low NLP classification confidence',
    SENSITIVE_POLICY_RESTRICTION_ACTIVE: 'Sensitive case policy restriction active',
    AI_CANNOT_CERTIFY_REPAIR: 'AI findings alone cannot certify repair',
    BEFORE_AFTER_IDENTICAL: 'BEFORE and AFTER images are identical',
    EXACT_REUSED_PHOTO: 'Potential reused photograph detected (exact match)',
    NEAR_DUPLICATE_REUSED_PHOTO: 'Potential resized or recompressed reused photo',
    POTENTIAL_CROPPED_COPY: 'Potential cropped copy detected',
    MISSING_EXIF_TIMESTAMP: 'Capture timestamp unavailable',
    MISSING_EXIF_GPS: 'Location metadata unavailable',
    GPS_DISTANCE_MISMATCH: 'Reported photo location differs substantially',
    LOW_IMAGE_QUALITY: 'Image quality may be insufficient',
    BEFORE_PHOTO_MISSING: 'Original BEFORE photo missing',
    AFTER_PHOTO_MISSING: 'Repair AFTER photo missing',
  },
};

const HI: FieldVerificationCopy = {
  sectionTitle: 'फ़ील्ड साक्ष्य और सत्यापन',
  sectionSubtitle: 'शिकायत संदर्भ, पहले/बाद की फ़ोटो और उपलब्ध मेटाडेटा की तुलना करें।',
  beforeLabel: 'पहले की फ़ोटो (मूल शिकायत)',
  afterLabel: 'बाद की फ़ोटो (मरम्मत के बाद)',
  uploadedBadge: 'उपलब्ध',
  missingBadge: 'अनुपस्थित',
  versionLabel: 'संस्करण',
  maskedMetadataNotice: 'गोपनीयता सुरक्षा के लिए मेटाडेटा छिपाया गया है।',
  noGpsLabel: 'स्थान की जानकारी उपलब्ध नहीं है',
  noTimestampLabel: 'फ़ोटो लेने का समय उपलब्ध नहीं है',
  gpsLabel: 'EXIF स्थान',
  capturedLabel: 'फ़ोटो समय (EXIF)',
  uploadedAtLabel: 'अपलोड समय',
  qualityIssuesLabel: 'गुणवत्ता संकेतक',
  imageUnavailable: 'फ़ोटो पूर्वावलोकन उपलब्ध नहीं है।',
  loadingImage: 'सुरक्षित फ़ोटो लोड हो रही है…',
  enlargeBtn: 'बड़ा देखें',
  closePreviewBtn: 'पूर्वावलोकन बंद करें',
  advisoryDisclaimer:
    'स्वचालित जांच और AI अवलोकन केवल सलाहकारी हैं और स्वयं यह प्रमाणित नहीं कर सकते कि मरम्मत वास्तव में हुई है। मेटाडेटा न होना या अस्पष्ट छवि अनिश्चितता दर्शाती है, कदाचार का प्रमाण नहीं।',
  aiUnavailableLabel: 'AI आकलन अनुपलब्ध (निर्धारित जांच सुरक्षित रखी गई)',
  aiBlockedPrivacyLabel: 'संवेदनशील साक्ष्य की सुरक्षा हेतु AI जांच छोड़ी गई',
  aiCompletedLabel: 'AI दृश्य तुलना पूर्ण',
  aiMockedLabel: 'AI दृश्य तुलना (मॉक परीक्षण मोड)',
  aiNotInvokedLabel: 'AI दृश्य तुलना अभी नहीं चली',
  evidencePolicyBadge: {
    before_after: 'सक्रिय नीति के अनुसार पहले और बाद की फ़ोटो आवश्यक',
    officer_note: 'अधिकारी टिप्पणी आवश्यक (फ़ोटो वैकल्पिक)',
    legacy_optional: 'पुरानी नीति के तहत फ़ोटो वैकल्पिक',
  },
  outcomes: {
    PLAUSIBLE_EVIDENCE: 'साक्ष्य सुसंगत प्रतीत होते हैं (सलाहकारी)',
    ADDITIONAL_EVIDENCE_REQUIRED: 'अतिरिक्त साक्ष्य आवश्यक',
    HUMAN_REVIEW_REQUIRED: 'मानव समीक्षा आवश्यक',
  },
  citizen: {
    title: 'मूल समस्या की फ़ोटो (पहले का साक्ष्य)',
    subtitle: 'समस्या की स्पष्ट JPEG, PNG या WebP फ़ोटो जोड़ें। यह निजी रूप से सुरक्षित रहती है।',
    deferredHint: 'शिकायत संदर्भ संख्या बनते ही चुनी गई फ़ोटो स्वतः अपलोड हो जाएगी।',
    requiredNote: 'अंतिम निस्तारण से पहले सक्रिय श्रेणी नीति के तहत आवश्यक।',
    optionalNote: 'इस श्रेणी के लिए वैकल्पिक, परंतु तेज़ सत्यापन में सहायक।',
    selectBtn: 'फ़ोटो चुनें',
    replaceBtn: 'फ़ोटो बदलें',
    removeBtn: 'हटाएँ',
    uploadBtn: 'फ़ोटो अपलोड करें',
    uploading: 'फ़ोटो अपलोड हो रही है…',
    uploadSuccess: 'फ़ोटो साक्ष्य सुरक्षित रूप से सहेजा गया।',
    partialFailureTitle: 'शिकायत दर्ज हुई — फ़ोटो अपलोड विफल',
    partialFailureBody:
      'आपकी शिकायत पहले से दर्ज हो चुकी है। नई शिकायत बनाए बिना नीचे से पुनः फ़ोटो अपलोड करें।',
    retryUploadBtn: 'फ़ोटो पुनः अपलोड करें',
    existingTitle: 'अपलोड किए गए साक्ष्य',
    noExisting: 'अभी कोई फ़ोटो साक्ष्य अपलोड नहीं किया गया है।',
    maxConstraints: 'स्वीकृत: JPEG, PNG, WebP · अधिकतम 5 MB · अधिकतम 20 MP',
    errors: {
      UNSUPPORTED_TYPE: 'केवल JPEG, PNG और WebP छवियाँ स्वीकार्य हैं।',
      FILE_TOO_LARGE: 'फ़ोटो 5 MB सीमा से बड़ी है।',
      EMPTY_FILE: 'चुनी गई फ़ाइल खाली है।',
    },
  },
  officer: {
    panelTitle: 'फ़ील्ड सत्यापन और एंटी-स्पूफ़िंग (विस्तार 04)',
    panelSubtitle: 'पहले/बाद की फ़ोटो, पुनः उपयोग/क्रॉप संकेतक और स्थान/समय मेटाडेटा की जांच करें।',
    uploadBeforeBtn: 'पहले की फ़ोटो अपलोड करें',
    uploadAfterBtn: 'मरम्मत बाद की फ़ोटो अपलोड करें',
    replacePhotoBtn: 'बदलें (नया संस्करण)',
    uploadingPhoto: 'अपलोड हो रहा है…',
    runVerificationBtn: 'फ़ील्ड सत्यापन चलाएँ',
    runningVerification: 'सत्यापन हो रहा है…',
    refreshBtn: 'ताज़ा करें',
    gateAllowedTitle: 'निस्तारण गेट: साक्ष्य जांच पूर्ण (सलाहकारी)',
    gateBlockedTitle: 'निस्तारण गेट अवरुद्ध है',
    gateInvalidatedNote: 'पिछले सत्यापन के बाद साक्ष्य बदले गए हैं। पूर्व स्वीकृतियाँ अमान्य हैं; पुनः सत्यापन चलाएँ।',
    gateReviewPendingNote: 'वर्तमान साक्ष्य संस्करण के लिए अधिकृत मानव समीक्षक का निर्णय लंबित है।',
    gateRejectedNote: 'समीक्षक द्वारा साक्ष्य अस्वीकार किया गया। निस्तारण से पहले नया साक्ष्य अपलोड कर पुनः सत्यापन चलाएँ।',
    gateInfoRequestedNote: 'समीक्षक ने निस्तारण से पहले अतिरिक्त या स्पष्ट साक्ष्य मांगा है।',
    gateReassignedNote: 'साक्ष्य समीक्षा पुनः आवंटित की गई है; नया साक्ष्य और पुनः सत्यापन आवश्यक है।',
    gateApprovedNote: 'वर्तमान साक्ष्य जोड़ी समीक्षक द्वारा स्वीकृत है (अंतिम निस्तारण मैनुअल रहेगा)।',
    reviewHistoryTitle: 'समीक्षक निर्णय',
    matchedTitle: 'मेल खाने वाले संकेतक',
    changedTitle: 'देखे गए परिवर्तन',
    suspiciousTitle: 'समीक्षा आवश्यक (संभावित पुनः उपयोग / अंतर)',
    uncertainTitle: 'अनिश्चित / सीमित जानकारी',
    missingTitle: 'अनुपस्थित साक्ष्य',
    similarityTitle: 'समानता और संभावित पुनः उपयोग जांच',
    recommendedActionLabel: 'सुझाई गई अगली कार्रवाई',
    distanceBeforeAfterLabel: 'पहले और बाद के GPS के बीच दूरी',
    distanceReferenceLabel: 'शिकायत स्थान से दूरी',
    aiStatusLabel: 'विज़ुअल AI स्थिति',
    noVerificationYet: 'इस शिकायत के लिए अभी फ़ील्ड सत्यापन नहीं चलाया गया है।',
    requestMoreTitle: 'अतिरिक्त साक्ष्य का अनुरोध करें',
    requestMorePlaceholder: 'स्पष्ट करें कि कौन सी स्पष्ट फ़ोटो या प्रमाण आवश्यक है (कम से कम 5 अक्षर)…',
    requestMoreBtn: 'साक्ष्य अनुरोध दर्ज करें',
    requestMoreSuccess: 'अतिरिक्त साक्ष्य अनुरोध दर्ज हुआ। शिकायत बंद नहीं की गई।',
    historyTitle: 'साक्ष्य और सत्यापन इतिहास',
    historyEmpty: 'कोई पिछला संस्करण उपलब्ध नहीं है।',
    activeTag: 'सक्रिय',
    supersededTag: 'प्रतिस्थापित',
    verificationErrorFallback: 'अभी सत्यापन नहीं चल सका। कोई नकली परिणाम नहीं बनाया गया।',
    uploadErrorFallback: 'साक्ष्य फ़ोटो अपलोड नहीं हो सकी।',
  },
  reviewer: {
    cardTitle: 'फ़ील्ड साक्ष्य समीक्षा (विस्तार 04)',
    cardSubtitle: 'इस सत्यापन ID से जुड़ी सटीक पहले/बाद की फ़ोटो जोड़ी की समीक्षा करें।',
    pinnedVersionLabel: 'जुड़ा हुआ सत्यापन',
    reasonLabel: 'समीक्षक निर्णय का कारण (कम से कम 5 अक्षर)',
    reasonPlaceholder: 'लिखें कि यह साक्ष्य स्वीकार, अधिक साक्ष्य हेतु रोका या अस्वीकार क्यों किया गया…',
    reasonTooShort: 'कृपया अपने निर्णय का कारण कम से कम 5 अक्षरों में लिखें।',
    approveBtn: 'साक्ष्य जोड़ी स्वीकृत करें',
    infoRequestedBtn: 'अतिरिक्त साक्ष्य मांगें',
    rejectBtn: 'अपर्याप्त साक्ष्य अस्वीकार करें',
    decisionSaved: 'साक्ष्य समीक्षा निर्णय दर्ज हो गया।',
    staleConflictRefreshed:
      'साक्ष्य या सत्यापन बदल गया है (HTTP 409)। नवीनतम स्थिति लोड कर दी गई है — कृपया पुनः समीक्षा करें।',
    sensitiveHoldNote:
      'संवेदनशील या नीतिगत रोक सक्रिय है। साक्ष्य स्वीकृत करने से अन्य रोक स्वतः समाप्त नहीं होती।',
    noAutoCloseNotice: 'साक्ष्य स्वीकृति से शिकायत स्वतः बंद नहीं होती।',
    noVerificationFound: 'इस शिकायत से अभी कोई फ़ील्ड सत्यापन रिकॉर्ड नहीं जुड़ा है।',
    unauthorizedNotice: 'केवल अधिकृत HUMAN_REVIEWER या जिला प्रशासक साक्ष्य निर्णय दर्ज कर सकते हैं।',
    decisionLockedTitle: 'इस सत्यापन के लिए निर्णय पहले से दर्ज है',
    decisionLockedHint: 'एक ही सत्यापन ID पर दोबारा निर्णय की अनुमति नहीं है। पुनः समीक्षा हेतु नया साक्ष्य अपलोड कर सत्यापन चलाएँ।',
    requestTargetLabel: 'अतिरिक्त साक्ष्य किससे मांगें',
    requestTargetOfficerAfter: 'फ़ील्ड अधिकारी (मरम्मत बाद की नई फ़ोटो)',
    requestTargetCitizenBefore: 'नागरिक (मूल शिकायत की पहले वाली फ़ोटो)',
    requestTargetBoth: 'नागरिक और फ़ील्ड अधिकारी दोनों',
    evidenceBlockedResolveNote: 'सामान्य रूटिंग स्वीकृत है, लेकिन फ़ील्ड साक्ष्य गेट के कारण निस्तारण/बंद करना अवरुद्ध है।',
    routingApprovedLabel: 'रूटिंग समीक्षा',
    classificationConfidenceNote: 'वर्गीकरण विश्वास स्तर',
    currentReviewBadge: 'वर्तमान समीक्षा',
    historicalReviewBadge: 'पिछली समीक्षा · केवल पठनीय',
    historicalReadOnlyNote:
      'इस शिकायत के लिए नई समीक्षा उपलब्ध है। यह केवल ऑडिट इतिहास के लिए है; निर्णय अक्षम हैं।',
    historicalNoLinkedSnapshot:
      'इस ऐतिहासिक समीक्षा से कोई संग्रहित फ़ील्ड सत्यापन रिकॉर्ड सीधे नहीं जुड़ा है।',
  },
  reasonCodes: {
    FIELD_EVIDENCE_REVIEW_REQUIRED: 'फ़ील्ड साक्ष्य के लिए मानव समीक्षा आवश्यक',
    MANDATORY_BEFORE_AFTER_EVIDENCE_MISSING: 'आवश्यक पहले/बाद की फ़ोटो अनुपस्थित',
    FIELD_VERIFICATION_NOT_RUN: 'फ़ील्ड सत्यापन अभी नहीं चलाया गया',
    EVIDENCE_UPDATED_REVERIFICATION_REQUIRED: 'साक्ष्य बदला गया — पुनः सत्यापन आवश्यक',
    ADDITIONAL_EVIDENCE_REQUIRED: 'अतिरिक्त या स्पष्ट साक्ष्य मांगा गया',
    FIELD_VERIFICATION_REVIEW_REQUIRED: 'संदेहास्पद साक्ष्य की मानव समीक्षा लंबित',
    FIELD_VERIFICATION_REJECTED: 'साक्ष्य अस्वीकार — नया साक्ष्य व पुनः सत्यापन आवश्यक',
    ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER: 'समीक्षक द्वारा अतिरिक्त साक्ष्य मांगा गया',
    FIELD_VERIFICATION_REASSIGNED: 'साक्ष्य समीक्षा पुनः आवंटित — नई समीक्षा आवश्यक',
    DETERMINISTIC_FORENSIC_OVERRIDE: 'निर्धारित फ़ोरेंसिक विरोध ने AI सलाह को अधिरोहित किया',
    PRIOR_REJECTION_STILL_ACTIVE: 'अपरिवर्तित साक्ष्य जोड़ी के लिए पूर्व अस्वीकृति सक्रिय है',
    SENSITIVE_POLICY_RESTRICTION_ACTIVE: 'संवेदनशील नीति प्रतिबंध सक्रिय',
    AI_CANNOT_CERTIFY_REPAIR: 'केवल AI निष्कर्ष मरम्मत प्रमाणित नहीं कर सकते',
    BEFORE_AFTER_IDENTICAL: 'पहले और बाद की फ़ोटो बिल्कुल समान हैं',
    EXACT_REUSED_PHOTO: 'पुनः उपयोग की गई फ़ोटो का संभावित मिलान',
    NEAR_DUPLICATE_REUSED_PHOTO: 'संभावित आकार/संपीड़न बदली हुई पुरानी फ़ोटो',
    POTENTIAL_CROPPED_COPY: 'संभावित क्रॉप की गई प्रति का पता चला',
    MISSING_EXIF_TIMESTAMP: 'फ़ोटो समय उपलब्ध नहीं',
    MISSING_EXIF_GPS: 'स्थान मेटाडेटा उपलब्ध नहीं',
    GPS_DISTANCE_MISMATCH: 'फ़ोटो स्थान में बड़ा अंतर पाया गया',
    LOW_IMAGE_QUALITY: 'छवि गुणवत्ता अपर्याप्त हो सकती है',
    BEFORE_PHOTO_MISSING: 'मूल पहले की फ़ोटो अनुपस्थित',
    AFTER_PHOTO_MISSING: 'मरम्मत बाद की फ़ोटो अनुपस्थित',
  },
};

const MR: FieldVerificationCopy = {
  sectionTitle: 'फील्ड पुरावे आणि पडताळणी',
  sectionSubtitle: 'तक्रार संदर्भ, पूर्वी/नंतरचे फोटो आणि उपलब्ध मेटाडेटाची तुलना करा.',
  beforeLabel: 'पूर्वीचा फोटो (मूळ तक्रार)',
  afterLabel: 'नंतरचा फोटो (दुरुस्तीनंतर)',
  uploadedBadge: 'उपलब्ध',
  missingBadge: 'अनुपस्थित',
  versionLabel: 'आवृत्ती',
  maskedMetadataNotice: 'गोपनीयता संरक्षणासाठी मेटाडेटा लपवलेला आहे.',
  noGpsLabel: 'स्थान माहिती उपलब्ध नाही',
  noTimestampLabel: 'फोटो काढण्याची वेळ उपलब्ध नाही',
  gpsLabel: 'EXIF स्थान',
  capturedLabel: 'फोटो वेळ (EXIF)',
  uploadedAtLabel: 'अपलोड वेळ',
  qualityIssuesLabel: 'गुणवत्ता निर्देशक',
  imageUnavailable: 'फोटो पूर्वावलोकन उपलब्ध नाही.',
  loadingImage: 'सुरक्षित फोटो लोड होत आहे…',
  enlargeBtn: 'मोठा पहा',
  closePreviewBtn: 'पूर्वावलोकन बंद करा',
  advisoryDisclaimer:
    'स्वयंचलित तपासणी आणि AI निरीक्षणे केवळ सल्लागार आहेत आणि दुरुस्ती प्रत्यक्षात झाल्याचे स्वतः प्रमाणित करू शकत नाहीत. मेटाडेटा नसणे किंवा अस्पष्ट फोटो अनिश्चितता दर्शवतो, गैरव्यवहाराचा पुरावा नाही.',
  aiUnavailableLabel: 'AI मूल्यांकन अनुपलब्ध (निर्धारित तपासण्या अबाधित)',
  aiBlockedPrivacyLabel: 'संवेदनशील पुराव्यांच्या सुरक्षिततेसाठी AI तपासणी वगळली',
  aiCompletedLabel: 'AI दृश्य तुलना पूर्ण',
  aiMockedLabel: 'AI दृश्य तुलना (मॉक चाचणी मोड)',
  aiNotInvokedLabel: 'AI दृश्य तुलना अद्याप चालवली नाही',
  evidencePolicyBadge: {
    before_after: 'सक्रिय धोरणानुसार पूर्वी आणि नंतरचे फोटो आवश्यक',
    officer_note: 'अधिकारी नोंद आवश्यक (फोटो ऐच्छिक)',
    legacy_optional: 'जुन्या धोरणानुसार फोटो ऐच्छिक',
  },
  outcomes: {
    PLAUSIBLE_EVIDENCE: 'पुरावे सुसंगत दिसतात (सल्लागार)',
    ADDITIONAL_EVIDENCE_REQUIRED: 'अतिरिक्त पुरावे आवश्यक',
    HUMAN_REVIEW_REQUIRED: 'मानवी पुनरावलोकन आवश्यक',
  },
  citizen: {
    title: 'मूळ समस्येचा फोटो (पूर्वीचा पुरावा)',
    subtitle: 'समस्येचा स्पष्ट JPEG, PNG किंवा WebP फोटो जोडा. तो खाजगीरीत्या सुरक्षित ठेवला जातो.',
    deferredHint: 'तक्रार संदर्भ क्रमांक तयार होताच निवडलेला फोटो आपोआप अपलोड होईल.',
    requiredNote: 'अंतिम निवारणापूर्वी सक्रिय प्रवर्ग धोरणानुसार आवश्यक.',
    optionalNote: 'या प्रवर्गासाठी ऐच्छिक, पण जलद पडताळणीस उपयुक्त.',
    selectBtn: 'फोटो निवडा',
    replaceBtn: 'फोटो बदला',
    removeBtn: 'काढा',
    uploadBtn: 'फोटो अपलोड करा',
    uploading: 'फोटो अपलोड होत आहे…',
    uploadSuccess: 'फोटो पुरावा सुरक्षितपणे जतन झाला.',
    partialFailureTitle: 'तक्रार नोंदवली गेली — फोटो अपलोड अयशस्वी',
    partialFailureBody:
      'तुमची तक्रार आधीच नोंदवली गेली आहे. नवीन तक्रार तयार न करता खाली फोटो पुन्हा अपलोड करा.',
    retryUploadBtn: 'फोटो पुन्हा अपलोड करा',
    existingTitle: 'अपलोड केलेले पुरावे',
    noExisting: 'अद्याप कोणतेही फोटो पुरावे अपलोड केलेले नाहीत.',
    maxConstraints: 'स्वीकार्य: JPEG, PNG, WebP · कमाल 5 MB · कमाल 20 MP',
    errors: {
      UNSUPPORTED_TYPE: 'फक्त JPEG, PNG आणि WebP प्रतिमा स्वीकारल्या जातात.',
      FILE_TOO_LARGE: 'फोटो 5 MB मर्यादेपेक्षा मोठा आहे.',
      EMPTY_FILE: 'निवडलेली फाइल रिकामी आहे.',
    },
  },
  officer: {
    panelTitle: 'फील्ड पडताळणी आणि अँटी-स्पूफिंग (विस्तार 04)',
    panelSubtitle: 'पूर्वी/नंतरचे फोटो, पुनर्वापर/क्रॉप निर्देशक आणि स्थान/वेळ मेटाडेटाची तपासणी करा.',
    uploadBeforeBtn: 'पूर्वीचा फोटो अपलोड करा',
    uploadAfterBtn: 'दुरुस्तीनंतरचा फोटो अपलोड करा',
    replacePhotoBtn: 'बदला (नवी आवृत्ती)',
    uploadingPhoto: 'अपलोड होत आहे…',
    runVerificationBtn: 'फील्ड पडताळणी चालवा',
    runningVerification: 'पडताळणी सुरू आहे…',
    refreshBtn: 'ताजे करा',
    gateAllowedTitle: 'निवारण गेट: पुरावे तपासण्या पूर्ण (सल्लागार)',
    gateBlockedTitle: 'निवारण गेट अडवलेले आहे',
    gateInvalidatedNote: 'मागील पडताळणीनंतर पुरावे बदलले आहेत. पूर्वीच्या मंजुऱ्या अवैध आहेत; पुन्हा पडताळणी चालवा.',
    gateReviewPendingNote: 'सध्याच्या पुरावा आवृत्तीसाठी अधिकृत मानवी समीक्षकाचा निर्णय प्रलंबित आहे.',
    gateRejectedNote: 'समीक्षकाने पुरावा नाकारला आहे. निवारणापूर्वी नवीन पुरावा अपलोड करून पुन्हा पडताळणी चालवा.',
    gateInfoRequestedNote: 'समीक्षकाने निवारणापूर्वी अतिरिक्त किंवा स्पष्ट पुरावे मागितले आहेत.',
    gateReassignedNote: 'पुरावा पुनरावलोकन पुन्हा सोपवले आहे; नवीन पुरावे व पडताळणी आवश्यक आहे.',
    gateApprovedNote: 'सध्याची पुरावा जोडी समीक्षकाने मंजूर केली आहे (निवारण मॅन्युअलच राहील).',
    reviewHistoryTitle: 'समीक्षक निर्णय',
    matchedTitle: 'जुळणारे निर्देशक',
    changedTitle: 'दिसून आलेले बदल',
    suspiciousTitle: 'पुनरावलोकन आवश्यक (संभाव्य पुनर्वापर / तफावत)',
    uncertainTitle: 'अनिश्चित / मर्यादित माहिती',
    missingTitle: 'अनुपस्थित पुरावे',
    similarityTitle: 'समानता व संभाव्य पुनर्वापर तपासण्या',
    recommendedActionLabel: 'सुचवलेली पुढील कृती',
    distanceBeforeAfterLabel: 'पूर्वी व नंतरच्या GPS मधील अंतर',
    distanceReferenceLabel: 'तक्रार स्थानापासूनचे अंतर',
    aiStatusLabel: 'व्हिज्युअल AI स्थिती',
    noVerificationYet: 'या तक्रारीसाठी अद्याप फील्ड पडताळणी चालवलेली नाही.',
    requestMoreTitle: 'अतिरिक्त पुराव्यांची विनंती करा',
    requestMorePlaceholder: 'कोणता स्पष्ट फोटो किंवा पूरक पुरावा आवश्यक आहे ते लिहा (किमान 5 अक्षरे)…',
    requestMoreBtn: 'पुरावा विनंती नोंदवा',
    requestMoreSuccess: 'अतिरिक्त पुरावा विनंती नोंदवली गेली. तक्रार बंद केली नाही.',
    historyTitle: 'पुरावे आणि पडताळणी इतिहास',
    historyEmpty: 'पूर्वीच्या आवृत्त्या उपलब्ध नाहीत.',
    activeTag: 'सक्रिय',
    supersededTag: 'बदललेले',
    verificationErrorFallback: 'सध्या पडताळणी चालवता आली नाही. कोणताही खोटा निष्कर्ष तयार केलेला नाही.',
    uploadErrorFallback: 'पुरावा फोटो अपलोड करता आला नाही.',
  },
  reviewer: {
    cardTitle: 'फील्ड पुरावा पुनरावलोकन (विस्तार 04)',
    cardSubtitle: 'या पडताळणी ID शी जोडलेल्या अचूक पूर्वी/नंतरच्या फोटो जोडीचे पुनरावलोकन करा.',
    pinnedVersionLabel: 'जोडलेली पडताळणी',
    reasonLabel: 'समीक्षक निर्णयाचे कारण (किमान 5 अक्षरे)',
    reasonPlaceholder: 'ही फोटो जोडी का स्वीकारली, अधिक पुरावे का मागितले किंवा नाकारली ते नोंदवा…',
    reasonTooShort: 'कृपया निर्णयाचे कारण किमान 5 अक्षरांत नोंदवा.',
    approveBtn: 'फोटो जोडी मंजूर करा',
    infoRequestedBtn: 'अतिरिक्त पुरावे मागा',
    rejectBtn: 'अपुरे पुरावे नाकारा',
    decisionSaved: 'पुरावा पुनरावलोकन निर्णय नोंदवला गेला.',
    staleConflictRefreshed:
      'पुरावे किंवा पडताळणी बदलली आहे (HTTP 409). ताजी स्थिती लोड केली आहे — कृपया पुन्हा तपासा.',
    sensitiveHoldNote:
      'संवेदनशील किंवा धोरणात्मक निर्बंध सक्रिय आहेत. पुरावा मंजूर केल्याने इतर निर्बंध आपोआप हटत नाहीत.',
    noAutoCloseNotice: 'पुरावा मंजुरीमुळे तक्रार आपोआप बंद होत नाही.',
    noVerificationFound: 'या तक्रारीसाठी अद्याप फील्ड पडताळणी नोंद उपलब्ध नाही.',
    unauthorizedNotice: 'फक्त अधिकृत HUMAN_REVIEWER किंवा जिल्हा प्रशासक पुरावा निर्णय नोंदवू शकतात.',
    decisionLockedTitle: 'या पडताळणीसाठी निर्णय आधीच नोंदवला आहे',
    decisionLockedHint: 'एकाच पडताळणी ID वर पुन्हा निर्णय देता येत नाही. पुन्हा पुनरावलोकनासाठी नवीन पुरावे अपलोड करून पडताळणी चालवा.',
    requestTargetLabel: 'अतिरिक्त पुरावे कोणाकडे मागायचे',
    requestTargetOfficerAfter: 'फील्ड अधिकारी (दुरुस्तीनंतरचा नवीन फोटो)',
    requestTargetCitizenBefore: 'नागरिक (मूळ तक्रारीचा पूर्वीचा फोटो)',
    requestTargetBoth: 'नागरिक आणि फील्ड अधिकारी दोघेही',
    evidenceBlockedResolveNote: 'सामान्य रूटिंग मंजूर आहे, पण फील्ड पुरावा गेटमुळे निवारण/बंद करणे अडवले आहे.',
    routingApprovedLabel: 'रूटिंग पुनरावलोकन',
    classificationConfidenceNote: 'वर्गीकरण आत्मविश्वास स्तर',
    currentReviewBadge: 'सध्याचे पुनरावलोकन',
    historicalReviewBadge: 'पूर्वीचे पुनरावलोकन · फक्त वाचण्यासाठी',
    historicalReadOnlyNote:
      'या तक्रारीसाठी नवीन पुनरावलोकन उपलब्ध आहे. हे केवळ ऑडिट इतिहासासाठी आहे; निर्णय अक्षम केले आहेत.',
    historicalNoLinkedSnapshot:
      'या ऐतिहासिक पुनरावलोकनाशी कोणताही संग्रहित फील्ड पडताळणी स्नॅपशॉट थेट जोडलेला नाही.',
  },
  reasonCodes: {
    FIELD_EVIDENCE_REVIEW_REQUIRED: 'फील्ड पुराव्यासाठी मानवी पुनरावलोकन आवश्यक',
    MANDATORY_BEFORE_AFTER_EVIDENCE_MISSING: 'आवश्यक पूर्वी/नंतरचे फोटो अनुपस्थित',
    FIELD_VERIFICATION_NOT_RUN: 'फील्ड पडताळणी अद्याप चालवलेली नाही',
    EVIDENCE_UPDATED_REVERIFICATION_REQUIRED: 'पुरावे बदलले — पुन्हा पडताळणी आवश्यक',
    ADDITIONAL_EVIDENCE_REQUIRED: 'अतिरिक्त किंवा स्पष्ट पुरावे मागवले',
    FIELD_VERIFICATION_REVIEW_REQUIRED: 'संशयित पुराव्याचे मानवी पुनरावलोकन प्रलंबित',
    FIELD_VERIFICATION_REJECTED: 'पुरावा नाकारला — नवीन पुरावे व पुन्हा पडताळणी आवश्यक',
    ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER: 'समीक्षकाने अतिरिक्त पुरावे मागितले',
    FIELD_VERIFICATION_REASSIGNED: 'पुरावा पुनरावलोकन पुन्हा सोपवले — नवीन पुनरावलोकन आवश्यक',
    DETERMINISTIC_FORENSIC_OVERRIDE: 'निर्धारित फॉरेन्सिक विसंगतीने AI सल्ल्यावर मात केली',
    PRIOR_REJECTION_STILL_ACTIVE: 'अपरिवर्तित पुरावा जोडीसाठी पूर्वीची नकारणी सक्रिय आहे',
    SENSITIVE_POLICY_RESTRICTION_ACTIVE: 'संवेदनशील धोरण निर्बंध सक्रिय',
    AI_CANNOT_CERTIFY_REPAIR: 'फक्त AI निष्कर्ष दुरुस्ती प्रमाणित करू शकत नाहीत',
    BEFORE_AFTER_IDENTICAL: 'पूर्वी आणि नंतरचे फोटो एकसारखेच आहेत',
    EXACT_REUSED_PHOTO: 'पुनर्वापर केलेला फोटो आढळण्याची शक्यता',
    NEAR_DUPLICATE_REUSED_PHOTO: 'संभाव्य आकार/कॉम्प्रेशन बदललेला जुना फोटो',
    POTENTIAL_CROPPED_COPY: 'संभाव्य क्रॉप केलेली प्रत आढळली',
    MISSING_EXIF_TIMESTAMP: 'फोटोची वेळ उपलब्ध नाही',
    MISSING_EXIF_GPS: 'स्थान मेटाडेटा उपलब्ध नाही',
    GPS_DISTANCE_MISMATCH: 'फोटोच्या स्थानात मोठी तफावत आढळली',
    LOW_IMAGE_QUALITY: 'फोटोची गुणवत्ता अपुरी असू शकते',
    BEFORE_PHOTO_MISSING: 'मूळ पूर्वीचा फोटो अनुपस्थित',
    AFTER_PHOTO_MISSING: 'दुरुस्तीनंतरचा फोटो अनुपस्थित',
  },
};

export const FIELD_VERIFICATION_COPY: Record<SupportedLanguage, FieldVerificationCopy> = {
  en: EN,
  hi: HI,
  mr: MR,
};

export function getFieldVerificationCopy(lang: SupportedLanguage): FieldVerificationCopy {
  return FIELD_VERIFICATION_COPY[lang] ?? EN;
}

export function formatVerificationReasonCode(code: string, lang: SupportedLanguage): string {
  const copy = getFieldVerificationCopy(lang);
  if (copy.reasonCodes[code]) {
    return copy.reasonCodes[code];
  }
  const ACRONYMS: Record<string, string> = {
    ai: 'AI',
    gps: 'GPS',
    exif: 'EXIF',
    sha256: 'SHA-256',
    ncc: 'NCC',
    nlp: 'NLP',
    sla: 'SLA',
    e04: 'E04',
    id: 'ID',
  };
  return code
    .replace(/_/g, ' ')
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((word, idx) => ACRONYMS[word] ?? (idx === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(' ');
}

export function formatAiAssessmentStatus(
  status: string,
  lang: SupportedLanguage
): string {
  const copy = getFieldVerificationCopy(lang);
  switch (status) {
    case 'COMPLETED':
      return copy.aiCompletedLabel;
    case 'MOCKED':
      return copy.aiMockedLabel;
    case 'BLOCKED_PRIVACY':
      return copy.aiBlockedPrivacyLabel;
    case 'UNAVAILABLE_FALLBACK':
    case 'FAILED_FALLBACK':
      return copy.aiUnavailableLabel;
    default:
      return copy.aiNotInvokedLabel;
  }
}
