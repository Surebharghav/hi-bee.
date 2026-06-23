/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * Voice IPC routes — bridge between renderer voice hooks and main-process services.
 */
import { v4 as uuidv4 } from 'uuid';
import { globalShortcut } from 'electron';
import { initIpc } from '@ui-tars/electron-ipc/main';
import * as env from '@main/env';
import { logger } from '@main/logger';
import { mongoService } from '@main/services/mongoService';
import { vertexChat, vertexTutorChat, VoiceChatHistory } from '@main/services/vertexAIService';
import { transcribeAudio } from '@main/services/cloudSTT';
import { TTSFactory } from '@main/services/tts/TTSFactory';
import { windowManager } from '@main/services/windowManager';
import { Operator } from '@main/store/types';
import { isStopVoiceCommand, stopActiveAgentRun } from '@main/services/stopAgentRun';
import { toggleHiBeeAgentWindow, getHiBeeAgentWindow } from '@main/window/hibeeAgentWindow';
import { SettingStore } from '@main/store/setting';

const t = initIpc.create();

// Session ID persists for the process lifetime
const SESSION_ID = uuidv4();

/**
 * Safely escape unescaped control characters (like newlines) inside JSON string literals.
 * This is useful when the LLM outputs literal newlines instead of \\n inside a string value.
 */
function sanitizeJSON(jsonStr: string): string {
  let inString = false;
  let sanitized = '';
  for (let i = 0; i < jsonStr.length; i++) {
    const char = jsonStr[i];
    if (char === '"' && (i === 0 || jsonStr[i - 1] !== '\\')) {
      inString = !inString;
    }
    if (inString && (char === '\n' || char === '\r')) {
      sanitized += char === '\n' ? '\\n' : '\\r';
    } else if (inString && char === '\t') {
      sanitized += '\\t';
    } else {
      sanitized += char;
    }
  }
  return sanitized;
}

export const voiceRoute = t.router({
  // ── Analyze tutor input and generate custom response in target language ─────
  processTutorTurn: t.procedure
    .input<{
      message: string;
      language: string;
      phase: string;
      appName: string | null;
      history: VoiceChatHistory[];
    }>()
    .handle(async ({ input }) => {
      const { message, language, phase, appName, history } = input;
      
      const systemInstruction = `You are the brain of the HI-Bee Guided Learning Tutor.
The user is speaking/typing in BCP-47 language: ${language}.
Current Phase of guided learning: ${phase}
Current App Name being taught: ${appName || 'None'}

Analyze the user's message: "${message}"

We can teach ANY application the user requests.

Classify the user's input and return a JSON object with the following fields:
1. "detectedIntent": "teach_app" | "select_level" | "general_chat" | "other"
2. "detectedApp": The name of the application the user wants to learn (e.g. "paint", "notepad", "chrome", "zoom", "blender", etc.), or null if intent is not teach_app.
3. "detectedLevel": "Basic" | "Medium" | "Advanced" | null (if intent is select_level, map to Basic/Medium/Advanced)
4. "response": The natural friendly response in the user's preferred language (${language}) using the appropriate script (e.g. Devanagari for Hindi, Telugu script for Telugu, etc.).

Response Guidelines:
- If intent is "teach_app": Acknowledge the app, and ask for their skill level (Basic, Medium, or Advanced). Example: "Great choice! I will teach you ${appName || 'it'}. First, select your level: Basic, Medium, or Advanced?" (translated to the user's language).
- If intent is "select_level": Confirm the selected level and state that the plan is ready and the app is launching. Example: "Got it! Starting the Basic level lesson for Paint..." (translated to the user's language).
- If intent is "general_chat": Answer the user's greeting or questions friendly. Make sure to use the target language.

Output ONLY the JSON object. Do not include markdown formatting or backticks.`;

      try {
        const result = await vertexTutorChat(message, history, language, systemInstruction);
        const raw = result.text.trim();
        logger.info(`[processTutorTurn] Raw response: "${raw}"`);

        const jsonMatch = raw.match(/\{.*\}/s);
        if (!jsonMatch) {
          return {
            detectedIntent: 'general_chat',
            detectedApp: null,
            detectedLevel: null,
            response: raw,
          };
        }

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const parsed = JSON.parse(sanitizedJson);
        return {
          detectedIntent: parsed.detectedIntent || 'general_chat',
          detectedApp: parsed.detectedApp || null,
          detectedLevel: parsed.detectedLevel || null,
          response: parsed.response || raw,
        };
      } catch (err) {
        logger.warn('[voiceRoute] processTutorTurn parsing failed:', err);
        return {
          detectedIntent: 'general_chat',
          detectedApp: null,
          detectedLevel: null,
          response: 'I ran into a slight issue. Please try again.',
        };
      }
    }),

  // ── Translate a list of plan steps to the target language ───────────────────
  translatePlanSteps: t.procedure
    .input<{
      steps: { id: number; instruction: string; target: string; tip?: string }[];
      language: string;
    }>()
    .handle(async ({ input }) => {
      const { steps, language } = input;
      if (!steps || steps.length === 0) return { steps: [] };

      // Skip translation if target language is English
      if (language.startsWith('en-')) {
        return { steps };
      }

      const systemInstruction = `You are a professional translator translating user interface tutorial steps into BCP-47 language: ${language}.
Format the output as a JSON array of objects with keys "id", "instruction", "target", "tip".
Do not change the "id" value.
Do NOT translate the "target" value (keep "target" in English as it matches accessibility/DOM element names).
Only translate the "instruction" and "tip" values to the target language using the correct script.

Output ONLY the raw JSON array. Do not use markdown blocks or backticks.`;

      try {
        const result = await vertexTutorChat(
          `Translate the following steps: ${JSON.stringify(steps)}`,
          [],
          language,
          systemInstruction,
        );
        const raw = result.text.trim();
        logger.info(`[translatePlanSteps] Raw response: "${raw}"`);

        const jsonMatch = raw.match(/\[.*\]/s);
        if (!jsonMatch) return { steps };

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const translated = JSON.parse(sanitizedJson);
        return { steps: translated };
      } catch (err) {
        logger.warn('[voiceRoute] translatePlanSteps failed:', err);
        return { steps };
      }
    }),

  // ── Cloud Speech-to-Text transcription (replaces Web Speech API) ───────
  transcribeAudio: t.procedure
    .input<{ audioBase64: string; mimeType: string; language: string }>()
    .handle(async ({ input }) => {
      const result = await transcribeAudio(input.audioBase64, input.language, input.mimeType);
      return result;
    }),

  // ── Cloud Text-to-Speech synthesis ──────────────────────────────────
  synthesizeSpeech: t.procedure
    .input<{ text: string; languageCode: string; ssml?: boolean; voiceId?: string; speed?: number }>()
    .handle(async ({ input }) => {
      // Pass the voice_id and speed parameters down to TTSFactory
      const result = await TTSFactory.synthesizeSpeech({
        text: input.text,
        languageCode: input.languageCode,
        voiceId: input.voiceId,
        speed: input.speed,
      });
      return result;
    }),

  // ── Generate task steps (goal-based JSON checklist) ─────────────────
  generateTaskSteps: t.procedure
    .input<{ instruction: string }>()
    .handle(async ({ input }) => {
      try {
        const prompt = [
          'You are a task planner. Break down this instruction into 3 to 5 concrete steps.',
          'Output ONLY a JSON array of objects with keys: stepNumber (1-indexed), description (short string).',
          'Example: [{"stepNumber":1,"description":"Open Chrome"}]',
          '',
          `Instruction: ${input.instruction}`,
        ].join('\n');

        const result = await vertexChat(prompt, [], 'en-US');
        const raw = result.text.trim();

        // Extract JSON array from response
        const jsonMatch = raw.match(/\[.*\]/s);
        if (!jsonMatch) return { steps: [] };

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const steps = JSON.parse(sanitizedJson) as Array<{
          stepNumber: number;
          description: string;
        }>;

        return {
          steps: steps.map((s) => ({
            stepNumber: s.stepNumber,
            description: s.description,
            status: 'pending' as const,
          })),
        };
      } catch (err) {
        logger.warn('[voiceRoute] generateTaskSteps failed:', err);
        return { steps: [] };
      }
    }),

  // ─── Log from renderer ─────────────────────────────────────────────────────
  logFromRenderer: t.procedure
    .input<{ message: string }>()
    .handle(async ({ input }) => {
      logger.info(`[Renderer Log] ${input.message}`);
      return { ok: true };
    }),

  // ─── Main chat endpoint ────────────────────────────────────────────────────
  voiceChat: t.procedure
    .input<{
      transcript: string;
      history: VoiceChatHistory[];
      language: string;
      taskId?: string | null;
      runInBackground?: boolean;
    }>()
    .handle(async ({ input }) => {
      const { transcript, history, language, taskId, runInBackground } = input;

      logger.info(`[voiceRoute] voiceChat — lang:${language}, transcript: "${transcript.slice(0, 80)}"`);

      if (isStopVoiceCommand(transcript)) {
        stopActiveAgentRun();
        // Localized stop acknowledgement
        let stopText = "I've stopped the current task.";
        if (language.startsWith('te-')) stopText = 'ప్రస్తుత పనిని ఆపాను.';
        else if (language.startsWith('hi-')) stopText = 'मैंने वर्तमान कार्य रोक दिया है।';
        else if (language.startsWith('ta-')) stopText = 'தற்போதைய பணியை நிறுத்திவிட்டேன்.';
        else if (language.startsWith('kn-')) stopText = 'ಚಾಲುತ್ತಿರುವ ಕೆಲಸವನ್ನು ನಿಲ್ಲಿಸಿದ್ದೇನೆ.';
        else if (language.startsWith('ml-')) stopText = 'നിലവിലെ ജോലി നിര്ത്തി.';
        else if (language.startsWith('bn-')) stopText = 'বর্তমান কাজ বন্ধ করেছি।';
        return {
          text: stopText,
          citations: [],
          error: false,
        };
      }

      // Call Vertex AI (never throws — returns fallback on error)
      const result = await vertexChat(transcript, history, language);

      let cleanText = result.text;
      const match = cleanText.match(/^\[TRIGGER_RUN:\s*([^\]]+)\]/i);
      if (match) {
        const instruction = match[1].trim();
        cleanText = cleanText.replace(/^\[TRIGGER_RUN:\s*[^\]]+\]/i, '').trim();
        logger.info(`[voiceRoute] Parsing TRIGGER_RUN instruction: "${instruction}"`);

        const { store } = await import('@main/store/create');
        const { runAgent } = await import('@main/services/runAgent');

        let canRun = true;
        if (env.isMacOS) {
          const { ensurePermissions } = await import('@main/utils/systemPermissions');
          const perms = ensurePermissions();
          store.setState({ ensurePermissions: perms });
          canRun = !!(perms.screenCapture && perms.accessibility);
          if (!canRun) {
            cleanText =
              (cleanText ? `${cleanText} ` : '') +
              'I need screen capture and accessibility permissions before I can control your desktop. Please grant them in System Settings, then try again.';
          }
        }

        if (canRun) {
          stopActiveAgentRun();

          store.setState({
            instructions: instruction,
            abortController: new AbortController(),
            thinking: true,
            errorMsg: null,
          });

          runAgent(store.setState, store.getState, Operator.LocalComputer, {
            background: runInBackground ?? false,
          })
            .then(() => {
              store.setState({ thinking: false });
            })
            .catch((err) => {
              logger.error('[voiceRoute] TRIGGER_RUN runAgent failed:', err);
              store.setState({ thinking: false });
            });
        }
      }

      // Persist to MongoDB (non-blocking, errors logged internally)
      if (mongoService.isConnected()) {
        mongoService.saveVoiceTurn({
          sessionId: SESSION_ID,
          timestamp: new Date(),
          language,
          userTranscript: transcript,
          aiResponse: cleanText,
          citations: result.citations,
          taskId: taskId ?? null,
        }).catch(() => {}); // already handles internally
      }

      return {
        text: cleanText,
        citations: result.citations,
        error: result.error ?? false,
      };
    }),

  // ─── Fetch recent voice history from MongoDB ───────────────────────────────
  getVoiceHistory: t.procedure
    .input<{ limit?: number }>()
    .handle(async ({ input }) => {
      if (!mongoService.isConnected()) return [];
      return mongoService.getRecentHistory(input.limit ?? 20);
    }),

  // ─── Task Knowledge Base — upsert full 10-step plan ───────────────────────
  saveTaskKnowledge: t.procedure
    .input<{
      taskId: string;
      taskTitle: string;
      steps: {
        stepNumber: number;
        description: string;
        status: 'pending' | 'in_progress' | 'done' | 'failed';
        result?: string | null;
      }[];
    }>()
    .handle(async ({ input }) => {
      if (!mongoService.isConnected()) return { ok: false };
      await mongoService.upsertTaskKnowledge({
        taskId: input.taskId,
        taskTitle: input.taskTitle,
        totalSteps: input.steps.length,
        steps: input.steps.map((s) => ({
          ...s,
          timestamp: null,
          result: s.result ?? null,
        })),
      });
      return { ok: true };
    }),

  // ─── Update a single task step ─────────────────────────────────────────────
  updateTaskStep: t.procedure
    .input<{
      taskId: string;
      stepNumber: number;
      status: 'pending' | 'in_progress' | 'done' | 'failed';
      result?: string;
    }>()
    .handle(async ({ input }) => {
      if (!mongoService.isConnected()) return { ok: false };
      await mongoService.updateTaskStep(input.taskId, input.stepNumber, {
        status: input.status,
        result: input.result,
        timestamp: new Date(),
      });
      return { ok: true };
    }),

  // ─── Get full task knowledge ───────────────────────────────────────────────
  getTaskKnowledge: t.procedure
    .input<{ taskId: string }>()
    .handle(async ({ input }) => {
      if (!mongoService.isConnected()) return null;
      return mongoService.getTaskKnowledge(input.taskId);
    }),

  // ─── List recent tasks ─────────────────────────────────────────────────────
  listRecentTasks: t.procedure
    .input<{ limit?: number }>()
    .handle(async ({ input }) => {
      if (!mongoService.isConnected()) return [];
      return mongoService.listRecentTasks(input.limit ?? 10);
    }),

  // ─── Get latest active agent state ─────────────────────────────────────────
  getLatestActiveAgentState: t.procedure
    .handle(async () => {
      if (!mongoService.isConnected()) return null;
      return mongoService.getLatestActiveAgentState();
    }),

  // ─── Live Agent Intent Check ──────────────────────────────────────────────
  checkLiveAgentIntent: t.procedure
    .input<{ transcript: string }>()
    .handle(async ({ input }) => {
      try {
        const prompt = [
          'You are a computer co-pilot gatekeeper.',
          'Analyze the following user speech transcript.',
          '1. If it is a direct request to perform an action on their computer (e.g. opening an app, clicking, searching), output ONLY a JSON object: {"actionable": true, "task": "short summary of the task in ENGLISH", "is_conversation": false}',
          '2. If it is a casual conversation, greeting, or question clearly directed at you (e.g. "Hello", "How are you", "What is your name"), output ONLY a JSON object: {"actionable": false, "is_conversation": true}',
          '3. If it is just random background noise, incomplete sentences, or people talking to each other, output ONLY a JSON object: {"actionable": false, "is_conversation": false}',
          'Do not include any markdown styling or extra text. Output strict JSON.',
          '',
          `Transcript: "${input.transcript}"`
        ].join('\n');

        const result = await vertexChat(prompt, [], 'en-US');
        const raw = result.text.trim();
        logger.info(`[checkLiveAgentIntent] Raw response: "${raw}"`);

        const jsonMatch = raw.match(/\{.*\}/s);
        if (!jsonMatch) return { actionable: false, is_conversation: false };

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const parsed = JSON.parse(sanitizedJson);
        return {
          actionable: !!parsed.actionable,
          task: parsed.task || null,
          is_conversation: !!parsed.is_conversation,
        };
      } catch (err) {
        logger.warn('[voiceRoute] checkLiveAgentIntent failed:', err);
        return { actionable: false };
      }
    }),

  // ─── Register / unregister global hotkeys ─────────────────────
  registerHotkey: t.procedure
    .input<{ enabled: boolean }>()
    .handle(async ({ input }) => {
      const VOICE_PAIRS = [
        { primary: 'CommandOrControl+Shift+V', fallback: 'CommandOrControl+Alt+V' },
        { primary: 'CommandOrControl+Shift+Space', fallback: 'CommandOrControl+Alt+Space' },
      ];

      const registerWithFallback = (primary: string, fallback: string, callback: () => void) => {
        try {
          if (!globalShortcut.isRegistered(primary)) {
            const success = globalShortcut.register(primary, callback);
            if (success) {
              logger.info(`[voiceRoute] Registered global shortcut: ${primary}`);
            } else {
              logger.warn(`Shortcut [${primary}] failed to register. It may be intercepted by the OS.`);
              if (!globalShortcut.isRegistered(fallback)) {
                const fallbackSuccess = globalShortcut.register(fallback, callback);
                if (fallbackSuccess) {
                  logger.info(`[voiceRoute] Registered fallback global shortcut: ${fallback}`);
                } else {
                  logger.warn(`Shortcut [${fallback}] failed to register. It may be intercepted by the OS.`);
                }
              }
            }
          }
        } catch (err) {
          logger.warn(`[voiceRoute] Could not register shortcut pair [${primary}] / [${fallback}]:`, err);
        }
      };

      try {
        if (input.enabled) {
          const onToggleVoice = () => {
            const currentSettings = SettingStore.getStore();
            if (currentSettings.googleApiSource === 'agent_builder') {
              toggleHiBeeAgentWindow();
            } else {
              windowManager.broadcast('voice:toggle-listen', null);
            }
            logger.info('[voiceRoute] Dynamic Voice toggle hotkey fired');
          };

          VOICE_PAIRS.forEach((pair) => {
            registerWithFallback(pair.primary, pair.fallback, onToggleVoice);
          });
        } else {
          VOICE_PAIRS.forEach((pair) => {
            try {
              if (globalShortcut.isRegistered(pair.primary)) {
                globalShortcut.unregister(pair.primary);
              }
              if (globalShortcut.isRegistered(pair.fallback)) {
                globalShortcut.unregister(pair.fallback);
              }
            } catch (err) {
              logger.warn(`[voiceRoute] Could not unregister hotkey:`, err);
            }
          });
        }
        return { ok: true };
      } catch (err) {
        logger.error('[voiceRoute] registerHotkey failed:', err);
        return { ok: false };
      }
    }),
  // ─── Generate dynamic tutorial plan for any app ─────────────────────────────
  generateDynamicPlan: t.procedure
    .input<{
      appName: string;
      level: string;
    }>()
    .handle(async ({ input }) => {
      const { appName, level } = input;
      const systemInstruction = `You are HI-Bee, an intelligent desktop learning assistant.
Your job is to create a clear, step-by-step teaching plan for a user who wants to learn how to perform a desktop task.

You will receive:
- The user's task description (teaching the application: ${appName})
- Their skill level: ${level} (Basic, Medium, or Advanced)

Respond ONLY with valid JSON in this exact format:
{
  "title": "Short task title",
  "steps": [
    {
      "id": 1,
      "instruction": "Clear instruction telling user what to do",
      "target": "Name of the UI element to interact with (e.g., 'File tab', 'Save button')",
      "location": "Where it is on screen (e.g., 'top-left menu bar', 'bottom toolbar')",
      "verificationHint": "What should change on screen after this step succeeds",
      "tip": "Extra helpful tip for Basic users (or null for Advanced)"
    }
  ]
}

Rules:
- Basic: Explain every single click. Maximum detail. Include keyboard shortcuts as tips.
- Medium: Explain key steps, skip trivial ones like "move your mouse to...".
- Advanced: Just list menu paths and keyboard shortcuts. Minimal narrative.
- Maximum 5 steps.
- Be encouraging and friendly in instruction text.`;

      try {
        const result = await vertexTutorChat(
          `Please generate a ${level} level tutorial plan for the application: ${appName}.`,
          [],
          'en-US', // Base plan in English; frontend handles translation
          systemInstruction
        );
        const raw = result.text.trim();
        logger.info(`[generateDynamicPlan] Raw response: "${raw}"`);

        const jsonMatch = raw.match(/\{.*\}/s);
        if (!jsonMatch) {
          return null;
        }

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const parsed = JSON.parse(sanitizedJson);
        return parsed;
      } catch (err) {
        logger.warn('[voiceRoute] generateDynamicPlan failed:', err);
        return null;
      }
    }),

  // ─── Verify user step completion using Vision Language Model ─────────────
  verifyStep: t.procedure
    .input<{
      beforeImage: string;
      afterImage: string;
      verificationHint: string;
    }>()
    .handle(async ({ input }) => {
      const { beforeImage, afterImage, verificationHint } = input;
      const systemInstruction = `You are a UI state verification assistant for HI-Bee.

You will receive:
- Image 1: A "before" screenshot (before the user performed an action)
- Image 2: An "after" screenshot (after the user performed an action)  
- A hint describing what should have changed: "${verificationHint}"

Determine if the user successfully completed the step.

Respond ONLY with valid JSON:
{
  "success": true,
  "confidence": 0.9,
  "reason": "The File menu is now open and visible in the screenshot"
}

Or if failed:
{
  "success": false,
  "confidence": 0.85,
  "reason": "The File menu does not appear to be open. The screen looks unchanged.",
  "suggestion": "Try clicking on the word 'File' in the very top-left of the application window"
}`;

      try {
        const result = await vertexTutorChat(
          `Please compare these two screenshots (Image 1 is Before, Image 2 is After). Did the user achieve this change: ${verificationHint}?`,
          [],
          'en-US',
          systemInstruction,
          [beforeImage, afterImage]
        );
        const raw = result.text.trim();
        logger.info(`[verifyStep] Raw response: "${raw}"`);

        const jsonMatch = raw.match(/\{.*\}/s);
        if (!jsonMatch) {
          return { success: true, reason: 'Could not parse verification output' };
        }

        const sanitizedJson = sanitizeJSON(jsonMatch[0]);
        const parsed = JSON.parse(sanitizedJson);
        return parsed;
      } catch (err) {
        logger.warn('[voiceRoute] verifyStep failed:', err);
        return { success: true, reason: 'Verification failed' }; // Default to pass on error to avoid blocking the user
      }
    }),

  // ─── Push ambient voice pipeline status to Hi-Bee window ─────────────────
  sendPipelineStatus: t.procedure
    .input<{ event: string; data?: Record<string, unknown> }>()
    .handle(async ({ input }) => {
      try {
        const hibeeWin = getHiBeeAgentWindow();
        if (hibeeWin && !hibeeWin.isDestroyed()) {
          hibeeWin.webContents.send('hibee:pipeline-status', {
            event: input.event,
            data: input.data ?? {},
          });
        }
        // Also broadcast to all other registered windows (e.g. main renderer)
        windowManager.broadcast('hibee:pipeline-status', {
          event: input.event,
          data: input.data ?? {},
        });
        return { ok: true };
      } catch (err) {
        logger.warn('[voiceRoute] sendPipelineStatus failed:', err);
        return { ok: false };
      }
    }),
});
