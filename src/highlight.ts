import type { SyntaxToken, ThemePalette } from "./types.ts"

const TS_KEYWORDS = new Set([
  "import", "export", "from", "default", "as", "type", "interface", "enum",
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "class", "extends", "implements",
  "new", "this", "super", "try", "catch", "finally", "throw", "async", "await",
  "yield", "typeof", "instanceof", "in", "of", "void", "delete", "readonly",
  "public", "private", "protected", "static", "abstract", "declare", "namespace",
  "keyof", "infer", "satisfies", "module",
])

const PY_KEYWORDS = new Set([
  "def", "class", "import", "from", "as", "return", "if", "elif", "else",
  "for", "while", "break", "continue", "pass", "try", "except", "finally",
  "raise", "with", "yield", "lambda", "and", "or", "not", "in", "is",
  "global", "nonlocal", "assert", "del", "async", "await", "match", "case",
])

const RS_KEYWORDS = new Set([
  "fn", "let", "mut", "const", "static", "struct", "enum", "impl", "trait",
  "type", "pub", "mod", "use", "crate", "super", "self", "Self", "if", "else",
  "match", "for", "while", "loop", "break", "continue", "return", "where",
  "as", "in", "ref", "move", "async", "await", "unsafe", "extern", "dyn",
])

const GO_KEYWORDS = new Set([
  "package", "import", "func", "var", "const", "type", "struct", "interface",
  "map", "chan", "return", "if", "else", "for", "range", "switch", "case",
  "default", "break", "continue", "goto", "fallthrough", "defer", "go", "select",
])

const LUA_KEYWORDS = new Set([
  "local", "function", "end", "if", "then", "else", "elseif", "for", "while",
  "do", "repeat", "until", "return", "break", "and", "or", "not", "in",
])

const C_KEYWORDS = new Set([
  "int", "char", "void", "float", "double", "long", "short", "unsigned", "signed",
  "struct", "union", "enum", "typedef", "const", "static", "extern", "inline",
  "if", "else", "for", "while", "do", "switch", "case", "default", "break",
  "continue", "return", "sizeof", "class", "namespace", "template", "typename",
  "public", "private", "protected", "virtual", "override", "auto", "nullptr",
])

const SH_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
  "until", "case", "esac", "function", "return", "exit", "export", "local",
  "readonly", "set", "unset", "shift", "source", "echo",
])

const CONSTANTS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity",
  "True", "False", "None", "nil", "NULL", "Some", "Ok", "Err",
])

const BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "unknown", "never", "any", "object", "symbol", "bigint",
  "Array", "Map", "Set", "Record", "Promise", "Partial", "Readonly", "Pick", "Omit",
  "Error", "Date", "RegExp", "Buffer", "Uint8Array", "Uint32Array", "Int32Array",
  "Vec", "Option", "Result", "String", "usize", "isize", "i32", "u32", "i64", "u64", "f64", "bool",
  "int", "float", "str", "list", "dict", "tuple", "byte", "rune", "error",
])

function keywordsFor(filetype: string): Set<string> {
  switch (filetype) {
    case "typescript":
    case "typescriptreact":
    case "javascript":
    case "javascriptreact":
      return TS_KEYWORDS
    case "python":
      return PY_KEYWORDS
    case "rust":
      return RS_KEYWORDS
    case "go":
      return GO_KEYWORDS
    case "lua":
      return LUA_KEYWORDS
    case "c":
    case "cpp":
      return C_KEYWORDS
    case "sh":
      return SH_KEYWORDS
    default:
      return TS_KEYWORDS
  }
}

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  )
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57)
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  )
}

export function tokenizeLine(line: string, filetype: string): SyntaxToken[] {
  const len = line.length
  if (len === 0) {
    return []
  }

  if (filetype === "markdown") {
    return tokenizeMarkdown(line)
  }

  if (filetype === "json") {
    return tokenizeJson(line)
  }

  if (filetype === "text") {
    return [{ start: 0, end: len, kind: "plain" }]
  }

  const tokens: SyntaxToken[] = []
  const kw = keywordsFor(filetype)
  const hashComment = filetype === "python" || filetype === "sh" || filetype === "yaml" || filetype === "toml"
  const dashComment = filetype === "lua"
  const slashComment = !hashComment && !dashComment

  let i = 0
  while (i < len) {
    const ch = line.charCodeAt(i)

    // Whitespace
    if (ch === 32 || ch === 9) {
      const start = i
      while (i < len && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) {
        i++
      }
      tokens.push({ start, end: i, kind: "plain" })
      continue
    }

    // Comments
    if (
      (slashComment && ch === 47 && i + 1 < len && line.charCodeAt(i + 1) === 47) ||
      (hashComment && ch === 35) ||
      (dashComment && ch === 45 && i + 1 < len && line.charCodeAt(i + 1) === 45)
    ) {
      tokens.push({ start: i, end: len, kind: "comment" })
      break
    }

    // Block comment inline /* ... */
    if (slashComment && ch === 47 && i + 1 < len && line.charCodeAt(i + 1) === 42) {
      const start = i
      i += 2
      while (i + 1 < len && !(line.charCodeAt(i) === 42 && line.charCodeAt(i + 1) === 47)) {
        i++
      }
      i = i + 1 < len ? i + 2 : len
      tokens.push({ start, end: i, kind: "comment" })
      continue
    }

    // Preprocessor directive in C/C++
    if ((filetype === "c" || filetype === "cpp") && ch === 35) {
      const start = i
      i++
      while (i < len && isIdentPart(line.charCodeAt(i))) i++
      tokens.push({ start, end: i, kind: "keyword" })
      continue
    }

    // Strings: ", ', `
    if (ch === 34 || ch === 39 || ch === 96) {
      const quote = ch
      const start = i
      i++
      while (i < len) {
        const c = line.charCodeAt(i)
        if (c === 92 && i + 1 < len) {
          i += 2
          continue
        }
        i++
        if (c === quote) {
          break
        }
      }
      tokens.push({ start, end: i, kind: "string" })
      continue
    }

    // Numbers
    if (isDigit(ch)) {
      const start = i
      if (ch === 48 && i + 1 < len && (line.charCodeAt(i + 1) === 120 || line.charCodeAt(i + 1) === 88)) {
        i += 2
        while (i < len && (isHexDigit(line.charCodeAt(i)) || line.charCodeAt(i) === 95)) {
          i++
        }
      } else {
        while (
          i < len &&
          (isDigit(line.charCodeAt(i)) || line.charCodeAt(i) === 46 || line.charCodeAt(i) === 95)
        ) {
          i++
        }
      }
      tokens.push({ start, end: i, kind: "number" })
      continue
    }

    // Identifiers, keywords, types, functions
    if (isIdentStart(ch)) {
      const start = i
      i++
      while (i < len && isIdentPart(line.charCodeAt(i))) {
        i++
      }
      const word = line.slice(start, i)
      let kind: SyntaxToken["kind"] = "plain"
      if (kw.has(word)) {
        kind = "keyword"
      } else if (CONSTANTS.has(word)) {
        kind = "constant"
      } else if (BUILTIN_TYPES.has(word)) {
        kind = "type"
      } else {
        // Peek ahead for '(' -> function call or definition
        let j = i
        while (j < len && line.charCodeAt(j) === 32) j++
        if (j < len && line.charCodeAt(j) === 40) {
          kind = "function"
        } else if (start > 0 && line.charCodeAt(start - 1) === 46) {
          kind = "property"
        } else if (word.charCodeAt(0) >= 65 && word.charCodeAt(0) <= 90) {
          kind = "type"
        }
      }
      tokens.push({ start, end: i, kind })
      continue
    }

    // Operators and punctuation
    if (
      ch === 61 || ch === 43 || ch === 45 || ch === 42 || ch === 47 ||
      ch === 37 || ch === 33 || ch === 60 || ch === 62 || ch === 38 ||
      ch === 124 || ch === 63 || ch === 58
    ) {
      tokens.push({ start: i, end: i + 1, kind: "operator" })
      i++
      continue
    }

    if (
      ch === 40 || ch === 41 || ch === 123 || ch === 125 ||
      ch === 91 || ch === 93 || ch === 44 || ch === 46 || ch === 59
    ) {
      tokens.push({ start: i, end: i + 1, kind: "punctuation" })
      i++
      continue
    }

    tokens.push({ start: i, end: i + 1, kind: "plain" })
    i++
  }

  return tokens
}

function tokenizeJson(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = []
  const len = line.length
  let i = 0
  while (i < len) {
    const ch = line.charCodeAt(i)
    if (ch === 32 || ch === 9) {
      const start = i
      while (i < len && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++
      tokens.push({ start, end: i, kind: "plain" })
      continue
    }
    if (ch === 34) {
      const start = i
      i++
      while (i < len) {
        const c = line.charCodeAt(i)
        if (c === 92 && i + 1 < len) {
          i += 2
          continue
        }
        i++
        if (c === 34) break
      }
      let j = i
      while (j < len && line.charCodeAt(j) === 32) j++
      const isKey = j < len && line.charCodeAt(j) === 58
      tokens.push({ start, end: i, kind: isKey ? "property" : "string" })
      continue
    }
    if (isDigit(ch) || (ch === 45 && i + 1 < len && isDigit(line.charCodeAt(i + 1)))) {
      const start = i
      i++
      while (i < len && (isDigit(line.charCodeAt(i)) || line.charCodeAt(i) === 46)) i++
      tokens.push({ start, end: i, kind: "number" })
      continue
    }
    if (isIdentStart(ch)) {
      const start = i
      while (i < len && isIdentPart(line.charCodeAt(i))) i++
      const word = line.slice(start, i)
      tokens.push({ start, end: i, kind: CONSTANTS.has(word) ? "constant" : "plain" })
      continue
    }
    tokens.push({ start: i, end: i + 1, kind: "punctuation" })
    i++
  }
  return tokens
}

function tokenizeMarkdown(line: string): SyntaxToken[] {
  const len = line.length
  const trimmed = line.trimStart()
  if (trimmed.startsWith("#")) {
    return [{ start: 0, end: len, kind: "function" }]
  }
  if (trimmed.startsWith("```")) {
    return [{ start: 0, end: len, kind: "comment" }]
  }
  if (trimmed.startsWith("> ")) {
    return [{ start: 0, end: len, kind: "comment" }]
  }
  const tokens: SyntaxToken[] = []
  let i = 0
  while (i < len) {
    const ch = line.charCodeAt(i)
    if (ch === 96) {
      const start = i
      i++
      while (i < len && line.charCodeAt(i) !== 96) i++
      if (i < len) i++
      tokens.push({ start, end: i, kind: "string" })
      continue
    }
    if (ch === 42 && i + 1 < len && line.charCodeAt(i + 1) === 42) {
      const start = i
      i += 2
      while (i + 1 < len && !(line.charCodeAt(i) === 42 && line.charCodeAt(i + 1) === 42)) i++
      i = i + 1 < len ? i + 2 : len
      tokens.push({ start, end: i, kind: "keyword" })
      continue
    }
    const start = i
    i++
    while (i < len && line.charCodeAt(i) !== 96 && line.charCodeAt(i) !== 42) i++
    tokens.push({ start, end: i, kind: "plain" })
  }
  return tokens
}

export function tokenColor(kind: SyntaxToken["kind"], theme: ThemePalette): `#${string}` {
  switch (kind) {
    case "keyword":
      return theme.syntaxKeyword
    case "string":
      return theme.syntaxString
    case "number":
      return theme.syntaxNumber
    case "comment":
      return theme.syntaxComment
    case "function":
      return theme.syntaxFunction
    case "type":
      return theme.syntaxType
    case "operator":
      return theme.syntaxOperator
    case "property":
      return theme.syntaxProperty
    case "constant":
      return theme.syntaxConstant
    case "punctuation":
      return theme.syntaxPunctuation
    default:
      return theme.fg
  }
}
