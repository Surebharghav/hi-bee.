/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * HI-Bee Tutor Zustand store — manages the full guided learning state machine.
 */
import { create } from 'zustand';
import type { TutorStep, TutorPlan } from '../const/hibeeTutorPrompt';
import type { LessonFile } from '../typings/lesson';

export type { TutorStep, TutorPlan };

export type SkillLevel = 'Basic' | 'Medium' | 'Advanced';

export type TutorPhase =
  | 'idle'         // waiting for user to type a task
  | 'launching'    // UI-TARS is opening the target application
  | 'skill_assess' // HI-Bee asked for skill level, waiting
  | 'planning'     // generating internal step plan
  | 'step_active'  // showing step + highlight, waiting for user
  | 'verifying'    // capturing screenshot and verifying
  | 'step_done'    // step verified OK, brief success state
  | 'finished'     // all steps done 🎉
  | 'error';       // something went wrong

/** Bounding box in percentage of screen (0–100) */
export interface BoundingBox {
  x: number; // % from left
  y: number; // % from top
  w: number; // % width
  h: number; // % height
}

export type MessageRole = 'hibee' | 'user' | 'system';

export interface TutorMessage {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: number;
  isTyping?: boolean;
}

interface HiBeeTutorStore {
  // ── Core state
  phase: TutorPhase;
  userTask: string;
  appName: string | null;       // detected application name
  skillLevel: SkillLevel | null;
  plan: TutorStep[];
  currentStepIdx: number;

  // ── Chat conversation
  conversation: TutorMessage[];

  // ── Visual highlight (drawn on screenshot thumbnail in widget)
  highlightBox: BoundingBox | null;
  lastScreenshot: string | null;   // base64 JPEG of screen
  prevScreenshot: string | null;   // before last action

  // ── Error / retry
  errorMsg: string | null;
  retryCount: number;

  // ── Lesson (JSON-driven mode)
  lessonMode: boolean;             // true when a .json lesson file is loaded
  lessonPath: string | null;       // path to the loaded lesson file
  lessonFile: LessonFile | null;   // parsed lesson data

  // ── Multi-language & voice
  tutorLanguage: string;
  tutorListening: boolean;

  // ── Actions
  setPhase: (phase: TutorPhase) => void;
  setUserTask: (task: string) => void;
  setAppName: (name: string | null) => void;
  setSkillLevel: (level: SkillLevel) => void;
  setPlan: (plan: TutorStep[]) => void;
  setCurrentStepIdx: (idx: number) => void;
  addMessage: (role: MessageRole, text: string) => TutorMessage;
  addTypingIndicator: () => string;
  removeTypingIndicator: (id: string) => void;
  setHighlightBox: (box: BoundingBox | null) => void;
  setLastScreenshot: (b64: string | null) => void;
  setPrevScreenshot: (b64: string | null) => void;
  setError: (msg: string | null) => void;
  incrementRetry: () => void;
  resetRetry: () => void;
  // Lesson-mode actions
  setLessonMode: (enabled: boolean) => void;
  setLessonPath: (p: string | null) => void;
  setLessonFile: (f: LessonFile | null) => void;
  setTutorLanguage: (lang: string) => void;
  setTutorListening: (listening: boolean) => void;
  reset: () => void;
}

const initialState = {
  phase: 'idle' as TutorPhase,
  userTask: '',
  appName: null,
  skillLevel: null,
  plan: [],
  currentStepIdx: 0,
  conversation: [],
  highlightBox: null,
  lastScreenshot: null,
  prevScreenshot: null,
  errorMsg: null,
  retryCount: 0,
  lessonMode: false,
  lessonPath: null,
  lessonFile: null,
  tutorLanguage: 'en-US',
  tutorListening: false,
};

export const useHiBeeTutorStore = create<HiBeeTutorStore>((set) => ({
  ...initialState,

  setPhase: (phase) => set({ phase }),
  setUserTask: (task) => set({ userTask: task }),
  setAppName: (name) => set({ appName: name }),
  setSkillLevel: (level) => set({ skillLevel: level }),
  setPlan: (plan) => set({ plan }),
  setCurrentStepIdx: (idx) => set({ currentStepIdx: idx }),

  addMessage: (role, text) => {
    const msg: TutorMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      role,
      text,
      timestamp: Date.now(),
    };
    set((st) => ({ conversation: [...st.conversation, msg] }));
    return msg;
  },

  addTypingIndicator: () => {
    const msg: TutorMessage = {
      id: `typing-${Date.now()}`,
      role: 'hibee',
      text: '...',
      timestamp: Date.now(),
      isTyping: true,
    };
    set((st) => ({ conversation: [...st.conversation, msg] }));
    return msg.id;
  },

  removeTypingIndicator: (id) =>
    set((st) => ({ conversation: st.conversation.filter((m) => m.id !== id) })),

  setHighlightBox: (box) => set({ highlightBox: box }),
  setLastScreenshot: (b64) => set({ lastScreenshot: b64 }),
  setPrevScreenshot: (b64) => set({ prevScreenshot: b64 }),
  setError: (msg) => set({ errorMsg: msg }),
  incrementRetry: () => set((st) => ({ retryCount: st.retryCount + 1 })),
  resetRetry: () => set({ retryCount: 0 }),
  setLessonMode: (enabled) => set({ lessonMode: enabled }),
  setLessonPath: (p) => set({ lessonPath: p }),
  setLessonFile: (f) => set({ lessonFile: f }),
  setTutorLanguage: (lang) => set({ tutorLanguage: lang }),
  setTutorListening: (listening) => set({ tutorListening: listening }),
  reset: () => set({ ...initialState }),
}));

// ── Selectors ────────────────────────────────────────────────────────────────

export const selectCurrentStep = (store: HiBeeTutorStore): TutorStep | null =>
  store.plan[store.currentStepIdx] ?? null;

export const selectProgress = (store: HiBeeTutorStore) => ({
  current: store.currentStepIdx + 1,
  total: store.plan.length,
  percent: store.plan.length > 0
    ? Math.round((store.currentStepIdx / store.plan.length) * 100)
    : 0,
});
