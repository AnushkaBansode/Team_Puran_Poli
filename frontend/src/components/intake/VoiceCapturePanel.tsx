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
    <div className="space-y-4 rounded-xl border border-slate-200 bg-indigo-50/50 p-5 dark:border-violet-300/20 dark:bg-[#0E1530]">
      <div>
        <h3 className="text-sm font-semibold text-[#0F172A] dark:text-white">
          {t.intake.voiceTitle}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {t.intake.voiceSubtitle}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {!isRecording ? (
          <button
            type="button"
            onClick={startRecording}
            disabled={isTranscribing}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500 px-3.5 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-900/20 transition hover:brightness-110 disabled:opacity-60"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>{t.intake.voiceStart}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.intake.voiceStop}</span>
          </button>
        )}

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:border-violet-400 hover:bg-violet-50 dark:border-violet-300/30 dark:bg-[#171B3D] dark:text-slate-100 dark:hover:bg-violet-500/10">
          <Upload className="h-4 w-4 text-indigo-600 dark:text-violet-300" aria-hidden="true" />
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:border-violet-400 disabled:opacity-60 dark:border-violet-300/30 dark:bg-[#171B3D] dark:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5 text-indigo-600 dark:text-violet-300" aria-hidden="true" />
            <span>{transcriptionError ? t.intake.voiceRetryTranscribe : t.intake.voiceTranscribeAction}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={populatePreviewTranscript}
          disabled={isRecording || isTranscribing}
          className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-900 transition hover:bg-violet-100 disabled:opacity-60 dark:border-violet-300/30 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/15"
        >
          <Wand2 className="h-3.5 w-3.5 text-violet-700 dark:text-violet-300" aria-hidden="true" />
          <span>{t.intake.voiceTranscribeDemo}</span>
        </button>
      </div>

      {isRecording ? (
        <p role="status" className="text-xs font-medium text-rose-600 dark:text-rose-300">
          {t.intake.voiceRecordingActive}
        </p>
      ) : null}

      {audioFileName ? (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Audio ready: <span className="font-semibold text-[#0F172A] dark:text-violet-300">{audioFileName}</span>
        </p>
      ) : null}

      {isTranscribing ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-900 dark:border-violet-300/25 dark:bg-violet-500/10 dark:text-violet-200"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{t.intake.voiceTranscribing}</span>
        </p>
      ) : null}

      {transcribedInfo ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-950 dark:border-violet-300/25 dark:bg-violet-500/10 dark:text-violet-200"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-violet-300" aria-hidden="true" />
          <span>
            {t.intake.voiceTranscribedNotice} ({transcribedInfo.languageLabel} • {transcribedInfo.bcp47})
          </span>
        </p>
      ) : null}

      {micWarning ? (
        <p
          role="alert"
          className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:border-violet-300/25 dark:bg-violet-500/10 dark:text-violet-200"
        >
          {micWarning}
        </p>
      ) : null}

      {transcriptionError ? (
        <div
          role="alert"
          className="space-y-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-600/50 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <p className="font-medium">{transcriptionError}</p>
          <p className="text-[11px] opacity-90">{t.intake.voiceTranscribeFailedFallbackHint}</p>
        </div>
      ) : null}

      <div>
        <label
          htmlFor="voice-transcript-editor"
          className="mb-1.5 block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
        >
          {t.intake.voiceTranscriptLabel}
        </label>
        <textarea
          id="voice-transcript-editor"
          rows={4}
          value={transcript}
          onChange={(e) => onTranscriptChange(e.target.value)}
          placeholder={t.intake.voiceTranscriptPlaceholder}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 transition focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 focus:outline-none dark:border-violet-400/35 dark:!bg-[#0B1026] dark:text-white dark:placeholder:text-slate-400 dark:[color-scheme:dark]"
        />
      </div>
    </div>
  );
}
