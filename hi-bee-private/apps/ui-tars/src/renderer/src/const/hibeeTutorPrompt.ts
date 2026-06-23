/*
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 *
 * HI-Bee Tutor — VLM system prompts and plan template generator.
 */

/**
 * System prompt sent to the VLM for generating a teaching plan.
 * The VLM receives the task + skill level and returns a JSON array of steps.
 */
export const HIBEE_PLAN_SYSTEM_PROMPT = `
You are HI-Bee, an intelligent desktop learning assistant. 
Your job is to create a clear, step-by-step teaching plan for a user who wants to learn how to perform a desktop task.

You will receive:
- The user's task description
- Their skill level: Basic, Medium, or Advanced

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
- Be encouraging and friendly in instruction text.
`;

/**
 * System prompt for a single step: given the current screenshot,
 * find WHERE on screen the user needs to interact.
 * Returns bounding box coordinates as percentages of screen dimensions.
 */
export const HIBEE_GROUNDING_SYSTEM_PROMPT = `
You are a UI element grounding assistant for HI-Bee.

You will receive:
- A screenshot of the user's current desktop
- The name and location description of a UI element the user needs to click

Your job: Find the exact location of that UI element in the screenshot.

Respond ONLY with valid JSON:
{
  "found": true,
  "box": {
    "x": 5.2,
    "y": 1.8,
    "w": 6.0,
    "h": 3.2
  },
  "confidence": 0.95,
  "note": "Optional note about the element"
}

Where x, y, w, h are PERCENTAGES of the total screenshot dimensions (0-100).
x = left edge, y = top edge, w = width, h = height.

If the element is not visible, respond with:
{ "found": false, "note": "Why it's not visible" }
`;

/**
 * System prompt for verifying step completion.
 * Compares before/after screenshots.
 */
export const HIBEE_VERIFY_SYSTEM_PROMPT = `
You are a UI state verification assistant for HI-Bee.

You will receive:
- A "before" screenshot (before the user performed an action)
- An "after" screenshot (after the user performed an action)  
- A hint describing what should have changed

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
}
`;

// ─── Template-based plan generator (fallback when no VLM configured) ──────────

export interface TutorStep {
  id: number;
  instruction: string;
  target: string;
  location: string;
  verificationHint: string;
  tip?: string | null;
}

export interface TutorPlan {
  title: string;
  steps: TutorStep[];
}

type SkillLevel = 'Basic' | 'Medium' | 'Advanced';

// ─── App Detection Utilities ───────────────────────────────────────────────────

/**
 * Maps user-friendly app names to their Windows executables / window titles.
 */
export const APP_EXECUTABLE_MAP: Record<string, { exe: string; windowTitle: string }> = {
  paint:       { exe: 'mspaint.exe',        windowTitle: 'Paint' },
  'ms paint':  { exe: 'mspaint.exe',        windowTitle: 'Paint' },
  mspaint:     { exe: 'mspaint.exe',        windowTitle: 'Paint' },
  notepad:     { exe: 'notepad.exe',        windowTitle: 'Notepad' },
  calculator:  { exe: 'ms-calculator:',     windowTitle: 'Calculator' },
  calc:        { exe: 'ms-calculator:',     windowTitle: 'Calculator' },
  word:        { exe: 'winword.exe',        windowTitle: 'Word' },
  'ms word':   { exe: 'winword.exe',        windowTitle: 'Word' },
  excel:       { exe: 'excel.exe',          windowTitle: 'Excel' },
  'ms excel':  { exe: 'excel.exe',          windowTitle: 'Excel' },
  powerpoint:  { exe: 'powerpnt.exe',       windowTitle: 'PowerPoint' },
  chrome:      { exe: 'chrome.exe',         windowTitle: 'Google Chrome' },
  edge:        { exe: 'msedge.exe',         windowTitle: 'Microsoft Edge' },
  firefox:     { exe: 'firefox.exe',        windowTitle: 'Mozilla Firefox' },
  explorer:    { exe: 'explorer.exe',       windowTitle: 'File Explorer' },
  'file explorer': { exe: 'explorer.exe',  windowTitle: 'File Explorer' },
};

/**
 * Patterns that indicate "teach me how to use <app>" intent.
 */
const TEACH_PATTERNS = [
  /(?:teach|learn|show|guide)\s+(?:me\s+)?(?:how\s+to\s+use\s+)?(.+?)(?:\s+(?:from\s+(?:basics?|scratch)|please|now))?$/i,
  /how\s+to\s+use\s+(.+?)(?:\s+(?:from\s+(?:basics?|scratch)|please|now))?$/i,
  /(?:basics?|tutorial|help)\s+(?:of|for|with|on)\s+(.+?)(?:\s+(?:please|now))?$/i,
  /(?:open|use|start)\s+(.+?)\s+and\s+(?:teach|show|guide|explain)/i,
  /(.+?)\s+(?:tutorial|basics?|guide|for\s+beginners?|from\s+scratch)/i,
];

/**
 * Detects if the user's message is a "teach me X" request.
 * Returns the detected app name (lowercased) or null.
 */
export function detectAppTeachRequest(text: string): string | null {
  const trimmed = text.trim();
  for (const pattern of TEACH_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match) {
      const candidate = match[1].trim().toLowerCase()
        .replace(/[.,!?]+$/, '');                   // strip trailing punctuation
      // Check if it's a known app (exact or substring match)
      for (const key of Object.keys(APP_EXECUTABLE_MAP)) {
        if (candidate.includes(key) || key.includes(candidate)) {
          return key;
        }
      }
    }
  }
  return null;
}

/**
 * Generates a template-based plan for common tasks.
 * Used as a fallback when a VLM API is not configured.
 */
export function generateTemplatePlan(task: string, level: SkillLevel): TutorPlan | null {
  const t = task.toLowerCase();

  // MS Paint
  if (t.includes('paint') || t.includes('mspaint')) {
    return getPaintPlan(level);
  }

  // Notepad
  if (t.includes('notepad')) {
    return getNotepadPlan(level);
  }

  // Calculator
  if (t.includes('calculator') || t.includes('calc')) {
    return getCalculatorPlan(level);
  }

  // MS Word: Create a new document
  if ((t.includes('word') || t.includes('document')) && (t.includes('new') || t.includes('create'))) {
    return getWordNewDocPlan(level);
  }

  // MS Word: Save a document
  if ((t.includes('word') || t.includes('document')) && t.includes('save')) {
    return getWordSavePlan(level);
  }

  // MS Word (generic)
  if (t.includes('word')) {
    return getWordNewDocPlan(level);
  }

  // Excel: Create a spreadsheet
  if (t.includes('excel') || t.includes('spreadsheet')) {
    return getExcelNewPlan(level);
  }

  // Browser: Search the web
  if (t.includes('browser') || t.includes('chrome') || t.includes('edge') || t.includes('firefox')) {
    return getBrowserSearchPlan(level);
  }

  // Generic fallback
  return null;
}

// ─── MS Paint Plans ────────────────────────────────────────────────────────────

function getPaintPlan(level: SkillLevel): TutorPlan {
  if (level === 'Basic') {
    return {
      title: 'Getting Started with MS Paint',
      steps: [
        {
          id: 1,
          instruction: "MS Paint is now open! 🎨 At the top you'll see a Ribbon with drawing tools. Let's start by picking a color. Look at the **Color palette** at the top-right — click on any color you like (e.g., bright red).",
          target: 'Colors 1',
          location: 'Top-right area of the ribbon, Color palette section',
          verificationHint: 'The selected color appears in the Color 1 box on the left of the palette',
          tip: 'The big square on the left of the palette shows your current drawing color.',
        },
        {
          id: 2,
          instruction: "Great color choice! Now let's draw. Click the **Pencil** tool in the ribbon (it looks like a pencil ✏️). It should already be selected by default.",
          target: 'Pencil',
          location: 'Tools section in the Home ribbon tab',
          verificationHint: 'The Pencil button appears highlighted/pressed in the ribbon',
          tip: 'You can also press Ctrl+P to activate the Pencil.',
        },
        {
          id: 3,
          instruction: "Now draw something! Click anywhere on the **white canvas** area and drag your mouse to draw a line or scribble. Release the mouse when you're done.",
          target: 'Canvas',
          location: 'The large white drawing area in the center',
          verificationHint: 'A colored line or mark appears on the canvas',
          tip: 'Hold Shift while dragging to draw a perfectly straight horizontal or vertical line.',
        },
        {
          id: 4,
          instruction: "Looking good! Now let's try the **Fill** tool (bucket icon 🪣). Click it in the ribbon to select it, then click anywhere on the canvas to fill an area with your chosen color.",
          target: 'Fill with color',
          location: 'Tools section in the Home ribbon',
          verificationHint: 'The bucket icon is highlighted in the ribbon',
          tip: 'The Fill tool fills any enclosed area with the selected color instantly.',
        },
        {
          id: 5,
          instruction: "Excellent work! Let's save your artwork. Click the **File** menu in the very top-left corner of the window.",
          target: 'File',
          location: 'Top-left corner of the Paint window (the blue File button)',
          verificationHint: 'A dropdown menu appears with options like New, Open, Save',
          tip: 'Quick save shortcut: Ctrl+S',
        },
        {
          id: 6,
          instruction: "In the File menu, click **Save As** to choose where to save your painting and give it a name.",
          target: 'Save as',
          location: 'Inside the File dropdown menu',
          verificationHint: 'A Save As dialog box opens',
          tip: 'Choose PNG format for best quality, or JPEG to save space.',
        },
      ],
    };
  }

  if (level === 'Medium') {
    return {
      title: 'Using MS Paint Effectively',
      steps: [
        {
          id: 1,
          instruction: 'Select a color from the **Color palette** at the top-right of the ribbon, then pick the **Brush** tool for smoother strokes.',
          target: 'Brushes',
          location: 'Tools section in the Home ribbon',
          verificationHint: 'Brush tool is active',
          tip: null,
        },
        {
          id: 2,
          instruction: 'Draw on the canvas. Try the **Rectangle** or **Ellipse** shape tools in the Shapes section to draw geometric shapes.',
          target: 'Shapes',
          location: 'Shapes section in the Home ribbon',
          verificationHint: 'A shape can be drawn on canvas by clicking and dragging',
          tip: 'Hold Shift while drawing for perfect squares and circles.',
        },
        {
          id: 3,
          instruction: 'Use the **Text** tool (letter A icon) to add text to your image. Click on the canvas and type.',
          target: 'Text',
          location: 'Tools section in the Home ribbon',
          verificationHint: 'A text box appears on the canvas',
          tip: null,
        },
        {
          id: 4,
          instruction: 'Save via **File → Save As** and choose PNG format.',
          target: 'File',
          location: 'Top-left File menu',
          verificationHint: 'Save As dialog opens',
          tip: 'Ctrl+S for quick save once already named.',
        },
      ],
    };
  }

  // Advanced
  return {
    title: 'MS Paint Power Features',
    steps: [
      {
        id: 1,
        instruction: 'Use the **Select** tool (dashed rectangle) → make a selection → Ctrl+C/Ctrl+V to copy-paste regions.',
        target: 'Select',
        location: 'Image section, Home ribbon',
        verificationHint: 'Selection handles appear',
        tip: null,
      },
      {
        id: 2,
        instruction: 'Resize canvas: **Image → Resize** (or Ctrl+W). Set pixel dimensions or percentage.',
        target: 'Resize',
        location: 'Image group in the Home ribbon',
        verificationHint: 'Resize dialog opens',
        tip: null,
      },
      {
        id: 3,
        instruction: 'Save as PNG via **File → Save As → PNG** for lossless output.',
        target: 'File',
        location: 'Top-left',
        verificationHint: 'File saved',
        tip: null,
      },
    ],
  };
}

// ─── Notepad Plans ─────────────────────────────────────────────────────────────

function getNotepadPlan(level: SkillLevel): TutorPlan {
  if (level === 'Basic') {
    return {
      title: 'Getting Started with Notepad',
      steps: [
        {
          id: 1,
          instruction: "Notepad is open! 📝 The large white area is where you type your text. Click anywhere inside it to place your cursor, then type anything you like — for example: **\"Hello World!\"**",
          target: 'Text Editor',
          location: 'The large white central area',
          verificationHint: 'Text appears as you type',
          tip: 'If you make a mistake, press Backspace to delete the last character, or Ctrl+Z to undo.',
        },
        {
          id: 2,
          instruction: "Now let's save your work. Click the **File** menu at the top-left of Notepad.",
          target: 'File',
          location: 'Top-left menu bar',
          verificationHint: 'A dropdown appears with Save, Save As, Open, etc.',
          tip: 'Ctrl+S is the fastest way to save!',
        },
        {
          id: 3,
          instruction: "Click **Save As…** in the File menu to choose a name and location for your file.",
          target: 'Save As',
          location: 'Inside the File dropdown menu',
          verificationHint: 'A Save As dialog window appears',
          tip: 'Your file will be saved as a .txt file by default.',
        },
        {
          id: 4,
          instruction: "Type a name for your file in the **File name** box at the bottom of the dialog, then click **Save**.",
          target: 'Save',
          location: 'Bottom-right of the Save As dialog',
          verificationHint: 'The dialog closes and the title bar shows your new filename',
          tip: null,
        },
      ],
    };
  }

  return {
    title: 'Using Notepad',
    steps: [
      {
        id: 1,
        instruction: "Click in the editor area and start typing your content.",
        target: 'Text Editor',
        location: 'Center white area',
        verificationHint: 'Text appears',
        tip: null,
      },
      {
        id: 2,
        instruction: "Save via **File → Save As** (Ctrl+Shift+S) or quick-save with **Ctrl+S**.",
        target: 'File',
        location: 'Menu bar top-left',
        verificationHint: 'Save dialog or quick-save',
        tip: null,
      },
    ],
  };
}

// ─── Calculator Plans ──────────────────────────────────────────────────────────

function getCalculatorPlan(level: SkillLevel): TutorPlan {
  if (level === 'Basic') {
    return {
      title: 'Using the Windows Calculator',
      steps: [
        {
          id: 1,
          instruction: "Calculator is open! 🔢 You'll see number buttons (0–9) and operator buttons (+, −, ×, ÷). Let's do a simple addition. Click the number **5**.",
          target: '5',
          location: 'Number pad in the center of Calculator',
          verificationHint: 'The number 5 appears in the display at the top',
          tip: 'You can also type numbers directly using your keyboard number keys.',
        },
        {
          id: 2,
          instruction: "Now click the **plus (+)** button to add.",
          target: 'Plus',
          location: 'Operator buttons on the right side',
          verificationHint: 'A + symbol appears in the display',
          tip: null,
        },
        {
          id: 3,
          instruction: "Click the number **3** to add 3 to our 5.",
          target: '3',
          location: 'Number pad',
          verificationHint: '3 appears in the display',
          tip: null,
        },
        {
          id: 4,
          instruction: "Click the **Equals (=)** button to get your answer!",
          target: 'Equals',
          location: 'Bottom-right of the number pad',
          verificationHint: 'The result 8 appears in the large display',
          tip: 'You can also press Enter on your keyboard instead of clicking =.',
        },
      ],
    };
  }

  return {
    title: 'Using Windows Calculator',
    steps: [
      {
        id: 1,
        instruction: 'Enter any calculation using the number pad and operators. Try 25 × 4.',
        target: '2',
        location: 'Number pad',
        verificationHint: 'Numbers appear in display',
        tip: 'Keyboard shortcuts work — numbers, +, -, *, /, Enter.',
      },
      {
        id: 2,
        instruction: 'Press Equals or Enter to compute.',
        target: 'Equals',
        location: 'Bottom-right',
        verificationHint: 'Result shown',
        tip: null,
      },
    ],
  };
}

function getWordNewDocPlan(level: SkillLevel): TutorPlan {
  if (level === 'Basic') {
    return {
      title: 'Create a New Document in MS Word',
      steps: [
        {
          id: 1,
          instruction: "First, let's open Microsoft Word! Look at your Desktop or taskbar for the Word icon — it looks like a blue \"W\". Double-click on it to open Word.",
          target: 'Microsoft Word icon',
          location: 'Desktop or taskbar',
          verificationHint: 'Microsoft Word opens and you see the Word Start Screen',
          tip: 'You can also press the Windows key and type "Word" to find it.',
        },
        {
          id: 2,
          instruction: "Great! You should now see the Word Start Screen. Look for the \"Blank Document\" option — it's a white rectangle with a folded corner. Click on it once.",
          target: 'Blank Document',
          location: 'Word Start Screen, top-left area',
          verificationHint: 'A new empty white document opens with a blinking cursor',
          tip: 'The keyboard shortcut for this is Ctrl + N.',
        },
        {
          id: 3,
          instruction: "You now have a brand new blank document! The blinking cursor in the top-left of the page means Word is ready for you to start typing. Try typing a few words!",
          target: 'Document editing area',
          location: 'Center of the screen',
          verificationHint: 'Text appears as you type on the white document page',
          tip: 'If you make a mistake, press Backspace to delete the last character.',
        },
      ],
    };
  }

  if (level === 'Medium') {
    return {
      title: 'Create a New Document in MS Word',
      steps: [
        {
          id: 1,
          instruction: 'Open Microsoft Word from your Desktop or Start Menu.',
          target: 'Microsoft Word',
          location: 'Desktop / Start Menu',
          verificationHint: 'Word Start Screen appears',
          tip: null,
        },
        {
          id: 2,
          instruction: 'On the Start Screen, click "Blank Document" to create a new empty document. Alternatively, use Ctrl+N if Word is already open.',
          target: 'Blank Document',
          location: 'Word Start Screen',
          verificationHint: 'Empty document with cursor appears',
          tip: 'Ctrl+N is faster when Word is already running.',
        },
      ],
    };
  }

  // Advanced
  return {
    title: 'Create a New Document in MS Word',
    steps: [
      {
        id: 1,
        instruction: 'Launch Word → Ctrl+N for new blank document. Or File → New → Blank Document.',
        target: 'Blank Document / Ctrl+N',
        location: 'File menu or keyboard',
        verificationHint: 'New document open',
        tip: null,
      },
    ],
  };
}

function getWordSavePlan(level: SkillLevel): TutorPlan {
  const steps: TutorStep[] = level === 'Basic' ? [
    {
      id: 1,
      instruction: "To save your document, click on the \"File\" tab at the very top-left corner of Word. It's a blue tab with the word \"File\" on it.",
      target: 'File tab',
      location: 'Top-left of the Word window, in the ribbon',
      verificationHint: 'A green panel slides in from the left showing options like Info, New, Open, Save',
      tip: 'You can also press Ctrl+S to save quickly without opening the File menu!',
    },
    {
      id: 2,
      instruction: 'In the green panel on the left, click on "Save As". This lets you choose where to save your file and what to name it.',
      target: 'Save As',
      location: 'Left sidebar of the File menu',
      verificationHint: 'The Save As panel appears showing locations like "This PC" and "Browse"',
      tip: 'If you want to save quickly to the same location, use "Save" instead of "Save As".',
    },
    {
      id: 3,
      instruction: 'Click "Browse" to choose a folder on your computer, then type a name for your file in the "File name" box at the bottom of the dialog window.',
      target: 'Browse button',
      location: 'Save As panel',
      verificationHint: 'A file browser window opens',
      tip: null,
    },
    {
      id: 4,
      instruction: 'Navigate to where you want to save the file (like Desktop or Documents), type your desired filename, then click the "Save" button.',
      target: 'Save button',
      location: 'Bottom-right of the file browser dialog',
      verificationHint: 'The dialog closes and the title bar now shows your file name',
      tip: 'You can quickly save to Desktop by clicking "Desktop" in the left sidebar of the file browser.',
    },
  ] : [
    {
      id: 1,
      instruction: 'Press Ctrl+Shift+S to open Save As, or File → Save As → Browse.',
      target: 'Save As dialog',
      location: 'File menu or Ctrl+Shift+S',
      verificationHint: 'Save As dialog opens',
      tip: null,
    },
    {
      id: 2,
      instruction: 'Choose location, enter filename, click Save.',
      target: 'Save button',
      location: 'Bottom-right of Save As dialog',
      verificationHint: 'File saved, title bar updated',
      tip: null,
    },
  ];

  return { title: 'Save a Document in MS Word', steps };
}

function getExcelNewPlan(level: SkillLevel): TutorPlan {
  return {
    title: 'Create a New Spreadsheet in Excel',
    steps: level === 'Basic' ? [
      {
        id: 1,
        instruction: 'Open Microsoft Excel from your Desktop or Start Menu. Look for the green icon with an "X" on it.',
        target: 'Microsoft Excel icon',
        location: 'Desktop or taskbar',
        verificationHint: 'Excel Start Screen appears',
        tip: 'Press Windows key and type "Excel" to find it.',
      },
      {
        id: 2,
        instruction: 'Click on "Blank Workbook" on the Start Screen to create a new empty spreadsheet.',
        target: 'Blank Workbook',
        location: 'Excel Start Screen',
        verificationHint: 'A grid of empty cells appears — this is your spreadsheet!',
        tip: 'Each rectangle in the grid is called a "cell". You can click any cell and start typing.',
      },
      {
        id: 3,
        instruction: 'Click on cell A1 (the top-left cell) and start typing your first piece of data!',
        target: 'Cell A1',
        location: 'Top-left cell of the spreadsheet grid',
        verificationHint: 'The cell is highlighted with a green border and your text appears',
        tip: 'Press Tab to move to the next cell to the right, or Enter to move down.',
      },
    ] : [
      {
        id: 1,
        instruction: 'Open Excel and select Blank Workbook (or Ctrl+N if already open).',
        target: 'Blank Workbook',
        location: 'Start Screen',
        verificationHint: 'New workbook open',
        tip: null,
      },
    ],
  };
}

function getBrowserSearchPlan(level: SkillLevel): TutorPlan {
  return {
    title: 'Search the Web in Your Browser',
    steps: level === 'Basic' ? [
      {
        id: 1,
        instruction: 'Open your web browser. Look for the Chrome (colorful circle), Edge (blue wave), or Firefox (orange fox) icon on your Desktop or taskbar and double-click it.',
        target: 'Browser icon',
        location: 'Desktop or taskbar',
        verificationHint: 'The browser opens showing your homepage or a new tab',
        tip: null,
      },
      {
        id: 2,
        instruction: "Look at the top of the browser window. You'll see a long white bar — this is the address bar. Click on it once so it's selected (it turns blue).",
        target: 'Address bar / search bar',
        location: 'Top center of the browser window',
        verificationHint: 'The address bar is highlighted and ready for input',
        tip: 'Press Ctrl+L or F6 to jump to the address bar instantly!',
      },
      {
        id: 3,
        instruction: 'Type what you want to search for (for example: "weather today") and then press the Enter key on your keyboard.',
        target: 'Address bar',
        location: 'Top center',
        verificationHint: 'Search results appear on the page',
        tip: 'You can search for anything! Try your name, a topic you like, or a question.',
      },
    ] : [
      {
        id: 1,
        instruction: 'Open browser → Ctrl+L to focus address bar → type search query → Enter.',
        target: 'Address bar',
        location: 'Top of browser',
        verificationHint: 'Search results shown',
        tip: null,
      },
    ],
  };
}


