/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import { initIpc } from '@ui-tars/electron-ipc/main';
import { getScreenSize } from '@main/utils/screen';
import { screen, desktopCapturer } from 'electron';

const t = initIpc.create();

export const screenRoute = t.router({
  getScreenSize: t.procedure.input<void>().handle(async () => {
    const primaryDisplay = getScreenSize();

    return {
      screenWidth: primaryDisplay.physicalSize.width,
      screenHeight: primaryDisplay.physicalSize.height,
      scaleFactor: primaryDisplay.scaleFactor,
    };
  }),

  /** Capture a screenshot of the full primary display — used by HI-Bee tutor */
  captureScreen: t.procedure.input<void>().handle(async () => {
    try {
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width, height } = primaryDisplay.size;

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height },
      });

      if (!sources.length) return { base64: null };

      const img = sources[0].thumbnail;
      const buf = img.toJPEG(80);
      return { base64: buf.toString('base64') };
    } catch (err) {
      return { base64: null };
    }
  }),
});

