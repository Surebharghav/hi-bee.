"""
Hi Bee — Guided Learning Engine (engine.py)
============================================
A fully local, AI-free desktop automation engine that teaches users how
to use any Windows application through an interactive, JSON-driven tutorial.

Architecture:
  • JSON-Driven Brain   — reads a lesson .json file
  • Cascading Locator   — Tier 1 (pywinauto) → Tier 2 (OpenCV) → Tier 3 (OCR)
  • Resolution-Independent Actions — pyautogui center-based interactions
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, Tuple

# ── third-party ──────────────────────────────────────────────────────────────
import pyautogui
import pygetwindow as gw

# ── optional heavy imports (imported lazily to keep startup fast) ─────────────
# pywinauto, cv2, pytesseract, PIL are imported inside their tier functions.

# ─────────────────────────────────────────────────────────────────────────────
# Logging setup
# ─────────────────────────────────────────────────────────────────────────────
LOG_FORMAT = "%(asctime)s [%(levelname)s] %(name)s — %(message)s"
logging.basicConfig(level=logging.INFO, format=LOG_FORMAT, stream=sys.stdout)
log = logging.getLogger("HiBee.Engine")

# ─────────────────────────────────────────────────────────────────────────────
# Types
# ─────────────────────────────────────────────────────────────────────────────
BBox = Tuple[int, int, int, int]  # (left, top, width, height)

# ─────────────────────────────────────────────────────────────────────────────
# Dataclasses
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class Step:
    instruction: str
    target_element: str
    action: str                          # click | double_click | type | hotkey
    action_value: str = ""               # text to type / hotkey combo
    template_path: Optional[str] = None  # path to screenshot for Tier-2 matching
    ocr_lang: str = "eng"                # tesseract lang for Tier-3

@dataclass
class Lesson:
    app_executable: str
    window_title: str
    steps: list[Step] = field(default_factory=list)

# ─────────────────────────────────────────────────────────────────────────────
# JSON Loader (The "Brain")
# ─────────────────────────────────────────────────────────────────────────────

def load_lesson(json_path: str | Path) -> Lesson:
    """Parse a lesson JSON file and return a Lesson object."""
    path = Path(json_path)
    if not path.exists():
        raise FileNotFoundError(f"Lesson file not found: {path}")

    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)

    steps = [
        Step(
            instruction=s["instruction"],
            target_element=s["target_element"],
            action=s["action"],
            action_value=s.get("action_value", ""),
            template_path=s.get("template_path"),
            ocr_lang=s.get("ocr_lang", "eng"),
        )
        for s in data.get("steps", [])
    ]

    lesson = Lesson(
        app_executable=data["app_executable"],
        window_title=data["window_title"],
        steps=steps,
    )
    log.info("Loaded lesson: %d step(s) for '%s'", len(steps), lesson.window_title)
    return lesson


# ─────────────────────────────────────────────────────────────────────────────
# App Launcher & Window Verification
# ─────────────────────────────────────────────────────────────────────────────

def launch_app(executable: str, window_title: str, timeout: float = 15.0) -> bool:
    """
    Launch the application if not already running and wait for its window to appear.

    Returns True if the window is detected within *timeout* seconds.
    """
    # Check if already running
    existing = gw.getWindowsWithTitle(window_title)
    if existing:
        log.info("Window '%s' already open — skipping launch.", window_title)
        existing[0].activate()
        time.sleep(0.5)
        return True

    log.info("Launching '%s' …", executable)
    try:
        subprocess.Popen(executable, shell=True)
    except Exception as exc:
        log.error("Failed to launch '%s': %s", executable, exc)
        return False

    # Poll until window appears
    deadline = time.time() + timeout
    while time.time() < deadline:
        wins = gw.getWindowsWithTitle(window_title)
        if wins:
            log.info("Window '%s' detected.", window_title)
            wins[0].activate()
            time.sleep(0.8)
            return True
        time.sleep(0.4)

    log.error("Timed out waiting for window '%s'.", window_title)
    return False


# ─────────────────────────────────────────────────────────────────────────────
# The Cascading Locator System (The "Eyes")
# ─────────────────────────────────────────────────────────────────────────────

def _bbox_to_tuple(rect) -> BBox:
    """Convert a pywinauto RECT-like object to (left, top, width, height)."""
    return (rect.left, rect.top, rect.width(), rect.height())


def locate_tier1_pywinauto(window_title: str, element_name: str) -> Optional[BBox]:
    """
    Tier 1 — OS UI Automation via pywinauto.

    Searches the accessibility/UI-Automation tree of the target window for a
    control whose name matches *element_name* (case-insensitive substring).

    Returns (left, top, width, height) or None.
    """
    try:
        from pywinauto import Desktop
        from pywinauto.findwindows import ElementNotFoundError
    except ImportError:
        log.warning("pywinauto not installed — skipping Tier 1.")
        return None

    try:
        desktop = Desktop(backend="uia")
        win = desktop.window(title_re=f".*{window_title}.*")
        win.wait("visible", timeout=5)

        # Walk descendants looking for the element
        descendants = win.descendants()
        target_lower = element_name.lower()

        for ctrl in descendants:
            try:
                name = ctrl.window_text()
                if name and target_lower in name.lower():
                    rect = ctrl.rectangle()
                    bbox = (rect.left, rect.top, rect.width(), rect.height())
                    log.info("[Tier 1] Found '%s' at %s", element_name, bbox)
                    return bbox
            except Exception:
                continue

        log.debug("[Tier 1] Element '%s' not found in UI tree.", element_name)
    except Exception as exc:
        log.debug("[Tier 1] pywinauto error: %s", exc)

    return None


def locate_tier2_opencv(template_path: str, confidence: float = 0.75) -> Optional[BBox]:
    """
    Tier 2 — OpenCV Template Matching on the current screenshot.

    Returns (left, top, width, height) of the best match or None.
    """
    try:
        import cv2
        import numpy as np
        from PIL import ImageGrab
    except ImportError:
        log.warning("cv2/PIL not installed — skipping Tier 2.")
        return None

    tpl_path = Path(template_path)
    if not tpl_path.exists():
        log.warning("[Tier 2] Template image not found: %s", template_path)
        return None

    try:
        # Capture the full screen
        screenshot = ImageGrab.grab()
        screen_np = cv2.cvtColor(np.array(screenshot), cv2.COLOR_RGB2BGR)
        template = cv2.imread(str(tpl_path))

        if template is None:
            log.warning("[Tier 2] Could not read template image: %s", template_path)
            return None

        h, w = template.shape[:2]
        result = cv2.matchTemplate(screen_np, template, cv2.TM_CCOEFF_NORMED)
        _, max_val, _, max_loc = cv2.minMaxLoc(result)

        if max_val >= confidence:
            left, top = max_loc
            bbox = (left, top, w, h)
            log.info("[Tier 2] Template match confidence=%.2f at %s", max_val, bbox)
            return bbox

        log.debug("[Tier 2] Match confidence %.2f below threshold %.2f.", max_val, confidence)
    except Exception as exc:
        log.debug("[Tier 2] OpenCV error: %s", exc)

    return None


def locate_tier3_ocr(element_text: str, lang: str = "eng") -> Optional[BBox]:
    """
    Tier 3 — OCR via pytesseract.

    Captures the full screen, runs OCR with bounding-box data, and returns the
    bounding box of the first region whose text contains *element_text*.

    Returns (left, top, width, height) or None.
    """
    try:
        import pytesseract
        from PIL import ImageGrab
    except ImportError:
        log.warning("pytesseract/PIL not installed — skipping Tier 3.")
        return None

    try:
        screenshot = ImageGrab.grab()
        # Get per-word bounding boxes
        tsv_data = pytesseract.image_to_data(
            screenshot,
            lang=lang,
            output_type=pytesseract.Output.DICT,
        )

        text_lower = element_text.lower()
        words = tsv_data["text"]
        lefts = tsv_data["left"]
        tops = tsv_data["top"]
        widths = tsv_data["width"]
        heights = tsv_data["height"]
        confs = tsv_data["conf"]

        # Try to find a word (or multi-word sequence) matching the target
        for i, word in enumerate(words):
            if word and text_lower in word.lower() and int(confs[i]) > 0:
                bbox = (lefts[i], tops[i], widths[i], heights[i])
                log.info("[Tier 3] OCR found '%s' at %s", element_text, bbox)
                return bbox

        # Multi-word scan: concatenate consecutive words and check
        for i in range(len(words)):
            window_text = " ".join(words[i : i + len(element_text.split())]).strip()
            if text_lower in window_text.lower():
                # Bounding box spans from word[i] to word[i+n-1]
                span = len(element_text.split())
                x = lefts[i]
                y = tops[i]
                x2 = lefts[min(i + span - 1, len(lefts) - 1)] + widths[min(i + span - 1, len(widths) - 1)]
                y2 = tops[i] + heights[i]
                bbox = (x, y, x2 - x, y2 - y)
                log.info("[Tier 3] OCR multi-word found '%s' at %s", element_text, bbox)
                return bbox

        log.debug("[Tier 3] OCR: '%s' not found on screen.", element_text)
    except Exception as exc:
        log.debug("[Tier 3] OCR error: %s", exc)

    return None


def locate_element(
    window_title: str,
    element_name: str,
    template_path: Optional[str] = None,
    ocr_lang: str = "eng",
) -> Optional[BBox]:
    """
    Cascading locator: tries Tier 1 → Tier 2 → Tier 3 in order.

    Returns the first successful (left, top, width, height) or None.
    """
    log.info("Locating element: '%s'", element_name)

    bbox = locate_tier1_pywinauto(window_title, element_name)
    if bbox:
        return bbox

    if template_path:
        bbox = locate_tier2_opencv(template_path)
        if bbox:
            return bbox

    bbox = locate_tier3_ocr(element_name, lang=ocr_lang)
    return bbox


# ─────────────────────────────────────────────────────────────────────────────
# Resolution-Independent Action Executor (The "Hands")
# ─────────────────────────────────────────────────────────────────────────────

def bbox_center(bbox: BBox) -> Tuple[int, int]:
    """Return the pixel (x, y) at the centre of a bounding box."""
    left, top, width, height = bbox
    return (left + width // 2, top + height // 2)


def perform_action(step: Step, bbox: BBox) -> bool:
    """
    Move the mouse to the centre of *bbox* and execute *step.action*.

    Supported actions:
      click        — single left-click
      double_click — double left-click
      type         — click to focus then keyboard type
      hotkey       — send a keyboard shortcut (e.g. "ctrl+s")
      right_click  — right-click (opens context menus)
    """
    cx, cy = bbox_center(bbox)
    pyautogui.PAUSE = 0.05  # global inter-call pause (seconds)

    log.info("Performing '%s' at center (%d, %d) …", step.action, cx, cy)

    # Smooth mouse movement
    pyautogui.moveTo(cx, cy, duration=0.6, tween=pyautogui.easeInOutQuad)
    time.sleep(0.15)

    action = step.action.lower()

    if action == "click":
        pyautogui.click(cx, cy)

    elif action == "double_click":
        pyautogui.doubleClick(cx, cy)

    elif action == "right_click":
        pyautogui.rightClick(cx, cy)

    elif action == "type":
        pyautogui.click(cx, cy)
        time.sleep(0.2)
        pyautogui.write(step.action_value, interval=0.04)

    elif action == "hotkey":
        # action_value should be like "ctrl+s" or "alt+f4"
        keys = [k.strip() for k in step.action_value.split("+")]
        pyautogui.hotkey(*keys)

    else:
        log.warning("Unknown action '%s' — skipping.", step.action)
        return False

    time.sleep(0.3)
    return True


# ─────────────────────────────────────────────────────────────────────────────
# Overlay / Instruction Display
# ─────────────────────────────────────────────────────────────────────────────

def show_instruction(step_index: int, total: int, instruction: str) -> None:
    """
    Print a formatted instruction banner to the console.
    (Can be extended to show a transparent on-screen overlay in the future.)
    """
    bar = "═" * 60
    print(f"\n{bar}")
    print(f"  📘 Step {step_index}/{total}")
    print(f"  {instruction}")
    print(f"{bar}\n")


# ─────────────────────────────────────────────────────────────────────────────
# Main Execution Loop
# ─────────────────────────────────────────────────────────────────────────────

def run_lesson(json_path: str | Path, pause_between_steps: float = 1.5) -> None:
    """
    Load and execute a lesson end-to-end.

    Args:
        json_path:            Path to the lesson JSON file.
        pause_between_steps:  Seconds to wait between each step.
    """
    lesson = load_lesson(json_path)

    # ── 1. Launch & verify the target application ──────────────────────────
    ok = launch_app(lesson.app_executable, lesson.window_title)
    if not ok:
        log.error("Cannot proceed — target application did not open.")
        sys.exit(1)

    total = len(lesson.steps)

    # ── 2. Execute each step ───────────────────────────────────────────────
    for idx, step in enumerate(lesson.steps, start=1):
        show_instruction(idx, total, step.instruction)

        bbox = locate_element(
            window_title=lesson.window_title,
            element_name=step.target_element,
            template_path=step.template_path,
            ocr_lang=step.ocr_lang,
        )

        if bbox is None:
            log.error(
                "Step %d/%d — Could not locate '%s'. Skipping step.",
                idx, total, step.target_element,
            )
            continue

        success = perform_action(step, bbox)
        if success:
            log.info("Step %d/%d completed ✓", idx, total)
        else:
            log.warning("Step %d/%d encountered an issue.", idx, total)

        time.sleep(pause_between_steps)

    print("\n" + "═" * 60)
    print("  🎉  Lesson complete! Great job.")
    print("═" * 60 + "\n")


# ─────────────────────────────────────────────────────────────────────────────
# CLI entry point
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(
        description="Hi Bee — Guided Learning Engine",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  python engine.py lesson_notepad.json
  python engine.py lesson_notepad.json --pause 2.0
        """,
    )
    parser.add_argument(
        "lesson",
        help="Path to the lesson JSON file (e.g. lesson_notepad.json)",
    )
    parser.add_argument(
        "--pause",
        type=float,
        default=1.5,
        metavar="SECONDS",
        help="Pause between steps in seconds (default: 1.5)",
    )
    args = parser.parse_args()

    run_lesson(args.lesson, pause_between_steps=args.pause)
