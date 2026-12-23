import { clusterAt, clusterEnd, clusterWidth } from "tui"

// Columns in a buffer count UTF-16 code units. One character on screen can take several of them,
// as an emoji or a letter with a combining mark does, so edits and motions go through these
// helpers to land between characters.

function isAscii(line: string, index: number): boolean {
  return line.charCodeAt(index) < 0x80
}

/** Where the character that starts at `col` ends. */
export function charEnd(line: string, col: number): number {
  if (col >= line.length) return line.length
  if (isAscii(line, col) && (col + 1 >= line.length || isAscii(line, col + 1))) return col + 1
  return clusterEnd(clusterAt(line, col))
}

/** Where the character that `col` falls in starts. */
export function charStart(line: string, col: number): number {
  if (col <= 0) return 0
  if (col >= line.length) return line.length
  // A character always starts between two ASCII ones, so scan forward from the nearest such place.
  let start = col
  while (start > 0 && !(isAscii(line, start) && isAscii(line, start - 1))) start--
  let end = charEnd(line, start)
  while (end <= col) {
    start = end
    end = charEnd(line, start)
  }
  return start
}

/** `col` moved right over `count` characters, at most to the end of the line. */
export function skipChars(line: string, col: number, count: number): number {
  let at = col
  for (let i = 0; i < count && at < line.length; i++) at = charEnd(line, at)
  return at
}

/** `col` moved left over `count` characters, at most to the start of the line. */
export function skipCharsBack(line: string, col: number, count: number): number {
  let at = Math.min(col, line.length)
  for (let i = 0; i < count && at > 0; i++) at = charStart(line, at - 1)
  return at
}

/** `text` without its last character. */
export function dropLastChar(text: string): string {
  return text.slice(0, charStart(text, text.length - 1))
}

/** Screen columns taken by the character that starts at `col`. */
export function charWidth(line: string, col: number, tabstop: number): number {
  const code = line.charCodeAt(col)
  if (code === 9) return tabstop
  if (code < 0x80 && charEnd(line, col) === col + 1) return 1
  return clusterWidth(clusterAt(line, col))
}

/** Screen columns before `col`. */
export function displayColumn(line: string, col: number, tabstop: number): number {
  let columns = 0
  for (let at = 0; at < col && at < line.length; at = charEnd(line, at)) {
    columns += charWidth(line, at, tabstop)
  }
  return columns
}

/** The start of the character drawn over screen column `column`, or the end of the line. */
export function columnAtDisplay(line: string, column: number, tabstop: number): number {
  let columns = 0
  for (let at = 0; at < line.length; at = charEnd(line, at)) {
    columns += charWidth(line, at, tabstop)
    if (columns > column) return at
  }
  return line.length
}
