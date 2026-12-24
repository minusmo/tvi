import { basename, join, resolve } from "node:path"
import type { Frame, Key } from "tui"
import {
  clamp,
  clampCursor,
  comparePos,
  deleteLines,
  deleteRange,
  extractRangeText,
  findAllMatches,
  findCharInLine,
  findMatchingBracket,
  findTextObjectRange,
  firstNonBlank,
  getWordUnderCursor,
  indentLines,
  leadingWhitespace,
  moveParagraph,
  moveWordBackward,
  moveWordEnd,
  moveWordForward,
  normalizeRange,
  pushUndo,
  putRegister,
  redoBuffer,
  substituteInBuffer,
  undoBuffer,
  yankLines,
} from "./buffer.ts"
import {
  buildExplorerEntries,
  createFile,
  detectFiletype,
  fileStamp,
  formatDisplayPath,
  grepProjectFiles,
  listProjectFiles,
  readFileLines,
  resolveUserPath,
  writeFileLines,
} from "./fs.ts"
import {
  charEnd,
  charStart,
  charWidth,
  columnAtDisplay,
  displayColumn,
  dropLastChar,
  skipChars,
  skipCharsBack,
} from "./text.ts"
import { THEME_LIST, THEMES } from "./themes.ts"
import type {
  BufferState,
  EditorState,
  ExplorerSortBy,
  ExplorerSortDir,
  OverlayItem,
  PaneState,
  Position,
  Range,
  ThemeName,
} from "./types.ts"

const EX_COMMANDS = [
  "w", "write", "q", "quit", "wq", "x", "wa", "wall", "qa", "qall", "wqa", "xa",
  "e", "edit", "enew", "vsp", "vsplit", "sp", "split", "close",
  "bn", "bnext", "bp", "bprev", "bd", "bdelete", "ls", "buffers",
  "set", "noh", "nohlsearch", "colorscheme", "theme",
  "Explorer", "Neotree", "Telescope", "Files", "Grep", "help",
]

export function createEditorState(cwd: string, initialFiles: string[] = []): EditorState {
  const rootDir = resolve(cwd)
  const state: EditorState = {
    cwd: rootDir,
    mode: "normal",
    focus: "editor",
    showDashboard: initialFiles.length === 0,
    shouldQuit: false,
    exitCode: 0,
    nextBufferId: 1,
    nextPaneId: 1,
    buffers: [],
    panes: [],
    activePaneId: 1,
    layout: { kind: "single", paneIds: [], ratio: 0.5 },
    options: {
      number: true,
      relativenumber: true,
      cursorline: true,
      tabstop: 2,
      theme: "monochrome",
    },
    countBuf: "",
    opCount: 0,
    pendingOp: "",
    pendingPrefix: "",
    leaderActive: false,
    windowPrefix: false,
    register: { text: "", linewise: false },
    lastFind: null,
    lastChange: [],
    commandKeys: null,
    changing: false,
    keepColumn: false,
    commandInput: "",
    commandCursor: 0,
    commandHistory: [],
    commandHistoryIndex: -1,
    searchInput: "",
    searchDirection: 1,
    search: {
      pattern: "",
      direction: 1,
      active: false,
      matches: [],
      currentIndex: -1,
    },
    explorerOpen: false,
    explorerWidth: 28,
    explorerSelected: 0,
    explorerScroll: 0,
    explorerExpanded: new Set<string>(),
    explorerEntries: [],
    explorerCreating: false,
    explorerCreateInput: "",
    explorerSortBy: "name",
    explorerSortDir: "asc",
    explorerSortMenu: false,
    explorerCountBuf: "",
    overlay: {
      kind: "none",
      query: "",
      selected: 0,
      scroll: 0,
      items: [],
      previewPath: null,
      previewLines: [],
      previewFiletype: "text",
      previewHighlightLine: -1,
    },
    projectFiles: [],
    message: null,
    paneRects: new Map(),
    tabHitboxes: [],
    explorerRect: null,
  }

  if (initialFiles.length > 0) {
    for (const f of initialFiles) {
      openFileIntoBuffer(state, f, false)
    }
  } else {
    createScratchBuffer(state)
  }

  const firstBuf = state.buffers[0]
  const pane = createPane(state, firstBuf.id)
  state.activePaneId = pane.id
  state.layout = { kind: "single", paneIds: [pane.id], ratio: 0.5 }
  refreshExplorer(state)
  return state
}

function createPane(state: EditorState, bufferId: number): PaneState {
  const buf = getBufferById(state, bufferId)
  const pane: PaneState = {
    id: state.nextPaneId++,
    bufferId,
    cursor: buf ? { line: buf.lastCursor.line, col: buf.lastCursor.col } : { line: 0, col: 0 },
    desiredCol: buf ? buf.lastCursor.col : 0,
    scrollTop: 0,
    scrollLeft: 0,
    visualAnchor: null,
  }
  state.panes.push(pane)
  return pane
}

export function createScratchBuffer(state: EditorState): BufferState {
  const buf: BufferState = {
    id: state.nextBufferId++,
    path: null,
    name: "[No Name]",
    filetype: "text",
    lines: [""],
    modified: false,
    readonly: false,
    eol: "\n",
    stamp: null,
    undoStack: [],
    redoStack: [],
    lastCursor: { line: 0, col: 0 },
  }
  state.buffers.push(buf)
  return buf
}

export function getActivePane(state: EditorState): PaneState {
  for (const p of state.panes) {
    if (p.id === state.activePaneId) return p
  }
  return state.panes[0]
}

export function getBufferById(state: EditorState, id: number): BufferState | null {
  for (const b of state.buffers) {
    if (b.id === id) return b
  }
  return null
}

export function getActiveBuffer(state: EditorState): BufferState {
  const pane = getActivePane(state)
  return getBufferById(state, pane.bufferId) ?? state.buffers[0]
}

export function setMessage(state: EditorState, text: string, kind: "info" | "warn" | "error" | "success" = "info"): void {
  state.message = { text, kind }
}

export function openFileIntoBuffer(state: EditorState, filePath: string, switchActive = true): BufferState {
  const full = resolveUserPath(state.cwd, filePath)
  const existing = state.buffers.find((b) => b.path === full)
  if (existing) {
    if (switchActive) {
      switchPaneBuffer(state, getActivePane(state), existing.id)
      state.showDashboard = false
    }
    return existing
  }

  const res = readFileLines(full)
  const buf: BufferState = {
    id: state.nextBufferId++,
    path: full,
    name: basename(full),
    filetype: detectFiletype(full),
    lines: res.lines,
    modified: false,
    readonly: res.error !== null,
    eol: res.eol,
    stamp: res.stamp,
    undoStack: [],
    redoStack: [],
    lastCursor: { line: 0, col: 0 },
  }

  // Replace untouched initial empty scratch buffer if it's the only one
  if (
    state.buffers.length === 1 &&
    state.buffers[0].path === null &&
    !state.buffers[0].modified &&
    state.buffers[0].lines.length === 1 &&
    state.buffers[0].lines[0] === ""
  ) {
    const oldId = state.buffers[0].id
    state.buffers[0] = buf
    for (const p of state.panes) {
      if (p.bufferId === oldId) {
        p.bufferId = buf.id
        p.cursor = { line: 0, col: 0 }
        p.desiredCol = 0
        p.scrollTop = 0
        p.scrollLeft = 0
      }
    }
  } else {
    state.buffers.push(buf)
    if (switchActive && state.panes.length > 0) {
      switchPaneBuffer(state, getActivePane(state), buf.id)
    }
  }

  if (switchActive) {
    state.showDashboard = false
  }
  if (res.error) {
    setMessage(state, res.error, "error")
  } else if (!res.exists) {
    setMessage(state, `"${formatDisplayPath(state.cwd, full)}" [New]`, "info")
  } else {
    setMessage(state, `"${formatDisplayPath(state.cwd, full)}" ${buf.lines.length}L`, "info")
  }
  return buf
}

export function switchPaneBuffer(state: EditorState, pane: PaneState, bufferId: number): void {
  const oldBuf = getBufferById(state, pane.bufferId)
  if (oldBuf) {
    oldBuf.lastCursor = { line: pane.cursor.line, col: pane.cursor.col }
  }
  pane.bufferId = bufferId
  const nextBuf = getBufferById(state, bufferId)
  if (nextBuf) {
    pane.cursor = clampCursor(nextBuf, nextBuf.lastCursor, false)
    pane.scrollTop = Math.max(0, pane.cursor.line - 5)
    pane.scrollLeft = 0
    pane.visualAnchor = null
    if (state.search.active && state.search.pattern) {
      recomputeSearchMatches(state, nextBuf)
    }
  }
}

export function refreshExplorer(state: EditorState, preserveSelection = false): void {
  const prevPath = preserveSelection ? state.explorerEntries[state.explorerSelected]?.path ?? null : null
  state.explorerEntries = buildExplorerEntries(
    state.cwd,
    state.explorerExpanded,
    state.explorerSortBy,
    state.explorerSortDir,
  )
  if (prevPath) {
    const nextIdx = state.explorerEntries.findIndex((e) => e.path === prevPath)
    if (nextIdx !== -1) {
      state.explorerSelected = nextIdx
      return
    }
  }
  if (state.explorerSelected >= state.explorerEntries.length) {
    state.explorerSelected = Math.max(0, state.explorerEntries.length - 1)
  }
}

export function refreshProjectFiles(state: EditorState): void {
  state.projectFiles = listProjectFiles(state.cwd)
}

export function ensureCursorVisible(state: EditorState, pane: PaneState, viewportRows: number, viewportCols: number): void {
  const rows = Math.max(1, viewportRows)
  const cols = Math.max(1, viewportCols)
  if (pane.cursor.line < pane.scrollTop) {
    pane.scrollTop = pane.cursor.line
  } else if (pane.cursor.line >= pane.scrollTop + rows) {
    pane.scrollTop = pane.cursor.line - rows + 1
  }
  const line = getBufferById(state, pane.bufferId)?.lines[pane.cursor.line] ?? ""
  const tabstop = state.options.tabstop
  const left = displayColumn(line, pane.cursor.col, tabstop)
  const width = pane.cursor.col < line.length ? charWidth(line, pane.cursor.col, tabstop) : 1
  if (left < pane.scrollLeft) {
    pane.scrollLeft = left
  } else if (left + width > pane.scrollLeft + cols) {
    pane.scrollLeft = left + width - cols
  }
}

function getViewportSizeForPane(state: EditorState, paneId: number): { rows: number; cols: number } {
  const rect = state.paneRects.get(paneId)
  if (!rect) return { rows: 20, cols: 70 }
  return {
    rows: Math.max(1, rect.rows),
    cols: Math.max(1, rect.columns - rect.gutterWidth),
  }
}

function clearPending(state: EditorState): void {
  state.countBuf = ""
  state.opCount = 0
  state.pendingOp = ""
  state.pendingPrefix = ""
  state.leaderActive = false
  state.windowPrefix = false
}

function consumeCount(state: EditorState, fallback = 1): number {
  if (!hasCount(state)) return fallback
  const typed = state.countBuf.length > 0 ? Number.parseInt(state.countBuf, 10) : 1
  const n = typed * Math.max(1, state.opCount)
  state.countBuf = ""
  state.opCount = 0
  return Math.min(n, 9999)
}

function hasCount(state: EditorState): boolean {
  return state.countBuf.length > 0 || state.opCount > 0
}

// ---------- Fuzzy Matching & Overlays ----------

function fuzzyScore(text: string, query: string): number {
  if (query.length === 0) return 1
  const hay = text.toLowerCase()
  const needle = query.toLowerCase()
  const exactIdx = hay.indexOf(needle)
  if (exactIdx !== -1) {
    return 1000 - exactIdx * 2 - text.length * 0.1
  }
  let qi = 0
  let score = 0
  let consecutive = 0
  for (let i = 0; i < hay.length && qi < needle.length; i++) {
    if (hay[i] === needle[qi]) {
      qi++
      consecutive++
      score += 10 + consecutive * 5
      if (i === 0 || hay[i - 1] === "/" || hay[i - 1] === "_" || hay[i - 1] === "-") {
        score += 15
      }
    } else {
      consecutive = 0
    }
  }
  if (qi < needle.length) return -1
  return score - text.length * 0.1
}

export function openOverlay(state: EditorState, kind: EditorState["overlay"]["kind"]): void {
  clearPending(state)
  state.overlay.kind = kind
  state.overlay.query = ""
  state.overlay.selected = 0
  state.overlay.scroll = 0
  state.overlay.items = []
  state.overlay.previewPath = null
  state.overlay.previewLines = []
  state.overlay.previewFiletype = "text"
  state.overlay.previewHighlightLine = -1

  if (kind === "files" || kind === "grep") {
    refreshProjectFiles(state)
  }
  updateOverlayItems(state)
}

export function closeOverlay(state: EditorState): void {
  state.overlay.kind = "none"
  state.overlay.query = ""
  state.overlay.items = []
}

function updateOverlayItems(state: EditorState): void {
  const ov = state.overlay
  if (ov.kind === "files") {
    const scored: { file: string; score: number }[] = []
    for (const file of state.projectFiles) {
      const s = fuzzyScore(file, ov.query)
      if (s >= 0) scored.push({ file, score: s })
    }
    scored.sort((a, b) => b.score - a.score)
    const items: OverlayItem[] = []
    const limit = Math.min(150, scored.length)
    for (let i = 0; i < limit; i++) {
      const s = scored[i]
      items.push({
        id: s.file,
        label: s.file,
        path: join(state.cwd, s.file),
      })
    }
    ov.items = items
  } else if (ov.kind === "grep") {
    if (ov.query.trim().length === 0) {
      ov.items = []
    } else {
      const matches = grepProjectFiles(state.cwd, state.projectFiles, ov.query, 120)
      const items: OverlayItem[] = []
      for (let idx = 0; idx < matches.length; idx++) {
        const m = matches[idx]
        items.push({
          id: `${m.relPath}:${m.line}:${idx}`,
          label: `${m.relPath}:${m.line + 1}`,
          detail: m.text,
          path: m.path,
          line: m.line,
        })
      }
      ov.items = items
    }
  } else if (ov.kind === "buffers") {
    const items: OverlayItem[] = []
    for (const b of state.buffers) {
      const label = formatDisplayPath(state.cwd, b.path)
      if (fuzzyScore(label, ov.query) >= 0) {
        items.push({
          id: String(b.id),
          label: `${b.modified ? "● " : "  "}${label}`,
          detail: `${b.filetype} · ${b.lines.length}L`,
          bufferId: b.id,
          path: b.path ?? undefined,
        })
      }
    }
    ov.items = items
  } else if (ov.kind === "theme") {
    const items: OverlayItem[] = []
    for (const t of THEME_LIST) {
      if (fuzzyScore(THEMES[t].label, ov.query) >= 0) {
        items.push({
          id: t,
          label: THEMES[t].label,
          detail: t === state.options.theme ? "active" : t,
          themeName: t,
        })
      }
    }
    ov.items = items
  } else if (ov.kind === "help") {
    ov.items = []
  }

  if (ov.selected >= ov.items.length) {
    ov.selected = Math.max(0, ov.items.length - 1)
  }
  updateOverlayPreview(state)
}

function updateOverlayPreview(state: EditorState): void {
  const ov = state.overlay
  const item = ov.items[ov.selected]
  if (!item) {
    ov.previewPath = null
    ov.previewLines = []
    ov.previewHighlightLine = -1
    return
  }
  if (ov.kind === "theme" && item.themeName) {
    state.options.theme = item.themeName
    return
  }
  if (item.bufferId !== undefined) {
    const buf = getBufferById(state, item.bufferId)
    if (buf) {
      ov.previewPath = buf.path
      ov.previewLines = buf.lines.slice(0, 80)
      ov.previewFiletype = buf.filetype
      ov.previewHighlightLine = buf.lastCursor.line
      return
    }
  }
  if (item.path) {
    if (ov.previewPath !== item.path) {
      const res = readFileLines(item.path)
      ov.previewPath = item.path
      ov.previewLines = res.lines.slice(0, 120)
      ov.previewFiletype = detectFiletype(item.path)
    }
    ov.previewHighlightLine = item.line ?? -1
  }
}

// ---------- Search ----------

export function recomputeSearchMatches(state: EditorState, buf: BufferState): void {
  if (!state.search.pattern) {
    state.search.matches = []
    state.search.currentIndex = -1
    return
  }
  state.search.matches = findAllMatches(buf, state.search.pattern)
  if (state.search.matches.length === 0) {
    state.search.currentIndex = -1
  }
}

function jumpToSearchMatch(state: EditorState, direction: 1 | -1, stayOnCurrent = false): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  recomputeSearchMatches(state, buf)
  const matches = state.search.matches
  if (matches.length === 0) {
    setMessage(state, `Pattern not found: ${state.search.pattern}`, "warn")
    return
  }
  const cur = pane.cursor
  let foundIdx = -1
  if (direction === 1) {
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i]
      if (m.line > cur.line || (m.line === cur.line && (stayOnCurrent ? m.start >= cur.col : m.start > cur.col))) {
        foundIdx = i
        break
      }
    }
    if (foundIdx === -1) {
      foundIdx = 0
      setMessage(state, "Search hit BOTTOM, continuing at TOP", "info")
    }
  } else {
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]
      if (m.line < cur.line || (m.line === cur.line && (stayOnCurrent ? m.start <= cur.col : m.start < cur.col))) {
        foundIdx = i
        break
      }
    }
    if (foundIdx === -1) {
      foundIdx = matches.length - 1
      setMessage(state, "Search hit TOP, continuing at BOTTOM", "info")
    }
  }
  state.search.currentIndex = foundIdx
  const target = matches[foundIdx]
  pane.cursor = { line: target.line, col: target.start }
  const vp = getViewportSizeForPane(state, pane.id)
  ensureCursorVisible(state, pane, vp.rows, vp.cols)
}

// ---------- Splits & Buffers ----------

export function splitPane(state: EditorState, direction: "vertical" | "horizontal", filePath?: string): void {
  const active = getActivePane(state)
  let bufId = active.bufferId
  if (filePath && filePath.trim().length > 0) {
    const buf = openFileIntoBuffer(state, filePath.trim(), false)
    bufId = buf.id
  }
  const newPane = createPane(state, bufId)
  newPane.cursor = { line: active.cursor.line, col: active.cursor.col }
  newPane.desiredCol = active.desiredCol
  newPane.scrollTop = active.scrollTop
  state.showDashboard = false

  if (state.layout.kind === "single") {
    state.layout = { kind: direction, paneIds: [active.id, newPane.id], ratio: 0.5 }
  } else {
    state.layout.kind = direction
    if (state.layout.paneIds.length < 3) {
      state.layout.paneIds.push(newPane.id)
    } else {
      // Replace the last pane to keep layout clean
      const removedId = state.layout.paneIds.pop()!
      state.panes = state.panes.filter((p) => p.id !== removedId)
      state.layout.paneIds.push(newPane.id)
    }
  }
  state.activePaneId = newPane.id
}

export function closeActivePane(state: EditorState, force = false): void {
  if (state.layout.paneIds.length <= 1) {
    if (force) abandonActiveBuffer(state)
    else attemptQuit(state, false)
    return
  }
  const activeId = state.activePaneId
  state.layout.paneIds = state.layout.paneIds.filter((id) => id !== activeId)
  state.panes = state.panes.filter((p) => p.id !== activeId)
  if (state.layout.paneIds.length === 1) {
    state.layout.kind = "single"
  }
  state.activePaneId = state.layout.paneIds[0]
}

export function cycleBuffer(state: EditorState, delta: 1 | -1): void {
  if (state.buffers.length <= 1) return
  const pane = getActivePane(state)
  const idx = state.buffers.findIndex((b) => b.id === pane.bufferId)
  const nextIdx = (idx + delta + state.buffers.length) % state.buffers.length
  switchPaneBuffer(state, pane, state.buffers[nextIdx].id)
  state.showDashboard = false
}

export function deleteCurrentBuffer(state: EditorState, force = false): void {
  const buf = getActiveBuffer(state)
  if (buf.modified && !force) {
    setMessage(state, "No write since last change (add ! to override)", "error")
    return
  }
  if (state.buffers.length === 1) {
    const scratch = createScratchBuffer(state)
    state.buffers = [scratch]
    for (const p of state.panes) {
      p.bufferId = scratch.id
      p.cursor = { line: 0, col: 0 }
      p.desiredCol = 0
      p.scrollTop = 0
    }
    setMessage(state, "Buffer deleted", "info")
    return
  }
  const idx = state.buffers.findIndex((b) => b.id === buf.id)
  state.buffers.splice(idx, 1)
  const fallback = state.buffers[Math.max(0, idx - 1)]
  for (const p of state.panes) {
    if (p.bufferId === buf.id) {
      switchPaneBuffer(state, p, fallback.id)
    }
  }
  setMessage(state, `Closed ${buf.name}`, "info")
}

/** Writes a buffer to its file, or to `pathInput` when there is one. True when it was written. */
function saveBuffer(state: EditorState, buf: BufferState, pathInput: string, force: boolean): boolean {
  const input = pathInput.trim()
  const target = input.length > 0 ? resolveUserPath(state.cwd, input) : buf.path
  if (!target) {
    setMessage(state, "E32: No file name (use :w <filename>)", "error")
    return false
  }
  const shown = formatDisplayPath(state.cwd, target)
  if (buf.readonly) {
    setMessage(state, `Not written: "${buf.name}" is read-only because it couldn't be loaded exactly`, "error")
    return false
  }
  const ownFile = target === buf.path
  if (!ownFile && state.buffers.some((b) => b !== buf && b.path === target)) {
    setMessage(state, `E139: "${shown}" is open in another buffer`, "error")
    return false
  }
  if (!force) {
    const onDisk = fileStamp(target)
    if (!ownFile && onDisk !== null) {
      setMessage(state, `E13: "${shown}" exists (add ! to override)`, "error")
      return false
    }
    if (ownFile && onDisk !== null && onDisk !== buf.stamp) {
      setMessage(state, `"${shown}" changed on disk since it was opened (:w! overwrites it, :e! reloads it)`, "error")
      return false
    }
  }
  const res = writeFileLines(target, buf.lines, buf.eol)
  if (res.error) {
    setMessage(state, `Write failed: ${res.error}`, "error")
    return false
  }
  // Writing to another file makes a copy, and the buffer stays with its own file.
  if (ownFile || buf.path === null) {
    buf.path = target
    buf.name = basename(target)
    buf.filetype = detectFiletype(target)
    buf.stamp = res.stamp
    buf.modified = false
  }
  refreshExplorer(state)
  setMessage(state, `"${shown}" ${buf.lines.length}L, ${res.bytes}B written`, "success")
  return true
}

export function saveActiveBuffer(state: EditorState, pathInput = "", force = false): boolean {
  return saveBuffer(state, getActiveBuffer(state), pathInput, force)
}

/** Writes every changed buffer, and stops at the first one that can't be written. */
function saveAllBuffers(state: EditorState): boolean {
  const changed = state.buffers.filter((b) => b.modified)
  for (const buf of changed) {
    if (!saveBuffer(state, buf, "", false)) return false
  }
  setMessage(state, `${changed.length} buffer${changed.length === 1 ? "" : "s"} written`, "success")
  return true
}

function reloadActiveBuffer(state: EditorState, force: boolean): void {
  const buf = getActiveBuffer(state)
  if (!buf.path) return
  if (buf.modified && !force) {
    setMessage(state, "E37: No write since last change (add ! to override)", "error")
    return
  }
  const res = readFileLines(buf.path)
  if (res.error && !buf.readonly) {
    setMessage(state, res.error, "error")
    return
  }
  pushUndo(buf, getActivePane(state).cursor)
  buf.lines = res.lines
  buf.eol = res.eol
  buf.stamp = res.stamp
  buf.readonly = res.error !== null
  buf.modified = false
  setMessage(state, res.error ?? `Reloaded "${buf.name}"`, res.error ? "error" : "info")
}

/** `:q!` drops the current buffer's changes only. Other unsaved buffers keep the editor open. */
function abandonActiveBuffer(state: EditorState): void {
  const active = getActiveBuffer(state)
  const dirty = state.buffers.find((b) => b !== active && b.modified)
  if (!dirty) {
    state.shouldQuit = true
    return
  }
  deleteCurrentBuffer(state, true)
  switchPaneBuffer(state, getActivePane(state), dirty.id)
  setMessage(state, `E162: No write since last change for "${dirty.name}" (:qa! abandons every buffer)`, "error")
}

function attemptQuit(state: EditorState, force: boolean): void {
  if (!force) {
    const dirty = state.buffers.find((b) => b.modified)
    if (dirty) {
      setMessage(state, `E37: No write since last change for "${dirty.name}" (add ! to override)`, "error")
      return
    }
  }
  state.shouldQuit = true
}

// ---------- Main Key Dispatcher ----------

/** What the terminal reports besides typing. None of it should break into a command being typed. */
const NOT_TYPING = new Set(["shift", "ctrl", "alt", "focus", "blur", "reply"])

export function handleEditorKey(state: EditorState, key: Key, frame?: Frame): boolean {
  if (key.event === "release" || NOT_TYPING.has(key.name)) {
    return false
  }

  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const undoTop = buf.undoStack[buf.undoStack.length - 1]
  if (isIdle(state)) {
    state.commandKeys = []
  }
  if (key.name === "mouse" || state.focus !== "editor" || state.overlay.kind !== "none") {
    state.commandKeys = null
  }
  state.commandKeys?.push(key)

  const handled = playKey(state, key, frame)

  const keys = state.commandKeys
  if (keys && buf.undoStack[buf.undoStack.length - 1] !== undoTop) {
    state.changing = isRepeatable(keys)
  }
  if (isIdle(state)) {
    if (keys && state.changing) state.lastChange = keys
    state.changing = false
    state.commandKeys = null
  }
  return handled
}

function playKey(state: EditorState, key: Key, frame?: Frame): boolean {
  const pane = getActivePane(state)
  const from = { paneId: pane.id, bufferId: pane.bufferId, line: pane.cursor.line, col: pane.cursor.col }
  state.keepColumn = false
  const handled = dispatchKey(state, key, frame)
  settleCursors(state, from)
  if (!state.keepColumn) {
    const active = getActivePane(state)
    const line = getActiveBuffer(state).lines[active.cursor.line]
    active.desiredCol = displayColumn(line, active.cursor.col, state.options.tabstop)
  }
  return handled
}

/** Whether the next key starts a new command. */
function isIdle(state: EditorState): boolean {
  return (
    state.mode === "normal" &&
    !hasCount(state) &&
    state.pendingOp === "" &&
    state.pendingPrefix === "" &&
    !state.leaderActive &&
    !state.windowPrefix
  )
}

function countLength(keys: Key[]): number {
  let length = 0
  while (length < keys.length && /^[0-9]$/.test(keys[length].text)) length++
  return length
}

/** Whether . repeats a command that changed the buffer. It skips undo, redo, Ex commands, and itself. */
function isRepeatable(keys: Key[]): boolean {
  const first = keys[countLength(keys)]
  return first !== undefined && !first.ctrl && !["u", ".", ":", " "].includes(first.text)
}

/** Plays the keys of the last change again. A count given to . takes the place of the original one. */
function repeatLastChange(state: EditorState, count: number | null, frame?: Frame): void {
  const keys = state.lastChange
  const skip = count === null ? 0 : countLength(keys)
  if (count !== null) state.countBuf = String(count)
  for (const key of keys.slice(skip)) {
    playKey(state, key, frame)
  }
}

/**
 * Keeps every pane's cursor on a character that exists: an edit in one split can shorten what
 * another one shows, and a motion can stop inside a character that takes several code units.
 */
function settleCursors(
  state: EditorState,
  from: { paneId: number; bufferId: number; line: number; col: number },
): void {
  for (const pane of state.panes) {
    const buf = getBufferById(state, pane.bufferId)
    if (!buf) continue
    const inserting = pane.id === state.activePaneId && (state.mode === "insert" || state.mode === "replace")
    const { line, col } = clampCursor(buf, pane.cursor, inserting)
    const text = buf.lines[line]
    let settled = charStart(text, col)
    if (settled !== col) {
      const movedRight =
        pane.id === from.paneId && pane.bufferId === from.bufferId && line === from.line && col > from.col
      const next = charEnd(text, settled)
      if (movedRight && (inserting || next < text.length)) settled = next
    }
    if (line !== pane.cursor.line || settled !== pane.cursor.col) {
      pane.cursor = { line, col: settled }
    }
    if (pane.visualAnchor) {
      pane.visualAnchor = clampCursor(buf, pane.visualAnchor, false)
    }
  }
}

function dispatchKey(state: EditorState, key: Key, frame?: Frame): boolean {

  // Handle mouse events first
  if (key.name === "mouse" && key.mouse) {
    return handleMouseEvent(state, key)
  }

  // Global Ctrl-C: cancel mode/overlay or hint quit
  if (key.ctrl && key.base === "c") {
    if (state.overlay.kind !== "none") {
      closeOverlay(state)
      return true
    }
    if (state.mode !== "normal") {
      exitToNormal(state)
      return true
    }
    if (state.leaderActive || state.pendingOp || state.pendingPrefix || state.countBuf || state.windowPrefix) {
      clearPending(state)
      return true
    }
    setMessage(state, "Type :qa! and press <Enter> to abandon all changes and exit", "info")
    return true
  }

  // Global Ctrl-S: save current buffer
  if (key.ctrl && key.base === "s") {
    saveActiveBuffer(state)
    return true
  }

  // Active overlay takes all keyboard input
  if (state.overlay.kind !== "none") {
    return handleOverlayKey(state, key)
  }

  // Command & Search modes take priority
  if (state.mode === "command") {
    return handleCommandKey(state, key)
  }
  if (state.mode === "search") {
    return handleSearchKey(state, key)
  }

  // Explorer focus
  if (state.focus === "explorer" && state.explorerOpen) {
    return handleExplorerKey(state, key)
  }

  // Dashboard mode
  if (state.showDashboard && state.mode === "normal") {
    return handleDashboardKey(state, key)
  }

  // Editor modes
  if (state.mode === "insert") {
    return handleInsertKey(state, key)
  }
  if (state.mode === "replace") {
    return handleReplaceKey(state, key)
  }
  if (state.mode === "visual" || state.mode === "visual-line") {
    return handleVisualKey(state, key, frame)
  }
  return handleNormalKey(state, key, frame)
}

function exitToNormal(state: EditorState): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  if (state.mode === "insert") {
    pane.cursor = clampCursor(buf, { line: pane.cursor.line, col: Math.max(0, pane.cursor.col - 1) }, false)
  }
  pane.visualAnchor = null
  state.mode = "normal"
  clearPending(state)
}

function handleDashboardKey(state: EditorState, key: Key): boolean {
  if (key.name === "char" && !key.ctrl && !key.alt) {
    switch (key.text) {
      case "f":
        openOverlay(state, "files")
        return true
      case "g":
        openOverlay(state, "grep")
        return true
      case "e":
        state.explorerOpen = true
        state.focus = "explorer"
        refreshExplorer(state)
        return true
      case "n":
        state.showDashboard = false
        return true
      case "i":
        state.showDashboard = false
        enterInsertMode(state)
        return true
      case "t":
        openOverlay(state, "theme")
        return true
      case "?":
        openOverlay(state, "help")
        return true
      case ":":
        enterCommandMode(state, "")
        return true
      case "q":
        attemptQuit(state, false)
        return true
      case " ":
        state.leaderActive = true
        return true
    }
  }
  if (key.ctrl && key.base === "p") {
    openOverlay(state, "files")
    return true
  }
  if (key.ctrl && key.base === "n") {
    state.explorerOpen = true
    state.focus = "explorer"
    refreshExplorer(state)
    return true
  }
  if (state.leaderActive) {
    return handleLeaderKey(state, key)
  }
  return true
}

// ---------- Normal Mode ----------

function handleNormalKey(state: EditorState, key: Key, frame?: Frame): boolean {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)

  if (key.name === "escape") {
    clearPending(state)
    state.message = null
    return true
  }

  // Window prefix Ctrl-w
  if (state.windowPrefix) {
    state.windowPrefix = false
    return handleWindowCommand(state, key)
  }

  // Leader <Space> chords
  if (state.leaderActive) {
    return handleLeaderKey(state, key)
  }

  // Single-char pending prefixes: f, F, t, T, r, g, z, i/a text-object
  if (state.pendingPrefix.length > 0) {
    return handlePendingPrefix(state, key, frame)
  }

  // Shortcuts with Ctrl
  if (key.ctrl) {
    const vp = getViewportSizeForPane(state, pane.id)
    switch (key.base) {
      case "w":
        state.windowPrefix = true
        return true
      case "r": {
        const next = redoBuffer(buf, pane.cursor)
        if (next) {
          pane.cursor = next
          ensureCursorVisible(state, pane, vp.rows, vp.cols)
          setMessage(state, "Redo", "info")
        } else {
          setMessage(state, "Already at newest change", "info")
        }
        clearPending(state)
        return true
      }
      case "d": {
        const step = Math.max(1, Math.floor(vp.rows / 2))
        pane.cursor.line = clamp(pane.cursor.line + step, 0, buf.lines.length - 1)
        pane.scrollTop = clamp(pane.scrollTop + step, 0, Math.max(0, buf.lines.length - 1))
        pane.cursor = clampCursor(buf, { line: pane.cursor.line, col: firstNonBlank(buf.lines[pane.cursor.line]) }, false)
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
        return true
      }
      case "u": {
        const step = Math.max(1, Math.floor(vp.rows / 2))
        pane.cursor.line = clamp(pane.cursor.line - step, 0, buf.lines.length - 1)
        pane.scrollTop = Math.max(0, pane.scrollTop - step)
        pane.cursor = clampCursor(buf, { line: pane.cursor.line, col: firstNonBlank(buf.lines[pane.cursor.line]) }, false)
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
        return true
      }
      case "f": {
        const step = Math.max(1, vp.rows - 2)
        pane.cursor.line = clamp(pane.cursor.line + step, 0, buf.lines.length - 1)
        pane.scrollTop = clamp(pane.scrollTop + step, 0, Math.max(0, buf.lines.length - 1))
        pane.cursor = clampCursor(buf, pane.cursor, false)
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
        return true
      }
      case "b": {
        const step = Math.max(1, vp.rows - 2)
        pane.cursor.line = clamp(pane.cursor.line - step, 0, buf.lines.length - 1)
        pane.scrollTop = Math.max(0, pane.scrollTop - step)
        pane.cursor = clampCursor(buf, pane.cursor, false)
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
        return true
      }
      case "p":
        openOverlay(state, "files")
        return true
      case "n":
        toggleExplorer(state)
        return true
      case "h":
        movePaneFocus(state, -1)
        return true
      case "l":
        movePaneFocus(state, 1)
        return true
      case "j":
        movePaneFocus(state, 1)
        return true
      case "k":
        movePaneFocus(state, -1)
        return true
    }
    return false
  }

  // Named navigation keys
  if (key.name === "left" || key.name === "right" || key.name === "up" || key.name === "down" ||
      key.name === "home" || key.name === "end" || key.name === "pageup" || key.name === "pagedown") {
    const motionMap: Record<string, string> = {
      left: "h", right: "l", up: "k", down: "j",
      home: "0", end: "$", pageup: "pageup", pagedown: "pagedown",
    }
    return applyMotionOrOperator(state, motionMap[key.name], frame)
  }

  if (key.name === "tab") {
    cycleBuffer(state, key.shift ? -1 : 1)
    return true
  }

  if (key.name !== "char") {
    return false
  }

  const ch = key.text

  // Digit counts (0 starts motion if no count active)
  if (ch >= "1" && ch <= "9") {
    state.countBuf += ch
    return true
  }
  if (ch === "0" && state.countBuf.length > 0) {
    state.countBuf += "0"
    return true
  }

  // Leader key <Space> when not in operator-pending
  if (ch === " " && state.pendingOp === "") {
    state.leaderActive = true
    return true
  }

  // Operator-pending handling
  if (state.pendingOp.length > 0) {
    const op = state.pendingOp
    if (ch === op) {
      const count = consumeCount(state, 1)
      state.pendingOp = ""
      executeLineOperator(state, op, count, frame)
      return true
    }
    if (ch === "i" || ch === "a") {
      state.pendingPrefix = ch
      return true
    }
    if (ch === "g" || ch === "f" || ch === "F" || ch === "t" || ch === "T") {
      state.pendingPrefix = ch
      return true
    }
    return applyMotionOrOperator(state, ch, frame)
  }

  // Start operator-pending
  if (ch === "d" || ch === "c" || ch === "y" || ch === ">" || ch === "<") {
    state.opCount = hasCount(state) ? consumeCount(state) : 0
    state.pendingOp = ch
    return true
  }

  // Multi-key prefixes
  if (ch === "g" || ch === "z" || ch === "r" || ch === "f" || ch === "F" || ch === "t" || ch === "T" || ch === "[" || ch === "]") {
    state.pendingPrefix = ch
    return true
  }

  // Motions
  if (
    ch === "h" || ch === "j" || ch === "k" || ch === "l" ||
    ch === "w" || ch === "W" || ch === "b" || ch === "B" ||
    ch === "e" || ch === "E" || ch === "0" || ch === "^" ||
    ch === "$" || ch === "G" || ch === "%" || ch === "{" ||
    ch === "}" || ch === "H" || ch === "M" || ch === "L" ||
    ch === ";" || ch === ","
  ) {
    return applyMotionOrOperator(state, ch, frame)
  }

  if (ch === ".") {
    // Never record a repeat as part of a change, or the change would play itself forever.
    state.commandKeys = null
    repeatLastChange(state, hasCount(state) ? consumeCount(state) : null, frame)
    return true
  }

  // Mode transitions & editing commands
  const count = consumeCount(state, 1)
  const vp = getViewportSizeForPane(state, pane.id)

  switch (ch) {
    case "i":
      enterInsertMode(state)
      return true
    case "I":
      pane.cursor.col = firstNonBlank(buf.lines[pane.cursor.line] ?? "")
      enterInsertMode(state)
      return true
    case "a": {
      const line = buf.lines[pane.cursor.line] ?? ""
      pane.cursor.col = charEnd(line, pane.cursor.col)
      enterInsertMode(state)
      return true
    }
    case "A": {
      const line = buf.lines[pane.cursor.line] ?? ""
      pane.cursor.col = line.length
      enterInsertMode(state)
      return true
    }
    case "o": {
      pushUndo(buf, pane.cursor)
      const indent = leadingWhitespace(buf.lines[pane.cursor.line] ?? "")
      buf.lines.splice(pane.cursor.line + 1, 0, indent)
      buf.modified = true
      pane.cursor = { line: pane.cursor.line + 1, col: indent.length }
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
      enterInsertMode(state, false)
      return true
    }
    case "O": {
      pushUndo(buf, pane.cursor)
      const indent = leadingWhitespace(buf.lines[pane.cursor.line] ?? "")
      buf.lines.splice(pane.cursor.line, 0, indent)
      buf.modified = true
      pane.cursor = { line: pane.cursor.line, col: indent.length }
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
      enterInsertMode(state, false)
      return true
    }
    case "R":
      pushUndo(buf, pane.cursor)
      state.mode = "replace"
      return true
    case "v":
      state.mode = "visual"
      pane.visualAnchor = { line: pane.cursor.line, col: pane.cursor.col }
      return true
    case "V":
      state.mode = "visual-line"
      pane.visualAnchor = { line: pane.cursor.line, col: pane.cursor.col }
      return true
    case ":":
      enterCommandMode(state, "")
      return true
    case "/":
      enterSearchMode(state, 1)
      return true
    case "?":
      enterSearchMode(state, -1)
      return true
    case "n":
      if (state.search.pattern) {
        state.search.active = true
        jumpToSearchMatch(state, state.search.direction)
      }
      return true
    case "N":
      if (state.search.pattern) {
        state.search.active = true
        jumpToSearchMatch(state, state.search.direction === 1 ? -1 : 1)
      }
      return true
    case "*":
    case "#": {
      const word = getWordUnderCursor(buf, pane.cursor)
      if (word) {
        state.search.pattern = word
        state.search.direction = ch === "*" ? 1 : -1
        state.search.active = true
        jumpToSearchMatch(state, state.search.direction)
      }
      return true
    }
    case "x": {
      deleteChars(state, count)
      return true
    }
    case "X": {
      deleteCharsBack(state, count)
      return true
    }
    case "s": {
      const line = buf.lines[pane.cursor.line] ?? ""
      pushUndo(buf, pane.cursor)
      if (line.length > 0) {
        const end = { line: pane.cursor.line, col: skipChars(line, pane.cursor.col, count) }
        const res = deleteRange(buf, { start: pane.cursor, end }, false)
        state.register = { text: res.deleted, linewise: false }
      }
      enterInsertMode(state, false)
      return true
    }
    case "S": {
      pushUndo(buf, pane.cursor)
      const indent = leadingWhitespace(buf.lines[pane.cursor.line] ?? "")
      state.register = { text: yankLines(buf, pane.cursor.line, count), linewise: true }
      buf.lines.splice(pane.cursor.line, count, indent)
      buf.modified = true
      pane.cursor = { line: pane.cursor.line, col: indent.length }
      enterInsertMode(state, false)
      return true
    }
    case "D": {
      const line = buf.lines[pane.cursor.line] ?? ""
      if (line.length === 0) return true
      pushUndo(buf, pane.cursor)
      const res = deleteRange(buf, {
        start: pane.cursor,
        end: { line: pane.cursor.line, col: line.length - 1 },
      }, true)
      state.register = { text: res.deleted, linewise: false }
      pane.cursor = res.cursor
      return true
    }
    case "C": {
      const line = buf.lines[pane.cursor.line] ?? ""
      pushUndo(buf, pane.cursor)
      if (pane.cursor.col < line.length) {
        const deleted = line.slice(pane.cursor.col)
        buf.lines[pane.cursor.line] = line.slice(0, pane.cursor.col)
        buf.modified = true
        state.register = { text: deleted, linewise: false }
      }
      enterInsertMode(state, false)
      return true
    }
    case "Y": {
      const yanked = yankLines(buf, pane.cursor.line, count)
      state.register = { text: yanked, linewise: true }
      frame?.copy(yanked)
      setMessage(state, `${count} line${count > 1 ? "s" : ""} yanked`, "info")
      return true
    }
    case "p":
    case "P": {
      pushUndo(buf, pane.cursor)
      pane.cursor = putRegister(buf, pane.cursor, state.register, ch === "P", count)
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
      return true
    }
    case "J": {
      if (pane.cursor.line + 1 >= buf.lines.length) return true
      pushUndo(buf, pane.cursor)
      // A count is how many lines end up as one, so 3J joins twice.
      const joins = Math.max(1, count - 1)
      for (let i = 0; i < joins && pane.cursor.line + 1 < buf.lines.length; i++) {
        const cur = buf.lines[pane.cursor.line]
        const next = buf.lines[pane.cursor.line + 1].trimStart()
        const joinCol = cur.length
        buf.lines[pane.cursor.line] = cur.length > 0 && next.length > 0 ? `${cur} ${next}` : cur + next
        buf.lines.splice(pane.cursor.line + 1, 1)
        pane.cursor.col = joinCol
      }
      buf.modified = true
      return true
    }
    case "~": {
      const line = buf.lines[pane.cursor.line] ?? ""
      if (line.length === 0) return true
      pushUndo(buf, pane.cursor)
      let out = line.slice(0, pane.cursor.col)
      let col = pane.cursor.col
      for (let i = 0; i < count && col < line.length; i++) {
        const c = line.slice(col, charEnd(line, col))
        col += c.length
        out += c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()
      }
      out += line.slice(col)
      buf.lines[pane.cursor.line] = out
      buf.modified = true
      pane.cursor = clampCursor(buf, { line: pane.cursor.line, col }, false)
      return true
    }
    case "u": {
      let moved = false
      for (let i = 0; i < count; i++) {
        const prev = undoBuffer(buf, pane.cursor)
        if (!prev) break
        pane.cursor = prev
        moved = true
      }
      if (moved) {
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
        setMessage(state, "Undo", "info")
      } else {
        setMessage(state, "Already at oldest change", "info")
      }
      return true
    }
  }

  return false
}

function handlePendingPrefix(state: EditorState, key: Key, frame?: Frame): boolean {
  const prefix = state.pendingPrefix
  state.pendingPrefix = ""

  if (key.name !== "char") {
    clearPending(state)
    return true
  }
  const ch = key.text
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)

  // Text objects: diw, ci", yi(, etc.
  if (prefix === "i" || prefix === "a") {
    const op = state.pendingOp
    state.pendingOp = ""
    const range = findTextObjectRange(buf, pane.cursor, prefix, ch)
    if (!range) {
      clearPending(state)
      if (op === "c" && (ch === "w" || ch === "W") && buf.lines[pane.cursor.line] === "") enterInsertMode(state)
      return true
    }
    executeRangeOperator(state, op, range, true, frame)
    return true
  }

  // r<char> single-char replace
  if (prefix === "r") {
    const count = consumeCount(state, 1)
    replaceChars(state, count, ch)
    return true
  }

  // f / F / t / T
  if (prefix === "f" || prefix === "F" || prefix === "t" || prefix === "T") {
    const count = consumeCount(state, 1)
    state.lastFind = { kind: prefix, char: ch }
    const line = buf.lines[pane.cursor.line] ?? ""
    const targetCol = findCharInLine(line, pane.cursor.col, ch, prefix, count)
    if (targetCol === null) {
      clearPending(state)
      return true
    }
    const targetPos: Position = { line: pane.cursor.line, col: targetCol }
    if (state.pendingOp) {
      const op = state.pendingOp
      state.pendingOp = ""
      const range = normalizeRange(pane.cursor, targetPos)
      executeRangeOperator(state, op, range, prefix === "f" || prefix === "t", frame)
    } else {
      pane.cursor = targetPos
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
    }
    return true
  }

  // g prefix
  if (prefix === "g") {
    if (ch === "g") {
      const targetLine = hasCount(state) ? clamp(consumeCount(state, 1) - 1, 0, buf.lines.length - 1) : 0
      const targetPos: Position = { line: targetLine, col: firstNonBlank(buf.lines[targetLine] ?? "") }
      if (state.pendingOp) {
        const op = state.pendingOp
        state.pendingOp = ""
        const startL = Math.min(pane.cursor.line, targetLine)
        const endL = Math.max(pane.cursor.line, targetLine)
        executeLineRangeOperator(state, op, startL, endL, frame)
      } else {
        pane.cursor = targetPos
        ensureCursorVisible(state, pane, vp.rows, vp.cols)
      }
      return true
    }
    if (ch === "t") {
      cycleBuffer(state, 1)
      return true
    }
    if (ch === "T") {
      cycleBuffer(state, -1)
      return true
    }
    clearPending(state)
    return true
  }

  // z prefix: zz, zt, zb
  if (prefix === "z") {
    if (ch === "z") {
      pane.scrollTop = Math.max(0, pane.cursor.line - Math.floor(vp.rows / 2))
    } else if (ch === "t") {
      pane.scrollTop = pane.cursor.line
    } else if (ch === "b") {
      pane.scrollTop = Math.max(0, pane.cursor.line - vp.rows + 1)
    }
    clearPending(state)
    return true
  }

  // [b / ]b buffer switching
  if (prefix === "[" && ch === "b") {
    cycleBuffer(state, -1)
    return true
  }
  if (prefix === "]" && ch === "b") {
    cycleBuffer(state, 1)
    return true
  }

  clearPending(state)
  return false
}

function handleLeaderKey(state: EditorState, key: Key): boolean {
  if (key.name === "escape") {
    clearPending(state)
    return true
  }
  if (key.name !== "char") {
    clearPending(state)
    return true
  }
  const ch = key.text

  // Second key of 2-key leader chords (<Space>f*, <Space>b*, <Space>t*)
  if (state.pendingPrefix === "leader:f") {
    clearPending(state)
    if (ch === "f") openOverlay(state, "files")
    else if (ch === "g") openOverlay(state, "grep")
    else if (ch === "b") openOverlay(state, "buffers")
    return true
  }
  if (state.pendingPrefix === "leader:b") {
    clearPending(state)
    if (ch === "d") deleteCurrentBuffer(state, false)
    else if (ch === "n") cycleBuffer(state, 1)
    else if (ch === "p") cycleBuffer(state, -1)
    return true
  }
  if (state.pendingPrefix === "leader:t") {
    clearPending(state)
    if (ch === "h") openOverlay(state, "theme")
    else if (ch === "n") {
      state.options.relativenumber = !state.options.relativenumber
      setMessage(state, `relativenumber=${state.options.relativenumber}`, "info")
    }
    return true
  }

  // First key after <Space>
  switch (ch) {
    case " ":
      clearPending(state)
      openOverlay(state, "files")
      return true
    case "/":
      clearPending(state)
      openOverlay(state, "grep")
      return true
    case ",":
      clearPending(state)
      openOverlay(state, "buffers")
      return true
    case "f":
      state.pendingPrefix = "leader:f"
      return true
    case "b":
      state.pendingPrefix = "leader:b"
      return true
    case "t":
      state.pendingPrefix = "leader:t"
      return true
    case "e":
      clearPending(state)
      toggleExplorer(state)
      return true
    case "w":
      clearPending(state)
      saveActiveBuffer(state)
      return true
    case "q":
      clearPending(state)
      closeActivePane(state, false)
      return true
    case "v":
      clearPending(state)
      splitPane(state, "vertical")
      return true
    case "s":
      clearPending(state)
      splitPane(state, "horizontal")
      return true
    case "h":
    case "?":
      clearPending(state)
      openOverlay(state, "help")
      return true
    default:
      clearPending(state)
      return true
  }
}

function handleWindowCommand(state: EditorState, key: Key): boolean {
  if (key.name !== "char") return true
  switch (key.text) {
    case "v":
      splitPane(state, "vertical")
      return true
    case "s":
      splitPane(state, "horizontal")
      return true
    case "c":
    case "q":
      closeActivePane(state, false)
      return true
    case "h":
    case "k":
      movePaneFocus(state, -1)
      return true
    case "l":
    case "j":
    case "w":
      movePaneFocus(state, 1)
      return true
    case "=":
      state.layout.ratio = 0.5
      return true
  }
  return true
}

function movePaneFocus(state: EditorState, delta: 1 | -1): void {
  if (state.focus === "explorer" && delta === 1) {
    state.focus = "editor"
    return
  }
  const ids = state.layout.paneIds
  if (ids.length <= 1) {
    if (delta === -1 && state.explorerOpen) {
      state.focus = "explorer"
    }
    return
  }
  const idx = ids.indexOf(state.activePaneId)
  if (delta === -1 && idx === 0 && state.explorerOpen) {
    state.focus = "explorer"
    return
  }
  const next = (idx + delta + ids.length) % ids.length
  state.activePaneId = ids[next]
  state.focus = "editor"
}

function computeMotionTarget(state: EditorState, motion: string, count: number): {
  pos: Position
  linewise: boolean
  inclusive: boolean
} | null {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)
  let pos: Position = { line: pane.cursor.line, col: pane.cursor.col }
  let linewise = false
  let inclusive = false

  switch (motion) {
    case "h":
      pos.col = skipCharsBack(buf.lines[pos.line] ?? "", pos.col, count)
      break
    case "l": {
      // An operator reaches past the last character, where the cursor itself can't go.
      const line = buf.lines[pos.line] ?? ""
      const last = state.pendingOp ? line.length : charStart(line, line.length - 1)
      pos.col = Math.min(Math.max(0, last), skipChars(line, pos.col, count))
      break
    }
    case "j":
      if (pos.line === buf.lines.length - 1) return null
      pos.line = clamp(pos.line + count, 0, buf.lines.length - 1)
      pos.col = columnAtDisplay(buf.lines[pos.line], pane.desiredCol, state.options.tabstop)
      linewise = true
      break
    case "k":
      if (pos.line === 0) return null
      pos.line = clamp(pos.line - count, 0, buf.lines.length - 1)
      pos.col = columnAtDisplay(buf.lines[pos.line], pane.desiredCol, state.options.tabstop)
      linewise = true
      break
    case "w":
    case "W": {
      const big = motion === "W"
      const under = (buf.lines[pos.line] ?? "")[pos.col] ?? ""
      if (state.pendingOp === "c" && under.trim() !== "") {
        // cw changes to the end of the word and leaves the blanks after it.
        pos.col--
        for (let i = 0; i < count; i++) pos = moveWordEnd(buf, pos, big)
        inclusive = true
        break
      }
      for (let i = 0; i < count; i++) pos = moveWordForward(buf, pos, big, state.pendingOp !== "")
      const start = pane.cursor.line
      if (state.pendingOp && pos.line > start && pos.col <= firstNonBlank(buf.lines[pos.line])) {
        // An operator stops at the end of the last word, not at the first one on the next line.
        if (pos.line - 1 > start || buf.lines[start] !== "") {
          pos = { line: pos.line - 1, col: buf.lines[pos.line - 1].length }
        } else {
          pos.col = 0
        }
      }
      break
    }
    case "b":
    case "B":
      if (pos.line === 0 && pos.col === 0) return null
      for (let i = 0; i < count; i++) pos = moveWordBackward(buf, pos, motion === "B")
      break
    case "e":
    case "E":
      for (let i = 0; i < count; i++) pos = moveWordEnd(buf, pos, motion === "E")
      inclusive = true
      break
    case "0":
      pos.col = 0
      break
    case "^":
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      break
    case "$":
      pos.col = Math.max(0, (buf.lines[pos.line]?.length ?? 1) - 1)
      inclusive = true
      break
    case "G": {
      const targetLine = hasCount(state) || count > 1
        ? clamp(count - 1, 0, buf.lines.length - 1)
        : buf.lines.length - 1
      pos = { line: targetLine, col: firstNonBlank(buf.lines[targetLine] ?? "") }
      linewise = true
      break
    }
    case "H":
      pos.line = clamp(pane.scrollTop, 0, buf.lines.length - 1)
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      linewise = true
      break
    case "M":
      pos.line = clamp(pane.scrollTop + Math.floor(vp.rows / 2), 0, buf.lines.length - 1)
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      linewise = true
      break
    case "L":
      pos.line = clamp(pane.scrollTop + vp.rows - 1, 0, buf.lines.length - 1)
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      linewise = true
      break
    case "%": {
      const matched = findMatchingBracket(buf, pos)
      if (!matched) return null
      pos = matched
      inclusive = true
      break
    }
    case "{":
      for (let i = 0; i < count; i++) pos = moveParagraph(buf, pos, -1)
      break
    case "}":
      for (let i = 0; i < count; i++) pos = moveParagraph(buf, pos, 1)
      break
    case ";":
    case ",": {
      if (!state.lastFind) return null
      let kind = state.lastFind.kind
      if (motion === ",") {
        kind = kind === "f" ? "F" : kind === "F" ? "f" : kind === "t" ? "T" : "t"
      }
      const nextCol = findCharInLine(buf.lines[pos.line] ?? "", pos.col, state.lastFind.char, kind, count, true)
      if (nextCol === null) return null
      pos.col = nextCol
      inclusive = kind === "f" || kind === "t"
      break
    }
    case "pageup":
      pos.line = clamp(pos.line - vp.rows, 0, buf.lines.length - 1)
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      break
    case "pagedown":
      pos.line = clamp(pos.line + vp.rows, 0, buf.lines.length - 1)
      pos.col = firstNonBlank(buf.lines[pos.line] ?? "")
      break
    default:
      return null
  }

  return { pos, linewise, inclusive }
}

/**
 * Whether an operator over several lines takes them whole, by Vim's rules (`:help
 * exclusive-linewise` and `:help d-special`). Also ends a range that stops before the first
 * column of a line at the end of the line above, so that line isn't joined.
 */
function coversWholeLines(buf: BufferState, range: Range, inclusive: boolean, op: string): boolean {
  const { start, end } = range
  if (start.line === end.line) return false
  const blankBefore = buf.lines[start.line].slice(0, start.col).trim() === ""
  if (!inclusive && end.col === 0) {
    end.line--
    end.col = buf.lines[end.line].length
    return blankBefore
  }
  const endLine = buf.lines[end.line]
  const after = endLine.slice(inclusive ? charEnd(endLine, end.col) : end.col)
  return op === "d" && blankBefore && after.trim() === ""
}

function applyMotionOrOperator(state: EditorState, motion: string, frame?: Frame): boolean {
  const hadCount = hasCount(state)
  const count = consumeCount(state, 1)
  const effectiveCount = motion === "G" && !hadCount ? 0 : count
  const target = computeMotionTarget(state, motion, effectiveCount === 0 ? 1 : effectiveCount)
  if (!target) {
    clearPending(state)
    return false
  }
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  if (motion === "G" && !hadCount) {
    target.pos = { line: buf.lines.length - 1, col: firstNonBlank(buf.lines[buf.lines.length - 1] ?? "") }
  }

  if (state.pendingOp) {
    const op = state.pendingOp
    state.pendingOp = ""
    if (target.linewise) {
      const s = Math.min(pane.cursor.line, target.pos.line)
      const e = Math.max(pane.cursor.line, target.pos.line)
      executeLineRangeOperator(state, op, s, e, frame)
    } else {
      const range = normalizeRange(pane.cursor, target.pos)
      if (coversWholeLines(buf, range, target.inclusive, op)) {
        executeLineRangeOperator(state, op, range.start.line, range.end.line, frame)
      } else {
        executeRangeOperator(state, op, range, target.inclusive, frame)
      }
    }
    return true
  }

  pane.cursor = clampCursor(buf, target.pos, false)
  state.keepColumn = motion === "j" || motion === "k"
  const vp = getViewportSizeForPane(state, pane.id)
  ensureCursorVisible(state, pane, vp.rows, vp.cols)
  return true
}

function executeLineOperator(state: EditorState, op: string, count: number, frame?: Frame): void {
  const startLine = getActivePane(state).cursor.line
  const lastLine = getActiveBuffer(state).lines.length - 1
  // As in Neovim, 2dd on the last line does nothing rather than delete one line.
  if (count > 1 && startLine === lastLine) return
  const endLine = Math.min(lastLine, startLine + count - 1)
  executeLineRangeOperator(state, op, startLine, endLine, frame)
}

function executeLineRangeOperator(
  state: EditorState,
  op: string,
  startLine: number,
  endLine: number,
  frame?: Frame,
): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const count = endLine - startLine + 1
  const vp = getViewportSizeForPane(state, pane.id)

  if (op === "y") {
    const yanked = yankLines(buf, startLine, count)
    state.register = { text: yanked, linewise: true }
    frame?.copy(yanked)
    setMessage(state, `${count} line${count > 1 ? "s" : ""} yanked`, "info")
    pane.cursor = { line: startLine, col: pane.cursor.col }
    return
  }
  if (op === "d") {
    pushUndo(buf, pane.cursor)
    const res = deleteLines(buf, startLine, count)
    state.register = { text: res.deleted, linewise: true }
    pane.cursor = res.cursor
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return
  }
  if (op === "c") {
    pushUndo(buf, pane.cursor)
    const indent = leadingWhitespace(buf.lines[startLine] ?? "")
    state.register = { text: yankLines(buf, startLine, count), linewise: true }
    buf.lines.splice(startLine, count, indent)
    buf.modified = true
    pane.cursor = { line: startLine, col: indent.length }
    enterInsertMode(state, false)
    return
  }
  if (op === ">" || op === "<") {
    pushUndo(buf, pane.cursor)
    indentLines(buf, startLine, endLine, state.options.tabstop, op === "<")
    pane.cursor = { line: startLine, col: firstNonBlank(buf.lines[startLine] ?? "") }
  }
}

function executeRangeOperator(
  state: EditorState,
  op: string,
  range: Range,
  inclusiveEnd: boolean,
  frame?: Frame,
): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)

  if (op === "y") {
    const yanked = extractRangeText(buf, range, inclusiveEnd)
    state.register = { text: yanked, linewise: false }
    frame?.copy(yanked)
    setMessage(state, `Yanked ${yanked.length} chars`, "info")
    pane.cursor = range.start
    return
  }
  if (op === "d" || op === "c") {
    pushUndo(buf, pane.cursor)
    const res = deleteRange(buf, range, inclusiveEnd)
    state.register = { text: res.deleted, linewise: false }
    if (op === "c") {
      pane.cursor = clampCursor(buf, range.start, true)
      enterInsertMode(state, false)
    } else {
      pane.cursor = res.cursor
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
    }
    return
  }
  if (op === ">" || op === "<") {
    pushUndo(buf, pane.cursor)
    indentLines(buf, range.start.line, range.end.line, state.options.tabstop, op === "<")
  }
}

/** Deletes `count` characters from the cursor on. */
function deleteChars(state: EditorState, count: number): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const line = buf.lines[pane.cursor.line] ?? ""
  if (line.length === 0) return
  pushUndo(buf, pane.cursor)
  const end = { line: pane.cursor.line, col: skipChars(line, pane.cursor.col, count) }
  const res = deleteRange(buf, { start: pane.cursor, end }, false)
  state.register = { text: res.deleted, linewise: false }
  pane.cursor = res.cursor
}

/** Deletes `count` characters before the cursor. */
function deleteCharsBack(state: EditorState, count: number): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  if (pane.cursor.col === 0) return
  pushUndo(buf, pane.cursor)
  const line = buf.lines[pane.cursor.line] ?? ""
  const start = { line: pane.cursor.line, col: skipCharsBack(line, pane.cursor.col, count) }
  const res = deleteRange(buf, { start, end: pane.cursor }, false)
  state.register = { text: res.deleted, linewise: false }
  pane.cursor = res.cursor
}

/** Replaces `count` characters with `ch`, unless the line has fewer than that left. */
function replaceChars(state: EditorState, count: number, ch: string): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const line = buf.lines[pane.cursor.line] ?? ""
  const { line: row, col } = pane.cursor
  if (col >= line.length || (count > 1 && skipChars(line, col, count - 1) >= line.length)) return
  pushUndo(buf, pane.cursor)
  buf.lines[row] = line.slice(0, col) + ch.repeat(count) + line.slice(skipChars(line, col, count))
  buf.modified = true
  pane.cursor = { line: row, col: col + ch.length * (count - 1) }
}

// ---------- Insert & Replace Modes ----------

function enterInsertMode(state: EditorState, saveUndo = true): void {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  if (saveUndo) {
    pushUndo(buf, pane.cursor)
  }
  state.mode = "insert"
  clearPending(state)
}

function insertRawText(buf: BufferState, pane: PaneState, text: string): void {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const parts = normalized.split("\n")
  const line = buf.lines[pane.cursor.line] ?? ""
  const before = line.slice(0, pane.cursor.col)
  const after = line.slice(pane.cursor.col)

  if (parts.length === 1) {
    buf.lines[pane.cursor.line] = before + parts[0] + after
    pane.cursor.col += parts[0].length
  } else {
    const inserted = [
      before + parts[0],
      ...parts.slice(1, -1),
      parts[parts.length - 1] + after,
    ]
    buf.lines.splice(pane.cursor.line, 1, ...inserted)
    pane.cursor.line += parts.length - 1
    pane.cursor.col = parts[parts.length - 1].length
  }
  buf.modified = true
}

function handleInsertKey(state: EditorState, key: Key): boolean {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)

  if (key.name === "escape" || (key.ctrl && key.base === "[")) {
    exitToNormal(state)
    return true
  }

  if (key.name === "paste") {
    insertRawText(buf, pane, key.text)
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }

  if (key.name === "enter" || key.name === "newline") {
    const line = buf.lines[pane.cursor.line] ?? ""
    const before = line.slice(0, pane.cursor.col)
    const after = line.slice(pane.cursor.col)
    const baseIndent = leadingWhitespace(before)
    const trimmed = before.trimEnd()
    const extraIndent =
      trimmed.endsWith("{") || trimmed.endsWith("[") || trimmed.endsWith("(") || trimmed.endsWith(":")
        ? " ".repeat(state.options.tabstop)
        : ""
    const nextIndent = baseIndent + extraIndent
    buf.lines[pane.cursor.line] = before
    buf.lines.splice(pane.cursor.line + 1, 0, nextIndent + after.trimStart())
    pane.cursor.line++
    pane.cursor.col = nextIndent.length
    buf.modified = true
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }

  if (key.name === "tab") {
    const spaces = " ".repeat(state.options.tabstop)
    insertRawText(buf, pane, spaces)
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }

  if (key.name === "backspace") {
    const line = buf.lines[pane.cursor.line] ?? ""
    if (pane.cursor.col > 0) {
      const start = charStart(line, pane.cursor.col - 1)
      buf.lines[pane.cursor.line] = line.slice(0, start) + line.slice(pane.cursor.col)
      pane.cursor.col = start
      buf.modified = true
    } else if (pane.cursor.line > 0) {
      const prevLine = buf.lines[pane.cursor.line - 1]
      const joinCol = prevLine.length
      buf.lines[pane.cursor.line - 1] = prevLine + line
      buf.lines.splice(pane.cursor.line, 1)
      pane.cursor.line--
      pane.cursor.col = joinCol
      buf.modified = true
    }
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }

  if (key.name === "delete") {
    const line = buf.lines[pane.cursor.line] ?? ""
    if (pane.cursor.col < line.length) {
      buf.lines[pane.cursor.line] = line.slice(0, pane.cursor.col) + line.slice(charEnd(line, pane.cursor.col))
      buf.modified = true
    } else if (pane.cursor.line + 1 < buf.lines.length) {
      buf.lines[pane.cursor.line] = line + buf.lines[pane.cursor.line + 1]
      buf.lines.splice(pane.cursor.line + 1, 1)
      buf.modified = true
    }
    return true
  }

  if (key.ctrl && key.base === "w") {
    const line = buf.lines[pane.cursor.line] ?? ""
    let col = pane.cursor.col
    while (col > 0 && line[col - 1] === " ") col--
    while (col > 0 && line[col - 1] !== " ") col--
    buf.lines[pane.cursor.line] = line.slice(0, col) + line.slice(pane.cursor.col)
    pane.cursor.col = col
    buf.modified = true
    return true
  }

  if (key.ctrl && key.base === "u") {
    const line = buf.lines[pane.cursor.line] ?? ""
    buf.lines[pane.cursor.line] = line.slice(pane.cursor.col)
    pane.cursor.col = 0
    buf.modified = true
    return true
  }

  // Arrow keys in insert mode
  if (key.name === "left") {
    if (pane.cursor.col > 0) pane.cursor.col--
    return true
  }
  if (key.name === "right") {
    const line = buf.lines[pane.cursor.line] ?? ""
    if (pane.cursor.col < line.length) pane.cursor.col++
    return true
  }
  if (key.name === "up") {
    if (pane.cursor.line > 0) pane.cursor.line--
    pane.cursor.col = columnAtDisplay(buf.lines[pane.cursor.line], pane.desiredCol, state.options.tabstop)
    state.keepColumn = true
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }
  if (key.name === "down") {
    if (pane.cursor.line + 1 < buf.lines.length) pane.cursor.line++
    pane.cursor.col = columnAtDisplay(buf.lines[pane.cursor.line], pane.desiredCol, state.options.tabstop)
    state.keepColumn = true
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }
  if (key.name === "home") {
    pane.cursor.col = 0
    return true
  }
  if (key.name === "end") {
    pane.cursor.col = (buf.lines[pane.cursor.line] ?? "").length
    return true
  }

  if (key.name === "char" && !key.ctrl && !key.alt && key.text.length > 0) {
    insertRawText(buf, pane, key.text)
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    return true
  }

  return false
}

function handleReplaceKey(state: EditorState, key: Key): boolean {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  if (key.name === "escape") {
    state.mode = "normal"
    pane.cursor = { line: pane.cursor.line, col: Math.max(0, pane.cursor.col - 1) }
    return true
  }
  if (key.name === "backspace") {
    if (pane.cursor.col > 0) pane.cursor.col--
    return true
  }
  if (key.name === "char" && !key.ctrl && !key.alt && key.text.length > 0) {
    const line = buf.lines[pane.cursor.line] ?? ""
    const before = line.slice(0, pane.cursor.col)
    const after = line.slice(charEnd(line, pane.cursor.col))
    buf.lines[pane.cursor.line] = before + key.text + after
    pane.cursor.col += key.text.length
    buf.modified = true
    return true
  }
  return false
}

// ---------- Visual Mode ----------

export function getVisualRange(pane: PaneState, mode: EditorState["mode"], buf: BufferState): Range | null {
  if ((mode !== "visual" && mode !== "visual-line") || !pane.visualAnchor) {
    return null
  }
  const norm = normalizeRange(pane.visualAnchor, pane.cursor)
  if (mode === "visual-line") {
    const endLineText = buf.lines[norm.end.line] ?? ""
    return {
      start: { line: norm.start.line, col: 0 },
      end: { line: norm.end.line, col: Math.max(0, endLineText.length - 1) },
    }
  }
  return norm
}

function handleVisualKey(state: EditorState, key: Key, frame?: Frame): boolean {
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)

  if (key.name === "escape") {
    exitToNormal(state)
    return true
  }

  // Handle pending text-object in visual mode (viw, vi", etc.)
  if (state.pendingPrefix === "i" || state.pendingPrefix === "a") {
    const mod = state.pendingPrefix
    state.pendingPrefix = ""
    if (key.name === "char") {
      const range = findTextObjectRange(buf, pane.cursor, mod, key.text)
      if (range) {
        pane.visualAnchor = range.start
        pane.cursor = range.end
      }
    }
    return true
  }

  if (state.pendingPrefix === "g") {
    state.pendingPrefix = ""
    if (key.name === "char" && key.text === "g") {
      pane.cursor = { line: 0, col: 0 }
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
    }
    return true
  }

  if (key.name === "left" || key.name === "right" || key.name === "up" || key.name === "down") {
    const map: Record<string, string> = { left: "h", right: "l", up: "k", down: "j" }
    const target = computeMotionTarget(state, map[key.name], 1)
    if (target) {
      state.keepColumn = key.name === "up" || key.name === "down"
      pane.cursor = clampCursor(buf, target.pos, false)
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
    }
    return true
  }

  if (key.name !== "char") return false
  const ch = key.text

  // Digit counts in Visual mode (e.g. 4l, 3j, 2w)
  if (ch >= "1" && ch <= "9") {
    state.countBuf += ch
    return true
  }
  if (ch === "0" && state.countBuf.length > 0) {
    state.countBuf += "0"
    return true
  }

  if (ch === "v" && state.mode === "visual") {
    exitToNormal(state)
    return true
  }
  if (ch === "V" && state.mode === "visual-line") {
    exitToNormal(state)
    return true
  }
  if (ch === "v") {
    state.mode = "visual"
    return true
  }
  if (ch === "V") {
    state.mode = "visual-line"
    return true
  }
  if (ch === "i" || ch === "a" || ch === "g") {
    state.pendingPrefix = ch
    return true
  }
  if (ch === "o" && pane.visualAnchor) {
    const tmp = pane.visualAnchor
    pane.visualAnchor = { line: pane.cursor.line, col: pane.cursor.col }
    pane.cursor = tmp
    return true
  }
  if (ch === ":") {
    enterCommandMode(state, "'<,'>")
    return true
  }

  // Visual motions
  if ("hjklwWbBeE0^$G%{}HML".includes(ch)) {
    const hadCount = hasCount(state)
    const count = consumeCount(state, 1)
    const target = computeMotionTarget(state, ch, count)
    if (target) {
      if (ch === "G" && !hadCount) {
        target.pos = { line: buf.lines.length - 1, col: Math.max(0, (buf.lines[buf.lines.length - 1]?.length ?? 1) - 1) }
      }
      pane.cursor = clampCursor(buf, target.pos, false)
      state.keepColumn = ch === "j" || ch === "k"
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
    }
    return true
  }

  const range = getVisualRange(pane, state.mode, buf)
  if (!range) return false

  if (ch === "y") {
    if (state.mode === "visual-line") {
      const count = range.end.line - range.start.line + 1
      const yanked = yankLines(buf, range.start.line, count)
      state.register = { text: yanked, linewise: true }
      frame?.copy(yanked)
      setMessage(state, `${count} line${count > 1 ? "s" : ""} yanked`, "info")
    } else {
      const yanked = extractRangeText(buf, range, true)
      state.register = { text: yanked, linewise: false }
      frame?.copy(yanked)
      setMessage(state, `Yanked ${yanked.length} chars`, "info")
    }
    pane.cursor = range.start
    exitToNormal(state)
    return true
  }

  if (ch === "d" || ch === "x" || ch === "c") {
    if (state.mode === "visual-line") {
      const count = range.end.line - range.start.line + 1
      executeLineRangeOperator(state, ch === "c" ? "c" : "d", range.start.line, range.end.line, frame)
      pane.visualAnchor = null
      if (ch !== "c") state.mode = "normal"
      setMessage(state, `${count} line${count > 1 ? "s" : ""} ${ch === "c" ? "changed" : "deleted"}`, "info")
    } else {
      // A selection that ends on an empty line takes in that line's break.
      const takesBreak = ch !== "c" && buf.lines[range.end.line] === "" && range.end.line + 1 < buf.lines.length
      if (takesBreak) range.end = { line: range.end.line + 1, col: 0 }
      executeRangeOperator(state, ch === "c" ? "c" : "d", range, !takesBreak, frame)
      pane.visualAnchor = null
      if (ch !== "c") state.mode = "normal"
    }
    return true
  }

  if (ch === ">" || ch === "<") {
    pushUndo(buf, pane.cursor)
    indentLines(buf, range.start.line, range.end.line, state.options.tabstop, ch === "<")
    pane.cursor = { line: range.start.line, col: firstNonBlank(buf.lines[range.start.line] ?? "") }
    exitToNormal(state)
    return true
  }

  if (ch === "~") {
    pushUndo(buf, pane.cursor)
    for (let l = range.start.line; l <= range.end.line; l++) {
      const line = buf.lines[l]
      const sCol = l === range.start.line ? range.start.col : 0
      const eCol = l === range.end.line ? Math.min(line.length - 1, range.end.col) : line.length - 1
      let out = line.slice(0, sCol)
      for (let c = sCol; c <= eCol; c++) {
        const ch2 = line[c]
        out += ch2 === ch2.toUpperCase() ? ch2.toLowerCase() : ch2.toUpperCase()
      }
      out += line.slice(eCol + 1)
      buf.lines[l] = out
    }
    buf.modified = true
    pane.cursor = range.start
    exitToNormal(state)
    return true
  }

  return false
}

// ---------- Command Mode (:) ----------

function enterCommandMode(state: EditorState, initial: string): void {
  clearPending(state)
  state.mode = "command"
  state.commandInput = initial
  state.commandCursor = initial.length
  state.commandHistoryIndex = -1
}

function handleCommandKey(state: EditorState, key: Key): boolean {
  if (key.name === "escape") {
    state.mode = "normal"
    state.commandInput = ""
    return true
  }
  if (key.name === "enter" || key.name === "newline") {
    const cmd = state.commandInput.trim()
    state.mode = "normal"
    state.commandInput = ""
    if (cmd.length > 0) {
      state.commandHistory.push(cmd)
      executeExCommand(state, cmd)
    }
    return true
  }
  if (key.name === "backspace") {
    if (state.commandCursor > 0) {
      const start = charStart(state.commandInput, state.commandCursor - 1)
      state.commandInput = state.commandInput.slice(0, start) + state.commandInput.slice(state.commandCursor)
      state.commandCursor = start
    } else if (state.commandInput.length === 0) {
      state.mode = "normal"
    }
    return true
  }
  if (key.name === "left") {
    state.commandCursor = charStart(state.commandInput, state.commandCursor - 1)
    return true
  }
  if (key.name === "right") {
    state.commandCursor = charEnd(state.commandInput, state.commandCursor)
    return true
  }
  if (key.name === "up") {
    if (state.commandHistory.length > 0) {
      if (state.commandHistoryIndex === -1) {
        state.commandHistoryIndex = state.commandHistory.length - 1
      } else if (state.commandHistoryIndex > 0) {
        state.commandHistoryIndex--
      }
      state.commandInput = state.commandHistory[state.commandHistoryIndex]
      state.commandCursor = state.commandInput.length
    }
    return true
  }
  if (key.name === "down") {
    if (state.commandHistoryIndex !== -1) {
      if (state.commandHistoryIndex + 1 < state.commandHistory.length) {
        state.commandHistoryIndex++
        state.commandInput = state.commandHistory[state.commandHistoryIndex]
      } else {
        state.commandHistoryIndex = -1
        state.commandInput = ""
      }
      state.commandCursor = state.commandInput.length
    }
    return true
  }
  if (key.name === "tab") {
    const input = state.commandInput
    if (!input.includes(" ")) {
      const match = EX_COMMANDS.find((c) => c.startsWith(input))
      if (match) {
        state.commandInput = match
        state.commandCursor = match.length
      }
    } else {
      const spaceIdx = input.indexOf(" ")
      const prefix = input.slice(0, spaceIdx + 1)
      const arg = input.slice(spaceIdx + 1)
      if (state.projectFiles.length === 0) refreshProjectFiles(state)
      const fileMatch = state.projectFiles.find((f) => f.startsWith(arg))
      if (fileMatch) {
        state.commandInput = prefix + fileMatch
        state.commandCursor = state.commandInput.length
      }
    }
    return true
  }
  if (key.name === "char" && !key.ctrl && !key.alt) {
    state.commandInput =
      state.commandInput.slice(0, state.commandCursor) +
      key.text +
      state.commandInput.slice(state.commandCursor)
    state.commandCursor += key.text.length
    return true
  }
  return false
}

export function executeExCommand(state: EditorState, rawCmd: string): void {
  const cmd = rawCmd.trim()
  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)
  const vp = getViewportSizeForPane(state, pane.id)

  // Jump to line number :<N>
  if (/^\d+$/.test(cmd)) {
    const lineNum = clamp(Number.parseInt(cmd, 10) - 1, 0, buf.lines.length - 1)
    pane.cursor = { line: lineNum, col: firstNonBlank(buf.lines[lineNum] ?? "") }
    ensureCursorVisible(state, pane, vp.rows, vp.cols)
    state.showDashboard = false
    return
  }

  // Substitute: :s/pat/rep/[gi], :%s/pat/rep/[gi], :'<,'>s/pat/rep/[gi]
  let subRangeStart = pane.cursor.line
  let subRangeEnd = pane.cursor.line
  let subBody = ""
  if (cmd.startsWith("%s/")) {
    subRangeStart = 0
    subRangeEnd = buf.lines.length - 1
    subBody = cmd.slice(3)
  } else if (cmd.startsWith("'<,'>s/")) {
    const range = getVisualRange(pane, "visual-line", buf)
    if (range) {
      subRangeStart = range.start.line
      subRangeEnd = range.end.line
    }
    pane.visualAnchor = null
    subBody = cmd.slice(7)
  } else if (cmd.startsWith("s/")) {
    subBody = cmd.slice(2)
  }
  if (subBody.length > 0) {
    const parts = subBody.split("/")
    const pattern = parts[0] ?? ""
    const replacement = parts[1] ?? ""
    const flags = parts[2] ?? ""
    pushUndo(buf, pane.cursor)
    const res = substituteInBuffer(
      buf,
      subRangeStart,
      subRangeEnd,
      pattern,
      replacement,
      flags.includes("g"),
      flags.includes("i"),
    )
    if (res.replacements === 0) {
      buf.undoStack.pop()
      setMessage(state, `Pattern not found: ${pattern}`, "warn")
    } else {
      pane.cursor = { line: res.lastLine, col: firstNonBlank(buf.lines[res.lastLine]) }
      ensureCursorVisible(state, pane, vp.rows, vp.cols)
      setMessage(
        state,
        `${res.replacements} substitution${res.replacements > 1 ? "s" : ""} on ${res.linesChanged} line${res.linesChanged > 1 ? "s" : ""}`,
        "success",
      )
    }
    return
  }

  const spaceIdx = cmd.indexOf(" ")
  const name = spaceIdx === -1 ? cmd : cmd.slice(0, spaceIdx)
  const arg = spaceIdx === -1 ? "" : cmd.slice(spaceIdx + 1).trim()

  switch (name) {
    case "w":
    case "write":
      saveActiveBuffer(state, arg)
      return
    case "w!":
    case "write!":
      saveActiveBuffer(state, arg, true)
      return
    case "wa":
    case "wall":
      saveAllBuffers(state)
      return
    case "wqa":
    case "wqall":
    case "xa":
    case "xall":
      if (saveAllBuffers(state)) attemptQuit(state, false)
      return
    case "q":
    case "quit":
      closeActivePane(state, false)
      return
    case "q!":
    case "quit!":
      closeActivePane(state, true)
      return
    case "qa":
    case "qall":
      attemptQuit(state, false)
      return
    case "qa!":
    case "qall!":
      attemptQuit(state, true)
      return
    case "wq":
    case "x":
      if (saveActiveBuffer(state, arg)) {
        closeActivePane(state, false)
      }
      return
    case "wq!":
    case "x!":
      if (saveActiveBuffer(state, arg, true)) {
        closeActivePane(state, false)
      }
      return
    case "e":
    case "edit":
    case "e!":
    case "edit!":
      if (!arg) {
        reloadActiveBuffer(state, name.endsWith("!"))
      } else {
        openFileIntoBuffer(state, arg, true)
      }
      return
    case "enew": {
      const scratch = createScratchBuffer(state)
      switchPaneBuffer(state, pane, scratch.id)
      state.showDashboard = false
      return
    }
    case "vsp":
    case "vsplit":
      splitPane(state, "vertical", arg)
      return
    case "sp":
    case "split":
      splitPane(state, "horizontal", arg)
      return
    case "close":
      closeActivePane(state, false)
      return
    case "bn":
    case "bnext":
      cycleBuffer(state, 1)
      return
    case "bp":
    case "bprev":
      cycleBuffer(state, -1)
      return
    case "bd":
    case "bdelete":
      deleteCurrentBuffer(state, false)
      return
    case "bd!":
    case "bdelete!":
      deleteCurrentBuffer(state, true)
      return
    case "ls":
    case "buffers":
      openOverlay(state, "buffers")
      return
    case "noh":
    case "nohlsearch":
      state.search.active = false
      setMessage(state, "Search highlight cleared", "info")
      return
    case "Explorer":
    case "Neotree":
      toggleExplorer(state)
      return
    case "Telescope":
    case "Files":
      openOverlay(state, "files")
      return
    case "Grep":
      openOverlay(state, "grep")
      return
    case "help":
      openOverlay(state, "help")
      return
    case "colorscheme":
    case "theme":
      if (!arg) {
        openOverlay(state, "theme")
        return
      }
      if (arg === "monochrome" || arg === "tokyonight" || arg === "catppuccin" || arg === "gruvbox") {
        state.options.theme = arg as ThemeName
        setMessage(state, `Theme set to ${THEMES[arg].label}`, "success")
      } else {
        setMessage(state, `Unknown theme "${arg}" (monochrome | tokyonight | catppuccin | gruvbox)`, "error")
      }
      return
    case "set":
      handleSetOption(state, arg)
      return
    default:
      setMessage(state, `E492: Not an editor command: ${cmd}`, "error")
  }
}

function handleSetOption(state: EditorState, arg: string): void {
  if (arg === "number" || arg === "nu") {
    state.options.number = true
  } else if (arg === "nonumber" || arg === "nonu") {
    state.options.number = false
  } else if (arg === "relativenumber" || arg === "rnu") {
    state.options.relativenumber = true
  } else if (arg === "norelativenumber" || arg === "nornu") {
    state.options.relativenumber = false
  } else if (arg === "cursorline" || arg === "cul") {
    state.options.cursorline = true
  } else if (arg === "nocursorline" || arg === "nocul") {
    state.options.cursorline = false
  } else if (arg.startsWith("tabstop=") || arg.startsWith("ts=")) {
    const val = Number.parseInt(arg.slice(arg.indexOf("=") + 1), 10)
    if (val >= 1 && val <= 8) {
      state.options.tabstop = val
    }
  } else {
    setMessage(state, `E518: Unknown option: ${arg}`, "error")
    return
  }
  setMessage(state, `set ${arg}`, "info")
}

// ---------- Search Mode (/ and ?) ----------

function enterSearchMode(state: EditorState, direction: 1 | -1): void {
  clearPending(state)
  state.mode = "search"
  state.searchDirection = direction
  state.searchInput = ""
}

function handleSearchKey(state: EditorState, key: Key): boolean {
  const buf = getActiveBuffer(state)
  if (key.name === "escape") {
    state.mode = "normal"
    state.searchInput = ""
    return true
  }
  if (key.name === "enter" || key.name === "newline") {
    state.mode = "normal"
    if (state.searchInput.length > 0) {
      state.search.pattern = state.searchInput
      state.search.direction = state.searchDirection
      state.search.active = true
      jumpToSearchMatch(state, state.searchDirection, true)
    }
    state.searchInput = ""
    return true
  }
  if (key.name === "backspace") {
    if (state.searchInput.length > 0) {
      state.searchInput = dropLastChar(state.searchInput)
      state.search.pattern = state.searchInput
      state.search.active = state.searchInput.length > 0
      recomputeSearchMatches(state, buf)
    } else {
      state.mode = "normal"
    }
    return true
  }
  if (key.name === "char" && !key.ctrl && !key.alt) {
    state.searchInput += key.text
    state.search.pattern = state.searchInput
    state.search.direction = state.searchDirection
    state.search.active = true
    recomputeSearchMatches(state, buf)
    return true
  }
  return false
}

// ---------- Explorer (Neo-tree) ----------

const EXPLORER_SORT_CYCLE: ExplorerSortBy[] = ["name", "type", "modified", "size"]

function setExplorerSort(state: EditorState, by: ExplorerSortBy, defaultDir: ExplorerSortDir): void {
  if (state.explorerSortBy === by) {
    state.explorerSortDir = state.explorerSortDir === "asc" ? "desc" : "asc"
  } else {
    state.explorerSortBy = by
    state.explorerSortDir = defaultDir
  }
  refreshExplorer(state, true)
  const arrow = state.explorerSortDir === "asc" ? "↑" : "↓"
  setMessage(state, `Explorer sort: ${state.explorerSortBy} ${arrow}`, "info")
}

function consumeExplorerCount(state: EditorState, fallback = 1): number {
  const n = state.explorerCountBuf.length > 0 ? Number.parseInt(state.explorerCountBuf, 10) : fallback
  state.explorerCountBuf = ""
  return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : fallback
}

export function toggleExplorer(state: EditorState): void {
  state.explorerOpen = !state.explorerOpen
  state.explorerSortMenu = false
  state.explorerCountBuf = ""
  if (state.explorerOpen) {
    refreshExplorer(state)
    state.focus = "explorer"
  } else {
    state.focus = "editor"
  }
}

function handleExplorerKey(state: EditorState, key: Key): boolean {
  if (state.explorerCreating) {
    if (key.name === "escape") {
      state.explorerCreating = false
      state.explorerCreateInput = ""
      return true
    }
    if (key.name === "enter" || key.name === "newline") {
      const name = state.explorerCreateInput.trim()
      state.explorerCreating = false
      state.explorerCreateInput = ""
      if (name.length > 0) {
        const target = resolveUserPath(state.cwd, name)
        const res = createFile(target)
        if (res.error) {
          setMessage(state, `Can't create "${name}": ${res.error}`, "error")
          return true
        }
        refreshExplorer(state)
        openFileIntoBuffer(state, target, true)
        if (!res.created) {
          setMessage(state, `"${name}" already exists, so it was opened as it is`, "warn")
        }
        state.focus = "editor"
      }
      return true
    }
    if (key.name === "backspace") {
      state.explorerCreateInput = dropLastChar(state.explorerCreateInput)
      return true
    }
    if (key.name === "char" && !key.ctrl && !key.alt) {
      state.explorerCreateInput += key.text
      return true
    }
    return true
  }

  // Sort menu triggered by 'o' (Neo-tree order-by style)
  if (state.explorerSortMenu) {
    state.explorerSortMenu = false
    state.explorerCountBuf = ""
    if (key.name === "escape" || key.name !== "char") {
      return true
    }
    switch (key.text) {
      case "n":
        setExplorerSort(state, "name", "asc")
        return true
      case "t":
        setExplorerSort(state, "type", "asc")
        return true
      case "m":
        setExplorerSort(state, "modified", "desc")
        return true
      case "s":
        setExplorerSort(state, "size", "desc")
        return true
      case "r": {
        state.explorerSortDir = state.explorerSortDir === "asc" ? "desc" : "asc"
        refreshExplorer(state, true)
        const arrow = state.explorerSortDir === "asc" ? "↑" : "↓"
        setMessage(state, `Explorer sort: ${state.explorerSortBy} ${arrow}`, "info")
        return true
      }
      case "o": {
        const idx = EXPLORER_SORT_CYCLE.indexOf(state.explorerSortBy)
        const next = EXPLORER_SORT_CYCLE[(idx + 1) % EXPLORER_SORT_CYCLE.length]
        const defaultDir: ExplorerSortDir = next === "modified" || next === "size" ? "desc" : "asc"
        setExplorerSort(state, next, defaultDir)
        return true
      }
      default:
        return true
    }
  }

  if (key.ctrl && key.base === "w") {
    state.explorerCountBuf = ""
    state.focus = "editor"
    return true
  }
  if (key.ctrl && key.base === "l") {
    state.explorerCountBuf = ""
    state.focus = "editor"
    return true
  }
  if (key.ctrl && key.base === "n") {
    toggleExplorer(state)
    return true
  }
  if (key.name === "escape") {
    if (state.explorerCountBuf.length > 0) {
      state.explorerCountBuf = ""
      return true
    }
    state.focus = "editor"
    return true
  }

  const entries = state.explorerEntries
  const lastIdx = Math.max(0, entries.length - 1)

  if (key.ctrl && (key.base === "d" || key.base === "u")) {
    state.explorerCountBuf = ""
    const rows = state.explorerRect ? Math.max(2, state.explorerRect.rows - 1) : 16
    const step = Math.max(1, Math.floor(rows / 2))
    state.explorerSelected = clamp(
      state.explorerSelected + (key.base === "d" ? step : -step),
      0,
      lastIdx,
    )
    return true
  }

  // Numeric count prefix (e.g. 5j, 3k, 4G)
  if (key.name === "char" && !key.ctrl && !key.alt) {
    if (key.text >= "1" && key.text <= "9") {
      state.explorerCountBuf += key.text
      return true
    }
    if (key.text === "0" && state.explorerCountBuf.length > 0) {
      state.explorerCountBuf += "0"
      return true
    }
  }

  if (key.name === "down" || (key.name === "char" && key.text === "j")) {
    const step = consumeExplorerCount(state, 1)
    state.explorerSelected = clamp(state.explorerSelected + step, 0, lastIdx)
    return true
  }
  if (key.name === "up" || (key.name === "char" && key.text === "k")) {
    const step = consumeExplorerCount(state, 1)
    state.explorerSelected = clamp(state.explorerSelected - step, 0, lastIdx)
    return true
  }
  if (key.name === "home") {
    state.explorerCountBuf = ""
    state.explorerSelected = 0
    return true
  }
  if (key.name === "end") {
    state.explorerCountBuf = ""
    state.explorerSelected = lastIdx
    return true
  }

  const current = entries[state.explorerSelected]

  if (key.name === "enter" || key.name === "right" || (key.name === "char" && (key.text === "l" || key.text === " "))) {
    state.explorerCountBuf = ""
    if (!current) return true
    if (current.isDir) {
      if (state.explorerExpanded.has(current.path)) {
        state.explorerExpanded.delete(current.path)
      } else {
        state.explorerExpanded.add(current.path)
      }
      refreshExplorer(state, true)
    } else {
      openFileIntoBuffer(state, current.path, true)
      state.focus = "editor"
    }
    return true
  }

  if (key.name === "left" || (key.name === "char" && key.text === "h")) {
    state.explorerCountBuf = ""
    if (current && current.isDir && current.expanded) {
      state.explorerExpanded.delete(current.path)
      refreshExplorer(state, true)
    }
    return true
  }

  if (key.name === "char") {
    switch (key.text) {
      case "g": {
        const hadCount = state.explorerCountBuf.length > 0
        const target = hadCount ? clamp(consumeExplorerCount(state, 1) - 1, 0, lastIdx) : 0
        state.explorerSelected = target
        return true
      }
      case "G": {
        const hadCount = state.explorerCountBuf.length > 0
        const target = hadCount ? clamp(consumeExplorerCount(state, 1) - 1, 0, lastIdx) : lastIdx
        state.explorerSelected = target
        return true
      }
      case "o":
        state.explorerCountBuf = ""
        state.explorerSortMenu = true
        return true
      case "O": {
        state.explorerCountBuf = ""
        state.explorerSortDir = state.explorerSortDir === "asc" ? "desc" : "asc"
        refreshExplorer(state, true)
        const arrow = state.explorerSortDir === "asc" ? "↑" : "↓"
        setMessage(state, `Explorer sort: ${state.explorerSortBy} ${arrow}`, "info")
        return true
      }
      case "q":
        toggleExplorer(state)
        return true
      case "r":
        state.explorerCountBuf = ""
        refreshExplorer(state, true)
        setMessage(state, "Explorer refreshed", "info")
        return true
      case "a":
        state.explorerCountBuf = ""
        state.explorerCreating = true
        state.explorerCreateInput = ""
        return true
      case "v":
        state.explorerCountBuf = ""
        if (current && !current.isDir) {
          splitPane(state, "vertical", current.path)
          state.focus = "editor"
        }
        return true
      case "s":
        state.explorerCountBuf = ""
        if (current && !current.isDir) {
          splitPane(state, "horizontal", current.path)
          state.focus = "editor"
        }
        return true
      case ":":
        state.explorerCountBuf = ""
        state.focus = "editor"
        enterCommandMode(state, "")
        return true
    }
  }
  return false
}

// ---------- Overlays (Telescope / Grep / Buffers / Theme / Help) ----------

function handleOverlayKey(state: EditorState, key: Key): boolean {
  const ov = state.overlay

  if (key.name === "escape" || (ov.kind === "help" && key.name === "char" && (key.text === "q" || key.text === "?"))) {
    closeOverlay(state)
    return true
  }

  if (ov.kind === "help") {
    if (key.name === "down" || (key.name === "char" && key.text === "j")) {
      ov.scroll++
      return true
    }
    if (key.name === "up" || (key.name === "char" && key.text === "k")) {
      ov.scroll = Math.max(0, ov.scroll - 1)
      return true
    }
    return true
  }

  if (
    key.name === "down" ||
    (key.ctrl && (key.base === "j" || key.base === "n"))
  ) {
    if (ov.selected + 1 < ov.items.length) {
      ov.selected++
      updateOverlayPreview(state)
    }
    return true
  }

  if (
    key.name === "up" ||
    (key.ctrl && (key.base === "k" || key.base === "p"))
  ) {
    if (ov.selected > 0) {
      ov.selected--
      updateOverlayPreview(state)
    }
    return true
  }

  if (key.name === "enter" || key.name === "newline") {
    const item = ov.items[ov.selected]
    const kind = ov.kind
    closeOverlay(state)
    if (!item) return true

    if (kind === "theme" && item.themeName) {
      state.options.theme = item.themeName
      setMessage(state, `Theme: ${THEMES[item.themeName].label}`, "success")
      return true
    }
    if (kind === "buffers" && item.bufferId !== undefined) {
      switchPaneBuffer(state, getActivePane(state), item.bufferId)
      state.showDashboard = false
      state.focus = "editor"
      return true
    }
    if (item.path) {
      openFileIntoBuffer(state, item.path, true)
      state.focus = "editor"
      if (item.line !== undefined) {
        const pane = getActivePane(state)
        const buf = getActiveBuffer(state)
        pane.cursor = clampCursor(buf, { line: item.line, col: 0 }, false)
        const vp = getViewportSizeForPane(state, pane.id)
        pane.scrollTop = Math.max(0, item.line - Math.floor(vp.rows / 3))
      }
    }
    return true
  }

  if (key.name === "backspace") {
    if (ov.query.length > 0) {
      ov.query = dropLastChar(ov.query)
      ov.selected = 0
      ov.scroll = 0
      updateOverlayItems(state)
    }
    return true
  }

  if (key.ctrl && key.base === "u") {
    ov.query = ""
    ov.selected = 0
    ov.scroll = 0
    updateOverlayItems(state)
    return true
  }

  if (key.name === "char" && !key.ctrl && !key.alt && key.text.length > 0) {
    ov.query += key.text
    ov.selected = 0
    ov.scroll = 0
    updateOverlayItems(state)
    return true
  }

  return true
}

// ---------- Mouse ----------

function handleMouseEvent(state: EditorState, key: Key): boolean {
  const m = key.mouse
  if (!m) return false

  if (m.action === "scroll-up" || m.action === "scroll-down") {
    const delta = m.action === "scroll-down" ? 3 : -3
    if (state.overlay.kind !== "none") {
      if (state.overlay.kind === "help") {
        state.overlay.scroll = Math.max(0, state.overlay.scroll + delta)
      } else {
        state.overlay.selected = clamp(state.overlay.selected + (delta > 0 ? 1 : -1), 0, Math.max(0, state.overlay.items.length - 1))
        updateOverlayPreview(state)
      }
      return true
    }
    const pane = getActivePane(state)
    const buf = getActiveBuffer(state)
    pane.scrollTop = clamp(pane.scrollTop + delta, 0, Math.max(0, buf.lines.length - 1))
    return true
  }

  if (m.action !== "press" || m.button !== "left") {
    return false
  }

  // Click on bufferline tab
  for (const hit of state.tabHitboxes) {
    if (m.y === hit.y && m.x >= hit.x1 && m.x < hit.x2) {
      switchPaneBuffer(state, getActivePane(state), hit.bufferId)
      state.showDashboard = false
      state.focus = "editor"
      return true
    }
  }

  // Click in explorer
  if (state.explorerOpen && state.explorerRect) {
    const r = state.explorerRect
    if (m.x >= r.x && m.x < r.x + r.columns && m.y >= r.y && m.y < r.y + r.rows) {
      state.focus = "explorer"
      const idx = state.explorerScroll + (m.y - r.y - 1)
      if (idx >= 0 && idx < state.explorerEntries.length) {
        state.explorerSelected = idx
        const entry = state.explorerEntries[idx]
        if (entry.isDir) {
          if (state.explorerExpanded.has(entry.path)) state.explorerExpanded.delete(entry.path)
          else state.explorerExpanded.add(entry.path)
          refreshExplorer(state)
        } else {
          openFileIntoBuffer(state, entry.path, true)
          state.focus = "editor"
        }
      }
      return true
    }
  }

  // Click in editor pane
  for (const [paneId, rect] of state.paneRects.entries()) {
    if (m.x >= rect.x && m.x < rect.x + rect.columns && m.y >= rect.y && m.y < rect.y + rect.rows) {
      state.activePaneId = paneId
      state.focus = "editor"
      state.showDashboard = false
      const pane = getActivePane(state)
      const buf = getActiveBuffer(state)
      const clickedLine = clamp(pane.scrollTop + (m.y - rect.y), 0, buf.lines.length - 1)
      const clickedCol = columnAtDisplay(
        buf.lines[clickedLine] ?? "",
        Math.max(0, m.x - rect.x - rect.gutterWidth + pane.scrollLeft),
        state.options.tabstop,
      )
      pane.cursor = clampCursor(buf, { line: clickedLine, col: clickedCol }, state.mode === "insert")
      return true
    }
  }

  return false
}
