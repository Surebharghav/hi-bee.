/**
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * lessonService.ts — JSON-Driven Guided Learning Engine (main process)
 *
 * Architecture:
 *   1. Load a lesson JSON file and validate its schema.
 *   2. Launch the target application.
 *   3. For each step, run the Cascading Locator:
 *        Tier 1 → UIAParser.exe (OS Accessibility / DOM tree)
 *        Tier 2 → OpenCV template matching (if template_path provided)
 *        Tier 3 → (reserved for OCR extension)
 *   4. Broadcast IPC events to the renderer for real-time UI updates.
 */

import { exec, execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { BrowserWindow, dialog, shell } from 'electron';
import { logger } from '@main/logger';
import { windowManager } from './windowManager';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface LessonStep {
  instruction: string;
  target_element: string;
  action: 'click' | 'double_click' | 'type' | 'hotkey' | 'right_click';
  action_value?: string;
  template_path?: string | null;
  ocr_lang?: string;
}

export interface LessonFile {
  app_executable: string;
  window_title: string;
  steps: LessonStep[];
}

/** Normalised bounding box in logical screen pixels */
interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Schema Validator
// ─────────────────────────────────────────────────────────────────────────────

export function validateLessonJSON(data: unknown): data is LessonFile {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  if (typeof d['app_executable'] !== 'string') return false;
  if (typeof d['window_title'] !== 'string') return false;
  if (!Array.isArray(d['steps']) || d['steps'].length === 0) return false;
  for (const step of d['steps']) {
    if (!step || typeof step !== 'object') return false;
    const s = step as Record<string, unknown>;
    if (typeof s['instruction'] !== 'string') return false;
    if (typeof s['target_element'] !== 'string') return false;
    if (typeof s['action'] !== 'string') return false;
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Lesson loader
// ─────────────────────────────────────────────────────────────────────────────

export function loadLessonFile(filePath: string): LessonFile {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Lesson file not found: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf-8');
  const data = JSON.parse(raw);
  if (!validateLessonJSON(data)) {
    throw new Error(
      'Invalid lesson JSON. Required fields: app_executable, window_title, steps[].instruction/target_element/action',
    );
  }
  return data;
}

// ─────────────────────────────────────────────────────────────────────────────
// Native file picker
// ─────────────────────────────────────────────────────────────────────────────

export async function showLessonFilePicker(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(win, {
    title: 'Open Hi Bee Lesson File',
    filters: [{ name: 'Hi Bee Lesson', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// App launcher helper
// ─────────────────────────────────────────────────────────────────────────────

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function isWindowOpen(titleFragment: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  return new Promise((resolve) => {
    const ps = `Get-Process | Where-Object { $_.MainWindowTitle -like "*${titleFragment.replace(/'/g, '')}*" } | Select-Object -First 1 | Select-Object -ExpandProperty Id`;
    exec(`powershell -NoProfile -Command "${ps}"`, (_err, stdout) => {
      resolve(stdout.trim().length > 0);
    });
  });
}

async function launchApp(executable: string, windowTitle: string): Promise<boolean> {
  logger.info(`[LessonService] Checking if "${windowTitle}" is already open…`);

  const alreadyOpen = await isWindowOpen(windowTitle);
  if (alreadyOpen) {
    logger.info(`[LessonService] Window "${windowTitle}" already open.`);
    // Bring to foreground
    const ps = `$proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*${windowTitle.replace(/'/g, '')}*" } | Select-Object -First 1; if ($proc) { Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.Interaction]::AppActivate($proc.Id) }`;
    exec(`powershell -NoProfile -Command "${ps}"`);
    return true;
  }

  logger.info(`[LessonService] Launching "${executable}"…`);
  const isProtocol = executable.endsWith(':') || executable.startsWith('ms-');
  if (isProtocol) {
    await shell.openExternal(executable);
  } else {
    await new Promise<void>((resolve) => {
      exec(
        process.platform === 'win32' ? `start "" "${executable}"` : executable,
        () => resolve(),
      );
    });
  }

  // Poll until window appears (max 15 s)
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await isWindowOpen(windowTitle)) {
      logger.info(`[LessonService] Window "${windowTitle}" detected.`);
      await sleep(600); // let it settle
      return true;
    }
    await sleep(400);
  }
  logger.error(`[LessonService] Timed out waiting for "${windowTitle}".`);
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cascading Locator — Tier 1: UIAParser (OS Accessibility DOM)
// ─────────────────────────────────────────────────────────────────────────────

function findUIAParserExe(): string | null {
  const candidates = [
    path.join(process.cwd(), 'hybrid_gui_agent', 'native_bridge', 'bin', 'UIAParser.exe'),
    path.join(process.cwd(), '..', 'hybrid_gui_agent', 'native_bridge', 'bin', 'UIAParser.exe'),
    path.join(process.cwd(), '..', '..', 'hybrid_gui_agent', 'native_bridge', 'bin', 'UIAParser.exe'),
    path.join(__dirname, '..', '..', '..', '..', 'hybrid_gui_agent', 'native_bridge', 'bin', 'UIAParser.exe'),
    path.join(__dirname, '..', '..', '..', '..', '..', 'hybrid_gui_agent', 'native_bridge', 'bin', 'UIAParser.exe'),
    path.join(process.resourcesPath || '', 'UIAParser.exe'),
    path.join(process.resourcesPath || '', 'bin', 'UIAParser.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

async function getOSDOMTree(): Promise<any[]> {
  const parserPath = findUIAParserExe();
  if (!parserPath) {
    logger.warn('[LessonService][Tier1] UIAParser.exe not found.');
    return [];
  }
  return new Promise((resolve) => {
    execFile(parserPath, [], { timeout: 10_000 }, (error, stdout) => {
      if (error) {
        logger.error(`[LessonService][Tier1] UIAParser error: ${error.message}`);
        return resolve([]);
      }
      try {
        const sanitized = stdout
          .trim()
          .replace(/[\x00-\x1F\x7F-\x9F]/g, (c) => {
            if (c === '\n') return '\\n';
            if (c === '\r') return '\\r';
            if (c === '\t') return '\\t';
            return '';
          });
        const elements = JSON.parse(sanitized);
        if (Array.isArray(elements)) return resolve(elements);
      } catch (e: any) {
        logger.error(`[LessonService][Tier1] Parse error: ${e.message}`);
      }
      resolve([]);
    });
  });
}

async function locateTier1(targetElement: string): Promise<BBox | null> {
  logger.info(`[LessonService][Tier1] Searching DOM tree for: "${targetElement}"`);
  const elements = await getOSDOMTree();
  if (!elements.length) return null;

  const targetLower = targetElement.toLowerCase();

  // Find element whose name contains the target string, smallest area first
  const matches = elements
    .filter((el: any) => {
      if (!el.rect || el.rect.length !== 4) return false;
      const name: string = (el.name || el.label || '').toLowerCase();
      return name.includes(targetLower) || targetLower.includes(name.split(' ')[0]);
    })
    .sort((a: any, b: any) => a.rect[2] * a.rect[3] - b.rect[2] * b.rect[3]);

  if (!matches.length) {
    logger.info(`[LessonService][Tier1] No DOM match for "${targetElement}".`);
    return null;
  }

  const best = matches[0];
  const [x, y, w, h] = best.rect;
  const bbox = { x, y, w, h };
  logger.info(
    `[LessonService][Tier1] Found "${best.name}" (${best.type}) at ${JSON.stringify(bbox)}`,
  );
  return bbox;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cascading Locator — Tier 2: OpenCV Template Matching
// ─────────────────────────────────────────────────────────────────────────────

async function locateTier2(templatePath: string | null | undefined): Promise<BBox | null> {
  if (!templatePath || !fs.existsSync(templatePath)) return null;

  logger.info(`[LessonService][Tier2] Template matching: ${templatePath}`);

  // Call Python helper script for OpenCV (keeps heavy deps out of Node.js bundle)
  const helperScript = path.join(
    process.cwd(),
    'guided_learning_engine',
    'cv_locate.py',
  );

  if (!fs.existsSync(helperScript)) {
    logger.warn('[LessonService][Tier2] cv_locate.py helper not found — skipping Tier 2.');
    return null;
  }

  return new Promise((resolve) => {
    exec(
      `python "${helperScript}" "${templatePath}"`,
      { timeout: 8_000 },
      (_err, stdout) => {
        try {
          const result = JSON.parse(stdout.trim());
          if (result.found && result.bbox) {
            const { x, y, w, h } = result.bbox;
            logger.info(`[LessonService][Tier2] Match found at ${JSON.stringify({ x, y, w, h })}`);
            return resolve({ x, y, w, h });
          }
        } catch (_) {}
        logger.info('[LessonService][Tier2] No template match found.');
        resolve(null);
      },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Cascading Locator — orchestrator
// ─────────────────────────────────────────────────────────────────────────────

async function locateElement(step: LessonStep): Promise<BBox | null> {
  // Tier 1 — OS DOM
  const t1 = await locateTier1(step.target_element);
  if (t1) return t1;

  // Tier 2 — OpenCV Template
  const t2 = await locateTier2(step.template_path);
  if (t2) return t2;

  // Tier 3 — OCR (placeholder: extend with pytesseract bridge if needed)
  logger.warn(
    `[LessonService][Tier3] All tiers failed for "${step.target_element}". Element not found.`,
  );
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolution-Independent Action Executor
// ─────────────────────────────────────────────────────────────────────────────

/** Clicks the center of a bounding box using PowerShell SendInput (no pyautogui needed) */
async function performAction(step: LessonStep, bbox: BBox): Promise<boolean> {
  const cx = Math.round(bbox.x + bbox.w / 2);
  const cy = Math.round(bbox.y + bbox.h / 2);

  logger.info(`[LessonService] Performing "${step.action}" at center (${cx}, ${cy})`);

  // Use the existing nut-js mouse/keyboard via dynamic import (same as operator.ts)
  try {
    const { mouse, keyboard, Button, Point, Key } = await import('@computer-use/nut-js');

    // Smooth mouse move to center
    await mouse.setPosition(new Point(cx, cy));
    await sleep(120);

    switch (step.action) {
      case 'click':
        await mouse.click(Button.LEFT);
        break;
      case 'double_click':
        await mouse.doubleClick(Button.LEFT);
        break;
      case 'right_click':
        await mouse.click(Button.RIGHT);
        break;
      case 'type':
        await mouse.click(Button.LEFT);
        await sleep(150);
        if (step.action_value) {
          // Use clipboard paste for reliability (same technique as operator.ts)
          const { clipboard } = await import('electron');
          const prev = clipboard.readText();
          clipboard.writeText(step.action_value);
          await keyboard.pressKey(Key.LeftControl, Key.V);
          await sleep(80);
          await keyboard.releaseKey(Key.LeftControl, Key.V);
          clipboard.writeText(prev);
        }
        break;
      case 'hotkey':
        if (step.action_value) {
          const keys = step.action_value.split('+').map((k) => k.trim());
          // Map common key names to nut-js Key enum
          const keyMap: Record<string, any> = {
            ctrl: Key.LeftControl, control: Key.LeftControl,
            alt: Key.LeftAlt, shift: Key.LeftShift,
            enter: Key.Enter, tab: Key.Tab, esc: Key.Escape, escape: Key.Escape,
            s: Key.S, c: Key.C, v: Key.V, z: Key.Z, a: Key.A, n: Key.N,
          };
          const nutKeys = keys.map((k) => keyMap[k.toLowerCase()] ?? Key.S);
          await keyboard.pressKey(...nutKeys);
          await sleep(60);
          await keyboard.releaseKey(...nutKeys);
        }
        break;
    }

    await sleep(200);
    return true;
  } catch (err: any) {
    logger.error(`[LessonService] Action "${step.action}" failed: ${err.message}`);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Highlight box converter
// Converts physical pixel bbox → percentage of screen (for renderer overlay)
// ─────────────────────────────────────────────────────────────────────────────

async function toPercentBox(bbox: BBox): Promise<{ x: number; y: number; w: number; h: number }> {
  const { screen } = await import('electron');
  const display = screen.getPrimaryDisplay();
  const { width, height } = display.size;
  const sf = display.scaleFactor;
  // bbox is in physical pixels; logical = physical / scaleFactor
  return {
    x: ((bbox.x / sf) / width) * 100,
    y: ((bbox.y / sf) / height) * 100,
    w: ((bbox.w / sf) / width) * 100,
    h: ((bbox.h / sf) / height) * 100,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Lesson state (singleton for the current run)
// ─────────────────────────────────────────────────────────────────────────────

interface LessonRunState {
  lesson: LessonFile;
  currentStepIdx: number;
  running: boolean;
}

let _currentRun: LessonRunState | null = null;

export function getCurrentRun(): LessonRunState | null {
  return _currentRun;
}

export function stopLesson(): void {
  if (_currentRun) {
    _currentRun.running = false;
    _currentRun = null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Start a lesson in INTERACTIVE mode:
 *  - Launches the app
 *  - Executes step[0], broadcasts `lesson:step-start` with highlight box + instruction
 *  - Waits for renderer to call `lesson:stepDone` before advancing
 */
export async function startLesson(lesson: LessonFile): Promise<void> {
  stopLesson(); // clean up any previous run

  _currentRun = { lesson, currentStepIdx: 0, running: true };

  // Broadcast that we're launching
  windowManager.broadcast('lesson:launching', {
    title: lesson.window_title,
    totalSteps: lesson.steps.length,
  });

  const launched = await launchApp(lesson.app_executable, lesson.window_title);
  if (!launched) {
    windowManager.broadcast('lesson:error', {
      message: `Could not open "${lesson.window_title}". Please launch it manually and try again.`,
    });
    _currentRun = null;
    return;
  }

  // Execute the first step
  await executeCurrentStep();
}

/**
 * Called from IPC when user clicks "✓ Done" — advances to next step.
 */
export async function advanceLesson(): Promise<void> {
  if (!_currentRun) {
    logger.warn('[LessonService] advanceLesson called but no lesson is running.');
    return;
  }

  _currentRun.currentStepIdx += 1;

  if (_currentRun.currentStepIdx >= _currentRun.lesson.steps.length) {
    // All steps complete 🎉
    windowManager.broadcast('lesson:finished', {
      totalSteps: _currentRun.lesson.steps.length,
    });
    _currentRun = null;
    return;
  }

  await executeCurrentStep();
}

/**
 * Retry the current step (re-locates element and re-broadcasts highlight).
 */
export async function retryCurrentStep(): Promise<void> {
  if (!_currentRun) return;
  await executeCurrentStep();
}

// ─────────────────────────────────────────────────────────────────────────────
// Core step execution
// ─────────────────────────────────────────────────────────────────────────────

async function executeCurrentStep(): Promise<void> {
  if (!_currentRun || !_currentRun.running) return;

  const { lesson, currentStepIdx } = _currentRun;
  const step = lesson.steps[currentStepIdx];

  logger.info(
    `[LessonService] Executing step ${currentStepIdx + 1}/${lesson.steps.length}: "${step.target_element}"`,
  );

  // Broadcast that step is starting so UI shows loading state
  windowManager.broadcast('lesson:step-locating', {
    stepIndex: currentStepIdx,
    totalSteps: lesson.steps.length,
    instruction: step.instruction,
    targetElement: step.target_element,
  });

  // ── Cascading Locator ──────────────────────────────────────────────────────
  const bbox = await locateElement(step);

  if (!bbox) {
    logger.error(`[LessonService] Could not locate "${step.target_element}".`);
    windowManager.broadcast('lesson:step-not-found', {
      stepIndex: currentStepIdx,
      totalSteps: lesson.steps.length,
      instruction: step.instruction,
      targetElement: step.target_element,
      message: `I couldn't find "${step.target_element}" on screen. Please make sure the application is open and try again.`,
    });
    return;
  }

  // ── Convert to % and broadcast highlight ──────────────────────────────────
  const percentBox = await toPercentBox(bbox);

  windowManager.broadcast('lesson:step-start', {
    stepIndex: currentStepIdx,
    totalSteps: lesson.steps.length,
    instruction: step.instruction,
    targetElement: step.target_element,
    box: percentBox,
    action: step.action,
  });

  // ── Wait for User ──────────────────────────────────────────────────────────
  // Interactive mode: We do NOT perform the action or auto-advance.
  // We wait indefinitely for the user to perform the action and click "✓ Done" 
  // on the frontend, which will trigger the verification flow and then advanceLesson().
}
