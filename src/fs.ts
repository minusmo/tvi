import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, extname, join, relative, resolve } from "node:path"
import type { ExplorerEntry, ExplorerSortBy, ExplorerSortDir, GrepMatch } from "./types.ts"

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".cache",
  "target",
  "__pycache__",
  ".venv",
  "coverage",
])

export function detectFiletype(filePath: string | null): string {
  if (!filePath) {
    return "text"
  }
  const base = basename(filePath).toLowerCase()
  if (base === "makefile") return "make"
  if (base === "dockerfile") return "docker"
  const ext = extname(base)
  switch (ext) {
    case ".ts":
    case ".mts":
    case ".cts":
      return "typescript"
    case ".tsx":
      return "typescriptreact"
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript"
    case ".jsx":
      return "javascriptreact"
    case ".json":
    case ".jsonc":
      return "json"
    case ".md":
    case ".mdx":
      return "markdown"
    case ".py":
      return "python"
    case ".rs":
      return "rust"
    case ".go":
      return "go"
    case ".c":
    case ".h":
      return "c"
    case ".cc":
    case ".cpp":
    case ".hpp":
      return "cpp"
    case ".lua":
      return "lua"
    case ".sh":
    case ".bash":
    case ".zsh":
      return "sh"
    case ".css":
    case ".scss":
      return "css"
    case ".html":
    case ".htm":
      return "html"
    case ".yml":
    case ".yaml":
      return "yaml"
    case ".toml":
      return "toml"
    case ".vim":
      return "vim"
    default:
      return "text"
  }
}

export function fileIcon(name: string, isDir: boolean, expanded = false): string {
  if (isDir) {
    return expanded ? "▾" : "▸"
  }
  const ext = extname(name).toLowerCase()
  switch (ext) {
    case ".ts":
    case ".tsx":
      return "TS"
    case ".js":
    case ".jsx":
      return "JS"
    case ".json":
      return "{}"
    case ".md":
    case ".mdx":
      return "MD"
    case ".py":
      return "PY"
    case ".rs":
      return "RS"
    case ".go":
      return "GO"
    case ".lua":
      return "LU"
    case ".sh":
      return "$_"
    case ".css":
      return "##"
    case ".html":
      return "<>"
    default:
      return "··"
  }
}

export type LineEnding = "\n" | "\r\n"

export interface LoadedFile {
  lines: string[]
  eol: LineEnding
  exists: boolean
  /** The file's version on disk when it was read. See `fileStamp`. */
  stamp: string | null
  /** Set when `lines` isn't exactly what the file holds, so writing them back would damage it. */
  error: string | null
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Changes when a file does. Null when there is no file to read. */
export function fileStamp(filePath: string): string | null {
  try {
    const stat = statSync(filePath)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return null
  }
}

export function readFileLines(filePath: string): LoadedFile {
  const full = resolve(filePath)
  const failed = (error: string): LoadedFile => ({ lines: [""], eol: "\n", exists: true, stamp: null, error })
  if (!existsSync(full)) {
    return { lines: [""], eol: "\n", exists: false, stamp: null, error: null }
  }
  try {
    if (statSync(full).isDirectory()) {
      return failed(`"${filePath}" is a directory`)
    }
    const stamp = fileStamp(full)
    const data = readFileSync(full)
    const raw = data.toString("utf8")
    const lines = raw.split("\n")
    if (lines.length > 1 && lines[lines.length - 1] === "") {
      lines.pop()
    }
    // Only a file that breaks every line with CRLF is a CRLF file. Otherwise each \r stays in its line.
    const breaks = raw.endsWith("\n") ? lines.length : lines.length - 1
    const crlf = breaks > 0 && lines.every((line, i) => line.endsWith("\r") === i < breaks)
    return {
      lines: crlf ? lines.map((line, i) => (i < breaks ? line.slice(0, -1) : line)) : lines,
      eol: crlf ? "\r\n" : "\n",
      exists: true,
      stamp,
      error: Buffer.from(raw, "utf8").equals(data) ? null : `"${basename(full)}" isn't UTF-8 text, so it's read-only`,
    }
  } catch (err) {
    return failed(errorText(err))
  }
}

export function writeFileLines(
  filePath: string,
  lines: string[],
  eol: LineEnding = "\n",
): { bytes: number; stamp: string | null; error: string | null } {
  const full = resolve(filePath)
  try {
    const dir = dirname(full)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    const content = lines.join(eol) + eol
    writeFileSync(full, content, "utf8")
    return { bytes: Buffer.byteLength(content, "utf8"), stamp: fileStamp(full), error: null }
  } catch (err) {
    return { bytes: 0, stamp: null, error: errorText(err) }
  }
}

/** Makes an empty file. Leaves a file that's already there alone. */
export function createFile(filePath: string): { created: boolean; error: string | null } {
  const full = resolve(filePath)
  if (existsSync(full)) {
    return { created: false, error: null }
  }
  try {
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, "", { encoding: "utf8", flag: "wx" })
    return { created: true, error: null }
  } catch (err) {
    return { created: false, error: errorText(err) }
  }
}

/** A path as the user types it: relative to `cwd`, with a leading ~ for the home directory. */
export function resolveUserPath(cwd: string, input: string): string {
  if (input === "~" || input.startsWith("~/")) {
    return join(homedir(), input.slice(1))
  }
  return resolve(cwd, input)
}

interface RawExplorerItem {
  name: string
  full: string
  ext: string
  size: number
  mtimeMs: number
}

function compareText(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  if (al < bl) return -1
  if (al > bl) return 1
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function compareExplorerItems(
  a: RawExplorerItem,
  b: RawExplorerItem,
  sortBy: ExplorerSortBy,
  sortDir: ExplorerSortDir,
): number {
  let diff = 0
  if (sortBy === "type") {
    diff = compareText(a.ext, b.ext)
  } else if (sortBy === "modified") {
    diff = a.mtimeMs - b.mtimeMs
  } else if (sortBy === "size") {
    diff = a.size - b.size
  } else {
    diff = compareText(a.name, b.name)
  }
  if (diff !== 0) {
    return sortDir === "asc" ? diff : -diff
  }
  return compareText(a.name, b.name)
}

export function buildExplorerEntries(
  rootDir: string,
  expanded: Set<string>,
  sortBy: ExplorerSortBy = "name",
  sortDir: ExplorerSortDir = "asc",
  maxDepth = 6,
): ExplorerEntry[] {
  const entries: ExplorerEntry[] = []
  const visit = (dir: string, depth: number) => {
    if (depth > maxDepth) {
      return
    }
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    const dirs: RawExplorerItem[] = []
    const files: RawExplorerItem[] = []
    for (const name of names) {
      if (name === "." || name === "..") continue
      if (IGNORED_DIRS.has(name)) continue
      const full = join(dir, name)
      let isDir = false
      let size = 0
      let mtimeMs = 0
      try {
        const st = statSync(full)
        isDir = st.isDirectory()
        size = st.size
        mtimeMs = st.mtimeMs
      } catch {
        continue
      }
      const item: RawExplorerItem = {
        name,
        full,
        ext: isDir ? "" : extname(name).toLowerCase(),
        size,
        mtimeMs,
      }
      if (isDir) {
        dirs.push(item)
      } else {
        files.push(item)
      }
    }
    dirs.sort((a, b) => compareExplorerItems(a, b, sortBy, sortDir))
    files.sort((a, b) => compareExplorerItems(a, b, sortBy, sortDir))

    for (const d of dirs) {
      const isExpanded = expanded.has(d.full)
      entries.push({
        path: d.full,
        name: d.name,
        isDir: true,
        depth,
        expanded: isExpanded,
        size: d.size,
        mtimeMs: d.mtimeMs,
      })
      if (isExpanded) {
        visit(d.full, depth + 1)
      }
    }
    for (const f of files) {
      entries.push({
        path: f.full,
        name: f.name,
        isDir: false,
        depth,
        expanded: false,
        size: f.size,
        mtimeMs: f.mtimeMs,
      })
    }
  }
  visit(resolve(rootDir), 0)
  return entries
}

export function listProjectFiles(rootDir: string, limit = 1500): string[] {
  const results: string[] = []
  const root = resolve(rootDir)
  const queue: string[] = [root]
  let head = 0

  while (head < queue.length && results.length < limit) {
    const dir = queue[head]
    head++
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    names.sort((a, b) => a.localeCompare(b))
    for (const name of names) {
      if (IGNORED_DIRS.has(name)) continue
      if (name.startsWith(".") && name !== ".env" && name !== ".gitignore") continue
      const full = join(dir, name)
      let isDir = false
      try {
        isDir = statSync(full).isDirectory()
      } catch {
        continue
      }
      if (isDir) {
        queue.push(full)
      } else {
        results.push(relative(root, full))
        if (results.length >= limit) break
      }
    }
  }
  return results
}

export function grepProjectFiles(
  rootDir: string,
  files: string[],
  query: string,
  maxMatches = 200,
): GrepMatch[] {
  const trimmed = query.trim()
  if (trimmed.length === 0) {
    return []
  }
  const hasUpper = trimmed !== trimmed.toLowerCase()
  const needle = hasUpper ? trimmed : trimmed.toLowerCase()
  const root = resolve(rootDir)
  const matches: GrepMatch[] = []

  for (const relPath of files) {
    if (matches.length >= maxMatches) break
    const full = join(root, relPath)
    let raw: string
    try {
      const st = statSync(full)
      if (st.size > 256 * 1024) continue
      raw = readFileSync(full, "utf8")
    } catch {
      continue
    }
    if (raw.includes("\0")) continue
    const lines = raw.split("\n")
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const hay = hasUpper ? line : line.toLowerCase()
      const idx = hay.indexOf(needle)
      if (idx !== -1) {
        matches.push({
          path: full,
          relPath,
          line: i,
          col: idx,
          text: line.trim(),
        })
        if (matches.length >= maxMatches) break
      }
    }
  }
  return matches
}

export function formatDisplayPath(cwd: string, filePath: string | null): string {
  if (!filePath) {
    return "[No Name]"
  }
  const rel = relative(cwd, filePath)
  if (rel && !rel.startsWith("..")) {
    return rel
  }
  return filePath
}
