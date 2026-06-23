/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * HighlightOverlay — animated visual highlight drawn over a screenshot.
 * Dims the rest of the screen and spotlights the target UI element.
 */
import React from 'react';
import type { BoundingBox } from '../../store/hibeeTutorStore';
import './HighlightOverlay.css';

interface HighlightOverlayProps {
  /** Base64 screenshot (without data: prefix) */
  screenshot: string;
  /** Bounding box in % of image dimensions */
  box: BoundingBox | null;
  /** Label shown in the callout bubble */
  label?: string;
  /** Step number shown in badge */
  stepNumber?: number;
}

export const HighlightOverlay: React.FC<HighlightOverlayProps> = ({
  screenshot,
  box,
  label,
  stepNumber,
}) => {
  return (
    <div className="hlo-root">
      {/* Base screenshot */}
      <img
        src={`data:image/jpeg;base64,${screenshot}`}
        alt="Current screen state"
        className="hlo-screenshot"
        draggable={false}
      />

      {/* Overlay layers — only rendered when we have a box */}
      {box && (
        <svg
          className="hlo-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
        >
          {/* Dim mask — 4 rects surrounding the highlight box */}
          {/* Top */}
          <rect x="0" y="0" width="100" height={box.y} className="hlo-dim" />
          {/* Bottom */}
          <rect
            x="0"
            y={box.y + box.h}
            width="100"
            height={100 - box.y - box.h}
            className="hlo-dim"
          />
          {/* Left */}
          <rect
            x="0"
            y={box.y}
            width={box.x}
            height={box.h}
            className="hlo-dim"
          />
          {/* Right */}
          <rect
            x={box.x + box.w}
            y={box.y}
            width={100 - box.x - box.w}
            height={box.h}
            className="hlo-dim"
          />

          {/* Highlight border — animated dashes */}
          <rect
            x={box.x}
            y={box.y}
            width={box.w}
            height={box.h}
            className="hlo-border"
            rx="0.8"
            ry="0.8"
          />

          {/* Corner accent — top-left */}
          <line
            x1={box.x}
            y1={box.y}
            x2={box.x + 3}
            y2={box.y}
            className="hlo-corner"
          />
          <line
            x1={box.x}
            y1={box.y}
            x2={box.x}
            y2={box.y + 3}
            className="hlo-corner"
          />

          {/* Corner accent — bottom-right */}
          <line
            x1={box.x + box.w - 3}
            y1={box.y + box.h}
            x2={box.x + box.w}
            y2={box.y + box.h}
            className="hlo-corner"
          />
          <line
            x1={box.x + box.w}
            y1={box.y + box.h - 3}
            x2={box.x + box.w}
            y2={box.y + box.h}
            className="hlo-corner"
          />

          {/* Step number badge */}
          {stepNumber !== undefined && (
            <>
              <circle
                cx={box.x + box.w / 2}
                cy={box.y - 4}
                r="3.5"
                className="hlo-badge-bg"
              />
              <text
                x={box.x + box.w / 2}
                y={box.y - 2.5}
                className="hlo-badge-text"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {stepNumber}
              </text>
            </>
          )}

          {/* Animated pulse ring */}
          <ellipse
            cx={box.x + box.w / 2}
            cy={box.y + box.h / 2}
            rx={box.w / 2}
            ry={box.h / 2}
            className="hlo-pulse-ring"
          />
        </svg>
      )}

      {/* Label callout — rendered as HTML for better text rendering */}
      {box && label && (
        <div
          className="hlo-label"
          style={{
            left: `${Math.min(box.x, 70)}%`,
            top: `${box.y + box.h + 1}%`,
          }}
        >
          <span className="hlo-label-icon">🎯</span>
          <span className="hlo-label-text">{label}</span>
        </div>
      )}

      {/* No screenshot placeholder */}
      {!screenshot && (
        <div className="hlo-no-screenshot">
          <span className="hlo-no-screenshot-icon">🖥️</span>
          <span>Screen preview will appear here</span>
        </div>
      )}
    </div>
  );
};

export default HighlightOverlay;
