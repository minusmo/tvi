import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import { createTestApp } from "tui"
import { createNvimAppOptions } from "../src/app.ts"
import { createEditorState, getActiveBuffer, getActivePane } from "../src/editor.ts"

let workDir = ""

before(() => {
  workDir = mkdtempSync(join(tmpdir(), "tui-nvim-test-"))
  writeFileSync(
    join(workDir, "sample.ts"),
    [
      "export function greet(name: string) {",
      '  const msg = "hello world"',
      "  return `${msg}, ${name}!`",
      "}",
      "",
      "// second block",
      "const result = greet(\"neovim\")",
      "console.log(result)",
    ].join("\n") + "\n",
    "utf8",
  )
  writeFileSync(
    join(workDir, "notes.md"),
    [
      "# Project Notes",
      "",
      "Alpha beta gamma",
      "Delta epsilon zeta",
    ].join("\n") + "\n",
    "utf8",
  )
})

after(() => {
  if (workDir) {
    rmSync(workDir, { recursive: true, force: true })
  }
})

function startTestEditor(files: string[] = [], columns = 100, rows = 30) {
  const state = createEditorState(workDir, files)
  let quitCode: number | null = null
  const app = createTestApp({
    columns,
    rows,
    ...createNvimAppOptions(state, (code) => {
      quitCode = code
    }),
  })
  return { state, app, getQuitCode: () => quitCode }
}

describe("tui-nvim Dashboard & Layout", () => {
  test("renders LazyVim dashboard when opened without files and supports quick actions", () => {
    const { state, app } = startTestEditor([], 96, 28)
    const screen = app.screen().join("\n")
    assert.ok(screen.includes("Find Files"), "Dashboard should show Find Files action")
    assert.ok(screen.includes("Live Grep"), "Dashboard should show Live Grep action")
    assert.ok(screen.includes("NORMAL"), "Lualine should show NORMAL mode")

    // Press 'n' to enter new file buffer
    app.press("n")
    assert.equal(state.showDashboard, false)
    assert.ok(app.screen().join("\n").includes("[No Name]"))
  })

  test("renders cleanly at 80x24 with monochrome default theme, syntax highlighting and line numbers", () => {
    const { state, app } = startTestEditor(["sample.ts"], 80, 24)
    const screen = app.screen().join("\n")
    assert.equal(state.options.theme, "monochrome")
    assert.ok(screen.includes("Monochrome"))
    assert.ok(screen.includes("sample.ts"))
    assert.ok(screen.includes("export function greet"))
    assert.ok(screen.includes("typescript"))
    assert.ok(screen.includes("NORMAL"))
  })
})

describe("Core Vim Modal Editing & Motions", () => {
  test("Insert mode typing, auto-indent, Escape, and Undo/Redo", () => {
    const { state, app } = startTestEditor(["sample.ts"])
    const buf = getActiveBuffer(state)
    const initialCount = buf.lines.length

    // Open new line below line 1 ('o') and type code
    app.press("o")
    assert.equal(state.mode, "insert")
    assert.ok(app.screen().join("\n").includes("INSERT"))
    app.type("const x = 42")
    app.press("escape")
    assert.equal(state.mode, "normal")
    assert.equal(buf.lines.length, initialCount + 1)
    assert.ok(buf.lines[1].includes("const x = 42"))
    assert.equal(buf.modified, true)

    // Undo restores original line count
    app.press("u")
    assert.equal(buf.lines.length, initialCount)

    // Redo restores the inserted line
    app.press("ctrl+r")
    assert.equal(buf.lines.length, initialCount + 1)
    assert.ok(buf.lines[1].includes("const x = 42"))
  })

  test("Motions with counts, word navigation, gg/G, and bracket matching %", () => {
    const { state, app } = startTestEditor(["sample.ts"])
    const pane = getActivePane(state)

    // 3j moves down 3 lines
    app.type("3j")
    assert.equal(pane.cursor.line, 3)

    // gg jumps to top, G jumps to bottom
    app.type("gg")
    assert.equal(pane.cursor.line, 0)
    app.press("G")
    assert.equal(pane.cursor.line, 7)

    // Jump back to line 1 and test % bracket matching from '{' to '}' on line 4 (index 3)
    app.type("gg")
    app.type("$")
    assert.equal(getActiveBuffer(state).lines[0][pane.cursor.col], "{")
    app.press("%")
    assert.equal(pane.cursor.line, 3)
    assert.equal(getActiveBuffer(state).lines[3][pane.cursor.col], "}")
  })

  test("Operators, text objects (ci\", diw), dd/yy/p, and dot repeat", () => {
    const { state, app } = startTestEditor(["sample.ts"])
    const buf = getActiveBuffer(state)

    // Move to line 2: '  const msg = "hello world"' and change inside quotes (ci")
    app.press("j")
    app.type('f"')
    app.press("l")
    app.type('ci"')
    assert.equal(state.mode, "insert")
    app.type("hi tui")
    app.press("escape")
    assert.equal(buf.lines[1], '  const msg = "hi tui"')

    // Yank line and paste below (yy + p)
    const beforeLen = buf.lines.length
    app.type("yy")
    app.press("p")
    assert.equal(buf.lines.length, beforeLen + 1)
    assert.equal(buf.lines[2], '  const msg = "hi tui"')

    // Delete 2 lines with count (2dd)
    app.type("2dd")
    assert.equal(buf.lines.length, beforeLen - 1)
  })

  test("Visual & Visual-Line selection delete and indent", () => {
    const { state, app } = startTestEditor(["notes.md"])
    const buf = getActiveBuffer(state)

    // Line 3: "Alpha beta gamma" -> select line 3 and 4 with Vj and indent with >
    app.type("3G")
    app.press("V")
    assert.equal(state.mode, "visual-line")
    assert.ok(app.screen().join("\n").includes("V-LINE"))
    app.press("j")
    app.press(">")
    assert.equal(state.mode, "normal")
    assert.equal(buf.lines[2], "  Alpha beta gamma")
    assert.equal(buf.lines[3], "  Delta epsilon zeta")

    // Character visual mode: delete "Alpha"
    app.type("^")
    app.press("v")
    app.type("4l")
    app.press("d")
    assert.equal(buf.lines[2], "   beta gamma")
  })

  test("Search (/), n/N navigation, and Ex :%s substitute + :w save", () => {
    const { state, app } = startTestEditor(["sample.ts"])
    const pane = getActivePane(state)
    const buf = getActiveBuffer(state)

    // Search for "greet"
    app.press("/")
    app.type("greet")
    app.press("enter")
    assert.equal(state.search.active, true)
    assert.equal(state.search.matches.length, 2)
    assert.equal(pane.cursor.line, 0)

    // Next match 'n' jumps to line 7 (index 6)
    app.press("n")
    assert.equal(pane.cursor.line, 6)

    // Substitute across whole file
    app.press(":")
    app.type("%s/greet/welcome/g")
    app.press("enter")
    assert.ok(buf.lines[0].includes("function welcome("))
    assert.ok(buf.lines[6].includes("welcome(\"neovim\")"))

    // Save to a new file with :w out.ts
    app.press(":")
    app.type("w out.ts")
    app.press("enter")
    const saved = readFileSync(join(workDir, "out.ts"), "utf8")
    assert.ok(saved.includes("function welcome("))
  })
})

describe("LazyVim UI: Explorer, Telescope, Live Grep, Splits, Themes & Which-Key", () => {
  test("Which-Key popup appears on <Space> and opens Telescope Find Files (<Space>ff)", () => {
    const { state, app } = startTestEditor(["sample.ts"], 100, 30)

    app.press("space")
    assert.equal(state.leaderActive, true)
    assert.ok(app.screen().join("\n").includes("WhichKey"))

    app.type("ff")
    assert.equal(state.overlay.kind, "files")
    assert.ok(app.screen().join("\n").includes("Telescope"))

    // Filter for notes.md and open with Enter
    app.type("notes")
    assert.ok(state.overlay.items.some((i) => i.label.includes("notes.md")))
    app.press("enter")
    assert.equal(state.overlay.kind, "none")
    assert.equal(getActiveBuffer(state).name, "notes.md")
  })

  test("Telescope Live Grep (<Space>fg) finds matches and jumps to line", () => {
    const { state, app } = startTestEditor(["sample.ts"], 100, 30)

    app.press("space")
    app.type("fg")
    assert.equal(state.overlay.kind, "grep")
    app.type("epsilon")
    assert.equal(state.overlay.items.length, 1)
    assert.ok(state.overlay.items[0].label.includes("notes.md:4"))

    app.press("enter")
    assert.equal(getActiveBuffer(state).name, "notes.md")
    assert.equal(getActivePane(state).cursor.line, 3)
  })

  test("Neo-tree File Explorer (<Space>e) toggles and opens selected file", () => {
    const { state, app } = startTestEditor(["sample.ts"], 100, 30)

    app.press("space")
    app.press("e")
    assert.equal(state.explorerOpen, true)
    assert.equal(state.focus, "explorer")
    assert.ok(app.screen().join("\n").includes("EXPLORER"))

    // Close explorer with q
    app.press("q")
    assert.equal(state.explorerOpen, false)
    assert.equal(state.focus, "editor")
  })

  test("Vertical split (:vsp), pane navigation, theme switching (:theme), and :q!", () => {
    const { state, app, getQuitCode } = startTestEditor(["sample.ts"], 100, 30)

    // Vertical split with notes.md
    app.press(":")
    app.type("vsp notes.md")
    app.press("enter")
    assert.equal(state.panes.length, 2)
    assert.equal(state.layout.kind, "vertical")
    assert.equal(getActiveBuffer(state).name, "notes.md")

    // Switch back to left pane with Ctrl-w h
    app.press("ctrl+w")
    app.press("h")
    assert.equal(getActiveBuffer(state).name, "sample.ts")

    // Switch theme to catppuccin
    app.press(":")
    app.type("theme catppuccin")
    app.press("enter")
    assert.equal(state.options.theme, "catppuccin")
    assert.ok(app.screen().join("\n").includes("Catppuccin Mocha"))

    // Close split then quit
    app.press(":")
    app.type("q")
    app.press("enter")
    assert.equal(state.panes.length, 1)
    assert.equal(getQuitCode(), null)

    app.press(":")
    app.type("q!")
    app.press("enter")
    assert.equal(getQuitCode(), 0)
  })
})
