import type { Key, StyleInput } from "tui"
import type { LineEnding } from "./fs.ts"

export type EditorMode =
  | "normal"
  | "insert"
  | "visual"
  | "visual-line"
  | "replace"
  | "command"
  | "search"

export type OverlayKind =
  | "none"
  | "files"
  | "grep"
  | "buffers"
  | "theme"
  | "help"

export type FocusTarget = "editor" | "explorer"

export type ThemeName = "monochrome" | "tokyonight" | "catppuccin" | "gruvbox"

export type SplitDirection = "vertical" | "horizontal"

export interface Position {
  line: number
  col: number
}

export interface Range {
  start: Position
  end: Position
}

export interface UndoSnapshot {
  lines: string[]
  cursor: Position
}

export interface BufferState {
  id: number
  path: string | null
  name: string
  filetype: string
  lines: string[]
  modified: boolean
  /** The lines aren't exactly what the file holds, so they're never written back. */
  readonly: boolean
  eol: LineEnding
  /** The file's version on disk when it was last read or written. */
  stamp: string | null
  undoStack: UndoSnapshot[]
  redoStack: UndoSnapshot[]
  lastCursor: Position
}

export interface PaneState {
  id: number
  bufferId: number
  cursor: Position
  /** The screen column that moving up and down aims for. */
  desiredCol: number
  scrollTop: number
  scrollLeft: number
  visualAnchor: Position | null
}

export interface SplitLayout {
  kind: "single" | "vertical" | "horizontal"
  paneIds: number[]
  ratio: number
}

export type ExplorerSortBy = "name" | "type" | "modified" | "size"
export type ExplorerSortDir = "asc" | "desc"

export interface ExplorerEntry {
  path: string
  name: string
  isDir: boolean
  depth: number
  expanded: boolean
  size: number
  mtimeMs: number
}

export interface GrepMatch {
  path: string
  relPath: string
  line: number
  col: number
  text: string
}

export interface RegisterEntry {
  text: string
  linewise: boolean
}

export interface SearchState {
  pattern: string
  direction: 1 | -1
  active: boolean
  matches: { line: number; start: number; end: number }[]
  currentIndex: number
}

export interface EditorOptions {
  number: boolean
  relativenumber: boolean
  cursorline: boolean
  tabstop: number
  theme: ThemeName
}

export interface LastFindMotion {
  kind: "f" | "F" | "t" | "T"
  char: string
}

export interface ThemePalette {
  name: ThemeName
  label: string
  bg: `#${string}`
  bgAlt: `#${string}`
  bgPanel: `#${string}`
  bgFloat: `#${string}`
  bgHighlight: `#${string}`
  bgVisual: `#${string}`
  bgSearch: `#${string}`
  bgSearchCurrent: `#${string}`
  searchFg: `#${string}`
  fg: `#${string}`
  fgMuted: `#${string}`
  fgDim: `#${string}`
  border: `#${string}`
  borderActive: `#${string}`
  accent: `#${string}`
  modeNormalBg: `#${string}`
  modeInsertBg: `#${string}`
  modeVisualBg: `#${string}`
  modeReplaceBg: `#${string}`
  modeCommandBg: `#${string}`
  modeTextFg: `#${string}`
  statusBg: `#${string}`
  statusSecBg: `#${string}`
  tabActiveBg: `#${string}`
  tabInactiveBg: `#${string}`
  modified: `#${string}`
  error: `#${string}`
  warn: `#${string}`
  info: `#${string}`
  success: `#${string}`
  syntaxKeyword: `#${string}`
  syntaxString: `#${string}`
  syntaxNumber: `#${string}`
  syntaxComment: `#${string}`
  syntaxFunction: `#${string}`
  syntaxType: `#${string}`
  syntaxOperator: `#${string}`
  syntaxProperty: `#${string}`
  syntaxConstant: `#${string}`
  syntaxPunctuation: `#${string}`
}

export interface SyntaxToken {
  start: number
  end: number
  kind:
    | "plain"
    | "keyword"
    | "string"
    | "number"
    | "comment"
    | "function"
    | "type"
    | "operator"
    | "property"
    | "constant"
    | "punctuation"
}

export interface OverlayItem {
  id: string
  label: string
  detail?: string
  path?: string
  line?: number
  bufferId?: number
  themeName?: ThemeName
}

export interface OverlayState {
  kind: OverlayKind
  query: string
  selected: number
  scroll: number
  items: OverlayItem[]
  previewPath: string | null
  previewLines: string[]
  previewFiletype: string
  previewHighlightLine: number
}

export interface StatusMessage {
  text: string
  kind: "info" | "warn" | "error" | "success"
}

export interface EditorState {
  cwd: string
  mode: EditorMode
  focus: FocusTarget
  showDashboard: boolean
  shouldQuit: boolean
  exitCode: number
  nextBufferId: number
  nextPaneId: number
  buffers: BufferState[]
  panes: PaneState[]
  activePaneId: number
  layout: SplitLayout
  options: EditorOptions
  // Key sequence & Vim registers
  countBuf: string
  /** The count typed before an operator, as the 2 in 2d3w. Zero when there was none. */
  opCount: number
  pendingOp: string
  pendingPrefix: string
  leaderActive: boolean
  windowPrefix: boolean
  register: RegisterEntry
  lastFind: LastFindMotion | null
  /** The keys of the last change, which . plays again. */
  lastChange: Key[]
  /** The keys of the command being typed, or null when it isn't one that . repeats. */
  commandKeys: Key[] | null
  /** Whether that command has changed the buffer. */
  changing: boolean
  /** Set by a key that moves up or down, which aims for the same column as the last one. */
  keepColumn: boolean
  // Command & search line
  commandInput: string
  commandCursor: number
  commandHistory: string[]
  commandHistoryIndex: number
  searchInput: string
  searchDirection: 1 | -1
  search: SearchState
  // Explorer
  explorerOpen: boolean
  explorerWidth: number
  explorerSelected: number
  explorerScroll: number
  explorerExpanded: Set<string>
  explorerEntries: ExplorerEntry[]
  explorerCreating: boolean
  explorerCreateInput: string
  explorerSortBy: ExplorerSortBy
  explorerSortDir: ExplorerSortDir
  explorerSortMenu: boolean
  explorerCountBuf: string
  // Overlays (Telescope, Grep, Buffers, Theme, Help)
  overlay: OverlayState
  projectFiles: string[]
  // Status message
  message: StatusMessage | null
  // Last viewport dimensions (updated during render for scroll/mouse math)
  paneRects: Map<number, { x: number; y: number; columns: number; rows: number; gutterWidth: number }>
  tabHitboxes: { bufferId: number; x1: number; x2: number; y: number }[]
  explorerRect: { x: number; y: number; columns: number; rows: number } | null
}

export function style(fg?: `#${string}`, bg?: `#${string}`, extra?: Partial<StyleInput>): StyleInput {
  const out: StyleInput = {}
  if (fg !== undefined) {
    out.fg = fg
  }
  if (bg !== undefined) {
    out.bg = bg
  }
  if (extra) {
    if (extra.bold) out.bold = true
    if (extra.dim) out.dim = true
    if (extra.italic) out.italic = true
    if (extra.underline) out.underline = true
    if (extra.inverse) out.inverse = true
    if (extra.strikethrough) out.strikethrough = true
  }
  return out
}
