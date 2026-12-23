import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, join, relative, resolve } from "node:path"
import type { ExplorerEntry, GrepMatch } from "./types.ts"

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

export function readFileLines(filePath: string): { lines: string[]; exists: boolean; error: string | null } {
  const full = resolve(filePath)
  if (!existsSync(full)) {
    return { lines: [""], exists: false, error: null }
  }
  try {
    const stat = statSync(full)
    if (stat.isDirectory()) {
      return { lines: [""], exists: true, error: `"${filePath}" is a directory` }
    }
    const raw = readFileSync(full, "utf8")
    const normalized = raw.replace(/\r\n/g, "\n")
    const lines = normalized.split("\n")
    if (lines.length > 1 && lines[lines.length - 1] === "") {
      lines.pop()
    }
    if (lines.length === 0) {
      lines.push("")
    }
    return { lines, exists: true, error: null }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { lines: [""], exists: false, error: msg }
  }
}

export function writeFileLines(filePath: string, lines: string[]): { bytes: number; error: string | null } {
  const full = resolve(filePath)
  try {
    const dir = dirname(full)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    const content = lines.join("\n") + "\n"
    writeFileSync(full, content, "utf8")
    return { bytes: Buffer.byteLength(content, "utf8"), error: null }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { bytes: 0, error: msg }
  }
}

export function buildExplorerEntries(rootDir: string, expanded: Set<string>, maxDepth = 6): ExplorerEntry[] {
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
    const dirs: { name: string; full: string }[] = []
    const files: { name: string; full: string }[] = []
    for (const name of names) {
      if (name === "." || name === "..") continue
      if (IGNORED_DIRS.has(name)) continue
      const full = join(dir, name)
      let isDir = false
      try {
        isDir = statSync(full).isDirectory()
      } catch {
        continue
      }
      if (isDir) {
        dirs.push({ name, full })
      } else {
        files.push({ name, full })
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name))
    files.sort((a, b) => a.name.localeCompare(b.name))

    for (const d of dirs) {
      const isExpanded = expanded.has(d.full)
      entries.push({
        path: d.full,
        name: d.name,
        isDir: true,
        depth,
        expanded: isExpanded,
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
