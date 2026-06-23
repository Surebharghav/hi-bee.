/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * HiBeeLearningPage — the full guided learning experience.
 * Left panel: chat conversation with HI-Bee.
 * Right panel: live screenshot with animated highlight overlay.
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, RefreshCw, BookOpen, FolderOpen, Play, Mic, Square } from 'lucide-react';
import { useHiBeeTutor } from '../../hooks/useHiBeeTutor';
import { HighlightOverlay } from '../../components/HiBeeLiveView/HighlightOverlay';
import { selectCurrentStep, selectProgress, useHiBeeTutorStore } from '../../store/hibeeTutorStore';
import type { TutorMessage } from '../../store/hibeeTutorStore';
import './hibee-learn.css';

const LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-AU', label: 'English (AU)' },
  { code: 'en-IN', label: 'English (IN)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'te-IN', label: 'Telugu' },
  { code: 'ta-IN', label: 'Tamil' },
  { code: 'kn-IN', label: 'Kannada' },
  { code: 'ml-IN', label: 'Malayalam' },
  { code: 'bn-IN', label: 'Bengali' },
  { code: 'mr-IN', label: 'Marathi' },
  { code: 'gu-IN', label: 'Gujarati' },
  { code: 'pa-IN', label: 'Punjabi' },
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

// ── Simple markdown-to-JSX renderer (bold, italic, bullets) ─────────────────

function renderMarkdown(text: string): React.ReactNode {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => {
        // Bullet points
        if (line.startsWith('•') || line.startsWith('- ') || line.startsWith('* ')) {
          const content = line.replace(/^[•\-\*]\s*/, '');
          return <li key={i}>{renderInline(content)}</li>;
        }
        return (
          <React.Fragment key={i}>
            {renderInline(line)}
            {i < lines.length - 1 && <br />}
          </React.Fragment>
        );
      })}
    </>
  );
}

function renderInline(text: string): React.ReactNode {
  // Bold: **text**
  const boldRe = /\*\*(.+?)\*\*/g;
  // Italic: *text*
  const italicRe = /\*(.+?)\*/g;

  const parts: React.ReactNode[] = [];

  // Combine bold first
  const combined = text.replace(boldRe, (_, g) => `\x00BOLD\x01${g}\x02`);
  const segments = combined.split(/(\x00BOLD\x01.*?\x02)/);

  segments.forEach((seg, i) => {
    if (seg.startsWith('\x00BOLD\x01')) {
      const inner = seg.slice(7, -1);
      parts.push(<strong key={i}>{inner}</strong>);
    } else {
      // Handle italic inside non-bold
      const italicParts = seg.split(italicRe);
      italicParts.forEach((p, j) => {
        if (j % 2 === 1) {
          parts.push(<em key={`${i}-${j}`}>{p}</em>);
        } else {
          parts.push(p);
        }
      });
    }
  });

  return <>{parts}</>;
}

// ── Message bubble component ─────────────────────────────────────────────────

const MessageBubble: React.FC<{ msg: TutorMessage }> = ({ msg }) => {
  if (msg.isTyping) {
    return (
      <div className="hbl-msg hbl-msg--hibee">
        <div className="hbl-msg-avatar">🐝</div>
        <div className="hbl-msg-bubble">
          <div className="hbl-typing">
            <span className="hbl-typing-dot" />
            <span className="hbl-typing-dot" />
            <span className="hbl-typing-dot" />
          </div>
        </div>
      </div>
    );
  }

  if (msg.role === 'system') {
    return (
      <div className="hbl-msg hbl-msg--system">
        <div className="hbl-msg-bubble">{renderMarkdown(msg.text)}</div>
      </div>
    );
  }

  if (msg.role === 'user') {
    return (
      <div className="hbl-msg hbl-msg--user">
        <div className="hbl-msg-bubble">{msg.text}</div>
      </div>
    );
  }

  return (
    <div className="hbl-msg hbl-msg--hibee">
      <div className="hbl-msg-avatar">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <text x="0" y="13" fontSize="11" fill="#000">{`{`}</text>
          <circle cx="8" cy="7" r="2" fill="#000" opacity="0.85" />
          <text x="11" y="13" fontSize="11" fill="#000">{`}`}</text>
        </svg>
      </div>
      <div className="hbl-msg-bubble">{renderMarkdown(msg.text)}</div>
    </div>
  );
};

// ── Main page ────────────────────────────────────────────────────────────────

const HiBeeLearningPage: React.FC = () => {
  const navigate = useNavigate();
  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const {
    phase,
    conversation,
    highlightBox,
    lastScreenshot,
    lessonMode,
    lessonFile,
    lessonPath,
    tutorLanguage,
    tutorListening,
    setTutorLanguage,
    toggleTutorMic,
    handleUserMessage,
    handleSkillSelect,
    handleStepDone,
    handleRetry,
    handleStartOver,
    handleLoadLesson,
    handleStartLesson,
    initialize,
  } = useHiBeeTutor();

  const store = useHiBeeTutorStore();
  const currentStep = selectCurrentStep(store);
  const progress = selectProgress(store);

  // Initialize welcome message on mount
  useEffect(() => {
    initialize();
  }, []);

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [inputText]);

  const canSend = inputText.trim().length > 0 && phase !== 'planning' && phase !== 'verifying' && phase !== 'launching';
  const isStepActive = phase === 'step_active';
  const isFinished = phase === 'finished';
  const isLessonReady = lessonMode && lessonFile && (phase === 'idle' || phase === 'error');

  const send = useCallback(async () => {
    if (!canSend) return;
    const text = inputText.trim();
    setInputText('');
    await handleUserMessage(text);
  }, [inputText, canSend, handleUserMessage]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const getInputPlaceholder = () => {
    if (phase === 'skill_assess') return 'Type Basic, Medium, or Advanced…';
    if (lessonMode) return 'Ask a question about this step…';
    switch (phase) {
      case 'idle': return 'e.g. "Teach me MS Paint" or "Teach me Notepad"…';
      case 'planning': return 'Generating your lesson plan…';
      case 'launching': return 'Launching the application…';
      case 'step_active': return 'Ask a question or click "✓ Done" when ready…';
      case 'verifying': return 'Moving to next step…';
      case 'finished': return 'Try: "Teach me Calculator" or another app!';
      default: return 'Type a message…';
    }
  };

  // Skill level quick-pick (shown during skill_assess phase)
  const skillPills = phase === 'skill_assess' && (
    <div className="hbl-skill-pills">
      {(['Basic', 'Medium', 'Advanced'] as const).map((level) => (
        <button
          key={level}
          className={`hbl-skill-pill hbl-skill-pill--${level.toLowerCase()}`}
          onClick={() => handleSkillSelect(level)}
        >
          {level === 'Basic' ? '🌱 Basic' : level === 'Medium' ? '🚀 Medium' : '⚡ Advanced'}
        </button>
      ))}
    </div>
  );

  // Derive file name from path for display
  const lessonFileName = lessonPath
    ? lessonPath.replace(/\\/g, '/').split('/').pop() ?? lessonPath
    : null;

  return (
    <div className="hbl-root">
      {/* ── LEFT: Chat panel ── */}
      <div className="hbl-chat-panel">
        {/* Header */}
        <div className="hbl-chat-header">
          <button
            className="hbl-icon-btn"
            onClick={() => navigate('/')}
            title="Back to home"
          >
            <ArrowLeft size={14} />
          </button>
        <div className="hbl-header-bee">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
            <text x="1" y="16" fontSize="13" fill="#000" fontWeight="bold">{`{`}</text>
            <circle cx="10" cy="9" r="3" fill="#000" opacity="0.85" />
            <text x="13" y="16" fontSize="13" fill="#000" fontWeight="bold">{`}`}</text>
          </svg>
        </div>
          <div className="hbl-header-info">
            <div className="hbl-header-name">HI-Bee Assistant</div>
            <div className="hbl-header-status">
              {phase === 'planning' || phase === 'verifying' || phase === 'launching'
                ? 'Thinking…'
                : lessonMode
                ? `Lesson mode${lessonFileName ? ` · ${lessonFileName}` : ''}`
                : 'Ready to teach'}
            </div>
          </div>
          <div className="hbl-header-actions">
            {/* Language Select dropdown */}
            <select
              value={tutorLanguage}
              onChange={(e) => setTutorLanguage(e.target.value)}
              title="Select Input Language"
              className="hbl-lang-select"
              style={{
                fontSize: '11px',
                padding: '4px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: '#fff',
                color: '#334155',
                marginRight: '8px',
                cursor: 'pointer',
                outline: 'none',
                fontWeight: 600,
              }}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </select>
            {/* Load Lesson File button */}
            <button
              className="hbl-icon-btn hbl-load-btn"
              onClick={handleLoadLesson}
              title="Load lesson file (.json)"
              id="hibee-load-lesson-btn"
            >
              <FolderOpen size={13} />
            </button>
            <button
              className="hbl-icon-btn"
              onClick={handleStartOver}
              title="Start over"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        </div>

        {/* Lesson file badge */}
        {lessonMode && lessonFile && (
          <div className="hbl-lesson-badge">
            <span className="hbl-lesson-badge-icon">📘</span>
            <span className="hbl-lesson-badge-text">
              {lessonFile.window_title} · {lessonFile.steps.length} steps
            </span>
          </div>
        )}

        {/* Progress bar (visible when a plan is active) */}
        {store.plan.length > 0 && (
          <div className="hbl-progress-bar-wrap">
            <div style={{ height: 10 }} />
            <div className="hbl-progress-track">
              <div
                className="hbl-progress-fill"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            <div className="hbl-progress-label">
              {isFinished
                ? `✅ Completed all ${progress.total} steps!`
                : `Step ${progress.current} of ${progress.total}`}
            </div>
          </div>
        )}

        {/* Messages */}
        <div className="hbl-messages">
          {conversation.map((msg) => (
            <MessageBubble key={msg.id} msg={msg} />
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        <div className="hbl-input-area">
          {/* Skill level quick-pick */}
          {skillPills}

          {/* ── Lesson mode CTA: Start Lesson button ── */}
          {isLessonReady && (
            <button
              className="hbl-start-lesson-btn"
              onClick={handleStartLesson}
              id="hibee-start-lesson-btn"
            >
              <Play size={14} style={{ display: 'inline', marginRight: 6 }} />
              ▶ Start Lesson
            </button>
          )}

          {/* Done / Retry buttons when step is active */}
          {isStepActive && (
            <div className="hbl-action-btns">
              <button className="hbl-done-btn" onClick={handleStepDone} id="hibee-done-btn">
                ✓ Done — I did it!
              </button>
              <button className="hbl-retry-btn" onClick={handleRetry} id="hibee-retry-btn">
                ↺ Show again
              </button>
            </div>
          )}

          {/* New task button when finished */}
          {isFinished && (
            <button className="hbl-done-btn" onClick={handleStartOver}>
              ✦ Learn Something Else
            </button>
          )}

          {/* Load lesson shortcut (shown in idle state when no lesson loaded) */}
          {!lessonMode && (phase === 'idle' || phase === 'finished') && (
            <button
              className="hbl-load-lesson-cta"
              onClick={handleLoadLesson}
              id="hibee-load-lesson-cta"
            >
              <FolderOpen size={12} style={{ display: 'inline', marginRight: 6 }} />
              📂 Load a lesson file (.json)
            </button>
          )}

          {/* Text input row */}
          <div className="hbl-input-row">
            <textarea
              ref={textareaRef}
              className="hbl-textarea"
              placeholder={getInputPlaceholder()}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={phase === 'planning' || phase === 'verifying' || phase === 'launching'}
              id="hibee-chat-input"
              rows={1}
            />
            {/* Mic button for Learn page */}
            <button
              type="button"
              className={`hbl-mic-btn ${tutorListening ? 'active-pulse' : ''}`}
              onClick={toggleTutorMic}
              title={tutorListening ? 'Stop recording & translate' : 'Start speaking'}
              style={{
                background: tutorListening ? '#ef4444' : '#f8fafc',
                color: tutorListening ? '#fff' : '#64748b',
                border: '1px solid',
                borderColor: tutorListening ? '#dc2626' : '#e2e8f0',
                borderRadius: '8px',
                width: '36px',
                height: '36px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                marginRight: '4px',
                transition: 'all 0.2s',
                alignSelf: 'flex-end',
              }}
            >
              {tutorListening ? <Square size={14} fill="currentColor" stroke="none" /> : <Mic size={14} />}
            </button>
            <button
              className="hbl-send-btn"
              onClick={send}
              disabled={!canSend}
              id="hibee-send-btn"
              title="Send message"
            >
              ➤
            </button>
          </div>
        </div>
      </div>

      {/* ── RIGHT: Screen viewer panel ── */}
      <div className="hbl-screen-panel">
        <div className="hbl-screen-header">
          <div className="hbl-screen-title">
            <BookOpen size={13} style={{ display: 'inline', marginRight: 6 }} />
            Live Screen Guide
          </div>
          {currentStep && !isFinished && (
            <div className="hbl-step-badge">
              Step {currentStep.id} / {store.plan.length}
            </div>
          )}
        </div>

        {/* Screenshot + highlight */}
        <div className="hbl-screen-viewer">
          {lastScreenshot ? (
            <HighlightOverlay
              screenshot={lastScreenshot}
              box={isStepActive ? highlightBox : null}
              label={currentStep ? currentStep.target : undefined}
              stepNumber={currentStep?.id}
            />
          ) : (
            <div className="hbl-idle-screen">
              <div className="hbl-idle-bee">🐝</div>
              <div className="hbl-idle-text">
                {phase === 'skill_assess'
                  ? `Choose your level to start learning!`
                  : lessonMode && lessonFile
                  ? `Ready: ${lessonFile.window_title} · ${lessonFile.steps.length} steps\nTap ▶ Start Lesson!`
                  : 'Try: "Teach me MS Paint" or "Teach me Calculator"'}
              </div>
            </div>
          )}
        </div>

        {/* Current step instruction card */}
        {currentStep && isStepActive && (
          <div className="hbl-step-card">
            <div className="hbl-step-icon">🎯</div>
            <div className="hbl-step-content">
              <div className="hbl-step-num">Step {currentStep.id} — {currentStep.target}</div>
              <div className="hbl-step-instruction">{currentStep.instruction}</div>
              {currentStep.verificationHint && (
                <div className="hbl-step-hint">
                  ✓ <em>{currentStep.verificationHint}</em>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Finished celebration */}
        {isFinished && (
          <div className="hbl-finished-banner">
            <div className="hbl-finished-icon">🎉</div>
            <div className="hbl-finished-title">You did it!</div>
            <div className="hbl-finished-sub">
              You've successfully completed: <strong>{store.userTask || lessonFile?.window_title}</strong>
            </div>
            <button className="hbl-new-task-btn" onClick={handleStartOver}>
              ✦ Learn Something Else
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default HiBeeLearningPage;
