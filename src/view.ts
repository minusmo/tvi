import { basename } from "node:path"
import {
  center,
  drawBox,
  drawMatches,
  type Frame,
  paint,
  type Rect,
  setCell,
  split,
  text,
  truncate,
  widthOf,
  write,
} from "tui"
import { comparePos, findMatchingBracket } from "./buffer.ts"
import {
  ensureCursorVisible,
  getActiveBuffer,
  getActivePane,
  getBufferById,
  getVisualRange,
} from "./editor.ts"
import { charEnd, charWidth, displayColumn } from "./text.ts"
import { fileIcon, formatDisplayPath } from "./fs.ts"
import { tokenColor, tokenizeLine } from "./highlight.ts"
import { getTheme } from "./themes.ts"
import {
  type BufferState,
  type EditorState,
  type PaneState,
  style,
  type ThemePalette,
} from "./types.ts"

const DASHBOARD_LOGO = [
  " ▀█▀ █ █ ▀█▀    █▄ █ █▀▀ █▀█ █ █ ▀█▀ █▄ ▄█ ",
  "  █  █ █  █  ▀▀ █ ▀█ █▀▀ █ █ ▀▄▀  █  █ ▀ █ ",
  "  ▀  ▀▀▀ ▀▀▀    ▀  ▀ ▀▀▀ ▀▀▀  ▀  ▀▀▀ ▀   ▀ ",
]

const HELP_LINES = [
  "=== MODES ===",
  "  i / I / a / A / o / O    Enter Insert mode",
  "  v / V                    Visual / Visual-Line mode",
  "  R / r<ch>                Replace mode / single char",
  "  :                        Command-line (Ex) mode",
  "  /  or  ?                 Search forward / backward",
  "  Esc / Ctrl-[             Return to Normal mode",
  "",
  "=== MOTIONS & COUNTS ===",
  "  h j k l  (or arrows)     Move cursor (prefix with count: 5j)",
  "  w / W / b / B / e / E    Word motions",
  "  0 / ^ / $                Line start / first non-blank / end",
  "  gg / G / <N>G            First line / last line / line N",
  "  H / M / L                Viewport top / middle / bottom",
  "  { / }  |  %              Paragraph jump | matching bracket",
  "  f/F/t/T<ch>  ; / ,       Find char on line & repeat",
  "  Ctrl-d / Ctrl-u          Half-page down / up",
  "  zz / zt / zb             Center / top / bottom scroll",
  "",
  "=== OPERATORS & TEXT OBJECTS ===",
  "  d / c / y / > / <        Delete / Change / Yank / Indent",
  "  dd / cc / yy / >> / <<   Linewise delete / change / yank / indent",
  "  diw / ci\" / yi( / da{   Text objects (iw aw i\" i' i` i( i[ i{)",
  "  x / X / D / C / Y / J    Char delete, to-EOL, join lines",
  "  p / P  |  u / Ctrl-r     Put after/before | Undo / Redo",
  "  .  |  ~  |  * / #        Repeat edit | Toggle case | Search word",
  "",
  "=== LAZYVIM LEADER (<Space>) ===",
  "  <Space>ff  /  Ctrl-p     Telescope Find Files (fuzzy + preview)",
  "  <Space>fg  /  <Space>/   Telescope Live Grep",
  "  <Space>fb  /  <Space>,   Buffer Picker",
  "  <Space>e   /  Ctrl-n     Toggle Neo-tree File Explorer",
  "  <Space>v   /  <Space>s   Vertical / Horizontal split",
  "  <Space>w   /  Ctrl-s     Save current file",
  "  <Space>bd  /  Tab        Close buffer / Cycle buffers",
  "  <Space>th                Switch theme (Monochrome/Tokyo Night/Catppuccin/Gruvbox)",
  "  Ctrl-w + h/j/k/l/v/s/c   Window navigation, split, close",
  "",
  "=== EX COMMANDS ===",
  "  :w [file]  :q  :q!  :wq  :qa!    Save / Quit",
  "  :wa  :wqa                        Save all / Save all and quit",
  "  :w!  :e!                         Overwrite / Reload a changed file",
  "  :e <file>  :enew                 Open file / New buffer",
  "  :vsp [file]  :sp [file]          Vertical / Horizontal split",
  "  :%s/old/new/g   :s/old/new/gi    Search & Replace",
  "  :set number | relativenumber | cursorline | tabstop=N",
  "  :theme monochrome | tokyonight | catppuccin | gruvbox",
  "  :<N>  :noh  :Explorer  :Telescope  :Grep  :help",
  "",
  "=== FILE EXPLORER (<Space>e) ===",
  "  j / k / g / G / <N>G     Navigate list (counts & top/bottom)",
  "  Enter / l / h            Open file or expand / collapse folder",
  "  o + n/t/m/s/r/o  |  O    Sort (name/type/mod/size/rev/cycle) | Reverse",
  "  a / v / s / r / q        New file / VSplit / Split / Refresh / Close",
]

export function renderEditor(frame: Frame, state: EditorState): void {
  const theme = getTheme(state.options.theme)
  const rect = frame.rect

  // Reset hitboxes and cursor
  state.paneRects.clear()
  state.tabHitboxes = []
  state.explorerRect = null
  frame.cursor = null

  // Paint full screen background
  paint(frame, rect, style(theme.fg, theme.bg))

  if (rect.rows < 4 || rect.columns < 20) {
    text(frame, 0, 0, "tui-nvim: terminal too small", style(theme.error, theme.bg, { bold: true }))
    return
  }

  // Layout: [bufferline (1), body (-1), statusline (1), cmdline (1)]
  const [tabRect, bodyRect, statusRect, cmdRect] = split(rect, "rows", [1, -1, 1, 1])

  renderBufferline(frame, tabRect, state, theme)

  // Body: optional explorer sidebar + main area
  let mainRect = bodyRect
  if (state.explorerOpen && bodyRect.columns >= 40) {
    const expW = Math.min(state.explorerWidth, Math.floor(bodyRect.columns * 0.35))
    const [expRect, sepRect, restRect] = split(bodyRect, "columns", [expW, 1, -1])
    renderExplorer(frame, expRect, state, theme)
    drawVerticalSeparator(frame, sepRect, state.focus === "explorer" ? theme.borderActive : theme.fgDim, theme.bg)
    mainRect = restRect
  }

  if (state.showDashboard) {
    renderDashboard(frame, mainRect, state, theme)
  } else {
    renderPanes(frame, mainRect, state, theme)
  }

  renderStatusline(frame, statusRect, state, theme)
  renderCommandLine(frame, cmdRect, state, theme)

  // Floating Which-Key popup
  if (state.leaderActive && state.overlay.kind === "none") {
    renderWhichKey(frame, rect, state, theme)
  }

  // Floating Telescope / Buffers / Theme / Help overlay
  if (state.overlay.kind !== "none") {
    renderOverlay(frame, rect, state, theme)
  }
}

// ---------- Bufferline (Top Tabs) ----------

function renderBufferline(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  paint(frame, rect, style(theme.fgMuted, theme.tabInactiveBg))

  const activePane = getActivePane(state)
  const rightBadge = ` ◆ tui-nvim · ${theme.label} `
  const badgeW = widthOf(rightBadge)
  const maxTabsX = Math.max(rect.x, rect.x + rect.columns - badgeW)

  let x = rect.x
  for (const buf of state.buffers) {
    const isActive = !state.showDashboard && buf.id === activePane.bufferId
    const icon = fileIcon(buf.name, false)
    const mod = buf.modified ? " ●" : ""
    const label = ` ${icon} ${buf.name}${mod} `
    const w = widthOf(label)
    if (x + w > maxTabsX && x > rect.x) {
      break
    }

    const bg = isActive ? theme.tabActiveBg : theme.tabInactiveBg
    const fg = isActive ? theme.fg : theme.fgMuted
    const tabStyle = frame.styles.style(style(fg, bg, { bold: isActive }))
    const iconStyle = frame.styles.style(style(isActive ? theme.accent : theme.fgMuted, bg, { bold: isActive }))
    const modStyle = frame.styles.style(style(theme.modified, bg, { bold: true }))

    const x1 = x
    let cx = x
    cx = write(frame.cells, cx, rect.y, " ", tabStyle, maxTabsX)
    cx = write(frame.cells, cx, rect.y, icon, iconStyle, maxTabsX)
    cx = write(frame.cells, cx, rect.y, ` ${buf.name}`, tabStyle, maxTabsX)
    if (buf.modified) {
      cx = write(frame.cells, cx, rect.y, " ●", modStyle, maxTabsX)
    }
    cx = write(frame.cells, cx, rect.y, " ", tabStyle, maxTabsX)

    // Subtle separator
    if (cx < maxTabsX) {
      write(frame.cells, cx, rect.y, "│", frame.styles.style(style(theme.fgDim, theme.tabInactiveBg)), maxTabsX)
      cx++
    }

    state.tabHitboxes.push({ bufferId: buf.id, x1, x2: cx, y: rect.y })
    x = cx
  }

  // Right-side branding badge
  if (rect.columns >= badgeW + 6) {
    const bx = rect.x + rect.columns - badgeW
    write(
      frame.cells,
      bx,
      rect.y,
      rightBadge,
      frame.styles.style(style(theme.accent, theme.statusSecBg, { bold: true })),
      rect.x + rect.columns,
    )
  }
}

// ---------- Neo-tree File Explorer ----------

function explorerSortTag(state: EditorState): string {
  const shortName =
    state.explorerSortBy === "modified"
      ? "mod"
      : state.explorerSortBy
  const arrow = state.explorerSortDir === "asc" ? "↑" : "↓"
  return ` ${shortName}${arrow} `
}

function renderExplorer(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  state.explorerRect = { x: rect.x, y: rect.y, columns: rect.columns, rows: rect.rows }
  paint(frame, rect, style(theme.fg, theme.bgAlt))

  const isFocused = state.focus === "explorer"
  const headerBg = isFocused ? theme.bgHighlight : theme.bgPanel
  const sortTag = explorerSortTag(state)
  const sortTagW = widthOf(sortTag)
  const titleAvail = Math.max(0, rect.columns - (rect.columns > sortTagW + 10 ? sortTagW : 0))
  const headerTitle = ` EXPLORER · ${basename(state.cwd)}`
  paint(frame, { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }, style(theme.accent, headerBg, { bold: true }))
  write(
    frame.cells,
    rect.x,
    rect.y,
    truncate(headerTitle, titleAvail),
    frame.styles.style(style(isFocused ? theme.accent : theme.fgMuted, headerBg, { bold: true })),
    rect.x + titleAvail,
  )
  if (rect.columns > sortTagW + 10) {
    write(
      frame.cells,
      rect.x + rect.columns - sortTagW,
      rect.y,
      sortTag,
      frame.styles.style(style(theme.fgMuted, headerBg)),
      rect.x + rect.columns,
    )
  }

  const hasFooter = state.explorerCreating || state.explorerSortMenu
  const listRows = Math.max(0, rect.rows - (hasFooter ? 2 : 1))
  if (state.explorerSelected < state.explorerScroll) {
    state.explorerScroll = state.explorerSelected
  } else if (state.explorerSelected >= state.explorerScroll + listRows && listRows > 0) {
    state.explorerScroll = state.explorerSelected - listRows + 1
  }

  const activeBuf = getActiveBuffer(state)

  for (let r = 0; r < listRows; r++) {
    const idx = state.explorerScroll + r
    const y = rect.y + 1 + r
    if (idx >= state.explorerEntries.length) break

    const entry = state.explorerEntries[idx]
    const isSelected = idx === state.explorerSelected
    const isCurrentFile = !entry.isDir && activeBuf.path === entry.path

    const rowBg = isSelected ? (isFocused ? theme.bgVisual : theme.bgHighlight) : theme.bgAlt
    if (isSelected) {
      paint(frame, { x: rect.x, y, columns: rect.columns, rows: 1 }, style(theme.fg, rowBg))
    }

    const indent = "  ".repeat(entry.depth)
    const marker = isSelected ? "›" : " "
    const icon = fileIcon(entry.name, entry.isDir, entry.expanded)
    const nameFg = entry.isDir
      ? theme.accent
      : isCurrentFile
        ? theme.success
        : isSelected
          ? theme.fg
          : theme.fg

    const prefix = `${marker}${indent}${icon} `
    const avail = Math.max(0, rect.columns - widthOf(prefix) - 1)
    const displayName = truncate(entry.isDir ? `${entry.name}/` : entry.name, avail)

    const right = rect.x + rect.columns
    let cx = rect.x
    cx = write(
      frame.cells,
      cx,
      y,
      `${marker}${indent}`,
      frame.styles.style(style(theme.accent, rowBg, { bold: isSelected })),
      right,
    )
    cx = write(
      frame.cells,
      cx,
      y,
      `${icon} `,
      frame.styles.style(style(entry.isDir ? theme.warn : theme.info, rowBg, { bold: entry.isDir })),
      right,
    )
    write(
      frame.cells,
      cx,
      y,
      displayName,
      frame.styles.style(style(nameFg, rowBg, { bold: isSelected || isCurrentFile })),
      right,
    )
  }

  // Inline new-file prompt at bottom of explorer
  if (state.explorerCreating && rect.rows >= 2) {
    const py = rect.y + rect.rows - 1
    paint(frame, { x: rect.x, y: py, columns: rect.columns, rows: 1 }, style(theme.fg, theme.bgPanel))
    const prompt = `New: ${state.explorerCreateInput}`
    write(
      frame.cells,
      rect.x,
      py,
      truncate(prompt, rect.columns),
      frame.styles.style(style(theme.success, theme.bgPanel, { bold: true })),
      rect.x + rect.columns,
    )
    frame.cursor = {
      x: Math.min(rect.x + rect.columns - 1, rect.x + widthOf(prompt)),
      y: py,
      shape: "bar",
    }
  } else if (state.explorerSortMenu && rect.rows >= 2) {
    const py = rect.y + rect.rows - 1
    paint(frame, { x: rect.x, y: py, columns: rect.columns, rows: 1 }, style(theme.fg, theme.bgPanel))
    const prompt = " Sort: n/t/m/s · r rev · o"
    write(
      frame.cells,
      rect.x,
      py,
      truncate(prompt, rect.columns),
      frame.styles.style(style(theme.accent, theme.bgPanel, { bold: true })),
      rect.x + rect.columns,
    )
  }
}

// ---------- LazyVim Dashboard ----------

function renderDashboard(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  paint(frame, rect, style(theme.fg, theme.bg))

  const actions = [
    { key: "f", label: "Find Files", hint: "<Space>ff" },
    { key: "g", label: "Live Grep", hint: "<Space>fg" },
    { key: "e", label: "File Explorer", hint: "<Space>e" },
    { key: "n", label: "New File", hint: ":enew" },
    { key: "t", label: "Switch Theme", hint: "<Space>th" },
    { key: "?", label: "Keymaps & Help", hint: ":help" },
    { key: "q", label: "Quit", hint: ":q" },
  ]

  const contentHeight = DASHBOARD_LOGO.length + 2 + actions.length + 3
  const startY = rect.y + Math.max(1, Math.floor((rect.rows - contentHeight) / 2))

  // Logo
  for (let i = 0; i < DASHBOARD_LOGO.length; i++) {
    const line = DASHBOARD_LOGO[i]
    const w = widthOf(line)
    const x = rect.x + Math.max(0, Math.floor((rect.columns - w) / 2))
    const y = startY + i
    if (y >= rect.y + rect.rows) break
    write(
      frame.cells,
      x,
      y,
      line,
      frame.styles.style(style(i === 0 ? theme.accent : i === 1 ? theme.syntaxKeyword : theme.info, theme.bg, { bold: true })),
      rect.x + rect.columns,
    )
  }

  const subtitle = "Powered by Vercel tui · Pure TypeScript · Native scriptc"
  const subY = startY + DASHBOARD_LOGO.length
  if (subY < rect.y + rect.rows) {
    const sx = rect.x + Math.max(0, Math.floor((rect.columns - widthOf(subtitle)) / 2))
    write(frame.cells, sx, subY, truncate(subtitle, rect.columns), frame.styles.style(style(theme.fgMuted, theme.bg)), rect.x + rect.columns)
  }

  // Action rows
  const menuWidth = Math.min(38, rect.columns - 4)
  const menuX = rect.x + Math.max(1, Math.floor((rect.columns - menuWidth) / 2))
  const menuStartY = subY + 2

  for (let i = 0; i < actions.length; i++) {
    const y = menuStartY + i
    if (y >= rect.y + rect.rows - 1) break
    const a = actions[i]
    const leftText = ` [${a.key}]  ${a.label}`
    const hintW = widthOf(a.hint)
    write(frame.cells, menuX, y, ` [${a.key}]`, frame.styles.style(style(theme.accent, theme.bg, { bold: true })), rect.x + rect.columns)
    write(frame.cells, menuX + 5, y, `  ${a.label}`, frame.styles.style(style(theme.fg, theme.bg)), rect.x + rect.columns)
    if (menuWidth > widthOf(leftText) + hintW + 2) {
      write(
        frame.cells,
        menuX + menuWidth - hintW,
        y,
        a.hint,
        frame.styles.style(style(theme.fgMuted, theme.bg)),
        rect.x + rect.columns,
      )
    }
  }

  // Footer cwd info
  const footY = menuStartY + actions.length + 1
  if (footY < rect.y + rect.rows) {
    const cwdLabel = `Workspace: ${state.cwd}`
    const fx = rect.x + Math.max(0, Math.floor((rect.columns - widthOf(cwdLabel)) / 2))
    write(
      frame.cells,
      fx,
      footY,
      truncate(cwdLabel, rect.columns),
      frame.styles.style(style(theme.fgMuted, theme.bg, { italic: true })),
      rect.x + rect.columns,
    )
  }
}

// ---------- Split Panes & Code Editor ----------

function renderPanes(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  const ids = state.layout.paneIds
  if (ids.length <= 1) {
    const pane = getActivePane(state)
    renderEditorPane(frame, rect, state, pane, true, false, theme)
    return
  }

  const paneRects: Rect[] = []
  if (state.layout.kind === "vertical") {
    const sizes: number[] = []
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) sizes.push(1)
      sizes.push(-1)
    }
    const parts = split(rect, "columns", sizes)
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        drawVerticalSeparator(frame, parts[i], theme.fgDim, theme.bg)
      } else {
        paneRects.push(parts[i])
      }
    }
  } else {
    const sizes: number[] = []
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) sizes.push(1)
      sizes.push(-1)
    }
    const parts = split(rect, "rows", sizes)
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        drawHorizontalSeparator(frame, parts[i], theme.fgDim, theme.bg)
      } else {
        paneRects.push(parts[i])
      }
    }
  }

  for (let i = 0; i < ids.length && i < paneRects.length; i++) {
    const pane = state.panes.find((p) => p.id === ids[i])
    if (!pane) continue
    const isActive = pane.id === state.activePaneId && state.focus === "editor"
    renderEditorPane(frame, paneRects[i], state, pane, isActive, true, theme)
  }
}

function renderEditorPane(
  frame: Frame,
  rect: Rect,
  state: EditorState,
  pane: PaneState,
  isActive: boolean,
  showWinbar: boolean,
  theme: ThemePalette,
): void {
  const buf = getBufferById(state, pane.bufferId) ?? state.buffers[0]
  let codeRect = rect

  // Winbar when multiple splits are open
  if (showWinbar && rect.rows >= 2) {
    const [barRect, restRect] = split(rect, "rows", [1, -1])
    const barBg = isActive ? theme.bgHighlight : theme.bgAlt
    paint(frame, barRect, style(theme.fgMuted, barBg))
    const label = ` ${isActive ? "●" : "○"} ${formatDisplayPath(state.cwd, buf.path)}${buf.modified ? " [+]" : ""}`
    write(
      frame.cells,
      barRect.x,
      barRect.y,
      truncate(label, barRect.columns),
      frame.styles.style(style(isActive ? theme.accent : theme.fgMuted, barBg, { bold: isActive })),
      barRect.x + barRect.columns,
    )
    codeRect = restRect
  }

  const digits = Math.max(3, String(buf.lines.length).length)
  const gutterWidth = state.options.number || state.options.relativenumber ? digits + 2 : 0
  const textWidth = Math.max(1, codeRect.columns - gutterWidth)

  state.paneRects.set(pane.id, {
    x: codeRect.x,
    y: codeRect.y,
    columns: codeRect.columns,
    rows: codeRect.rows,
    gutterWidth,
  })

  if (isActive) {
    ensureCursorVisible(state, pane, codeRect.rows, textWidth)
  }

  // Visual selection range for active pane
  const visualRange = isActive ? getVisualRange(pane, state.mode, buf) : null
  const visualLinewise = state.mode === "visual-line"

  // Matching bracket highlight for active pane
  const curLineText = buf.lines[pane.cursor.line] ?? ""
  const curCh = curLineText[pane.cursor.col] ?? ""
  const bracketMatch =
    isActive && "()[]{}".includes(curCh) ? findMatchingBracket(buf, pane.cursor) : null

  // Index search matches by line for fast O(1) lookup
  const searchByLine = new Map<number, { start: number; end: number; current: boolean }[]>()
  if (state.search.active && state.search.matches.length > 0 && isActive) {
    for (let i = 0; i < state.search.matches.length; i++) {
      const m = state.search.matches[i]
      if (m.line < pane.scrollTop || m.line >= pane.scrollTop + codeRect.rows) continue
      let list = searchByLine.get(m.line)
      if (!list) {
        list = []
        searchByLine.set(m.line, list)
      }
      list.push({ start: m.start, end: m.end, current: i === state.search.currentIndex })
    }
  }

  const rightEdge = codeRect.x + codeRect.columns
  const textX = codeRect.x + gutterWidth

  for (let row = 0; row < codeRect.rows; row++) {
    const y = codeRect.y + row
    const lineIdx = pane.scrollTop + row

    if (lineIdx >= buf.lines.length) {
      // EOF tilde
      write(frame.cells, codeRect.x, y, "~", frame.styles.style(style(theme.fgDim, theme.bg)), rightEdge)
      continue
    }

    const isCursorLine = isActive && lineIdx === pane.cursor.line
    const baseBg = isCursorLine && state.options.cursorline ? theme.bgHighlight : theme.bg

    if (baseBg !== theme.bg) {
      paint(frame, { x: codeRect.x, y, columns: codeRect.columns, rows: 1 }, style(theme.fg, baseBg))
    }

    const isMonochrome = theme.name === "monochrome"

    // Gutter line number
    if (gutterWidth > 0) {
      let numVal = lineIdx + 1
      if (state.options.relativenumber && !isCursorLine) {
        numVal = Math.abs(lineIdx - pane.cursor.line)
      }
      const numStr = String(numVal).padStart(digits, " ")
      const gutterFg = isCursorLine
        ? isMonochrome
          ? theme.borderActive
          : theme.accent
        : isMonochrome
          ? theme.fgDim
          : theme.fgMuted
      write(
        frame.cells,
        codeRect.x,
        y,
        `${numStr} `,
        frame.styles.style(style(gutterFg, baseBg, { bold: isCursorLine })),
        textX,
      )
    }

    const line = buf.lines[lineIdx]
    const tokens = tokenizeLine(line, buf.filetype)
    const lineMatches = searchByLine.get(lineIdx)

    // Render characters / tokens cleanly with scrollLeft, visual, search, and bracket highlights
    let screenCol = 0
    let drawnTo = 0
    for (const tok of tokens) {
      const fg = tokenColor(tok.kind, theme)
      const isItalic =
        tok.kind === "comment" ||
        (isMonochrome && (tok.kind === "string" || tok.kind === "type" || tok.kind === "constant"))
      // A character can run past the end of its token, so the next token starts after it.
      for (let ci = Math.max(tok.start, drawnTo); ci < tok.end; ci = drawnTo) {
        drawnTo = charEnd(line, ci)
        const charW = charWidth(line, ci, state.options.tabstop)
        const isTab = line[ci] === "\t"

        if (screenCol + charW <= pane.scrollLeft) {
          screenCol += charW
          continue
        }
        // Scrolling can cut a wide character in half. What's left of it is drawn blank.
        const cutOff = Math.max(0, pane.scrollLeft - screenCol)
        const charDisplay = isTab || cutOff > 0 ? " ".repeat(charW - cutOff) : line.slice(ci, drawnTo)
        const relX = screenCol + cutOff - pane.scrollLeft
        if (relX >= textWidth) {
          break
        }

        let cellBg = baseBg
        let cellFg = fg
        let cellBold =
          tok.kind === "keyword" ||
          (isMonochrome && (tok.kind === "function" || tok.kind === "constant"))
        let cellUnderline = false

        // Matching bracket highlight
        if (
          bracketMatch &&
          ((lineIdx === pane.cursor.line && ci === pane.cursor.col) ||
            (lineIdx === bracketMatch.line && ci === bracketMatch.col))
        ) {
          if (isMonochrome) {
            cellBold = true
            cellUnderline = true
          } else {
            cellBg = theme.bgSearch
            cellBold = true
          }
        }

        // Search match highlight
        if (lineMatches) {
          for (const sm of lineMatches) {
            if (ci >= sm.start && ci < sm.end) {
              cellBg = sm.current ? theme.bgSearchCurrent : theme.bgSearch
              cellFg = sm.current ? theme.modeTextFg : theme.searchFg
              cellBold = sm.current || isMonochrome
              break
            }
          }
        }

        // Visual selection highlight
        if (visualRange) {
          const inVisual = isPosInVisual(lineIdx, ci, visualRange, visualLinewise)
          if (inVisual) {
            cellBg = theme.bgVisual
          }
        }

        const stId = frame.styles.style(
          style(cellFg, cellBg, { bold: cellBold, italic: isItalic, underline: cellUnderline }),
        )
        write(frame.cells, textX + relX, y, charDisplay, stId, rightEdge)
        screenCol += charW
      }
    }

    // Visual-line highlight fills trailing row width
    if (visualRange && visualLinewise && lineIdx >= visualRange.start.line && lineIdx <= visualRange.end.line) {
      const endRelX = Math.max(0, screenCol - pane.scrollLeft)
      if (endRelX < textWidth) {
        paint(
          frame,
          { x: textX + endRelX, y, columns: textWidth - endRelX, rows: 1 },
          style(theme.fg, theme.bgVisual),
        )
      }
    }
  }

  // Position terminal cursor on active pane when editor has focus and no modal/command is active
  if (
    isActive &&
    state.overlay.kind === "none" &&
    state.mode !== "command" &&
    state.mode !== "search"
  ) {
    const cursorLine = buf.lines[pane.cursor.line] ?? ""
    const visualCol = displayColumn(cursorLine, pane.cursor.col, state.options.tabstop)
    const cx = textX + (visualCol - pane.scrollLeft)
    const cy = codeRect.y + (pane.cursor.line - pane.scrollTop)
    if (cx >= textX && cx < rightEdge && cy >= codeRect.y && cy < codeRect.y + codeRect.rows) {
      const shape =
        state.mode === "insert"
          ? "bar"
          : state.mode === "replace" || state.pendingOp.length > 0
            ? "underline"
            : "block"
      frame.cursor = { x: cx, y: cy, shape, blink: state.mode === "insert" }
    }
  }
}

function isPosInVisual(
  line: number,
  col: number,
  range: { start: { line: number; col: number }; end: { line: number; col: number } },
  linewise: boolean,
): boolean {
  if (line < range.start.line || line > range.end.line) return false
  if (linewise) return true
  const p = { line, col }
  return comparePos(p, range.start) >= 0 && comparePos(p, range.end) <= 0
}

// ---------- Lualine Statusline ----------

function renderStatusline(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  paint(frame, rect, style(theme.fg, theme.statusBg))

  const pane = getActivePane(state)
  const buf = getActiveBuffer(state)

  // Mode badge
  let modeLabel = " NORMAL "
  let modeBg = theme.modeNormalBg
  switch (state.mode) {
    case "insert":
      modeLabel = " INSERT "
      modeBg = theme.modeInsertBg
      break
    case "visual":
      modeLabel = " VISUAL "
      modeBg = theme.modeVisualBg
      break
    case "visual-line":
      modeLabel = " V-LINE "
      modeBg = theme.modeVisualBg
      break
    case "replace":
      modeLabel = " REPLACE "
      modeBg = theme.modeReplaceBg
      break
    case "command":
      modeLabel = " COMMAND "
      modeBg = theme.modeCommandBg
      break
    case "search":
      modeLabel = " SEARCH "
      modeBg = theme.modeCommandBg
      break
  }

  let x = rect.x
  const rightEdge = rect.x + rect.columns
  x = write(frame.cells, x, rect.y, modeLabel, frame.styles.style(style(theme.modeTextFg, modeBg, { bold: true })), rightEdge)

  // File segment
  const relPath = state.showDashboard ? "Dashboard" : formatDisplayPath(state.cwd, buf.path)
  const modFlag = (buf.modified ? " [+]" : "") + (buf.readonly && !state.showDashboard ? " [RO]" : "")
  const fileSeg = ` ${relPath}${modFlag} `
  x = write(frame.cells, x, rect.y, fileSeg, frame.styles.style(style(theme.fg, theme.statusSecBg)), rightEdge)

  // Right segments
  const pendingSeq =
    (state.windowPrefix ? "C-w " : "") +
    (state.leaderActive ? "<Space>" : "") +
    (state.opCount > 0 ? String(state.opCount) : "") +
    state.pendingOp +
    state.countBuf +
    (state.pendingPrefix.startsWith("leader:") ? state.pendingPrefix.slice(7) : state.pendingPrefix)

  const searchBadge =
    state.search.active && state.search.pattern
      ? state.search.matches.length > 0
        ? ` [${state.search.currentIndex + 1}/${state.search.matches.length}] `
        : ` [0/0] `
      : ""

  const totalLines = Math.max(1, buf.lines.length)
  const pct =
    pane.cursor.line === 0
      ? "Top"
      : pane.cursor.line >= totalLines - 1
        ? "Bot"
        : `${Math.round(((pane.cursor.line + 1) / totalLines) * 100)}%`

  const posSeg = ` ${pane.cursor.line + 1}:${pane.cursor.col + 1} · ${pct} `
  const ftSeg = ` ${buf.filetype} · utf-8 `
  const pendSeg = pendingSeq ? ` ${pendingSeq} ` : ""

  const posW = widthOf(posSeg)
  const ftW = widthOf(ftSeg)
  const searchW = widthOf(searchBadge)
  const pendW = widthOf(pendSeg)

  let rx = rightEdge - posW
  if (rx > x) {
    write(frame.cells, rx, rect.y, posSeg, frame.styles.style(style(theme.modeTextFg, modeBg, { bold: true })), rightEdge)
  }
  rx -= ftW
  if (rx > x) {
    write(frame.cells, rx, rect.y, ftSeg, frame.styles.style(style(theme.fg, theme.statusSecBg)), rightEdge)
  }
  if (searchW > 0) {
    rx -= searchW
    if (rx > x) {
      write(frame.cells, rx, rect.y, searchBadge, frame.styles.style(style(theme.warn, theme.statusBg, { bold: true })), rightEdge)
    }
  }
  if (pendW > 0) {
    rx -= pendW
    if (rx > x) {
      write(frame.cells, rx, rect.y, pendSeg, frame.styles.style(style(theme.accent, theme.statusBg, { bold: true })), rightEdge)
    }
  }
}

// ---------- Command / Search / Message Line ----------

function renderCommandLine(frame: Frame, rect: Rect, state: EditorState, theme: ThemePalette): void {
  paint(frame, rect, style(theme.fg, theme.bgAlt))

  if (state.mode === "command") {
    const prompt = `:${state.commandInput}`
    write(frame.cells, rect.x, rect.y, truncate(prompt, rect.columns), frame.styles.style(style(theme.fg, theme.bgAlt)), rect.x + rect.columns)
    frame.cursor = {
      x: Math.min(rect.x + rect.columns - 1, rect.x + 1 + state.commandCursor),
      y: rect.y,
      shape: "bar",
      blink: true,
    }
    return
  }

  if (state.mode === "search") {
    const prefix = state.searchDirection === 1 ? "/" : "?"
    const prompt = `${prefix}${state.searchInput}`
    write(frame.cells, rect.x, rect.y, truncate(prompt, rect.columns), frame.styles.style(style(theme.warn, theme.bgAlt)), rect.x + rect.columns)
    frame.cursor = {
      x: Math.min(rect.x + rect.columns - 1, rect.x + widthOf(prompt)),
      y: rect.y,
      shape: "bar",
      blink: true,
    }
    return
  }

  if (state.message) {
    const fg =
      state.message.kind === "error"
        ? theme.error
        : state.message.kind === "warn"
          ? theme.warn
          : state.message.kind === "success"
            ? theme.success
            : theme.fg
    write(
      frame.cells,
      rect.x,
      rect.y,
      truncate(` ${state.message.text}`, rect.columns),
      frame.styles.style(style(fg, theme.bgAlt, { bold: state.message.kind === "error" })),
      rect.x + rect.columns,
    )
    return
  }

  const hint = " <Space>ff Files · <Space>fg Grep · <Space>e Explorer · <Space>th Theme · :help"
  write(
    frame.cells,
    rect.x,
    rect.y,
    truncate(hint, rect.columns),
    frame.styles.style(style(theme.fgMuted, theme.bgAlt)),
    rect.x + rect.columns,
  )
}

// ---------- Floating Which-Key Popup ----------

function renderWhichKey(frame: Frame, screen: Rect, state: EditorState, theme: ThemePalette): void {
  let title = " WhichKey · <Space> "
  let entries: [string, string][] = [
    ["f", "+find (Telescope)"],
    ["b", "+buffers"],
    ["t", "+theme / toggle"],
    ["e", "Explorer (Neo-tree)"],
    ["v", "Vertical Split"],
    ["s", "Horizontal Split"],
    ["w", "Save File"],
    ["q", "Quit / Close Pane"],
    ["?", "Help & Keymaps"],
  ]

  if (state.pendingPrefix === "leader:f") {
    title = " Find · <Space>f "
    entries = [
      ["f", "Find Files"],
      ["g", "Live Grep"],
      ["b", "Open Buffers"],
    ]
  } else if (state.pendingPrefix === "leader:b") {
    title = " Buffers · <Space>b "
    entries = [
      ["d", "Delete Buffer"],
      ["n", "Next Buffer"],
      ["p", "Previous Buffer"],
    ]
  } else if (state.pendingPrefix === "leader:t") {
    title = " Toggle · <Space>t "
    entries = [
      ["h", "Switch Theme"],
      ["n", "Relative Numbers"],
    ]
  }

  const w = Math.min(34, screen.columns - 2)
  const h = Math.min(entries.length + 2, screen.rows - 3)
  if (w < 16 || h < 4) return

  const boxRect: Rect = {
    x: screen.x + screen.columns - w - 1,
    y: screen.y + screen.rows - h - 2,
    columns: w,
    rows: h,
  }
  paint(frame, boxRect, style(theme.fg, theme.bgFloat))
  const inner = drawBox(frame.cells, boxRect, {
    border: "rounded",
    title,
    style: frame.styles.style(style(theme.borderActive, theme.bgFloat)),
    titleStyle: frame.styles.style(style(theme.accent, theme.bgFloat, { bold: true })),
  })

  for (let i = 0; i < entries.length && i < inner.rows; i++) {
    const [k, desc] = entries[i]
    const y = inner.y + i
    const right = inner.x + inner.columns
    let cx = write(frame.cells, inner.x + 1, y, k, frame.styles.style(style(theme.accent, theme.bgFloat, { bold: true })), right)
    cx = write(frame.cells, cx, y, " → ", frame.styles.style(style(theme.fgMuted, theme.bgFloat)), right)
    write(frame.cells, cx, y, truncate(desc, Math.max(0, right - cx)), frame.styles.style(style(theme.fg, theme.bgFloat)), right)
  }
}

// ---------- Floating Telescope / Buffers / Theme / Help Overlays ----------

function renderOverlay(frame: Frame, screen: Rect, state: EditorState, theme: ThemePalette): void {
  const ov = state.overlay

  if (ov.kind === "help") {
    const w = Math.min(76, screen.columns - 4)
    const h = Math.min(26, screen.rows - 4)
    const boxRect = center(screen, w, h)
    paint(frame, boxRect, style(theme.fg, theme.bgFloat))
    const inner = drawBox(frame.cells, boxRect, {
      border: "rounded",
      title: " tui-nvim Help (j/k scroll · Esc/q close) ",
      style: frame.styles.style(style(theme.borderActive, theme.bgFloat)),
      titleStyle: frame.styles.style(style(theme.accent, theme.bgFloat, { bold: true })),
    })
    const maxScroll = Math.max(0, HELP_LINES.length - inner.rows)
    if (ov.scroll > maxScroll) ov.scroll = maxScroll
    for (let r = 0; r < inner.rows; r++) {
      const idx = ov.scroll + r
      if (idx >= HELP_LINES.length) break
      const line = HELP_LINES[idx]
      const isHeading = line.startsWith("===")
      write(
        frame.cells,
        inner.x + 1,
        inner.y + r,
        truncate(line, Math.max(0, inner.columns - 2)),
        frame.styles.style(style(isHeading ? theme.accent : theme.fg, theme.bgFloat, { bold: isHeading })),
        inner.x + inner.columns,
      )
    }
    return
  }

  // Telescope-style picker (files / grep / buffers / theme)
  const w = Math.min(104, Math.max(44, Math.floor(screen.columns * 0.85)))
  const h = Math.min(28, Math.max(12, Math.floor(screen.rows * 0.78)))
  const boxRect = center(screen, w, h)
  paint(frame, boxRect, style(theme.fg, theme.bgFloat))

  const titleMap: Record<string, string> = {
    files: " Telescope · Find Files ",
    grep: " Telescope · Live Grep ",
    buffers: " Telescope · Buffers ",
    theme: " LazyVim · Colorscheme ",
  }

  const inner = drawBox(frame.cells, boxRect, {
    border: "rounded",
    title: titleMap[ov.kind] ?? " Picker ",
    style: frame.styles.style(style(theme.borderActive, theme.bgFloat)),
    titleStyle: frame.styles.style(style(theme.accent, theme.bgFloat, { bold: true })),
  })

  const showPreview = ov.kind !== "theme" && inner.columns >= 56
  let leftRect = inner
  let previewRect: Rect | null = null

  if (showPreview) {
    const [l, sep, p] = split(inner, "columns", [-5, 1, -6])
    leftRect = l
    previewRect = p
    drawVerticalSeparator(frame, sep, theme.fgDim, theme.bgFloat)
  }

  const [promptRect, sepRow, listRect] = split(leftRect, "rows", [1, 1, -1])

  // Prompt row
  const promptPrefix = " > "
  const countStr = `${ov.items.length}`
  const countW = widthOf(countStr) + 1
  const rightP = promptRect.x + promptRect.columns
  let cx = write(
    frame.cells,
    promptRect.x,
    promptRect.y,
    promptPrefix,
    frame.styles.style(style(theme.accent, theme.bgFloat, { bold: true })),
    rightP,
  )
  const queryAvail = Math.max(0, promptRect.columns - widthOf(promptPrefix) - countW - 1)
  cx = write(
    frame.cells,
    cx,
    promptRect.y,
    truncate(ov.query, queryAvail),
    frame.styles.style(style(theme.fg, theme.bgFloat)),
    rightP,
  )
  if (promptRect.columns > countW + 4) {
    write(
      frame.cells,
      rightP - countW,
      promptRect.y,
      countStr,
      frame.styles.style(style(theme.fgMuted, theme.bgFloat)),
      rightP,
    )
  }
  frame.cursor = { x: Math.min(rightP - 1, cx), y: promptRect.y, shape: "bar", blink: true }

  drawHorizontalSeparator(frame, sepRow, theme.fgDim, theme.bgFloat)

  // Results list
  if (ov.selected < ov.scroll) {
    ov.scroll = ov.selected
  } else if (ov.selected >= ov.scroll + listRect.rows && listRect.rows > 0) {
    ov.scroll = ov.selected - listRect.rows + 1
  }

  if (ov.items.length === 0) {
    const emptyMsg = ov.kind === "grep" && ov.query.trim().length === 0 ? " Type to grep across workspace..." : " No matches"
    write(
      frame.cells,
      listRect.x + 1,
      listRect.y,
      truncate(emptyMsg, Math.max(0, listRect.columns - 2)),
      frame.styles.style(style(theme.fgMuted, theme.bgFloat, { italic: true })),
      listRect.x + listRect.columns,
    )
  } else {
    for (let r = 0; r < listRect.rows; r++) {
      const idx = ov.scroll + r
      if (idx >= ov.items.length) break
      const item = ov.items[idx]
      const y = listRect.y + r
      const isSel = idx === ov.selected
      const rowBg = isSel ? theme.bgVisual : theme.bgFloat
      if (isSel) {
        paint(frame, { x: listRect.x, y, columns: listRect.columns, rows: 1 }, style(theme.fg, rowBg))
      }
      const marker = isSel ? " › " : "   "
      const right = listRect.x + listRect.columns
      const lx = write(frame.cells, listRect.x, y, marker, frame.styles.style(style(theme.accent, rowBg, { bold: true })), right)

      const textClip: Rect = { x: lx, y, columns: Math.max(0, right - lx), rows: 1 }
      const fullLabel = item.detail ? `${item.label}  ${item.detail}` : item.label
      if (ov.query.length > 0) {
        drawMatches(
          frame,
          lx,
          y,
          truncate(fullLabel, textClip.columns),
          ov.query,
          style(isSel ? theme.fg : theme.fg, rowBg, { bold: isSel }),
          textClip,
          style(theme.warn, rowBg, { bold: true }),
        )
      } else {
        write(
          frame.cells,
          lx,
          y,
          truncate(fullLabel, textClip.columns),
          frame.styles.style(style(theme.fg, rowBg, { bold: isSel })),
          right,
        )
      }
    }
  }

  // Right preview pane
  if (previewRect && previewRect.rows >= 2) {
    const [pHead, pBody] = split(previewRect, "rows", [1, -1])
    const previewTitle = ov.previewPath ? ` Preview: ${formatDisplayPath(state.cwd, ov.previewPath)}` : " Preview"
    write(
      frame.cells,
      pHead.x,
      pHead.y,
      truncate(previewTitle, pHead.columns),
      frame.styles.style(style(theme.info, theme.bgFloat, { bold: true })),
      pHead.x + pHead.columns,
    )

    const startLine = ov.previewHighlightLine >= 0 ? Math.max(0, ov.previewHighlightLine - Math.floor(pBody.rows / 3)) : 0
    for (let r = 0; r < pBody.rows; r++) {
      const li = startLine + r
      if (li >= ov.previewLines.length) break
      const y = pBody.y + r
      const isTarget = li === ov.previewHighlightLine
      const rowBg = isTarget ? theme.bgHighlight : theme.bgFloat
      if (isTarget) {
        paint(frame, { x: pBody.x, y, columns: pBody.columns, rows: 1 }, style(theme.fg, rowBg))
      }
      const lnum = `${String(li + 1).padStart(3, " ")} `
      const right = pBody.x + pBody.columns
      let px = write(
        frame.cells,
        pBody.x,
        y,
        lnum,
        frame.styles.style(style(isTarget ? theme.warn : theme.fgMuted, rowBg)),
        right,
      )
      const tokens = tokenizeLine(ov.previewLines[li], ov.previewFiletype)
      for (const tok of tokens) {
        if (px >= right) break
        const slice = ov.previewLines[li].slice(tok.start, tok.end)
        px = write(
          frame.cells,
          px,
          y,
          slice,
          frame.styles.style(style(tokenColor(tok.kind, theme), rowBg)),
          right,
        )
      }
    }
  }
}

// ---------- Helpers ----------

function drawVerticalSeparator(frame: Frame, rect: Rect, fg: `#${string}`, bg: `#${string}`): void {
  const st = frame.styles.style(style(fg, bg))
  const code = 0x2502 // │
  for (let r = 0; r < rect.rows; r++) {
    setCell(frame.cells, rect.x, rect.y + r, code, st)
  }
}

function drawHorizontalSeparator(frame: Frame, rect: Rect, fg: `#${string}`, bg: `#${string}`): void {
  const st = frame.styles.style(style(fg, bg))
  const code = 0x2500 // ─
  for (let c = 0; c < rect.columns; c++) {
    setCell(frame.cells, rect.x + c, rect.y, code, st)
  }
}
