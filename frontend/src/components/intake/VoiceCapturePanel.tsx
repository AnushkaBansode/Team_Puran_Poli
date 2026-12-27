import { useRef, useState } from 'react';
import { CheckCircle2, Loader2, Mic, RotateCcw, Square, Upload, Wand2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { ApiError } from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { VoiceTranscriptionResponse } from '../../types/grievance';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_AUDIO_MIME_PREFIXES = ['audio/'];
const ALLOWED_EXTRA_MIME_TYPES = new Set(['video/webm']);
const ALLOWED_AUDIO_EXTENSIONS = ['.webm', '.wav', '.mp3', '.mpeg', '.ogg', '.opus', '.m4a', '.mp4', '.aac', '.flac'];

function isSupportedAudioFile(blobOrFile: Blob, fileName?: string): boolean {
  const baseMime = (blobOrFile.type || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_AUDIO_MIME_PREFIXES.some((prefix) => baseMime.startsWith(prefix))) {
    return true;
  }
  if (ALLOWED_EXTRA_MIME_TYPES.has(baseMime)) {
    return true;
  }
  if ((!baseMime || baseMime === 'application/octet-stream') && fileName) {
    const lowerName = fileName.trim().toLowerCase();
    return ALLOWED_AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  }
  return false;
}

function deriveRecordingFileDetails(recorderMimeType?: string): { mimeType: string; fileName: string } {
  const raw = (recorderMimeType || '').split(';')[0].trim().toLowerCase();
  if (raw === 'audio/ogg') return { mimeType: 'audio/ogg', fileName: 'recorded-voice.ogg' };
  if (raw === 'audio/mp4') return { mimeType: 'audio/mp4', fileName: 'recorded-voice.mp4' };
  if (raw === 'audio/wav' || raw === 'audio/x-wav') {
    return { mimeType: 'audio/wav', fileName: 'recorded-voice.wav' };
  }
  return { mimeType: raw || 'audio/webm', fileName: 'recorded-voice.webm' };
}

interface VoiceCapturePanelProps {
  transcript: string;
  onTranscriptChange: (value: string) => void;
  onAudioCaptured: (blobOrFile: Blob | null, fileName?: string) => void;
  onTranscribeAudio?: (blobOrFile: Blob) => Promise<VoiceTranscriptionResponse>;
  onTranscriptionStateChange?: (isTranscribing: boolean) => void;
}

export function VoiceCapturePanel({
  transcript,
  onTranscriptChange,
  onAudioCaptured,
  onTranscribeAudio,
  onTranscriptionStateChange,
}: VoiceCapturePanelProps) {
  const { language, t } = useLanguage();
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
  const [capturedAudioBlob, setCapturedAudioBlob] = useState<Blob | null>(null);
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [transcribedInfo, setTranscribedInfo] = useState<{
    languageLabel: string;
    bcp47: string;
  } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const transcriptionSeqRef = useRef(0);

  const updateTranscribingFlag = (next: boolean) => {
    setIsTranscribing(next);
    onTranscriptionStateChange?.(next);
  };

  const runSpeechTranscription = async (blobOrFile: Blob) => {
    const seq = ++transcriptionSeqRef.current;
    setTranscriptionError(null);
    setTranscribedInfo(null);
    updateTranscribingFlag(true);

    try {
      const result = onTranscribeAudio
        ? await onTranscribeAudio(blobOrFile)
        : await grievanceService.transcribeVoiceAudio(blobOrFile, language);

      if (seq !== transcriptionSeqRef.current) return;
      onTranscriptChange(result.transcript);
      const langLabel =
        result.detected_language === 'mr'
          ? 'Marathi'
          : result.detected_language === 'hi'
            ? 'Hindi'
            : 'English';
      setTranscribedInfo({
        languageLabel: langLabel,
        bcp47: result.language_bcp47 || (result.detected_language === 'mr' ? 'mr-IN' : result.detected_language === 'hi' ? 'hi-IN' : 'en-IN'),
      });
    } catch (err) {
      if (seq !== transcriptionSeqRef.current) return;
      if (err instanceof ApiError) {
        if (err.status === 404 && !onTranscribeAudio) {
          // Legacy endpoint compatibility: allow manual analyze flow to submit audio directly
          return;
        }
        if (err.status === 429) {
          setTranscriptionError(err.detail || t.intake.voiceRateLimited);
          return;
        }
        if (err.status === 504) {
          setTranscriptionError(err.detail || t.intake.voiceTimedOut);
          return;
        }
        setTranscriptionError(err.detail || err.message);
      } else {
        setTranscriptionError(
          err instanceof Error && err.message
            ? err.message
            : t.intake.voiceTranscribeFailedFallbackHint
        );
      }
    } finally {
      if (seq === transcriptionSeqRef.current) {
        updateTranscribingFlag(false);
      }
    }
  };

  const startRecording = async () => {
    setMicWarning(null);
    setTranscriptionError(null);
    setTranscribedInfo(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicWarning(t.intake.voiceUnsupported);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const { mimeType, fileName } = deriveRecordingFileDetails(recorder.mimeType);
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size <= 0) {
          setAudioFileName(null);
          setCapturedAudioBlob(null);
          onAudioCaptured(null);
          setMicWarning(t.intake.voiceEmptyAudio);
          return;
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setAudioFileName(null);
          setCapturedAudioBlob(null);
          onAudioCaptured(null);
          setMicWarning(t.intake.voiceFileTooLarge);
          return;
        }
        setAudioFileName(fileName);
        setCapturedAudioBlob(blob);
        onAudioCaptured(blob, fileName);
        void runSpeechTranscription(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
        setMicWarning(t.intake.voicePermissionDenied);
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setMicWarning(t.intake.voiceNoMicrophone);
      } else {
        setMicWarning(t.intake.voiceUnsupported);
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setMicWarning(null);
    setTranscriptionError(null);
    setTranscribedInfo(null);

    if (!isSupportedAudioFile(file, file.name)) {
      setAudioFileName(null);
      setCapturedAudioBlob(null);
      onAudioCaptured(null);
      setMicWarning(t.intake.voiceInvalidAudio);
      return;
    }
    if (file.size <= 0) {
      setAudioFileName(null);
      setCapturedAudioBlob(null);
      onAudioCaptured(null);
      setMicWarning(t.intake.voiceEmptyAudio);
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setAudioFileName(null);
      setCapturedAudioBlob(null);
      onAudioCaptured(null);
      setMicWarning(t.intake.voiceFileTooLarge);
      return;
    }

    setAudioFileName(file.name);
    setCapturedAudioBlob(file);
    onAudioCaptured(file, file.name);
    void runSpeechTranscription(file);
  };

  const populatePreviewTranscript = () => {
    setTranscriptionError(null);
    setTranscribedInfo(null);
    const sample =
      language === 'mr'
        ? 'आमच्या ब्लॉक सी परिसरात कालपासून पाणीपुरवठा बंद आहे आणि तातडीने तपासणी आवश्यक आहे.'
        : language === 'hi'
          ? 'हमारे ब्लॉक सी इलाके में कल से सेवा बाधित है, कृपया शीघ्र कार्रवाई करें।'
          : 'Utility supply in Sample Block C has been disrupted since yesterday morning and needs urgent attention.';
    onTranscriptChange(sample);
  };

  return (
    <div className="midnights-subcard space-y-4 rounded-xl p-5">
      <div>
        <h3 className="text-sm font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
          {t.intake.voiceTitle}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-[#171B3D]/75 dark:text-[#D8DCEB]/80">
          {t.intake.voiceSubtitle}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {!isRecording ? (
          <button
            type="button"
            onClick={startRecording}
            disabled={isTranscribing}
            className="inline-flex items-center gap-2 rounded-lg border border-[#A78BFA]/45 bg-[#171B3D] px-3.5 py-2 text-xs font-semibold text-[#F5F3FF] shadow-xs transition-all duration-150 hover:bg-[#23295C] disabled:opacity-60 dark:bg-gradient-to-r dark:from-[#818CF8] dark:to-[#A78BFA] dark:text-[#0B1026] dark:hover:brightness-110"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>{t.intake.voiceStart}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.intake.voiceStop}</span>
          </button>
        )}

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#818CF8]/35 bg-white/85 px-3.5 py-2 text-xs font-semibold text-[#171B3D] transition-all duration-150 hover:border-[#A78BFA] hover:bg-[#F5F3FF] dark:border-[#A78BFA]/30 dark:bg-[#171B3D] dark:text-[#D8DCEB] dark:hover:border-[#A78BFA] dark:hover:text-[#F5F3FF]">
          <Upload className="h-4 w-4 text-[#818CF8] dark:text-[#A78BFA]" aria-hidden="true" />
          <span>{t.intake.voiceUpload}</span>
          <input
            type="file"
            accept="audio/*,.webm,.wav,.mp3,.ogg,.m4a,.mp4,.aac,.flac"
            disabled={isRecording || isTranscribing}
            className="sr-only"
            onChange={(e) => {
              handleFileUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        {capturedAudioBlob && !isRecording ? (
          <button
            type="button"
            onClick={() => void runSpeechTranscription(capturedAudioBlob)}
            disabled={isTranscribing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#818CF8]/45 bg-white/90 px-3 py-2 text-xs font-semibold text-[#171B3D] transition-all duration-150 hover:border-[#A78BFA] hover:bg-[#F5F3FF] disabled:opacity-60 dark:border-[#A78BFA]/40 dark:bg-[#171B3D] dark:text-[#F5F3FF]"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#818CF8] dark:text-[#A78BFA]" aria-hidden="true" />
            <span>{transcriptionError ? t.intake.voiceRetryTranscribe : t.intake.voiceTranscribeAction}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={populatePreviewTranscript}
          disabled={isRecording || isTranscribing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#A78BFA]/50 bg-[#A78BFA]/15 px-3 py-2 text-xs font-semibold text-[#4C1D95] transition-all duration-150 hover:bg-[#A78BFA]/25 disabled:opacity-60 dark:border-[#A78BFA]/45 dark:bg-[#A78BFA]/15 dark:text-[#F5F3FF] dark:hover:bg-[#A78BFA]/25"
        >
          <Wand2 className="h-3.5 w-3.5 text-[#818CF8] dark:text-[#A78BFA]" aria-hidden="true" />
          <span>{t.intake.voiceTranscribeDemo}</span>
        </button>
      </div>

      {isRecording ? (
        <p role="status" className="text-xs font-medium text-rose-600 dark:text-rose-300">
          {t.intake.voiceRecordingActive}
        </p>
      ) : null}

      {audioFileName ? (
        <p className="text-xs text-[#171B3D]/80 dark:text-[#D8DCEB]">
          Audio ready: <span className="font-semibold text-[#0B1026] dark:text-[#A78BFA]">{audioFileName}</span>
        </p>
      ) : null}

      {isTranscribing ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[#818CF8]/40 bg-indigo-50/90 px-3 py-2 text-xs font-medium text-indigo-950 dark:border-indigo-400/35 dark:bg-indigo-950/50 dark:text-indigo-200"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{t.intake.voiceTranscribing}</span>
        </p>
      ) : null}

      {transcribedInfo ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-400/60 bg-emerald-50 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-500/45 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
          <span>
            {t.intake.voiceTranscribedNotice} ({transcribedInfo.languageLabel} • {transcribedInfo.bcp47})
          </span>
        </p>
      ) : null}

      {micWarning ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-300/80 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-600/50 dark:bg-amber-950/50 dark:text-amber-200"
        >
          {micWarning}
        </p>
      ) : null}

      {transcriptionError ? (
        <div
          role="alert"
          className="space-y-1 rounded-lg border border-rose-300/80 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <p className="font-medium">{transcriptionError}</p>
          <p className="text-[11px] opacity-90">{t.intake.voiceTranscribeFailedFallbackHint}</p>
        </div>
      ) : null}

      <div>
        <label
          htmlFor="voice-transcript-editor"
          className="mb-1.5 block text-xs font-semibold text-[#171B3D] dark:text-[#D8DCEB]"
        >
          {t.intake.voiceTranscriptLabel}
        </label>
        <textarea
          id="voice-transcript-editor"
          rows={3}
          value={transcript}
          onChange={(e) => onTranscriptChange(e.target.value)}
          placeholder={t.intake.voiceTranscriptPlaceholder}
          className="w-full rounded-xl border border-[#818CF8]/35 bg-white px-3.5 py-2.5 text-sm text-[#0B1026] placeholder:text-[#171B3D]/45 transition-colors focus:border-[#A78BFA] focus:ring-2 focus:ring-[#A78BFA]/20 focus:outline-none dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/90 dark:text-[#F5F3FF] dark:placeholder:text-[#D8DCEB]/45"
        />
      </div>
    </div>
  );
}
