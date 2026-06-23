/**
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * ipcRoutes/lesson.ts — IPC handlers for the JSON-driven Guided Learning Engine.
 *
 * Routes exposed to the renderer:
 *   lesson:openFilePicker  — shows native dialog, returns { filePath, lesson }
 *   lesson:loadFile        — loads a lesson JSON from a given path
 *   lesson:start           — launches app + executes step 0
 *   lesson:stepDone        — user confirmed step; advance to next
 *   lesson:retry           — re-locate and re-highlight the current step
 *   lesson:stop            — abort the current lesson run
 */

import { initIpc } from '@ui-tars/electron-ipc/main';
import { logger } from '@main/logger';
import {
  showLessonFilePicker,
  loadLessonFile,
  validateLessonJSON,
  startLesson,
  advanceLesson,
  retryCurrentStep,
  stopLesson,
  getCurrentRun,
  type LessonFile,
} from '@main/services/lessonService';

const t = initIpc.create();

export const lessonRoute = t.router({
  /** Open the native file picker and return the parsed lesson (or null if cancelled). */
  openFilePicker: t.procedure.input<void>().handle(async () => {
    const filePath = await showLessonFilePicker();
    if (!filePath) return { filePath: null, lesson: null };

    try {
      const lesson = loadLessonFile(filePath);
      logger.info(`[lessonRoute] Loaded lesson "${lesson.window_title}" (${lesson.steps.length} steps)`);
      return { filePath, lesson };
    } catch (err: any) {
      logger.error(`[lessonRoute] Failed to load lesson from "${filePath}": ${err.message}`);
      return { filePath, lesson: null, error: err.message };
    }
  }),

  /** Load a lesson from a known path (for programmatic use / drag-drop). */
  loadFile: t.procedure.input<{ filePath: string }>().handle(async ({ input }) => {
    try {
      const lesson = loadLessonFile(input.filePath);
      return { lesson, error: null };
    } catch (err: any) {
      return { lesson: null, error: err.message };
    }
  }),

  /** Validate a raw JSON object as a lesson (used by renderer for drag-drop). */
  validateLesson: t.procedure.input<{ data: unknown }>().handle(async ({ input }) => {
    return { valid: validateLessonJSON(input.data) };
  }),

  /** Start executing a lesson. Broadcasts real-time events over IPC. */
  start: t.procedure.input<{ lesson: LessonFile }>().handle(async ({ input }) => {
    logger.info(`[lessonRoute] Starting lesson: "${input.lesson.window_title}"`);
    // Run asynchronously — events are broadcast via windowManager
    startLesson(input.lesson).catch((err) => {
      logger.error(`[lessonRoute] Lesson run error: ${err.message}`);
    });
    return { started: true };
  }),

  /** User confirmed they completed the current step — advance. */
  stepDone: t.procedure.input<void>().handle(async () => {
    await advanceLesson();
    return { ok: true };
  }),

  /** Retry locating and highlighting the current step. */
  retry: t.procedure.input<void>().handle(async () => {
    await retryCurrentStep();
    return { ok: true };
  }),

  /** Stop the running lesson. */
  stop: t.procedure.input<void>().handle(async () => {
    stopLesson();
    return { ok: true };
  }),

  /** Get the current run state (step index, total, running). */
  getRunState: t.procedure.input<void>().handle(async () => {
    const run = getCurrentRun();
    if (!run) return { running: false, stepIndex: 0, totalSteps: 0 };
    return {
      running: run.running,
      stepIndex: run.currentStepIdx,
      totalSteps: run.lesson.steps.length,
    };
  }),
});
