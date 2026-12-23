import { charEnd, charStart } from "./text.ts"
import type { BufferState, Position, Range, RegisterEntry } from "./types.ts"

const MAX_UNDO = 200

export function clamp(val: number, min: number, max: number): number {
  if (val < min) return min
  if (val > max) return max
  return val
}

export function clampCursor(buf: BufferState, pos: Position, insertMode: boolean): Position {
  const line = clamp(pos.line, 0, Math.max(0, buf.lines.length - 1))
  const text = buf.lines[line] ?? ""
  const maxCol = insertMode ? text.length : Math.max(0, text.length - 1)
  const col = clamp(pos.col, 0, maxCol)
  return { line, col }
}

export function pushUndo(buf: BufferState, cursor: Position): void {
  buf.undoStack.push({
    lines: buf.lines.slice(),
    cursor: { line: cursor.line, col: cursor.col },
  })
  if (buf.undoStack.length > MAX_UNDO) {
    buf.undoStack.shift()
  }
  buf.redoStack.length = 0
}

export function undoBuffer(buf: BufferState, currentCursor: Position): Position | null {
  const snap = buf.undoStack.pop()
  if (!snap) {
    return null
  }
  buf.redoStack.push({
    lines: buf.lines.slice(),
    cursor: { line: currentCursor.line, col: currentCursor.col },
  })
  buf.lines = snap.lines.slice()
  buf.modified = true
  return clampCursor(buf, snap.cursor, false)
}

export function redoBuffer(buf: BufferState, currentCursor: Position): Position | null {
  const snap = buf.redoStack.pop()
  if (!snap) {
    return null
  }
  buf.undoStack.push({
    lines: buf.lines.slice(),
    cursor: { line: currentCursor.line, col: currentCursor.col },
  })
  buf.lines = snap.lines.slice()
  buf.modified = true
  return clampCursor(buf, snap.cursor, false)
}

function charClass(ch: string, bigWord: boolean): number {
  if (ch === "" || ch === " " || ch === "\t") return 0
  if (bigWord) return 1
  const code = ch.charCodeAt(0)
  const isWord =
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code > 127
  return isWord ? 1 : 2
}

export function firstNonBlank(line: string): number {
  let i = 0
  while (i < line.length && (line[i] === " " || line[i] === "\t")) {
    i++
  }
  return i < line.length ? i : 0
}

export function leadingWhitespace(line: string): string {
  let i = 0
  while (i < line.length && (line[i] === " " || line[i] === "\t")) {
    i++
  }
  return line.slice(0, i)
}

/** At the end of the buffer, stops on the last character, or past it with `pastEnd`. */
export function moveWordForward(buf: BufferState, pos: Position, bigWord: boolean, pastEnd = false): Position {
  let line = pos.line
  let col = pos.col
  const curLine = buf.lines[line] ?? ""

  if (curLine.length === 0) {
    if (line + 1 < buf.lines.length) {
      return { line: line + 1, col: firstNonBlank(buf.lines[line + 1]) }
    }
    return { line, col: 0 }
  }

  const startCls = charClass(curLine[col] ?? "", bigWord)
  // Advance past current class
  while (col < curLine.length && charClass(curLine[col], bigWord) === startCls && startCls !== 0) {
    col++
  }
  // Skip spaces
  while (line < buf.lines.length) {
    const l = buf.lines[line]
    while (col < l.length && charClass(l[col], bigWord) === 0) {
      col++
    }
    if (col < l.length) {
      return { line, col }
    }
    if (line + 1 >= buf.lines.length) {
      return { line, col: pastEnd ? l.length : Math.max(0, l.length - 1) }
    }
    line++
    col = 0
    if (buf.lines[line].length === 0) {
      return { line, col: 0 }
    }
  }
  return pos
}

export function moveWordEnd(buf: BufferState, pos: Position, bigWord: boolean): Position {
  let line = pos.line
  let col = pos.col + 1

  while (line < buf.lines.length) {
    const l = buf.lines[line]
    while (col < l.length && charClass(l[col], bigWord) === 0) {
      col++
    }
    if (col < l.length) {
      const cls = charClass(l[col], bigWord)
      while (col + 1 < l.length && charClass(l[col + 1], bigWord) === cls) {
        col++
      }
      return { line, col }
    }
    if (line + 1 >= buf.lines.length) {
      return { line, col: Math.max(0, l.length - 1) }
    }
    line++
    col = 0
  }
  return pos
}

export function moveWordBackward(buf: BufferState, pos: Position, bigWord: boolean): Position {
  let line = pos.line
  let col = pos.col - 1

  while (line >= 0) {
    const l = buf.lines[line]
    if (col >= l.length) col = l.length - 1
    while (col >= 0 && charClass(l[col], bigWord) === 0) {
      col--
    }
    if (col >= 0) {
      const cls = charClass(l[col], bigWord)
      while (col - 1 >= 0 && charClass(l[col - 1], bigWord) === cls) {
        col--
      }
      return { line, col }
    }
    if (line === 0) {
      return { line: 0, col: 0 }
    }
    line--
    col = buf.lines[line].length - 1
    if (buf.lines[line].length === 0) {
      return { line, col: 0 }
    }
  }
  return { line: 0, col: 0 }
}

/** The next empty line in `direction` past the current paragraph, or that end of the buffer. */
export function moveParagraph(buf: BufferState, pos: Position, direction: 1 | -1): Position {
  let line = pos.line
  let leftBlanks = buf.lines[line] !== ""
  while (true) {
    line += direction
    if (line < 0) return { line: 0, col: 0 }
    if (line >= buf.lines.length) {
      const last = buf.lines.length - 1
      return { line: last, col: buf.lines[last].length }
    }
    if (buf.lines[line] !== "") leftBlanks = true
    else if (leftBlanks) return { line, col: 0 }
  }
}

/**
 * Where f, F, t, or T stops for the `count`th `target`. Repeating t or T with ; or , passes
 * over a target right beside the cursor, which would otherwise hold it in place.
 */
export function findCharInLine(
  lineText: string,
  col: number,
  target: string,
  kind: "f" | "F" | "t" | "T",
  count: number,
  repeating = false,
): number | null {
  const forward = kind === "f" || kind === "t"
  const till = kind === "t" || kind === "T"
  const step = forward ? 1 : -1
  let at = col + (repeating && till ? step : 0)
  for (let i = 0; i < count; i++) {
    const start = at + step
    if (start < 0) return null
    at = forward ? lineText.indexOf(target, start) : lineText.lastIndexOf(target, start)
    if (at === -1) return null
  }
  if (!till) return at
  return forward ? charStart(lineText, at - 1) : charEnd(lineText, at)
}

const OPEN_BRACKETS = "([{"
const CLOSE_BRACKETS = ")]}"

export function findMatchingBracket(buf: BufferState, pos: Position): Position | null {
  const line = buf.lines[pos.line] ?? ""
  if (line.length === 0) return null

  let col = pos.col
  let ch = line[col] ?? ""
  if (!OPEN_BRACKETS.includes(ch) && !CLOSE_BRACKETS.includes(ch)) {
    // Vim % scans forward on the current line to find the next bracket
    let found = -1
    for (let i = col; i < line.length; i++) {
      if (OPEN_BRACKETS.includes(line[i]) || CLOSE_BRACKETS.includes(line[i])) {
        found = i
        break
      }
    }
    if (found === -1) return null
    col = found
    ch = line[col]
  }

  const openIdx = OPEN_BRACKETS.indexOf(ch)
  if (openIdx !== -1) {
    const closeCh = CLOSE_BRACKETS[openIdx]
    let depth = 0
    for (let l = pos.line; l < buf.lines.length; l++) {
      const text = buf.lines[l]
      const startC = l === pos.line ? col : 0
      for (let c = startC; c < text.length; c++) {
        if (text[c] === ch) depth++
        else if (text[c] === closeCh) {
          depth--
          if (depth === 0) return { line: l, col: c }
        }
      }
    }
    return null
  }

  const closeIdx = CLOSE_BRACKETS.indexOf(ch)
  if (closeIdx !== -1) {
    const openCh = OPEN_BRACKETS[closeIdx]
    let depth = 0
    for (let l = pos.line; l >= 0; l--) {
      const text = buf.lines[l]
      const startC = l === pos.line ? col : text.length - 1
      for (let c = startC; c >= 0; c--) {
        if (text[c] === ch) depth++
        else if (text[c] === openCh) {
          depth--
          if (depth === 0) return { line: l, col: c }
        }
      }
    }
  }
  return null
}

/** The word at the cursor, or the next one on the line when the cursor isn't on a word. */
export function getWordUnderCursor(buf: BufferState, pos: Position): string {
  const line = buf.lines[pos.line] ?? ""
  let start = pos.col
  while (start < line.length && charClass(line[start], false) !== 1) start++
  if (start >= line.length) return ""
  while (start > 0 && charClass(line[start - 1], false) === 1) start--
  let end = start
  while (end + 1 < line.length && charClass(line[end + 1], false) === 1) end++
  return line.slice(start, end + 1)
}

export function findTextObjectRange(
  buf: BufferState,
  pos: Position,
  modifier: "i" | "a",
  target: string,
): Range | null {
  const line = buf.lines[pos.line] ?? ""
  if (line.length === 0) return null

  if (target === "w" || target === "W") {
    const big = target === "W"
    const cls = charClass(line[pos.col] ?? "", big)
    let start = pos.col
    while (start > 0 && charClass(line[start - 1], big) === cls) start--
    let end = pos.col
    while (end + 1 < line.length && charClass(line[end + 1], big) === cls) end++
    if (modifier === "a" && cls === 0) {
      // On blanks, "a word" is the blanks and the word after them.
      const next = charClass(line[end + 1] ?? "", big)
      while (next !== 0 && end + 1 < line.length && charClass(line[end + 1], big) === next) end++
    } else if (modifier === "a") {
      if (end + 1 < line.length && charClass(line[end + 1], big) === 0) {
        while (end + 1 < line.length && charClass(line[end + 1], big) === 0) end++
      } else if (start > 0 && charClass(line[start - 1], big) === 0) {
        while (start > 0 && charClass(line[start - 1], big) === 0) start--
      }
    }
    return {
      start: { line: pos.line, col: start },
      end: { line: pos.line, col: end },
    }
  }

  // Quotes on current line: ", ', `
  if (target === `"` || target === "'" || target === "`") {
    let left = -1
    let right = -1
    for (let i = pos.col; i >= 0; i--) {
      if (line[i] === target) {
        left = i
        break
      }
    }
    if (left !== -1) {
      for (let i = Math.max(pos.col, left + 1); i < line.length; i++) {
        if (line[i] === target && i !== left) {
          right = i
          break
        }
      }
    }
    if (left === -1 || right === -1) {
      // Try finding the next quote pair forward on the line
      left = line.indexOf(target, pos.col)
      if (left !== -1) {
        right = line.indexOf(target, left + 1)
      }
    }
    if (left === -1 || right === -1 || right <= left) return null
    if (modifier === "i") {
      if (right - left <= 1) return null
      return {
        start: { line: pos.line, col: left + 1 },
        end: { line: pos.line, col: right - 1 },
      }
    }
    // "A quoted string" takes the blanks after it, or the ones before it when there are none.
    const quoteEnd = right
    while (charClass(line[right + 1] ?? "", false) === 0 && right + 1 < line.length) right++
    if (right === quoteEnd) {
      while (left > 0 && charClass(line[left - 1], false) === 0) left--
    }
    return {
      start: { line: pos.line, col: left },
      end: { line: pos.line, col: right },
    }
  }

  // Delimiter pairs: (), [], {}
  let open = ""
  let close = ""
  if (target === "(" || target === ")" || target === "b") {
    open = "("
    close = ")"
  } else if (target === "{" || target === "}" || target === "B") {
    open = "{"
    close = "}"
  } else if (target === "[" || target === "]") {
    open = "["
    close = "]"
  }
  if (!open) return null

  // Scan backwards for unmatched open bracket
  let openPos: Position | null = null
  let depth = 0
  for (let l = pos.line; l >= 0; l--) {
    const text = buf.lines[l]
    const startC = l === pos.line ? pos.col : text.length - 1
    for (let c = startC; c >= 0; c--) {
      if (text[c] === close && !(l === pos.line && c === pos.col)) {
        depth++
      } else if (text[c] === open) {
        if (depth === 0) {
          openPos = { line: l, col: c }
          break
        }
        depth--
      }
    }
    if (openPos) break
  }
  if (!openPos) return null
  const closePos = findMatchingBracket(buf, openPos)
  if (!closePos) return null

  if (modifier === "a") {
    return { start: openPos, end: closePos }
  }
  // Inner range: step 1 after openPos and 1 before closePos
  let sLine = openPos.line
  let sCol = openPos.col + 1
  if (sCol >= buf.lines[sLine].length && sLine + 1 <= closePos.line) {
    sLine++
    sCol = 0
  }
  let eLine = closePos.line
  let eCol = closePos.col - 1
  if (eCol < 0 && eLine - 1 >= sLine) {
    eLine--
    eCol = Math.max(0, buf.lines[eLine].length - 1)
  }
  if (comparePos({ line: sLine, col: sCol }, { line: eLine, col: eCol }) > 0) {
    return null
  }
  return {
    start: { line: sLine, col: sCol },
    end: { line: eLine, col: eCol },
  }
}

export function comparePos(a: Position, b: Position): number {
  if (a.line !== b.line) return a.line - b.line
  return a.col - b.col
}

export function normalizeRange(a: Position, b: Position): Range {
  if (comparePos(a, b) <= 0) {
    return { start: { line: a.line, col: a.col }, end: { line: b.line, col: b.col } }
  }
  return { start: { line: b.line, col: b.col }, end: { line: a.line, col: a.col } }
}

/** Where a range stops on its last line. An inclusive range takes in the whole character it ends on. */
function rangeEndIndex(line: string, col: number, inclusiveEnd: boolean): number {
  return inclusiveEnd ? charEnd(line, charStart(line, col)) : Math.min(line.length, col)
}

export function extractRangeText(buf: BufferState, range: Range, inclusiveEnd = true): string {
  const { start, end } = range
  const endIdx = rangeEndIndex(buf.lines[end.line] ?? "", end.col, inclusiveEnd)
  if (start.line === end.line) {
    return (buf.lines[start.line] ?? "").slice(start.col, endIdx)
  }
  const parts: string[] = []
  parts.push((buf.lines[start.line] ?? "").slice(start.col))
  for (let l = start.line + 1; l < end.line; l++) {
    parts.push(buf.lines[l] ?? "")
  }
  parts.push((buf.lines[end.line] ?? "").slice(0, endIdx))
  return parts.join("\n")
}

export function deleteRange(
  buf: BufferState,
  range: Range,
  inclusiveEnd = true,
): { deleted: string; cursor: Position } {
  const deleted = extractRangeText(buf, range, inclusiveEnd)
  const { start, end } = range
  const startLine = buf.lines[start.line] ?? ""
  const endLine = buf.lines[end.line] ?? ""
  const prefix = startLine.slice(0, start.col)
  const suffix = endLine.slice(rangeEndIndex(endLine, end.col, inclusiveEnd))
  buf.lines.splice(start.line, end.line - start.line + 1, prefix + suffix)
  if (buf.lines.length === 0) {
    buf.lines.push("")
  }
  buf.modified = true
  return {
    deleted,
    cursor: clampCursor(buf, { line: start.line, col: start.col }, false),
  }
}

export function deleteLines(
  buf: BufferState,
  startLine: number,
  count: number,
): { deleted: string; cursor: Position } {
  const clampedStart = clamp(startLine, 0, buf.lines.length - 1)
  const actualCount = Math.min(count, buf.lines.length - clampedStart)
  const removed = buf.lines.splice(clampedStart, actualCount)
  if (buf.lines.length === 0) {
    buf.lines.push("")
  }
  buf.modified = true
  const newLine = clamp(clampedStart, 0, buf.lines.length - 1)
  return {
    deleted: removed.join("\n"),
    cursor: { line: newLine, col: firstNonBlank(buf.lines[newLine]) },
  }
}

export function yankLines(buf: BufferState, startLine: number, count: number): string {
  const clampedStart = clamp(startLine, 0, buf.lines.length - 1)
  const actualCount = Math.min(count, buf.lines.length - clampedStart)
  return buf.lines.slice(clampedStart, clampedStart + actualCount).join("\n")
}

export function putRegister(
  buf: BufferState,
  cursor: Position,
  reg: RegisterEntry,
  before: boolean,
  count = 1,
): Position {
  if (reg.text.length === 0 && !reg.linewise) {
    return cursor
  }
  if (reg.linewise) {
    const pastedLines = Array.from({ length: count }, () => reg.text).join("\n").split("\n")
    const insertAt = before ? cursor.line : cursor.line + 1
    buf.lines.splice(insertAt, 0, ...pastedLines)
    buf.modified = true
    return { line: insertAt, col: firstNonBlank(buf.lines[insertAt] ?? "") }
  }

  const line = buf.lines[cursor.line] ?? ""
  const insertCol = before ? cursor.col : charEnd(line, cursor.col)
  const prefix = line.slice(0, insertCol)
  const suffix = line.slice(insertCol)
  const parts = reg.text.repeat(count).split("\n")
  if (parts.length === 1) {
    buf.lines[cursor.line] = prefix + parts[0] + suffix
    buf.modified = true
    return { line: cursor.line, col: insertCol + charStart(parts[0], parts[0].length - 1) }
  }
  const newLines = [
    prefix + parts[0],
    ...parts.slice(1, -1),
    parts[parts.length - 1] + suffix,
  ]
  buf.lines.splice(cursor.line, 1, ...newLines)
  buf.modified = true
  return { line: cursor.line, col: insertCol }
}

export function indentLines(buf: BufferState, startLine: number, endLine: number, tabstop: number, dedent: boolean): void {
  const pad = " ".repeat(tabstop)
  const s = clamp(startLine, 0, buf.lines.length - 1)
  const e = clamp(endLine, s, buf.lines.length - 1)
  for (let l = s; l <= e; l++) {
    const line = buf.lines[l]
    if (!dedent) {
      if (line.length > 0) {
        buf.lines[l] = pad + line
      }
    } else {
      if (line.startsWith("\t")) {
        buf.lines[l] = line.slice(1)
      } else {
        let remove = 0
        while (remove < tabstop && remove < line.length && line[remove] === " ") {
          remove++
        }
        buf.lines[l] = line.slice(remove)
      }
    }
  }
  buf.modified = true
}

export function findAllMatches(
  buf: BufferState,
  pattern: string,
): { line: number; start: number; end: number }[] {
  if (!pattern) return []
  const matches: { line: number; start: number; end: number }[] = []
  const caseSensitive = pattern !== pattern.toLowerCase()
  const needle = caseSensitive ? pattern : pattern.toLowerCase()
  const needleLen = needle.length
  for (let l = 0; l < buf.lines.length; l++) {
    const hay = caseSensitive ? buf.lines[l] : buf.lines[l].toLowerCase()
    let from = 0
    while (from <= hay.length - needleLen) {
      const idx = hay.indexOf(needle, from)
      if (idx === -1) break
      matches.push({ line: l, start: idx, end: idx + needleLen })
      from = idx + Math.max(1, needleLen)
      if (matches.length >= 2000) return matches
    }
  }
  return matches
}

export function substituteInBuffer(
  buf: BufferState,
  startLine: number,
  endLine: number,
  pattern: string,
  replacement: string,
  globalFlag: boolean,
  ignoreCase: boolean,
): { replacements: number; linesChanged: number; lastLine: number } {
  let lastLine = startLine
  if (!pattern) {
    return { replacements: 0, linesChanged: 0, lastLine }
  }
  let replacements = 0
  let linesChanged = 0
  const needle = ignoreCase ? pattern.toLowerCase() : pattern
  const needleLen = needle.length
  const s = clamp(startLine, 0, buf.lines.length - 1)
  const e = clamp(endLine, s, buf.lines.length - 1)

  for (let l = s; l <= e; l++) {
    const line = buf.lines[l]
    const hay = ignoreCase ? line.toLowerCase() : line
    let from = 0
    let out = ""
    let countOnLine = 0
    while (from <= hay.length - needleLen) {
      const idx = hay.indexOf(needle, from)
      if (idx === -1) break
      out += line.slice(from, idx) + replacement
      from = idx + needleLen
      countOnLine++
      replacements++
      if (!globalFlag) break
    }
    if (countOnLine > 0) {
      out += line.slice(from)
      buf.lines[l] = out
      linesChanged++
      lastLine = l
    }
  }
  if (replacements > 0) {
    buf.modified = true
  }
  return { replacements, linesChanged, lastLine }
}
