/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * VoicePanel — Glassmorphism expanded panel with conversation history,
 * live transcript, language/voice selector, Task KB viewer,
 * and embedded HI-Bee Guided Learning tab.
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useHiBeeTutor } from '@renderer/hooks/useHiBeeTutor';
import { useHiBeeTutorStore, selectCurrentStep, selectProgress } from '@renderer/store/hibeeTutorStore';
import { Mic, MicOff, VolumeX, Volume2, ChevronDown, ChevronUp, X, Power, Send, Square, Settings, Play, Pause, RotateCcw, Eye, EyeOff, Video } from 'lucide-react';
import { useVoiceStore } from '@renderer/store/voiceStore';
import { RobotAvatar } from './RobotAvatar';
import { HighlightOverlay } from '../HiBeeLiveView/HighlightOverlay';
import { api } from '@renderer/api';
import { useSetting } from '@renderer/hooks/useSetting';
import { useStore } from '@renderer/hooks/useStore';
import { StatusEnum } from '@ui-tars/shared/types';

// Language options with display names
const LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-AU', label: 'English (AU)' },
  { code: 'en-IN', label: 'English (IN)' },
  // ── Indian Regional Languages ──
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'te-IN', label: 'Telugu' },
  { code: 'ta-IN', label: 'Tamil' },
  { code: 'kn-IN', label: 'Kannada' },
  { code: 'ml-IN', label: 'Malayalam' },
  { code: 'bn-IN', label: 'Bengali' },
  { code: 'mr-IN', label: 'Marathi' },
  { code: 'gu-IN', label: 'Gujarati' },
  { code: 'pa-IN', label: 'Punjabi' },
  // ── Global Languages ──
  { code: 'zh-CN', label: 'Chinese (Simplified)' },
  { code: 'zh-TW', label: 'Chinese (Traditional)' },
  { code: 'ja-JP', label: 'Japanese' },
  { code: 'ko-KR', label: 'Korean' },
  { code: 'es-ES', label: 'Spanish (ES)' },
  { code: 'es-MX', label: 'Spanish (MX)' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'pt-BR', label: 'Portuguese (BR)' },
  { code: 'ar-SA', label: 'Arabic' },
  { code: 'ru-RU', label: 'Russian' },
  { code: 'tr-TR', label: 'Turkish' },
  { code: 'it-IT', label: 'Italian' },
];

interface VoicePanelProps {
  onClose: () => void;
  onStopTTS: () => void;
  onPauseTTS: () => void;
  onResumeTTS: () => void;
  onPlayLast: () => void;
  onToggleMic: () => void;
  isListening: boolean;
  onSendText?: (text: string) => void;
  onReset: () => void;
  onHeightReset?: () => void;
  isHeightAuto?: boolean;
  showVisionPanel?: boolean;
  onToggleVisionPanel?: () => void;
  style?: React.CSSProperties;
}

export function VoicePanel({
  onClose,
  onStopTTS,
  onPauseTTS,
  onResumeTTS,
  onPlayLast,
  onToggleMic,
  isListening,
  onSendText,
  onReset,
  onHeightReset,
  isHeightAuto = true,
  showVisionPanel = false,
  onToggleVisionPanel,
  style,
}: VoicePanelProps) {
  const { settings, updateSetting } = useSetting();
  const { status: agentStatus } = useStore();
  const {
    avatarState,
    isMuted,
    toggleMuted,
    history,
    liveTranscript,
    selectedLanguage,
    selectedOutputLanguage,
    selectedVoiceURI,
    availableVoices,
    setLanguage,
    setOutputLanguage,
    setVoice,
    currentTaskId,
    inputMode,
    voiceWakeupMode,
    voiceWakePhrase,
    setWakeupMode,
    setWakePhrase,
    volume,
    setVolume,
    isPaused,
    textInput,
    setTextInput,
    runInBackground,
    setRunInBackground,
    hibeeAutoSpeak,
    setHibeeAutoSpeak,
    learningMode,
    setLearningMode,
  } = useVoiceStore();

  const scrollRef = useRef<HTMLDivElement>(null);
  const [taskKB, setTaskKB] = useState<any>(null);
  const [taskExpanded, setTaskExpanded] = useState(false);
  const [isSettingsExpanded, setIsSettingsExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'voice' | 'learn'>('learn');

  // ── Inline HI-Bee Guided Learning ─────────────────────────────────────────
  const tutor = useHiBeeTutor();
  const tutorStore = useHiBeeTutorStore();
  const [learnInput, setLearnInput] = useState('');
  const learnMessagesRef = useRef<HTMLDivElement>(null);
  const learnInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (activeTab === 'learn') tutor.initialize();
  }, [activeTab]);

  useEffect(() => {
    if (learnMessagesRef.current) {
      learnMessagesRef.current.scrollTop = learnMessagesRef.current.scrollHeight;
    }
  }, [tutor.conversation]);

  const handleLearnSend = useCallback(async () => {
    const text = learnInput.trim();
    if (!text) return;
    setLearnInput('');
    await tutor.handleUserMessage(text);
  }, [learnInput, tutor]);

  const handleLearnKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleLearnSend();
    }
  };

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [history.length, liveTranscript]);

  // Load task KB when currentTaskId changes and poll every 2 seconds
  useEffect(() => {
    if (!currentTaskId) {
      setTaskKB(null);
      return;
    }
    const fetchKB = () => {
      api.getTaskKnowledge({ taskId: currentTaskId })
        .then((kb) => setTaskKB(kb))
        .catch(() => {});
    };
    fetchKB();
    const timer = setInterval(fetchKB, 2000);
    return () => clearInterval(timer);
  }, [currentTaskId]);

  // Get available voices for selected output language
  const langVoices = availableVoices.filter(
    (v) => v.lang.startsWith(selectedOutputLanguage.split('-')[0]),
  );

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || avatarState === 'thinking') return;
    onSendText?.(textInput.trim());
    setTextInput('');
  };

  const stateBadgeClass = `voice-state-badge ${avatarState}`;

  // Determine badge label based on state
  const stateBadgeLabel = () => {
    if (avatarState === 'executing') return '⚡ EXECUTING';
    if (inputMode === 'text') return 'TEXT CHAT';
    if (avatarState === 'listening') return '🎙️ LISTENING';
    if (avatarState === 'thinking') return '🧠 THINKING';
    if (avatarState === 'speaking') return '🔊 SPEAKING';
    return (
      <>
        <Pause size={10} strokeWidth={2} style={{ marginTop: '-1px' }} /> STANDBY
      </>
    );
  };

  return (
    <div className="voice-panel" style={style}>
      {/* ── Tab switcher ── */}
      <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', background: 'rgba(255,255,255,0.97)', flexShrink: 0 }}>
        <button
          onClick={() => setActiveTab('voice')}
          style={{
            flex: 1, padding: '10px 0', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 700,
            background: 'transparent', borderBottom: activeTab === 'voice' ? '2px solid #0ea5e9' : '2px solid transparent',
            color: activeTab === 'voice' ? '#0284c7' : '#cbd5e1', transition: 'all 0.15s',
          }}
        >
          🤖 Voice
        </button>
        <button
          onClick={() => setActiveTab('learn')}
          id="widget-learn-tab-btn"
          style={{
            flex: 1, padding: '10px 0', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 700,
            background: 'transparent', borderBottom: activeTab === 'learn' ? '2px solid #0ea5e9' : '2px solid transparent',
            color: activeTab === 'learn' ? '#0284c7' : '#94a3b8', transition: 'all 0.15s',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }}>
            <text x="0" y="13" fontSize="13" fill="currentColor">{`{`}</text>
            <circle cx="8" cy="7" r="2" fill="currentColor" opacity="0.85" />
            <text x="11" y="13" fontSize="13" fill="currentColor">{`}`}</text>
          </svg>
          Learn
        </button>
      </div>

      {/* ── LEARN TAB ── */}
      {activeTab === 'learn' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {/* Progress bar */}
          {tutorStore.plan.length > 0 && (
            <div style={{ padding: '6px 12px 0', flexShrink: 0 }}>
              <div style={{ height: 3, background: '#f1f5f9', borderRadius: 99, overflow: 'hidden' }}>
                <div style={{
                  height: '100%', borderRadius: 99, transition: 'width 0.4s',
                  background: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
                  width: `${selectProgress(tutorStore).percent}%`,
                  boxShadow: '0 0 6px rgba(245,158,11,0.4)',
                }} />
              </div>
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
                {tutor.phase === 'finished'
                  ? `✅ All ${tutorStore.plan.length} steps done!`
                  : `Step ${selectProgress(tutorStore).current} of ${tutorStore.plan.length}`}
              </div>
            </div>
          )}

          {/* Messages */}
          <div ref={learnMessagesRef} style={{
            flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex',
            flexDirection: 'column', gap: 8, scrollbarWidth: 'thin',
          }}>
            {tutor.conversation.map((msg) => {
              if (msg.isTyping) return (
                <div key={msg.id} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                  <span style={{ fontSize: 15, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, marginTop: 2 }}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <text x="0" y="13" fontSize="11" fill="#f59e0b">{`{`}</text>
                      <circle cx="8" cy="7" r="2" fill="#f59e0b" opacity="0.9" />
                      <text x="11" y="13" fontSize="11" fill="#f59e0b">{`}`}</text>
                    </svg>
                  </span>
                  <div style={{ background: '#f1f5f9', borderRadius: '4px 10px 10px 10px', padding: '7px 12px', display: 'flex', gap: 4 }}>
                    {[0,1,2].map(i => <span key={i} style={{ width: 5, height: 5, background: '#f59e0b', borderRadius: '50%', display: 'inline-block', animation: `hbl-typing-bounce 1s ${i*0.15}s ease infinite` }} />)}
                  </div>
                </div>
              );
              if (msg.role === 'user') return (
                <div key={msg.id} style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <div style={{
                    background: 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#000',
                    borderRadius: '10px 4px 10px 10px', padding: '7px 12px',
                    fontSize: 12, fontWeight: 500, maxWidth: '82%',
                  }}>{msg.text}</div>
                </div>
              );
              return (
                <div key={msg.id} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                  <span style={{ fontSize: 15, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, marginTop: 2 }}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <text x="0" y="13" fontSize="11" fill="#f59e0b">{`{`}</text>
                      <circle cx="8" cy="7" r="2" fill="#f59e0b" opacity="0.9" />
                      <text x="11" y="13" fontSize="11" fill="#f59e0b">{`}`}</text>
                    </svg>
                  </span>
                  <div style={{
                    background: '#f8fafc', border: '1px solid #e2e8f0',
                    borderRadius: '4px 10px 10px 10px', padding: '7px 12px',
                    fontSize: 12, color: '#1e293b', lineHeight: 1.5, maxWidth: '85%',
                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                  }}>{msg.text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1')}</div>
                </div>
              );
            })}
          </div>

          {/* Screenshot & Highlight Preview */}
          {tutorStore.lastScreenshot && (
            <div style={{ padding: '0 12px 10px', flexShrink: 0, height: 160 }}>
              <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 10, overflow: 'hidden', border: '1px solid #e2e8f0', background: '#0d1117' }}>
                <HighlightOverlay
                  screenshot={tutorStore.lastScreenshot}
                  box={tutor.phase === 'step_active' ? tutorStore.highlightBox : null}
                  label={selectCurrentStep(tutorStore)?.target}
                  stepNumber={selectCurrentStep(tutorStore)?.id}
                />
              </div>
            </div>
          )}

          {/* Skill pills */}
          {tutor.phase === 'skill_assess' && (
            <div style={{ display: 'flex', gap: 6, padding: '0 12px 6px', flexWrap: 'wrap', flexShrink: 0 }}>
              {(['Basic', 'Medium', 'Advanced'] as const).map((l) => (
                <button key={l} onClick={() => tutor.handleUserMessage(l)} style={{
                  padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                  border: '1px solid', background: 'transparent',
                  color: l === 'Basic' ? '#16a34a' : l === 'Medium' ? '#d97706' : '#7c3aed',
                  borderColor: l === 'Basic' ? 'rgba(34,197,94,0.4)' : l === 'Medium' ? 'rgba(245,158,11,0.4)' : 'rgba(124,58,237,0.4)',
                }}>
                  {l === 'Basic' ? '🌱' : l === 'Medium' ? '🚀' : '⚡'} {l}
                </button>
              ))}
            </div>
          )}

          {/* Done / Retry when step active */}
          {tutor.phase === 'step_active' && (
            <div style={{ display: 'flex', gap: 6, padding: '0 12px 6px', flexShrink: 0 }}>
              <button onClick={tutor.handleStepDone} id="widget-done-btn" style={{
                flex: 1, padding: '8px 0', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg,#22c55e,#16a34a)', color: '#fff',
                fontSize: 12, fontWeight: 700,
              }}>✓ Done — I did it!</button>
              <button onClick={tutor.handleRetry} style={{
                padding: '8px 14px', borderRadius: 10, border: '1px solid #e2e8f0',
                background: '#f8fafc', color: '#64748b', fontSize: 12, cursor: 'pointer',
              }}>↺</button>
            </div>
          )}

          {/* Start over when finished */}
          {tutor.phase === 'finished' && (
            <div style={{ padding: '0 12px 6px', flexShrink: 0 }}>
              <button onClick={tutor.handleStartOver} style={{
                width: '100%', padding: '8px 0', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#000',
                fontSize: 12, fontWeight: 700,
              }}>✦ Learn Something Else</button>
            </div>
          )}


          {/* ── Control Panel (Language + Actions) ── */}
          <div style={{
            margin: '6px 12px 0',
            background: 'linear-gradient(135deg, rgba(14,165,233,0.07), rgba(99,102,241,0.07))',
            border: '1px solid rgba(99,102,241,0.18)',
            borderRadius: '10px',
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '7px',
            flexShrink: 0,
          }}>
            {/* Row 1 — Language Dropdowns */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {/* User Input Language */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>🎙️ Input Language</span>
                <select
                  id="voice-input-language-select"
                  value={selectedLanguage}
                  onChange={(e) => {
                    const lang = e.target.value;
                    setLanguage(lang);
                    updateSetting({ ...settings, voiceLanguage: lang });
                  }}
                  title="User Input Language (Speech Recognition)"
                  style={{
                    fontSize: '11px', padding: '4px 6px', borderRadius: '6px',
                    border: '1px solid rgba(99,102,241,0.3)', background: 'rgba(255,255,255,0.92)',
                    color: '#1e293b', cursor: 'pointer', outline: 'none', width: '100%',
                    fontWeight: 500,
                  }}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>
              </div>

              {/* AI Output Language */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>🔊 Output Language</span>
                <select
                  id="voice-output-language-select"
                  value={selectedOutputLanguage}
                  onChange={(e) => {
                    const lang = e.target.value;
                    setOutputLanguage(lang);
                    updateSetting({ ...settings, voiceOutputLanguage: lang });
                  }}
                  title="AI Output Language (Response & TTS)"
                  style={{
                    fontSize: '11px', padding: '4px 6px', borderRadius: '6px',
                    border: '1px solid rgba(14,165,233,0.3)', background: 'rgba(255,255,255,0.92)',
                    color: '#1e293b', cursor: 'pointer', outline: 'none', width: '100%',
                    fontWeight: 500,
                  }}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>
              </div>

              {/* Learning Mode */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 2 }}>
                    <text x="0" y="13" fontSize="11" fill="#64748b">{`{`}</text>
                    <circle cx="8" cy="7" r="2" fill="#64748b" opacity="0.85" />
                    <text x="11" y="13" fontSize="11" fill="#64748b">{`}`}</text>
                  </svg>
                  Learning Mode
                </span>
                <select
                  id="learn-mode-select"
                  value={learningMode}
                  onChange={(e) => setLearningMode(e.target.value as 'active' | 'review' | 'practice')}
                  title="Select the current learning engagement mode"
                  style={{
                    fontSize: '11px', padding: '4px 6px', borderRadius: '6px',
                    border: '1px solid rgba(245,158,11,0.3)', background: 'rgba(255,255,255,0.92)',
                    color: '#1e293b', cursor: 'pointer', outline: 'none', width: '100%',
                    fontWeight: 500,
                  }}
                >
                  <option value="active">Active (Engaged) ✓</option>
                  <option value="review">Review</option>
                  <option value="practice">Practice</option>
                </select>
              </div>
            </div>

            {/* Row 2 — Action Buttons */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {/* Mute Button */}
              <button
                id="learn-mute-btn"
                type="button"
                onClick={toggleMuted}
                title={isMuted ? 'Unmute AI voice output' : 'Mute AI voice output'}
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                  padding: '6px 10px', borderRadius: '7px', border: '1px solid',
                  cursor: 'pointer', fontSize: '11px', fontWeight: 600, transition: 'all 0.2s',
                  background: isMuted ? 'rgba(239,68,68,0.12)' : 'rgba(255,255,255,0.7)',
                  borderColor: isMuted ? '#fca5a5' : 'rgba(15,23,42,0.15)',
                  color: isMuted ? '#ef4444' : '#475569',
                }}
              >
                {isMuted ? <VolumeX size={12} strokeWidth={2} /> : <Volume2 size={12} strokeWidth={2} />}
                {isMuted ? 'Unmute' : 'Mute'}
              </button>

              {/* Stop Response Button */}
              <button
                id="learn-stop-btn"
                type="button"
                onClick={async () => {
                  onStopTTS();
                  if (agentStatus === StatusEnum.RUNNING) {
                    await api.stopRun().catch(() => {});
                  }
                }}
                title="Stop current AI response"
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                  padding: '6px 10px', borderRadius: '7px', border: '1px solid rgba(245,158,11,0.4)',
                  cursor: 'pointer', fontSize: '11px', fontWeight: 600, transition: 'all 0.2s',
                  background: 'rgba(245,158,11,0.1)',
                  color: '#d97706',
                }}
              >
                <Square size={11} strokeWidth={2} fill="currentColor" />
                Stop
              </button>

              {/* Reset Button */}
              <button
                id="learn-reset-btn"
                type="button"
                onClick={onReset}
                title="Reset conversation and clear memory"
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                  padding: '6px 10px', borderRadius: '7px', border: '1px solid rgba(239,68,68,0.3)',
                  cursor: 'pointer', fontSize: '11px', fontWeight: 600, transition: 'all 0.2s',
                  background: 'rgba(239,68,68,0.08)',
                  color: '#ef4444',
                }}
              >
                <RotateCcw size={11} strokeWidth={2} />
                Reset
              </button>
            </div>
          </div>

          {/* Input row */}
          <div style={{ display: 'flex', gap: 6, padding: '6px 12px 10px', borderTop: '1px solid #e2e8f0', background: '#fff', flexShrink: 0 }}>
            {tutor.phase !== 'idle' && (
              <button
                onClick={tutor.handleStartOver}
                title="Reset Guide"
                style={{
                  width: 36, height: 36, borderRadius: 10, border: '1px solid #fee2e2',
                  background: '#fef2f2', color: '#ef4444', fontSize: 16, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                }}
              >
                ↺
              </button>
            )}
            <textarea
              ref={learnInputRef}
              id="widget-learn-input"
              rows={1}
              value={learnInput}
              onChange={e => setLearnInput(e.target.value)}
              onKeyDown={handleLearnKey}
              disabled={tutor.phase === 'planning' || tutor.phase === 'verifying'}
              placeholder={tutor.phase === 'idle' ? 'What do you want to learn?' : tutor.phase === 'skill_assess' ? 'Basic, Medium or Advanced?' : 'Ask HI-Bee...'}
              style={{
                flex: 1, resize: 'none', border: '1px solid #e2e8f0', borderRadius: 10,
                padding: '8px 10px', fontSize: 12, fontFamily: 'inherit', outline: 'none',
                background: '#f8fafc', color: '#0f172a', lineHeight: 1.4,
              }}
            />
            {/* Mic button for Learn tab */}
            <button
              type="button"
              onClick={tutor.toggleTutorMic}
              title={tutor.tutorListening ? 'Stop recording & translate' : 'Start speaking'}
              style={{
                width: 36, height: 36, borderRadius: 10, border: '1px solid', alignSelf: 'flex-end',
                borderColor: tutor.tutorListening ? '#dc2626' : '#e2e8f0',
                background: tutor.tutorListening ? '#ef4444' : '#f8fafc',
                color: tutor.tutorListening ? '#fff' : '#64748b',
                display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
                transition: 'all 0.2s',
              }}
            >
              {tutor.tutorListening ? (
                <Square size={13} fill="currentColor" stroke="none" />
              ) : (
                <Mic size={13} />
              )}
            </button>
            <button
              onClick={handleLearnSend}
              disabled={!learnInput.trim() || tutor.phase === 'planning' || tutor.phase === 'verifying'}
              style={{
                width: 36, height: 36, borderRadius: 10, border: 'none', cursor: 'pointer', alignSelf: 'flex-end',
                background: learnInput.trim() ? 'linear-gradient(135deg,#f59e0b,#d97706)' : '#f1f5f9',
                color: learnInput.trim() ? '#000' : '#cbd5e1', fontSize: 16, display: 'flex',
                alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'all 0.15s',
              }}
            >➤</button>
          </div>
        </div>
      )}

      {/* ── VOICE TAB ── */}
      {activeTab === 'voice' && (<>
      <div className="voice-panel-header">
        <RobotAvatar state={avatarState} size={28} />
        <span className="voice-panel-title">HI-Bee</span>
        <span className={stateBadgeClass}>
          {stateBadgeLabel()}
        </span>
        <button
          className="voice-ctrl-btn hover:text-indigo-400 hover:border-indigo-400/40"
          onClick={() => window.electron.ipcRenderer.invoke('voice:open-settings').catch(() => {})}
          title="Open Settings Configuration"
          style={{ marginRight: 4 }}
        >
          <Settings size={12} strokeWidth={1} />
        </button>
        <button
          className="voice-ctrl-btn hover:text-red-500 hover:border-red-500/40"
          onClick={() => updateSetting({ ...settings, voiceEnabled: false })}
          title="Turn off Voice Agent completely"
          style={{ marginRight: 6 }}
        >
          <Power size={12} strokeWidth={1} />
        </button>
        <button className="voice-ctrl-btn" onClick={onClose} title="Minimize to orb">
          <X size={12} strokeWidth={1} />
        </button>
      </div>

      {/* Conversation History (Expands to fill vertical space) */}
      <div 
        ref={scrollRef}
        className="voice-chat-history custom-scrollbar" 
        style={{ 
          flex: 1, 
          overflowY: 'auto', 
          padding: '12px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          maxHeight: isHeightAuto ? '200px' : 'none',
          minHeight: history.length > 0 ? '60px' : '0px'
        }}
      >
        {history.map((msg, i) => (
          <div 
            key={i} 
            className={`voice-msg ${msg.role}`}
            style={{
              alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
              background: msg.role === 'user' ? '#0ea5e9' : 'rgba(15, 23, 42, 0.06)',
              color: msg.role === 'user' ? '#fff' : '#334155',
              padding: '8px 12px',
              borderRadius: '12px',
              borderBottomRightRadius: msg.role === 'user' ? '4px' : '12px',
              borderBottomLeftRadius: msg.role === 'assistant' ? '4px' : '12px',
              maxWidth: '85%',
              fontSize: '13px',
              lineHeight: 1.4,
              wordBreak: 'break-word'
            }}
          >
            {msg.text}
          </div>
        ))}
      </div>

      {/* Live transcript bar */}
      {liveTranscript && (
        <div className="voice-live-bar" style={{ margin: '0 12px 4px 12px', fontSize: '11px', color: '#a78bfa', background: 'rgba(167,139,250,0.05)', padding: '4px 8px', borderRadius: '4px' }}>
          🎙 {liveTranscript}
        </div>
      )}


      <form onSubmit={handleTextSubmit} className="voice-text-form-container" style={{ margin: '6px 12px 8px', display: 'flex', gap: '8px', background: 'rgba(15, 23, 42, 0.04)', padding: '6px', borderRadius: '8px', border: '1px solid rgba(15, 23, 42, 0.08)' }}>
        <input
          type="text"
          className="voice-text-input-field"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder={isListening ? "🎙️ Recording... Speak now..." : "Type or speak to start learning..."}
          disabled={avatarState === 'thinking'}
          style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', color: '#0f172a', fontSize: '13px', padding: '0 8px' }}
        />
        
        {/* Mic Button */}
        <button
          type="button"
          id="voice-mic-btn"
          className={`voice-text-send-btn ${isListening ? 'listening-pulse active' : ''}`}
          onClick={onToggleMic}
          title={isListening ? 'Stop recording & transcribe' : 'Start recording'}
          style={{
            background: isListening ? '#ef4444' : 'rgba(255,255,255,0.08)',
            color: isListening ? '#fff' : '#94a3b8',
            border: '1px solid',
            borderColor: isListening ? '#dc2626' : 'rgba(255,255,255,0.1)',
            padding: '8px',
            borderRadius: '6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all 0.2s'
          }}
        >
          {isListening ? <Square size={12} strokeWidth={1} fill="currentColor" /> : <Mic size={12} strokeWidth={1} />}
        </button>

        {/* Send Button */}
        <button
          type="submit"
          className="voice-text-send-btn"
          disabled={!textInput.trim() || avatarState === 'thinking' || isListening}
          title="Send message (Enter)"
          style={{
            background: 'rgba(99,102,241,0.2)',
            color: '#c7d2fe',
            border: '1px solid rgba(99,102,241,0.3)',
            padding: '8px',
            borderRadius: '6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            opacity: (!textInput.trim() || avatarState === 'thinking' || isListening) ? 0.4 : 1,
            transition: 'all 0.2s'
          }}
        >
          <Send size={12} strokeWidth={1} />
        </button>
      </form>

      {/* Settings Toggle */}
      <div 
        style={{ padding: '8px 12px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #e2e8f0', fontSize: '12px', color: '#64748b', fontWeight: 600, background: '#f8fafc' }}
        onClick={() => {
          setIsSettingsExpanded(!isSettingsExpanded);
          onHeightReset?.();
        }}
        title="Toggle Learning Settings"
      >
        <span>Voice Settings</span>
        {isSettingsExpanded ? <ChevronUp size={14} strokeWidth={2} /> : <ChevronDown size={14} strokeWidth={2} />}
      </div>

      {/* Footer / Controls Section */}
      {isSettingsExpanded && (
        <div className="voice-footer">
          {/* Dropdowns Row (Language and Voice Accent selectors) */}
          <div className="voice-settings-row" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
              <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>User Input Language:</span>
              <select
                className="voice-lang-select"
                value={selectedLanguage}
                onChange={(e) => {
                  const lang = e.target.value;
                  setLanguage(lang);
                  // Persist to settings so it survives app restart
                  updateSetting({ ...settings, voiceLanguage: lang });
                }}
                title="Select Input Language (Recognition)"
                style={{ width: '100%' }}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>🎙️ {l.label}</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
              <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>AI Output Language:</span>
              <select
                className="voice-lang-select"
                value={selectedOutputLanguage}
                onChange={(e) => {
                  const lang = e.target.value;
                  setOutputLanguage(lang);
                  // Persist to settings so it survives app restart
                  updateSetting({ ...settings, voiceOutputLanguage: lang });
                }}
                title="Select Output Language (Response)"
                style={{ width: '100%' }}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>🔊 {l.label}</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
              <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>AI Speaking:</span>
              <select
                className="voice-lang-select"
                value={hibeeAutoSpeak ? "true" : "false"}
                onChange={(e) => {
                  const auto = e.target.value === "true";
                  setHibeeAutoSpeak(auto);
                }}
                title="Select if AI speaks responses"
                style={{ width: '100%' }}
              >
                <option value="true">🗣️ Speak AI Responses (ON)</option>
                <option value="false">🔇 Mute AI Responses (OFF)</option>
              </select>
            </div>

            {langVoices.length > 1 && (
              <select
                className="voice-lang-select"
                value={selectedVoiceURI}
                onChange={(e) => setVoice(e.target.value)}
                title="Select Voice/Accent"
                style={{ width: '100%' }}
              >
                <option value="">Default Accent (Web Speech fallback)</option>
                {langVoices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name.replace(/(Google |Microsoft )/g, '').slice(0, 20)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Wakeup Mode and Wake Phrase Settings Row */}
          <div className="voice-settings-row">
            <select
              className="voice-lang-select"
              value={voiceWakeupMode}
              onChange={(e) => {
                const val = e.target.value as 'hotkey' | 'phrase' | 'live_agent';
                setWakeupMode(val);
                updateSetting({ ...settings, voiceWakeupMode: val });
              }}
              title="Select Wake Mode"
            >
              <option value="hotkey">🔑 Hotkey Mode</option>
              <option value="phrase">🗣️ Wake Word</option>
              <option value="live_agent">🤖 Live Agent</option>
            </select>

            {voiceWakeupMode === 'phrase' && (
              <input
                type="text"
                className="voice-lang-select voice-accent-select"
                style={{ padding: '0 8px', fontSize: '11px', height: '32px' }}
                value={voiceWakePhrase}
                onChange={(e) => {
                  const val = e.target.value;
                  setWakePhrase(val);
                  updateSetting({ ...settings, voiceWakePhrase: val });
                }}
                placeholder="Wake Phrase"
                title="Wake Phrase"
              />
            )}
            <button
              type="button"
              className="voice-ctrl-btn"
              onClick={() => {
                window.electron.ipcRenderer.invoke('voice:manage-gestures').catch(() => {});
              }}
              title="Manage Gestures"
              style={{ height: '32px', width: 'auto', padding: '0 12px', fontSize: '11px', borderRadius: '16px', background: 'rgba(255, 255, 255, 0.1)', border: '1px solid rgba(255, 255, 255, 0.1)', color: '#fff', display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              ✋ Manage Gestures
            </button>
            <button
              type="button"
              className="voice-ctrl-btn"
              onClick={() => {
                window.electron.ipcRenderer.invoke('open-main-window', { route: '/hibee-learn' }).catch(() => {
                  // Fallback: open in new window via shell
                  window.open('http://localhost:5173/#/hibee-learn', '_blank');
                });
              }}
              title="Open HI-Bee Guided Learning"
              style={{ height: '32px', width: 'auto', padding: '0 12px', fontSize: '11px', borderRadius: '16px', background: 'rgba(245, 158, 11, 0.2)', border: '1px solid rgba(245, 158, 11, 0.4)', color: '#f59e0b', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}
              id="widget-hibee-learn-btn"
            >
              ✦ Guided Learning
            </button>
          </div>
        </div>
      )}

      {/* Actions/Controls Row - Always Visible */}
      <div className="voice-footer" style={{ borderTop: isSettingsExpanded ? 'none' : '1px solid #e2e8f0', paddingTop: isSettingsExpanded ? '0' : '14px' }}>
        <div className="voice-controls-row">
          {/* Start/Stop Mic Button */}
          <button
            type="button"
            className={`voice-ctrl-btn ${isListening ? 'active' : ''}`}
            onClick={onToggleMic}
            title={isListening ? 'Stop Listening' : 'Start Listening'}
            style={{
              color: isListening ? '#ef4444' : undefined,
              borderColor: isListening ? '#dc2626' : undefined,
              background: isListening ? 'rgba(239, 68, 68, 0.15)' : undefined,
            }}
          >
            {isListening ? <Mic size={16} strokeWidth={1} className="listening-pulse" /> : <MicOff size={16} strokeWidth={1} />}
          </button>

          {/* Mute toggle */}
          <button
            className={`voice-ctrl-btn ${isMuted ? 'active' : ''}`}
            onClick={toggleMuted}
            title={isMuted ? 'Unmute Voice output' : 'Mute Voice output'}
          >
            {isMuted ? <VolumeX size={16} strokeWidth={1} /> : <Volume2 size={16} strokeWidth={1} />}
          </button>

          {/* Background Execution Toggle */}
          <button
            className={`voice-ctrl-btn ${runInBackground ? 'active' : ''}`}
            onClick={() => setRunInBackground(!runInBackground)}
            title={runInBackground ? 'Background Mode: ON (Apps launch without focus)' : 'Background Mode: OFF (Apps steal focus)'}
            style={{
              color: runInBackground ? '#a78bfa' : undefined,
              borderColor: runInBackground ? '#8b5cf6' : undefined,
              background: runInBackground ? 'rgba(167, 139, 250, 0.15)' : undefined,
            }}
          >
            {runInBackground ? <EyeOff size={16} strokeWidth={1} /> : <Eye size={16} strokeWidth={1} />}
          </button>

          {/* Reset Memory / Clear Memory Button */}
          <button
            type="button"
            className="voice-ctrl-btn"
            style={{ color: '#d97706', borderColor: '#fde047' }}
            onClick={onReset}
            title="Reset/Clear memory and start fresh"
          >
            <RotateCcw size={16} strokeWidth={1} />
          </button>

          {/* Toggle Vision Panel Button */}
          <button
            type="button"
            className={`voice-ctrl-btn ${showVisionPanel ? 'active' : ''}`}
            onClick={onToggleVisionPanel}
            title={showVisionPanel ? 'Hide Visual Engine' : 'Show Visual Engine'}
            style={{
              color: showVisionPanel ? '#38bdf8' : undefined,
              borderColor: showVisionPanel ? '#7dd3fc' : undefined,
              background: showVisionPanel ? 'rgba(56, 189, 248, 0.15)' : undefined,
            }}
          >
            <Video size={16} strokeWidth={1} />
          </button>

          {/* TTS Play/Pause controls */}
          {(avatarState === 'speaking' || isPaused || history.some((t) => t.role === 'assistant')) && (
            <div className="flex items-center gap-1 border-l border-white/10 pl-2 ml-1">
              {avatarState === 'speaking' ? (
                <button
                  className="voice-ctrl-btn"
                  onClick={onPauseTTS}
                  title="Pause response"
                >
                  <Pause size={16} strokeWidth={1} />
                </button>
              ) : (
                <button
                  className="voice-ctrl-btn"
                  onClick={isPaused ? onResumeTTS : onPlayLast}
                  title={isPaused ? "Resume response" : "Replay last response"}
                >
                  <Play size={16} strokeWidth={1} />
                </button>
              )}

              {(avatarState === 'speaking' || isPaused) && (
                <button
                  className="voice-ctrl-btn"
                  onClick={onStopTTS}
                  title="Stop speaking"
                >
                  <Square size={12} strokeWidth={1} fill="currentColor" style={{ transform: 'scale(0.8)' }} />
                </button>
              )}
            </div>
          )}

          {/* Volume slider control */}
          <div className="flex items-center gap-2 border-l border-white/10 pl-2 ml-1 bg-white/5 rounded-full px-2 py-0.5" style={{ height: '32px' }}>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setVolume(val);
                if (isMuted && val > 0) toggleMuted();
              }}
              className="voice-volume-slider"
              title={`Volume: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
            />
          </div>

          {/* Stop Agent Task button (Stop/Abort execution) */}
          {(agentStatus === StatusEnum.RUNNING || avatarState === 'executing' || avatarState === 'thinking' || avatarState === 'speaking') && (
            <button
              className="voice-ctrl-btn active stop-task-btn"
              style={{ background: '#fee2e2', borderColor: '#fca5a5', color: '#ef4444' }}
              onClick={async () => {
                await api.stopRun();
                onStopTTS();
              }}
              title="Stop Agent Task"
            >
              <Square size={16} strokeWidth={1} fill="currentColor" />
            </button>
          )}

          {/* Quick-access: HI-Bee Guided Learning — glows blue when Learn tab is active */}
          <button
            type="button"
            className="voice-ctrl-btn"
            onClick={() => setActiveTab('learn')}
            title="Switch to Learn mode"
            style={{
              color: '#f59e0b',
              borderColor: 'rgba(245,158,11,0.5)',
              background: 'rgba(245,158,11,0.12)',
              fontSize: '14px',
              padding: '0 6px',
              transition: 'all 0.2s',
            }}
            id="widget-hibee-learn-icon-btn"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <text x="0" y="13" fontSize="11" fill="currentColor">{`{`}</text>
              <circle cx="8" cy="7" r="2" fill="currentColor" opacity="0.9" />
              <text x="11" y="13" fontSize="11" fill="currentColor">{`}`}</text>
            </svg>
          </button>
        </div>
      </div>

      {/* Task Knowledge Base */}
      {taskKB && (
        <div className="voice-task-kb">
          <div
            className="voice-task-kb-title"
            style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}
            onClick={() => setTaskExpanded((v) => !v)}
          >
            Task: {taskKB.taskTitle}
            {taskExpanded ? <ChevronUp size={10} strokeWidth={1} /> : <ChevronDown size={10} strokeWidth={1} />}
          </div>
          {taskExpanded && taskKB.steps.map((step: any) => (
            <div key={step.stepNumber} className="voice-task-step">
              <span className={`voice-task-step-num ${step.status}`}>{step.stepNumber}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {step.description}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Visual Resize Handle (Bottom Right) */}
      <div 
        style={{ 
          position: 'absolute', 
          bottom: 2, 
          right: 2, 
          pointerEvents: 'none', 
          opacity: 0.3,
          color: '#64748b',
          zIndex: 10
        }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="15 3 21 3 21 9"></polyline>
          <line x1="9" y1="21" x2="21" y2="9"></line>
        </svg>
      </div>
      </>)}
    </div>
  );
}
