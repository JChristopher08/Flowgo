/**
 * Flowgo Design Tokens ("Everblack" Theme), Node Types & Layout Constants.
 * Strictly follows the Everblack color palette across UI, SVG canvas, and PNG exports.
 */

export const THEME = Object.freeze({
  canvasBg: '#090C0B',        // Everblack
  dotGrid: '#151A18',         // Charcoal
  panelBg: '#151A18',         // Charcoal
  panelBorder: '#39413D',     // Weathered Grey
  nodeBg: '#202724',          // Ash
  nodeBorder: '#667C7D',      // Cold Blue-Grey
  selectedBorder: '#A5B5B6',  // Pale Water
  selectedFill: '#294442',    // Deep Teal
  textPrimary: '#E8E5DD',     // Faded White
  textBone: '#D1CBC0',        // Bone
  textMuted: '#999992',       // Faded Stone
  connector: '#667C7D',       // Cold Blue-Grey
  yesBg: '#294442',           // Deep Teal
  yesText: '#A5B5B6',         // Pale Water
  yesBorder: '#667C7D',       // Cold Blue-Grey
  accentGold: '#806844',      // Tarnished Gold
  accentGoldSoft: '#2B241A',  // Subtle warm dark tint for gold tags
  accentGoldText: '#E8E5DD',  // Readable light text on gold tags
  placeholderBg: '#111614',   // Subtle recessed slot
  placeholderBorder: '#39413D',
  laneBg: '#0D1110',          // Barely lifted lane frame
  laneBorder: '#242B28',
});

export const FONTS = Object.freeze({
  sans: '"Plus Jakarta Sans", "Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Code", "Consolas", ui-monospace, monospace',
});

export const NODE_TYPES = Object.freeze({
  START: 'start',
  END: 'end',
  PROCESS: 'process',
  DECISION: 'decision',
  IO: 'io',
  SUBROUTINE: 'subroutine',
  PLACEHOLDER: 'placeholder',
});

/**
 * Uniform sizing class per node type.
 * All nodes sharing a size class MUST have identical pixel dimensions across the entire canvas.
 */
export const SIZE_CLASS_MAP = Object.freeze({
  [NODE_TYPES.START]: 'terminal',
  [NODE_TYPES.END]: 'terminal',
  [NODE_TYPES.PROCESS]: 'process',
  [NODE_TYPES.DECISION]: 'decision',
  [NODE_TYPES.IO]: 'io',
  [NODE_TYPES.SUBROUTINE]: 'subroutine',
  [NODE_TYPES.PLACEHOLDER]: 'placeholder',
});

/**
 * Base / constraint dimensions per uniform size class.
 * Dimensions snap cleanly to an 8px grid to keep orthogonal geometry razor-sharp.
 */
export const SIZE_RULES = Object.freeze({
  terminal: {
    minWidth: 192,
    maxWidth: 272,
    minHeight: 52,
    paddingX: 28,
    paddingY: 14,
    fontSize: 13.5,
    lineHeight: 18,
    maxLines: 3,
  },
  process: {
    minWidth: 208,
    maxWidth: 264,
    minHeight: 56,
    paddingX: 22,
    paddingY: 14,
    fontSize: 13.5,
    lineHeight: 19,
    maxLines: 5,
  },
  decision: {
    minWidth: 224,
    maxWidth: 288,
    minHeight: 104,
    // Diamond usable inner text area is ~56% of width and ~50% of height
    innerWidthRatio: 0.56,
    innerHeightRatio: 0.50,
    paddingX: 16,
    paddingY: 12,
    fontSize: 13,
    lineHeight: 17,
    maxLines: 4,
  },
  io: {
    minWidth: 224,
    maxWidth: 280,
    minHeight: 56,
    slant: 18,
    paddingX: 34, // accounts for parallelogram slant on both sides
    paddingY: 14,
    fontSize: 13.5,
    lineHeight: 19,
    maxLines: 4,
  },
  subroutine: {
    minWidth: 224,
    maxWidth: 280,
    minHeight: 60,
    barInset: 14,
    paddingX: 34, // accounts for double vertical bars
    paddingY: 14,
    fontSize: 13.5,
    lineHeight: 19,
    maxLines: 4,
  },
  placeholder: {
    minWidth: 144,
    maxWidth: 144,
    minHeight: 40,
    paddingX: 14,
    paddingY: 10,
    fontSize: 12,
    lineHeight: 16,
    maxLines: 1,
  },
});

export const DEFAULT_LAYOUT_SETTINGS = Object.freeze({
  theme: 'everblack',
  nodeGapY: 52,
  branchGapX: 56,
  branchStubX: 52,
  laneGapX: 148,
  corridorGapX: 40,
  corridorTrackSpacing: 22,
  laneHeaderHeight: 46,
  lanePaddingX: 44,
  lanePaddingY: 36,
  canvasPadding: 72,
});

export const QUICK_ADD_ITEMS = Object.freeze([
  {
    id: 'process',
    type: NODE_TYPES.PROCESS,
    label: 'Process',
    subtitle: 'Standard action or step',
    shortcut: '1',
    defaultLabel: 'Process step',
  },
  {
    id: 'decision',
    type: NODE_TYPES.DECISION,
    label: 'Decision',
    subtitle: 'Yes / No conditional branch',
    shortcut: '2',
    defaultLabel: 'Condition?',
  },
  {
    id: 'io',
    type: NODE_TYPES.IO,
    label: 'Input / Output',
    subtitle: 'Read or write data',
    shortcut: '3',
    defaultLabel: 'Read / Write data',
  },
  {
    id: 'subroutine',
    type: NODE_TYPES.SUBROUTINE,
    label: 'Subroutine',
    subtitle: 'Linked side-by-side flow',
    shortcut: '4',
    defaultLabel: 'Subroutine',
  },
  {
    id: 'end',
    type: NODE_TYPES.END,
    label: 'End / Return',
    subtitle: 'Terminate current branch',
    shortcut: '5',
    defaultLabel: 'End',
  },
  {
    id: 'loop',
    type: 'loop',
    label: 'Loop / Connect to Existing',
    subtitle: 'Route back to an existing node',
    shortcut: '6',
    defaultLabel: 'Loop',
  },
]);
