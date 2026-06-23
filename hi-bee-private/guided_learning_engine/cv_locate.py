"""
cv_locate.py — OpenCV Template Matching helper for Hi Bee Lesson Engine (Tier 2).

Called by lessonService.ts when Tier 1 (UIA DOM) fails and a template image is available.

Usage:
    python cv_locate.py <template_image_path> [--confidence 0.75]

Output (stdout, JSON):
    {"found": true, "bbox": {"x": 100, "y": 200, "w": 80, "h": 30}}
    {"found": false}
"""

import sys
import json
import argparse

def locate(template_path: str, confidence: float = 0.75) -> dict:
    try:
        import cv2
        import numpy as np
        from PIL import ImageGrab
    except ImportError as e:
        return {"found": False, "error": f"Missing dependency: {e}"}

    try:
        # Capture full screen
        screenshot = ImageGrab.grab()
        screen_np = cv2.cvtColor(np.array(screenshot), cv2.COLOR_RGB2BGR)

        # Load template
        template = cv2.imread(template_path)
        if template is None:
            return {"found": False, "error": f"Cannot read template: {template_path}"}

        h, w = template.shape[:2]

        # Run normalized cross-correlation template matching
        result = cv2.matchTemplate(screen_np, template, cv2.TM_CCOEFF_NORMED)
        _, max_val, _, max_loc = cv2.minMaxLoc(result)

        if max_val >= confidence:
            x, y = max_loc
            return {
                "found": True,
                "confidence": float(round(max_val, 4)),
                "bbox": {"x": int(x), "y": int(y), "w": int(w), "h": int(h)},
            }

        return {"found": False, "confidence": float(round(max_val, 4))}

    except Exception as e:
        return {"found": False, "error": str(e)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="OpenCV template matcher for Hi Bee Tier-2 locator")
    parser.add_argument("template", help="Path to the template screenshot image")
    parser.add_argument("--confidence", type=float, default=0.75, help="Match confidence threshold (default: 0.75)")
    args = parser.parse_args()

    result = locate(args.template, args.confidence)
    print(json.dumps(result))
