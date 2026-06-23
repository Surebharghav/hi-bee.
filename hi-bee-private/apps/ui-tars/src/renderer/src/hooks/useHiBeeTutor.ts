/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * useHiBeeTutor — Full conversational teaching state machine.
 */
import { useCallback, useEffect } from 'react';
import { useHiBeeTutorStore } from '../store/hibeeTutorStore';
import { api } from '../api';
import {
  generateTemplatePlan,
  APP_EXECUTABLE_MAP,
  type TutorPlan,
} from '../const/hibeeTutorPrompt';
import type { LessonFile } from '../typings/lesson';
import { useCloudSTT } from './useCloudSTT';
import { useVoiceTTS } from './useVoiceTTS';
import { useVoiceStore } from '../store/voiceStore';

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Convert a TutorPlan to a LessonFile the lessonService can execute */
function planToLessonFile(
  plan: TutorPlan,
  appKey: string,
): LessonFile {
  const appInfo = APP_EXECUTABLE_MAP[appKey] ?? {
    exe: `${appKey}.exe`,
    windowTitle: appKey,
  };
  return {
    app_executable: appInfo.exe,
    window_title: appInfo.windowTitle,
    steps: plan.steps.map((s) => ({
      instruction: s.instruction,
      target_element: s.target,
      action: 'click' as const,
      action_value: '',
      template_path: null,
    })),
  };
}

// ─── Hook ───────────────────────────────────────────────────────────────────

export function useHiBeeTutor() {
  const store = useHiBeeTutorStore();
  const { speak } = useVoiceTTS();
  // Keep tutorLanguage in sync with the Output Language dropdown at all times
  const voiceStore = useVoiceStore();
  useEffect(() => {
    if (voiceStore.selectedOutputLanguage && voiceStore.selectedOutputLanguage !== store.tutorLanguage) {
      store.setTutorLanguage(voiceStore.selectedOutputLanguage);
    }
  }, [voiceStore.selectedOutputLanguage]);

  // ── Lesson-mode IPC event listeners ────────────────────────────────────────
  useEffect(() => {
    const state = () => useHiBeeTutorStore.getState();

    // App is launching
    const onLaunching = (...args: any[]) => {
      const data = args[1] as { title: string; totalSteps: number };
      state().setPhase('launching');
      const text = `🚀 Opening **${data.title}**… Get ready to learn! (${data.totalSteps} steps)`;
      state().addMessage('hibee', text);
      speak(text.replace(/\*\*/g, ''), state().tutorLanguage);
    };

    // Locating element (brief searching state)
    const onLocating = (...args: any[]) => {
      const data = args[1] as {
        stepIndex: number; totalSteps: number;
        instruction: string; targetElement: string;
      };
      state().setCurrentStepIdx(data.stepIndex);
      state().setPhase('verifying');
    };

    // Element found → highlight + instruct
    const onStepStart = (...args: any[]) => {
      const data = args[1] as {
        stepIndex: number; totalSteps: number;
        instruction: string; targetElement: string;
        box: { x: number; y: number; w: number; h: number };
        action: string;
      };
      state().setCurrentStepIdx(data.stepIndex);
      state().setHighlightBox(data.box);
      state().setPhase('step_active');

      // Build a rich step message
      const tipText = state().plan[data.stepIndex]?.tip
        ? `\n\n💡 *Tip: ${state().plan[data.stepIndex].tip}*`
        : '';

      const text = `**Step ${data.stepIndex + 1} of ${data.totalSteps}** 🎯\n\n${data.instruction}${tipText}`;
      state().addMessage('hibee', text);

      // Capture fresh screenshot for the highlight overlay
      (api as any).captureScreen().then((res: any) => {
        if (res?.base64) state().setLastScreenshot(res.base64);
      });

      // Speak clean text
      const speakText = `${data.instruction}. ${state().plan[data.stepIndex]?.tip ? `Tip: ${state().plan[data.stepIndex].tip}` : ''}`;
      speak(speakText, state().tutorLanguage);
    };

    // Auto-advance countdown broadcast from lessonService
    const onAutoAdvance = (..._args: any[]) => {
      // Optionally show countdown — for now just update status text silently
    };

    // Element not found
    const onStepNotFound = (...args: any[]) => {
      const data = args[1] as {
        targetElement: string; message: string;
      };
      state().setPhase('error');
      state().setHighlightBox(null);
      const text = `⚠️ ${data.message}\n\nPlease make sure the application is fully open, then tap **↺ Show again** to retry.`;
      state().addMessage('hibee', text);
      speak(text.replace(/⚠️|↺/g, ''), state().tutorLanguage);
    };

    // Step action error
    const onStepError = (...args: any[]) => {
      const data = args[1] as { message: string };
      const text = `⚠️ ${data.message}`;
      state().addMessage('hibee', text);
      speak(data.message, state().tutorLanguage);
    };

    // All steps complete 🎉
    const onFinished = (...args: any[]) => {
      const data = args[1] as { totalSteps: number };
      state().setPhase('finished');
      state().setHighlightBox(null);
      const text = `🎉 **Amazing work!** You've completed all ${data.totalSteps} steps!\n\nYou now know the basics — keep practising and you'll be a pro in no time! 🐝✨`;
      state().addMessage('hibee', text);
      speak(`Amazing work! You've completed all ${data.totalSteps} steps! You now know the basics.`, state().tutorLanguage);
    };

    // Launch / general error
    const onError = (...args: any[]) => {
      const data = args[1] as { message: string };
      state().setPhase('error');
      const text = `❌ ${data.message}`;
      state().addMessage('hibee', text);
      speak(data.message, state().tutorLanguage);
    };

    const unsubLaunching = window.electron.ipcRenderer.on('lesson:launching', onLaunching);
    const unsubLocating = window.electron.ipcRenderer.on('lesson:step-locating', onLocating);
    const unsubStepStart = window.electron.ipcRenderer.on('lesson:step-start', onStepStart);
    const unsubAutoAdvance = window.electron.ipcRenderer.on('lesson:auto-advance', onAutoAdvance);
    const unsubStepNotFound = window.electron.ipcRenderer.on('lesson:step-not-found', onStepNotFound);
    const unsubStepError = window.electron.ipcRenderer.on('lesson:step-error', onStepError);
    const unsubFinished = window.electron.ipcRenderer.on('lesson:finished', onFinished);
    const unsubError = window.electron.ipcRenderer.on('lesson:error', onError);

    // ── Legacy VLM highlight listener ───────────────────────────────────────
    const onTutorHighlight = (...args: any[]) => {
      const data = args[1] as { instruction: string; box: any };
      state().setPhase('step_active');
      state().setHighlightBox(data.box);
      const text = data.instruction + '\n\n*When done, tap **✓ Done** below.*';
      state().addMessage('hibee', text);
      (api as any).captureScreen().then((res: any) => {
        if (res?.base64) state().setLastScreenshot(res.base64);
      });
      speak(data.instruction, state().tutorLanguage);
    };
    const unsubHighlight = window.electron.ipcRenderer.on('tutor:highlight', onTutorHighlight);

    return () => {
      unsubLaunching?.();
      unsubLocating?.();
      unsubStepStart?.();
      unsubAutoAdvance?.();
      unsubStepNotFound?.();
      unsubStepError?.();
      unsubFinished?.();
      unsubError?.();
      unsubHighlight?.();
    };
  }, [speak]);

  // ── Load lesson via native file picker ────────────────────────────────────
  const handleLoadLesson = useCallback(async () => {
    const result = await (api as any).openFilePicker();
    if (!result?.lesson) {
      if (result?.error) store.addMessage('hibee', `❌ Failed to load lesson: ${result.error}`);
      return;
    }
    const lesson: LessonFile = result.lesson;
    store.setLessonMode(true);
    store.setLessonPath(result.filePath);
    store.setLessonFile(lesson);
    const fakePlan = lesson.steps.map((s, i) => ({
      id: i + 1,
      instruction: s.instruction,
      target: s.target_element,
      location: '',
      verificationHint: '',
    }));
    store.setPlan(fakePlan);
    store.setCurrentStepIdx(0);
    store.setAppName(lesson.window_title);
    store.setPhase('idle');
    const text = `Loaded lesson: ${lesson.window_title} (${lesson.steps.length} steps). Tap Start Lesson to begin!`;
    store.addMessage(
      'hibee',
      `📘 Loaded lesson: **${lesson.window_title}** (${lesson.steps.length} steps)\n\nTap **▶ Start Lesson** to begin!`,
    );
    speak(text, store.tutorLanguage);
  }, [store, speak]);

  // ── Start the loaded lesson (from file picker) ────────────────────────────
  const handleStartLesson = useCallback(async () => {
    const lessonFile = useHiBeeTutorStore.getState().lessonFile;
    if (!lessonFile) {
      store.addMessage('hibee', '⚠️ No lesson loaded. Please load a lesson file first.');
      return;
    }
    store.setPhase('launching');
    await (api as any).start({ lesson: lessonFile });
  }, [store]);

  // ── User clicks "✓ Done" ──────────────────────────────────────────────────
  const handleStepDone = useCallback(async () => {
    const state = useHiBeeTutorStore.getState();
    store.setHighlightBox(null);
    if (state.lessonMode) {
      store.setPhase('verifying');
      store.addMessage('hibee', `🔍 Let me verify that...`);
      
      const beforeImg = state.lastScreenshot;
      const currentStep = state.plan[state.currentStepIdx];
      const hint = currentStep?.verificationHint || 'User completed the action';

      try {
        const afterRes = await (api as any).captureScreen();
        const afterImg = afterRes?.base64;

        if (beforeImg && afterImg) {
          const verifyResult = await (api as any).verifyStep({
            beforeImage: beforeImg,
            afterImage: afterImg,
            verificationHint: hint
          });

          if (verifyResult && verifyResult.success === false) {
            store.addMessage('hibee', `⚠️ It looks like that wasn't quite right. ${verifyResult.reason || ''}\n\n*${verifyResult.suggestion || 'Please try again!'}*`);
            speak(`It looks like that wasn't quite right. ${verifyResult.suggestion || 'Please try again!'}`, state.tutorLanguage);
            store.setPhase('error');
            return;
          }
        }
      } catch (err) {
        console.warn('Verification failed:', err);
      }

      await (api as any).stepDone();
    } else {
      store.setPhase('verifying');
      store.addMessage('hibee', `Let me verify… 🔍`);
      await window.electron.ipcRenderer.invoke('agent:resumeRun');
    }
  }, [store, speak]);

  // ── Retry current step ────────────────────────────────────────────────────
  const handleRetry = useCallback(async () => {
    const state = useHiBeeTutorStore.getState();
    if (state.lessonMode) {
      store.addMessage('hibee', '🔄 Searching for that element again…');
      store.setHighlightBox(null);
      await (api as any).retry();
    } else {
      await window.electron.ipcRenderer.invoke('agent:resumeRun');
    }
  }, [store]);

  // ── Main conversational message handler ───────────────────────────────────
  const handleUserMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    store.addMessage('user', trimmed);
    const currentState = useHiBeeTutorStore.getState();
    const phase = currentState.phase;

    // Show tutor typing indicator
    const typingId = store.addTypingIndicator();

    try {
      // Build context history
      const history = currentState.conversation.slice(-6).map((m) => ({
        role: m.role === 'user' ? ('user' as const) : ('model' as const),
        text: m.text,
      }));

      // Use the Output Language dropdown value — always up-to-date via the sync useEffect above
      const targetLang = useVoiceStore.getState().selectedOutputLanguage || currentState.tutorLanguage;
      
      const res = await (api as any).processTutorTurn({
        message: trimmed,
        language: targetLang,
        phase: phase,
        appName: currentState.appName,
        history,
      });

      // Remove typing indicator
      store.removeTypingIndicator(typingId);

      const { detectedIntent, detectedApp, detectedLevel, response } = res;

      // Add response message and speak it!
      store.addMessage('hibee', response);
      speak(response, targetLang);

      // ── Process intents from Gemini output
      if (detectedIntent === 'teach_app' && detectedApp) {
        store.setAppName(detectedApp);
        store.setPhase('skill_assess');
      } else if (detectedIntent === 'select_level' && detectedLevel && currentState.appName) {
        const appKey = currentState.appName.toLowerCase();
        store.setSkillLevel(detectedLevel);
        store.setPhase('planning');

        let plan = generateTemplatePlan(appKey, detectedLevel);

        if (!plan) {
          const dynamicTypingId = store.addTypingIndicator();
          try {
            const generated = await (api as any).generateDynamicPlan({
              appName: currentState.appName,
              level: detectedLevel,
            });
            if (generated && generated.steps && generated.steps.length > 0) {
              plan = generated;
            }
          } catch (err) {
            console.warn('[useHiBeeTutor] Dynamic plan generation failed:', err);
          }
          store.removeTypingIndicator(dynamicTypingId);
        }

        if (plan) {
          let finalSteps = plan.steps;

          if (targetLang && !targetLang.startsWith('en-')) {
            const transTypingId = store.addTypingIndicator();
            try {
              const translationRes = await (api as any).translatePlanSteps({
                steps: plan.steps.map(s => ({
                  id: s.id,
                  instruction: s.instruction,
                  target: s.target,
                  tip: s.tip
                })),
                language: targetLang
              });
              if (translationRes?.steps && translationRes.steps.length > 0) {
                finalSteps = translationRes.steps;
              }
            } catch (err) {
              console.warn('[useHiBeeTutor] Steps translation failed:', err);
            }
            store.removeTypingIndicator(transTypingId);
          }

          store.setPlan(finalSteps);
          store.setCurrentStepIdx(0);

          const lessonFile = planToLessonFile({ ...plan, steps: finalSteps }, appKey);
          store.setLessonMode(true);
          store.setLessonFile(lessonFile);

          await (api as any).start({ lesson: lessonFile });
        } else {
          // No template and dynamic generation failed — fall back to VLM agent
          store.setPhase('launching');
          const task = `${detectedLevel} level tutorial for ${currentState.appName}`;
          await (api as any).setInstructions({ instructions: task });
          await (api as any).runAgent();
        }
      }
    } catch (err) {
      console.error('[useHiBeeTutor] handleUserMessage failed:', err);
      store.removeTypingIndicator(typingId);
      store.addMessage('hibee', '⚠️ A connection issue occurred. Please try again.');
    }
  }, [store, speak]);

  // ── Speech-to-Text: exact same pattern as the Voice tab (index.tsx) ─────────
  // Use voiceStore.selectedLanguage (driven by the Input Language dropdown) and
  // voiceStore.setAvatarState so the ref inside useCloudSTT updates synchronously —
  // no Zustand round-trip, identical to the working Voice tab implementation.

  const stt = useCloudSTT({
    language: voiceStore.selectedLanguage,
    autoCommit: true,
    onCommit: (transcript) => {
      handleUserMessage(transcript);
    },
    onInterrupt: () => {},
    onPermissionDenied: () => {
      store.addMessage(
        'hibee',
        '⚠️ Microphone access denied. Please check Settings → Privacy → Microphone and restart.',
      );
    },
    speak,
  });

  const toggleTutorMic = useCallback(() => {
    if (stt.isListening()) {
      stt.stopListening(true);   // commit whatever was spoken
    } else {
      stt.startListening();      // same call as Voice tab toggleListening → startListening()
    }
    store.setTutorListening(stt.isListening());
  }, [stt, store]);


  // ── Skill select shortcut ───────────────────────────────────────────────────
  const handleSkillSelect = useCallback(async (level: 'Basic' | 'Medium' | 'Advanced') => {
    await handleUserMessage(level);
  }, [handleUserMessage]);

  // ── Start over ────────────────────────────────────────────────────────────
  const handleStartOver = useCallback(async () => {
    if (useHiBeeTutorStore.getState().lessonMode) {
      await (api as any).stop();
    }
    const lang = store.tutorLanguage;
    store.reset();
    store.setTutorLanguage(lang); // Keep the selected language after reset

    let text = 'Fresh start! What should we learn?';
    if (lang.startsWith('hi-')) {
      text = 'नई शुरुआत! हम क्या सीखें?';
    } else if (lang.startsWith('te-')) {
      text = 'కొత్త ప్రారంభం! మనం ఏమి నేర్చుకుందాం?';
    } else if (lang.startsWith('ta-')) {
      text = 'புதிய தொடக்கம்! நாம் என்ன கற்கலாம்?';
    } else if (lang.startsWith('kn-')) {
      text = 'ಹೊಸ ಆರಂಭ! ನಾವು ಏನು ಕಲಿಯೋಣ?';
    } else if (lang.startsWith('ml-')) {
      text = 'പുതിയ തുടക്കം! നമുക്ക് എന്ത് പഠിക്കാം?';
    } else if (lang.startsWith('bn-')) {
      text = 'নতুন শুরু! আমরা কী শিখব?';
    }

    store.addMessage('hibee', text);
    speak(text.replace(/\*\*|\*/g, ''), lang);
  }, [store, speak]);

  // ── Welcome message ───────────────────────────────────────────────────────
  const initialize = useCallback(() => {
    if (useHiBeeTutorStore.getState().conversation.length === 0) {
      const lang = useHiBeeTutorStore.getState().tutorLanguage;
      let welcome = "👋 Welcome! I'm **HI-Bee**.\n\nTell me what to teach, like:\n• *\"Teach me MS Paint\"*\n• *\"Teach me Notepad\"*";
      
      if (lang.startsWith('hi-')) {
        welcome = "👋 स्वागत है! मैं **HI-Bee** हूँ।\n\nमुझे बताएं कि आप क्या सीखना चाहते हैं, जैसे:\n• *\"मुझे एमएस पेंट सिखाएं\"*\n• *\"मुझे नोटपैड सिखाएं\"*";
      } else if (lang.startsWith('te-')) {
        welcome = "👋 సుస్వాగతం! నేను **HI-Bee**.\n\nమీరు ఏమి నేర్చుకోవాలనుకుంటున్నారో చెప్పండి, ఉదాహరణకు:\n• *\"నాకు ఎంఎస్ పెయింట్ నేర్పించు\"*\n• *\"నాకు నోట్‌ప్యాడ్ నేర్పించు\"*";
      } else if (lang.startsWith('ta-')) {
        welcome = "👋 வரவேற்கிறோம்! நான் **HI-Bee**.\n\nநீங்கள் எதைக் கற்க விரும்புகிறீர்கள் என்று சொல்லுங்கள்:\n• *\"எனக்கு எம்எஸ் பெயிண்ட் கற்றுக்கொடுங்கள்\"*\n• *\"எனக்கு நோட்பேட் கற்றுக்கொடுங்கள்\"*";
      } else if (lang.startsWith('kn-')) {
        welcome = "👋 ಸುಸ್ವಾಗತ! ನಾನು **HI-Bee**.\n\nನೀವು ಏನನ್ನು ಕಲಿಯಲು ಬಯಸುತ್ತೀರಿ ಎಂದು ತಿಳಿಸಿ:\n• *\"ನನಗೆ ಎಂಎಸ್ ಪೇಂಟ್ ಕಲಿಸು\"*\n• *\"ನನಗೆ ನೋಟ್‌ಪ್ಯಾಡ್ ಕಲಿಸು\"*";
      } else if (lang.startsWith('ml-')) {
        welcome = "👋 സ്വാഗതം! ഞാൻ **HI-Bee**.\n\nനിങ്ങൾക്ക് എന്താണ് പഠിക്കേണ്ടതെന്ന് പറയുക:\n• *\"എന്നെ എംഎസ് പെയിന്റ് പഠിപ്പിക്കുക\"*\n• *\"എന്നെ നോട്ട്പാഡ് പഠിപ്പിക്കുക\"*";
      } else if (lang.startsWith('bn-')) {
        welcome = "👋 স্বাগত! আমি **HI-Bee**।\n\nআপনি কী শিখতে চান তা বলুন:\n• *\"আমাকে এমএস পেইন্ট শেখাও\"*\n• *\"আমাকে নোটপ্যাড শেখাও\"*";
      }

      store.addMessage('hibee', welcome);
      speak(welcome.replace(/👋|•|📂|\*\*|\*/g, ''), lang);
    }
  }, [store, speak]);

  return {
    phase: store.phase,
    conversation: store.conversation,
    plan: store.plan,
    currentStepIdx: store.currentStepIdx,
    skillLevel: store.skillLevel,
    highlightBox: store.highlightBox,
    lastScreenshot: store.lastScreenshot,
    appName: store.appName,
    errorMsg: store.errorMsg,
    retryCount: store.retryCount,
    lessonMode: store.lessonMode,
    lessonFile: store.lessonFile,
    lessonPath: store.lessonPath,
    tutorLanguage: store.tutorLanguage,
    tutorListening: store.tutorListening,
    setTutorLanguage: store.setTutorLanguage,
    toggleTutorMic,
    handleUserMessage,
    handleSkillSelect,
    handleStepDone,
    handleRetry,
    handleStartOver,
    handleLoadLesson,
    handleStartLesson,
    initialize,
  };
}
