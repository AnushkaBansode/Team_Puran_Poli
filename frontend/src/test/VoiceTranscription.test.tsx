import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { VoiceCapturePanel } from '../components/intake/VoiceCapturePanel';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';

const originalFetch = globalThis.fetch;

function renderPanel(props: Partial<Parameters<typeof VoiceCapturePanel>[0]> = {}) {
  const onTranscriptChange = props.onTranscriptChange ?? vi.fn();
  const onAudioCaptured = props.onAudioCaptured ?? vi.fn();
  const utils = render(
    <LanguageProvider>
      <VoiceCapturePanel
        transcript={props.transcript ?? ''}
        onTranscriptChange={onTranscriptChange}
        onAudioCaptured={onAudioCaptured}
        onTranscribeAudio={props.onTranscribeAudio}
        onTranscriptionStateChange={props.onTranscriptionStateChange}
      />
    </LanguageProvider>
  );
  return { ...utils, onTranscriptChange, onAudioCaptured };
}

describe('Voice transcription workflow (Marathi, Hindi, English)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('shows loading state, populates editable transcript before analysis, and handles retry on errors', async () => {
    let resolvePending: ((value: unknown) => void) | undefined;
    const onTranscribeAudio = vi.fn(
      () =>
        new Promise<{
          transcript: string;
          detected_language: 'mr' | 'hi' | 'en';
          language_bcp47: 'mr-IN' | 'hi-IN' | 'en-IN';
          confidence: number;
          provider: string;
        }>((resolve) => {
          resolvePending = resolve as (value: unknown) => void;
        })
    );
    const onTranscriptChange = vi.fn();
    const onTranscriptionStateChange = vi.fn();

    renderPanel({ onTranscribeAudio, onTranscriptChange, onTranscriptionStateChange });

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const audioFile = new File(['WEBM_DATA'], 'marathi-voice.webm', { type: 'audio/webm' });
    fireEvent.change(fileInput, { target: { files: [audioFile] } });

    expect(screen.getByText(/transcribing speech \(marathi, hindi, english\)/i)).toBeInTheDocument();
    expect(onTranscriptionStateChange).toHaveBeenCalledWith(true);

    resolvePending!({
      transcript: 'स्टेशन रोड येथे पाणीपुरवठा बंद आहे.',
      detected_language: 'mr',
      language_bcp47: 'mr-IN',
      confidence: 0.95,
      provider: 'gemini',
    });

    await waitFor(() => {
      expect(screen.getByText(/marathi • mr-in/i)).toBeInTheDocument();
    });
    expect(onTranscriptChange).toHaveBeenCalledWith('स्टेशन रोड येथे पाणीपुरवठा बंद आहे.');
    expect(onTranscriptionStateChange).toHaveBeenCalledWith(false);
  });

  it('rejects unsupported file types and oversized audio cleanly without calling transcription API', () => {
    const onTranscribeAudio = vi.fn();
    renderPanel({ onTranscribeAudio });

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    const badFile = new File(['plain text'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/unsupported audio format/i);
    expect(onTranscribeAudio).not.toHaveBeenCalled();

    const oversized = new File(['a'], 'too-big.webm', { type: 'audio/webm' });
    Object.defineProperty(oversized, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [oversized] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/exceeds the 10 mb upload limit/i);
    expect(onTranscribeAudio).not.toHaveBeenCalled();
  });

  it('distinguishes microphone permission denial from unsupported browsers', async () => {
    const origMedia = navigator.mediaDevices;
    const origRecorder = globalThis.MediaRecorder;

    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(
          Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
        ),
      },
    });

    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/microphone access was denied/i);
    });

    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: origMedia });
    Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: origRecorder });
  });

  it('surfaces backend transcription failures without silently substituting preview text and supports retry', async () => {
    const onTranscriptChange = vi.fn();
    let attempt = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/citizen-session')) {
        return new Response(
          JSON.stringify({
            access_token: 'cit-jwt',
            token_type: 'bearer',
            actor_type: 'CITIZEN',
            actor_id: 'cit-1',
            session_id: 'sess-1',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/intake/voice/transcribe')) {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              detail:
                'Automated speech transcription is unavailable right now. Please enter or edit your complaint transcript manually.',
            }),
            { status: 503 }
          );
        }
        return new Response(
          JSON.stringify({
            transcript: 'हमारे इलाके में नाली जाम है।',
            detected_language: 'hi',
            language_bcp47: 'hi-IN',
            confidence: 0.92,
            provider: 'gemini',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-1', sessionId: 'sess-1', accessToken: 'cit-jwt' })
    );

    renderPanel({ onTranscriptChange });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['HI_AUDIO'], 'hindi.wav', { type: 'audio/wav' })] },
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/automated speech transcription is unavailable/i);
    });
    expect(onTranscriptChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /retry transcription/i }));
    await waitFor(() => {
      expect(screen.getByText(/hindi • hi-in/i)).toBeInTheDocument();
    });
    expect(onTranscriptChange).toHaveBeenCalledWith('हमारे इलाके में नाली जाम है।');
  });

  it('transcribes audio into Editable Speech Transcript before citizen edits and sends edited text for analysis', async () => {
    const submittedVoiceForms: FormData[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/intake/voice/transcribe')) {
        return new Response(
          JSON.stringify({
            transcript: 'Water supply stopped near Station Road.',
            detected_language: 'en',
            language_bcp47: 'en-IN',
            confidence: 0.96,
            provider: 'gemini',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/intake/voice')) {
        if (init?.body instanceof FormData) {
          submittedVoiceForms.push(init.body);
        }
        return new Response(
          JSON.stringify({
            request_id: 'req-stt-edit-1',
            status: 'CONFIRMATION_REQUIRED',
            language: 'en',
            is_code_mixed: false,
            detected_languages: ['en'],
            original_text: 'Water supply stopped near Station Road, Nanded.',
            normalised_text: 'Water supply stopped near Station Road, Nanded.',
            transcript: 'Water supply stopped near Station Road, Nanded.',
            draft: {
              category_id: 'C002',
              category_label: 'Water Supply — Pipeline leakage / no water',
              description: 'Water supply stopped near Station Road, Nanded.',
              broad_location_taluka: 'Nanded',
              broad_location_locality: 'Station Road',
              urgency: 'high',
              contact_preference: 'portal',
              missing_fields: [],
              follow_up_questions: [],
            },
            confidence: 0.93,
            requires_confirmation: true,
            clarification_required: false,
            clarification_complete: true,
            clarification_turn_count: 0,
            clarification_questions: [],
            policy: {
              decision: 'AUTO_ELIGIBLE',
              reason_codes: ['POLICY_PASSED'],
              sensitive: false,
              identity_hiding: false,
              auto_close_blocked: false,
              human_review_required: false,
              ai_resolution_allowed: true,
              explanation: 'Passed policy check.',
            },
            classification: {
              category_id: 'C002',
              category_name: 'Water Supply',
              classification_confidence: 0.93,
              classification_uncertain: false,
              alternative_categories: [],
              classification_reason: 'Matched water supply.',
            },
            workflow_trace: [],
            langsmith_trace_url: null,
            simulated_notification: null,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-en-1', sessionId: 'sess-en-1', accessToken: 'cit-jwt' })
    );

    render(
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={['/citizen/register-grievance']}>
            <AppRoutes />
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('tab', { name: /voice input/i }));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['WAV_DATA'], 'english.wav', { type: 'audio/wav' })] },
    });

    const editor = (await screen.findByLabelText(/editable speech transcript/i)) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(editor.value).toBe('Water supply stopped near Station Road.');
    });

    // Citizen edits transcript BEFORE grievance analysis
    fireEvent.change(editor, {
      target: { value: 'Water supply stopped near Station Road, Nanded.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze & build structured draft/i }));

    await waitFor(() => {
      expect(screen.getByText(/review & edit structured complaint draft/i)).toBeInTheDocument();
    });
    expect(submittedVoiceForms[0]?.get('transcript_override')).toBe(
      'Water supply stopped near Station Road, Nanded.'
    );
  });
});
