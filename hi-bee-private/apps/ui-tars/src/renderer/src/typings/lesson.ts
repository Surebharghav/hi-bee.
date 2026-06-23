/**
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared types for the JSON-driven Guided Learning lesson format.
 * This mirrors the LessonFile / LessonStep types in main/services/lessonService.ts
 * so the renderer can use them without importing from the main process.
 */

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
