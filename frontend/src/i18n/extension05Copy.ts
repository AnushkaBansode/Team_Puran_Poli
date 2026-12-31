import type { OfflineOutboxItem, SupportedLanguage } from '../types/grievance';

export interface Extension05Copy {
  connectivity: {
    regionLabel: string;
    online: string;
    offline: string;
    savedLocally: string;
    pending: string;
    syncing: string;
    syncNow: string;
    retry: string;
    discard: string;
    queuedTitle: string;
    capturedAt: string;
    states: Record<OfflineOutboxItem['syncState'], string>;
  };
  dashboardOffline: {
    draftBannerTitle: string;
    draftBannerSubtitle: string;
    resumeDraftButton: string;
    actionNeededTitle: string;
    actionNeededSubtitle: string;
    respondNowButton: string;
    awaitingResponseBadge: string;
    followUpStageLabel: string;
  };
  clarification: {
    sectionTitle: string;
    sectionSubtitle: string;
    officerPromptLabel: string;
    defaultPrompt: string;
    requestedSinceLabel: string;
    nextFollowUpLabel: string;
    prolongedNotice: string;
    responseLabel: string;
    responsePlaceholder: string;
    evidenceNoteLabel: string;
    evidenceNotePlaceholder: string;
    additionalFieldsTitle: string;
    submitButton: string;
    submittingButton: string;
    validationMinLength: string;
    offlineBlockedHint: string;
    submitErrorFallback: string;
    submittedBanner: string;
    resumedStatusLabel: string;
    replayedNotice: string;
    historyTitle: string;
    noHistoryYet: string;
    stagePrefix: string;
    respondedLabel: string;
    eventLabels: Record<string, string>;
  };
  oversight: {
    title: string;
    subtitle: string;
    refreshButton: string;
    sweepButton: string;
    sweepingButton: string;
    sweepSummaryPrefix: string;
    sweepScanned: string;
    sweepFirstReminders: string;
    sweepSecondReminders: string;
    sweepProlonged: string;
    sweepSkippedProtected: string;
    sweepErrors: string;
    kpiTotal: string;
    kpiAwaiting: string;
    kpiReminders: string;
    kpiProlonged: string;
    filterDepartmentLabel: string;
    filterDepartmentAll: string;
    filterSilenceLabel: string;
    filterSilenceAll: string;
    filterStageLabel: string;
    filterStageAll: string;
    emptyState: string;
    loadErrorFallback: string;
    sweepErrorFallback: string;
    colTicket: string;
    colDepartmentCategory: string;
    colWaitingDuration: string;
    colLastResponse: string;
    colStage: string;
    colNextFollowUp: string;
    colSilenceState: string;
    colAction: string;
    inspectTicket: string;
    noResponseYet: string;
    noFollowUpScheduled: string;
    stageLabel: string;
    silenceStates: Record<string, string>;
    hoursSuffix: string;
    daysSuffix: string;
    justNow: string;
  };
}

export const EXTENSION05_COPY: Record<SupportedLanguage, Extension05Copy> = {
  en: {
    connectivity: {
      regionLabel: 'Connectivity and offline sync status',
      online: 'Online',
      offline: 'Offline Mode',
      savedLocally: 'Draft saved locally',
      pending: 'Pending sync',
      syncing: 'Syncing queue...',
      syncNow: 'Sync Now',
      retry: 'Retry',
      discard: 'Discard',
      queuedTitle: 'Offline Outbox Queue',
      capturedAt: 'Captured',
      states: {
        PENDING_SYNC: 'PENDING_SYNC',
        SYNCING: 'SYNCING',
        SYNCED: 'SYNCED',
        SYNC_FAILED: 'SYNC_FAILED',
      },
    },
    dashboardOffline: {
      draftBannerTitle: 'Saved Offline Draft (SAVED_LOCALLY)',
      draftBannerSubtitle: 'Your unfinished grievance intake draft is stored safely on this device.',
      resumeDraftButton: 'Resume Offline Draft',
      actionNeededTitle: 'Action Needed — Officer Clarification Requested',
      actionNeededSubtitle:
        'An officer or reviewer requested additional details to continue resolving your grievance.',
      respondNowButton: 'Respond Now',
      awaitingResponseBadge: 'Awaiting Your Response',
      followUpStageLabel: 'Follow-up Stage',
    },
    clarification: {
      sectionTitle: 'Clarification Requested — Citizen Response Needed',
      sectionSubtitle:
        'Submit your clarification below to resume review without creating a duplicate grievance.',
      officerPromptLabel: 'Latest Request from Department / Reviewer',
      defaultPrompt:
        'Please share updated details, location landmarks, or verification notes so the department can proceed.',
      requestedSinceLabel: 'Waiting since',
      nextFollowUpLabel: 'Next scheduled follow-up',
      prolongedNotice:
        'Marked for supervisor attention due to prolonged response delay. Your ticket remains open and active.',
      responseLabel: 'Your Clarification Response',
      responsePlaceholder:
        'Describe the current situation, exact spot, or additional clarification requested by the officer...',
      evidenceNoteLabel: 'Optional Supporting Note / Reference',
      evidenceNotePlaceholder: 'Landmark, receipt number, or document reference (optional)',
      additionalFieldsTitle: 'Required Policy Clarification Fields',
      submitButton: 'Submit Clarification Response',
      submittingButton: 'Submitting Response...',
      validationMinLength: 'Please enter at least 3 characters describing your clarification.',
      offlineBlockedHint:
        'You appear to be offline. Reconnect to the network and tap Submit again (your idempotency token is preserved).',
      submitErrorFallback: 'Unable to submit clarification response right now. Please try again.',
      submittedBanner: 'Clarification response submitted successfully.',
      resumedStatusLabel: 'Updated status',
      replayedNotice: 'Already recorded earlier via safe idempotent retry.',
      historyTitle: 'Reminder & Follow-Up History',
      noHistoryYet: 'No automated follow-up reminders have been triggered yet.',
      stagePrefix: 'Stage',
      respondedLabel: 'Responded',
      eventLabels: {
        REMINDER_1: 'First Reminder Sent',
        FINAL_NOTICE: 'Second / Final Reminder Sent',
        SILENCE_ESCALATED: 'Prolonged Silence Flagged',
        CITIZEN_RESPONDED: 'Citizen Responded',
        OFFLINE_SYNCED: 'Synced from Offline Outbox',
      },
    },
    oversight: {
      title: 'Silent Citizens & Follow-Up Oversight',
      subtitle:
        'Monitor grievances awaiting citizen clarification, automated reminder stages, and prolonged silence escalations.',
      refreshButton: 'Refresh List',
      sweepButton: 'Run Follow-Up Sweep',
      sweepingButton: 'Running Sweep...',
      sweepSummaryPrefix: 'Silent-citizen sweep complete:',
      sweepScanned: 'Scanned',
      sweepFirstReminders: '1st Reminders',
      sweepSecondReminders: '2nd Reminders',
      sweepProlonged: 'Prolonged Silence',
      sweepSkippedProtected: 'Protected Skipped',
      sweepErrors: 'Errors',
      kpiTotal: 'Tracked Follow-Ups',
      kpiAwaiting: 'Awaiting Initial Reply',
      kpiReminders: 'Reminders Dispatched',
      kpiProlonged: 'Prolonged Silence',
      filterDepartmentLabel: 'Department',
      filterDepartmentAll: 'All Departments',
      filterSilenceLabel: 'Silence Status',
      filterSilenceAll: 'All States',
      filterStageLabel: 'Reminder Stage',
      filterStageAll: 'All Stages',
      emptyState: 'No grievances currently match the silent-citizen follow-up filters.',
      loadErrorFallback: 'Unable to load silent-citizen follow-ups.',
      sweepErrorFallback: 'Failed to trigger silent-citizen follow-up sweep.',
      colTicket: 'Reference',
      colDepartmentCategory: 'Department & Category',
      colWaitingDuration: 'Waiting Duration',
      colLastResponse: 'Last Citizen Response',
      colStage: 'Stage',
      colNextFollowUp: 'Next Follow-Up',
      colSilenceState: 'Silence State',
      colAction: 'Inspect',
      inspectTicket: 'Open Case',
      noResponseYet: 'No reply recorded',
      noFollowUpScheduled: 'None scheduled',
      stageLabel: 'Stage',
      silenceStates: {
        NONE: 'Active',
        AWAITING_RESPONSE: 'Awaiting Response',
        REMINDER_SENT: 'Reminder 1 Sent',
        FINAL_NOTICE_SENT: 'Final Notice Sent',
        PROLONGED_SILENCE: 'Prolonged Silence',
        RESPONDED: 'Citizen Responded',
      },
      hoursSuffix: 'h waiting',
      daysSuffix: 'd waiting',
      justNow: 'Just started',
    },
  },
  hi: {
    connectivity: {
      regionLabel: 'कनेक्टिविटी और ऑफ़लाइन सिंक स्थिति',
      online: 'ऑनलाइन',
      offline: 'ऑफ़लाइन मोड',
      savedLocally: 'ड्राफ्ट स्थानीय रूप से सहेजा गया',
      pending: 'सिंक शेष',
      syncing: 'सिंक हो रहा है...',
      syncNow: 'अभी सिंक करें',
      retry: 'पुनः प्रयास करें',
      discard: 'हटाएं',
      queuedTitle: 'ऑफ़लाइन आउटबॉक्स कतार',
      capturedAt: 'दर्ज समय',
      states: {
        PENDING_SYNC: 'सिंक प्रतीक्षारत',
        SYNCING: 'सिंक हो रहा है',
        SYNCED: 'सिंक पूर्ण',
        SYNC_FAILED: 'सिंक विफल',
      },
    },
    dashboardOffline: {
      draftBannerTitle: 'सहेजा गया ऑफ़लाइन ड्राफ्ट (SAVED_LOCALLY)',
      draftBannerSubtitle: 'आपकी अधूरी शिकायत का ड्राफ्ट इस डिवाइस पर सुरक्षित सहेजा गया है।',
      resumeDraftButton: 'ऑफ़लाइन ड्राफ्ट जारी रखें',
      actionNeededTitle: 'कार्रवाई आवश्यक — अधिकारी ने स्पष्टीकरण मांगा है',
      actionNeededSubtitle:
        'आपकी शिकायत का समाधान जारी रखने के लिए विभाग ने अतिरिक्त जानकारी मांगी है।',
      respondNowButton: 'अभी उत्तर दें',
      awaitingResponseBadge: 'आपके उत्तर की प्रतीक्षा',
      followUpStageLabel: 'फ़ॉलो-अप चरण',
    },
    clarification: {
      sectionTitle: 'स्पष्टीकरण अनुरोध — नागरिक उत्तर आवश्यक',
      sectionSubtitle:
        'नई शिकायत बनाए बिना जांच फिर से शुरू करने के लिए नीचे अपना स्पष्टीकरण दर्ज करें।',
      officerPromptLabel: 'विभाग / समीक्षक का नवीनतम अनुरोध',
      defaultPrompt:
        'कृपया सटीक स्थान, वर्तमान स्थिति या आवश्यक विवरण साझा करें ताकि विभाग कार्रवाई कर सके।',
      requestedSinceLabel: 'प्रतीक्षा प्रारंभ',
      nextFollowUpLabel: 'अगला निर्धारित फ़ॉलो-अप',
      prolongedNotice:
        'लंबे समय तक उत्तर न मिलने के कारण पर्यवेक्षक के ध्यान हेतु चिह्नित। आपकी शिकायत खुली है।',
      responseLabel: 'आपका स्पष्टीकरण उत्तर',
      responsePlaceholder:
        'अधिकारी द्वारा मांगी गई जानकारी, सटीक स्थान या अद्यतन विवरण लिखें...',
      evidenceNoteLabel: 'अतिरिक्त संदर्भ / नोट (वैकल्पिक)',
      evidenceNotePlaceholder: 'लैंडमार्क, रसीद संख्या या दस्तावेज़ संदर्भ (वैकल्पिक)',
      additionalFieldsTitle: 'आवश्यक नीति स्पष्टीकरण फ़ील्ड',
      submitButton: 'स्पष्टीकरण भेजें',
      submittingButton: 'उत्तर भेजा जा रहा है...',
      validationMinLength: 'कृपया कम से कम 3 अक्षरों का स्पष्टीकरण लिखें।',
      offlineBlockedHint:
        'आप वर्तमान में ऑफ़लाइन हैं। नेटवर्क जुड़ने पर पुनः सबमिट करें (आपका आइडेंपोटेंसी टोकन सुरक्षित है)।',
      submitErrorFallback: 'अभी स्पष्टीकरण भेजना संभव नहीं है। कृपया पुनः प्रयास करें।',
      submittedBanner: 'स्पष्टीकरण सफलतापूर्वक दर्ज किया गया।',
      resumedStatusLabel: 'अद्यतन स्थिति',
      replayedNotice: 'सुरक्षित पुनः प्रयास द्वारा पहले से दर्ज किया जा चुका है।',
      historyTitle: 'रिमाइंडर और फ़ॉलो-अप इतिहास',
      noHistoryYet: 'अभी तक कोई स्वचालित फ़ॉलो-अप रिमाइंडर नहीं भेजा गया है।',
      stagePrefix: 'चरण',
      respondedLabel: 'उत्तर समय',
      eventLabels: {
        REMINDER_1: 'पहला रिमाइंडर भेजा गया',
        FINAL_NOTICE: 'दूसरा / अंतिम रिमाइंडर भेजा गया',
        SILENCE_ESCALATED: 'दीर्घ मौन चिह्नित',
        CITIZEN_RESPONDED: 'नागरिक ने उत्तर दिया',
        OFFLINE_SYNCED: 'ऑफ़लाइन आउटबॉक्स से सिंक किया गया',
      },
    },
    oversight: {
      title: 'मौन नागरिक और फ़ॉलो-अप निगरानी',
      subtitle:
        'नागरिक स्पष्टीकरण की प्रतीक्षा में लंबित शिकायतों, स्वचालित रिमाइंडर चरणों और दीर्घ मौन मामलों की निगरानी करें।',
      refreshButton: 'सूची रीफ़्रेश करें',
      sweepButton: 'फ़ॉलो-अप स्वीप चलाएं',
      sweepingButton: 'स्वीप चल रहा है...',
      sweepSummaryPrefix: 'मौन-नागरिक स्वीप पूर्ण:',
      sweepScanned: 'जांचे गए',
      sweepFirstReminders: 'प्रथम रिमाइंडर',
      sweepSecondReminders: 'द्वितीय रिमाइंडर',
      sweepProlonged: 'दीर्घ मौन',
      sweepSkippedProtected: 'संरक्षित छोड़े गए',
      sweepErrors: 'त्रुटियां',
      kpiTotal: 'निगरानी मामले',
      kpiAwaiting: 'प्रारंभिक उत्तर प्रतीक्षारत',
      kpiReminders: 'भेजे गए रिमाइंडर',
      kpiProlonged: 'दीर्घ मौन मामले',
      filterDepartmentLabel: 'विभाग',
      filterDepartmentAll: 'सभी विभाग',
      filterSilenceLabel: 'मौन स्थिति',
      filterSilenceAll: 'सभी स्थितियां',
      filterStageLabel: 'रिमाइंडर चरण',
      filterStageAll: 'सभी चरण',
      emptyState: 'चयनित फ़िल्टर के अनुरूप कोई मौन-नागरिक मामला नहीं मिला।',
      loadErrorFallback: 'मौन-नागरिक फ़ॉलो-अप सूची लोड नहीं हो सकी।',
      sweepErrorFallback: 'फ़ॉलो-अप स्वीप चलाने में त्रुटि हुई।',
      colTicket: 'संदर्भ संख्या',
      colDepartmentCategory: 'विभाग और श्रेणी',
      colWaitingDuration: 'प्रतीक्षा अवधि',
      colLastResponse: 'अंतिम नागरिक उत्तर',
      colStage: 'चरण',
      colNextFollowUp: 'अगला फ़ॉलो-अप',
      colSilenceState: 'मौन स्थिति',
      colAction: 'जांचें',
      inspectTicket: 'मामला खोलें',
      noResponseYet: 'कोई उत्तर नहीं',
      noFollowUpScheduled: 'निर्धारित नहीं',
      stageLabel: 'चरण',
      silenceStates: {
        NONE: 'सक्रिय',
        AWAITING_RESPONSE: 'उत्तर प्रतीक्षारत',
        REMINDER_SENT: 'प्रथम रिमाइंडर भेजा गया',
        FINAL_NOTICE_SENT: 'अंतिम सूचना भेजी गई',
        PROLONGED_SILENCE: 'दीर्घ मौन',
        RESPONDED: 'नागरिक उत्तर प्राप्त',
      },
      hoursSuffix: 'घं. प्रतीक्षा',
      daysSuffix: 'दिन प्रतीक्षा',
      justNow: 'अभी शुरू हुआ',
    },
  },
  mr: {
    connectivity: {
      regionLabel: 'कनेक्टिव्हिटी आणि ऑफलाइन सिंक स्थिती',
      online: 'ऑनलाइन',
      offline: 'ऑफलाइन मोड',
      savedLocally: 'मसुदा स्थानिक पातळीवर जतन केला',
      pending: 'सिंक प्रलंबित',
      syncing: 'सिंक होत आहे...',
      syncNow: 'आता सिंक करा',
      retry: 'पुन्हा प्रयत्न करा',
      discard: 'काढून टाका',
      queuedTitle: 'ऑफलाइन आउटबॉक्स रांग',
      capturedAt: 'नोंदवलेली वेळ',
      states: {
        PENDING_SYNC: 'सिंक प्रलंबित',
        SYNCING: 'सिंक होत आहे',
        SYNCED: 'सिंक पूर्ण',
        SYNC_FAILED: 'सिंक अयशस्वी',
      },
    },
    dashboardOffline: {
      draftBannerTitle: 'जतन केलेला ऑफलाइन मसुदा (SAVED_LOCALLY)',
      draftBannerSubtitle: 'तुमचा अपूर्ण तक्रारीचा मसुदा या डिव्हाइसवर सुरक्षित जतन आहे.',
      resumeDraftButton: 'ऑफलाइन मसुदा पुढे न्या',
      actionNeededTitle: 'कारवाई आवश्यक — अधिकाऱ्यांनी स्पष्टीकरण मागवले आहे',
      actionNeededSubtitle:
        'तुमच्या तक्रारीवर पुढील कार्यवाही करण्यासाठी विभागाने अतिरिक्त माहिती मागवली आहे.',
      respondNowButton: 'आता उत्तर द्या',
      awaitingResponseBadge: 'तुमच्या उत्तराची प्रतीक्षा',
      followUpStageLabel: 'फॉलो-अप टप्पा',
    },
    clarification: {
      sectionTitle: 'स्पष्टीकरण विनंती — नागरिकाचे उत्तर आवश्यक',
      sectionSubtitle:
        'नवीन तक्रार न नोंदवता तपास पुढे सुरू ठेवण्यासाठी खाली तुमचे स्पष्टीकरण द्या.',
      officerPromptLabel: 'विभाग / समीक्षकाची नवीनतम विनंती',
      defaultPrompt:
        'कृपया अचूक ठिकाण, सद्यस्थिती किंवा आवश्यक तपशील नोंदवा जेणेकरून विभाग कार्यवाही करू शकेल.',
      requestedSinceLabel: 'प्रतीक्षा सुरू',
      nextFollowUpLabel: 'पुढील नियोजित फॉलो-अप',
      prolongedNotice:
        'दीर्घकाळ उत्तर न मिळाल्याने पर्यवेक्षकांच्या निदर्शनास आणले आहे. तुमची तक्रार खुली आहे.',
      responseLabel: 'तुमचे स्पष्टीकरण उत्तर',
      responsePlaceholder:
        'अधिकाऱ्यांनी मागवलेली माहिती, अचूक ठिकाण किंवा अद्ययावत तपशील लिहा...',
      evidenceNoteLabel: 'अतिरिक्त संदर्भ / टीप (ऐच्छिक)',
      evidenceNotePlaceholder: 'जवळची खूण, पावती क्रमांक किंवा दस्तऐवज संदर्भ (ऐच्छिक)',
      additionalFieldsTitle: 'आवश्यक धोरण स्पष्टीकरण माहिती',
      submitButton: 'स्पष्टीकरण पाठवा',
      submittingButton: 'उत्तर पाठवत आहे...',
      validationMinLength: 'कृपया किमान 3 अक्षरांचे स्पष्टीकरण लिहा.',
      offlineBlockedHint:
        'तुम्ही सध्या ऑफलाइन आहात. नेटवर्क जोडल्यावर पुन्हा सबमिट करा (तुमचा आयडेम्पोटन्सी टोकन सुरक्षित आहे).',
      submitErrorFallback: 'सध्या स्पष्टीकरण पाठवता येत नाही. कृपया पुन्हा प्रयत्न करा.',
      submittedBanner: 'स्पष्टीकरण यशस्वीरित्या नोंदवले गेले.',
      resumedStatusLabel: 'अद्ययावत स्थिती',
      replayedNotice: 'सुरक्षित पुन्हा प्रयत्नाद्वारे आधीच नोंदवले गेले आहे.',
      historyTitle: 'स्मरणपत्र आणि फॉलो-अप इतिहास',
      noHistoryYet: 'अद्याप कोणतेही स्वयंचलित फॉलो-अप स्मरणपत्र पाठवलेले नाही.',
      stagePrefix: 'टप्पा',
      respondedLabel: 'उत्तर वेळ',
      eventLabels: {
        REMINDER_1: 'पहिले स्मरणपत्र पाठवले',
        FINAL_NOTICE: 'दुसरे / अंतिम स्मरणपत्र पाठवले',
        SILENCE_ESCALATED: 'दीर्घ मौन नोंदवले',
        CITIZEN_RESPONDED: 'नागरिकाने उत्तर दिले',
        OFFLINE_SYNCED: 'ऑफलाइन आउटबॉक्समधून सिंक केले',
      },
    },
    oversight: {
      title: 'मौन नागरिक आणि फॉलो-अप देखरेख',
      subtitle:
        'नागरिकाच्या स्पष्टीकरणाची प्रतीक्षा असलेल्या तक्रारी, स्मरणपत्र टप्पे आणि दीर्घ मौन प्रकरणांचे निरीक्षण करा.',
      refreshButton: 'यादी रिफ्रेश करा',
      sweepButton: 'फॉलो-अप स्वीप चालवा',
      sweepingButton: 'स्वीप सुरू आहे...',
      sweepSummaryPrefix: 'मौन-नागरिक स्वीप पूर्ण:',
      sweepScanned: 'तपासलेले',
      sweepFirstReminders: 'पहिले स्मरणपत्र',
      sweepSecondReminders: 'दुसरे स्मरणपत्र',
      sweepProlonged: 'दीर्घ मौन',
      sweepSkippedProtected: 'संरक्षित वगळलेले',
      sweepErrors: 'त्रुटी',
      kpiTotal: 'निरीक्षणाखालील तक्रारी',
      kpiAwaiting: 'प्राथमिक उत्तराची प्रतीक्षा',
      kpiReminders: 'पाठवलेली स्मरणपत्रे',
      kpiProlonged: 'दीर्घ मौन प्रकरणे',
      filterDepartmentLabel: 'विभाग',
      filterDepartmentAll: 'सर्व विभाग',
      filterSilenceLabel: 'मौन स्थिती',
      filterSilenceAll: 'सर्व स्थिती',
      filterStageLabel: 'स्मरणपत्र टप्पा',
      filterStageAll: 'सर्व टप्पे',
      emptyState: 'निवडलेल्या फिल्टरनुसार कोणतीही मौन-नागरिक तक्रार आढळली नाही.',
      loadErrorFallback: 'मौन-नागरिक फॉलो-अप यादी लोड करता आली नाही.',
      sweepErrorFallback: 'फॉलो-अप स्वीप चालवताना त्रुटी आली.',
      colTicket: 'संदर्भ क्रमांक',
      colDepartmentCategory: 'विभाग आणि श्रेणी',
      colWaitingDuration: 'प्रतीक्षा कालावधी',
      colLastResponse: 'शेवटचे नागरिक उत्तर',
      colStage: 'टप्पा',
      colNextFollowUp: 'पुढील फॉलो-अप',
      colSilenceState: 'मौन स्थिती',
      colAction: 'तपासा',
      inspectTicket: 'प्रकरण उघडा',
      noResponseYet: 'अद्याप उत्तर नाही',
      noFollowUpScheduled: 'नियोजित नाही',
      stageLabel: 'टप्पा',
      silenceStates: {
        NONE: 'सक्रिय',
        AWAITING_RESPONSE: 'उत्तराची प्रतीक्षा',
        REMINDER_SENT: 'पहिले स्मरणपत्र पाठवले',
        FINAL_NOTICE_SENT: 'अंतिम सूचना पाठवली',
        PROLONGED_SILENCE: 'दीर्घ मौन',
        RESPONDED: 'नागरिकाचे उत्तर प्राप्त',
      },
      hoursSuffix: 'ता. प्रतीक्षा',
      daysSuffix: 'दिवस प्रतीक्षा',
      justNow: 'आत्ताच सुरू',
    },
  },
};

export function getExtension05Copy(language: SupportedLanguage = 'en'): Extension05Copy {
  return EXTENSION05_COPY[language] ?? EXTENSION05_COPY.en;
}
