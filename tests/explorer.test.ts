import assert from "node:assert/strict"
import { mkdirSync, utimesSync } from "node:fs"
import { after, before, describe, test } from "node:test"
import { createWorkspace, startEditor } from "./helpers.ts"

const ws = createWorkspace("tui-nvim-explorer-")

before(() => {
  mkdirSync(ws.path("beta-dir"))
  mkdirSync(ws.path("alpha-dir"))
  ws.put("zebra.txt", "1234567890\n") // 11 bytes, .txt
  ws.put("apple.ts", "x\n") // 2 bytes, .ts
  ws.put("middle.md", "12345\n") // 6 bytes, .md
  ws.put("banana.json", "12345678901234567890\n") // 21 bytes, .json

  // Deterministic modification times (oldest -> newest):
  // apple.ts (1000) < zebra.txt (2000) < banana.json (3000) < middle.md (4000)
  utimesSync(ws.path("apple.ts"), 1000, 1000)
  utimesSync(ws.path("zebra.txt"), 2000, 2000)
  utimesSync(ws.path("banana.json"), 3000, 3000)
  utimesSync(ws.path("middle.md"), 4000, 4000)
  utimesSync(ws.path("alpha-dir"), 1500, 1500)
  utimesSync(ws.path("beta-dir"), 2500, 2500)
})

after(() => ws.remove())

function entryNames(entries: { name: string }[]): string[] {
  return entries.map((e) => e.name)
}

describe("File Explorer navigation (g/G/counts) and sorting", () => {
  test("g, gg, G, <N>G, counts, and Home/End move the explorer cursor", () => {
    const { state, app } = startEditor(ws.dir, ["apple.ts"], 100, 30)
    app.press("space")
    app.press("e")
    assert.equal(state.focus, "explorer")
    assert.equal(state.explorerEntries.length, 6)
    assert.equal(state.explorerSelected, 0)

    // G jumps to last entry
    app.press("G")
    assert.equal(state.explorerSelected, 5)
    assert.equal(state.explorerEntries[state.explorerSelected].name, "zebra.txt")

    // g jumps immediately to first entry
    app.press("g")
    assert.equal(state.explorerSelected, 0)
    assert.equal(state.explorerEntries[state.explorerSelected].name, "alpha-dir")

    // gg also lands on first entry from middle
    app.type("3j")
    assert.equal(state.explorerSelected, 3)
    app.type("gg")
    assert.equal(state.explorerSelected, 0)

    // <N>G jumps to 1-based index N
    app.type("4G")
    assert.equal(state.explorerSelected, 3)

    // Counted k moves up
    app.type("2k")
    assert.equal(state.explorerSelected, 1)

    // End / Home keys
    app.press("end")
    assert.equal(state.explorerSelected, 5)
    app.press("home")
    assert.equal(state.explorerSelected, 0)
  })

  test("sorts by name, type, modified time, size, reverse (O / or), and cycle (oo)", () => {
    const { state, app } = startEditor(ws.dir, ["apple.ts"], 100, 30)
    app.press("space")
    app.press("e")

    // Default: name ascending, directories first
    assert.equal(state.explorerSortBy, "name")
    assert.equal(state.explorerSortDir, "asc")
    assert.deepEqual(entryNames(state.explorerEntries), [
      "alpha-dir",
      "beta-dir",
      "apple.ts",
      "banana.json",
      "middle.md",
      "zebra.txt",
    ])
    assert.ok(app.screen().join("\n").includes("name↑"))

    // Select apple.ts before sorting so we verify selection follows the file
    app.type("3G")
    assert.equal(state.explorerEntries[state.explorerSelected].name, "apple.ts")

    // Press 'o' to open inline sort menu
    app.press("o")
    assert.equal(state.explorerSortMenu, true)
    assert.ok(app.screen().join("\n").includes("Sort:"))

    // 's' -> sort by size descending (largest files first)
    app.press("s")
    assert.equal(state.explorerSortMenu, false)
    assert.equal(state.explorerSortBy, "size")
    assert.equal(state.explorerSortDir, "desc")
    assert.deepEqual(
      entryNames(state.explorerEntries.filter((e) => !e.isDir)),
      ["banana.json", "zebra.txt", "middle.md", "apple.ts"],
    )
    assert.equal(state.explorerEntries[state.explorerSelected].name, "apple.ts")
    assert.ok(app.screen().join("\n").includes("size↓"))

    // 'O' reverses direction to size ascending (smallest files first)
    app.press("O")
    assert.equal(state.explorerSortDir, "asc")
    assert.deepEqual(
      entryNames(state.explorerEntries.filter((e) => !e.isDir)),
      ["apple.ts", "middle.md", "zebra.txt", "banana.json"],
    )
    assert.equal(state.explorerEntries[state.explorerSelected].name, "apple.ts")

    // 'om' -> sort by modified time descending (newest first)
    app.type("om")
    assert.equal(state.explorerSortBy, "modified")
    assert.equal(state.explorerSortDir, "desc")
    assert.deepEqual(entryNames(state.explorerEntries), [
      "beta-dir",
      "alpha-dir",
      "middle.md",
      "banana.json",
      "zebra.txt",
      "apple.ts",
    ])
    assert.ok(app.screen().join("\n").includes("mod↓"))

    // 'ot' -> sort by extension/type ascending (.json, .md, .ts, .txt)
    app.type("ot")
    assert.equal(state.explorerSortBy, "type")
    assert.equal(state.explorerSortDir, "asc")
    assert.deepEqual(
      entryNames(state.explorerEntries.filter((e) => !e.isDir)),
      ["banana.json", "middle.md", "apple.ts", "zebra.txt"],
    )

    // 'or' -> reverse direction to desc
    app.type("or")
    assert.equal(state.explorerSortDir, "desc")
    assert.deepEqual(
      entryNames(state.explorerEntries.filter((e) => !e.isDir)),
      ["zebra.txt", "apple.ts", "middle.md", "banana.json"],
    )

    // 'oo' -> cycle from type -> modified
    app.type("oo")
    assert.equal(state.explorerSortBy, "modified")

    // 'on' -> back to name ascending
    app.type("on")
    assert.equal(state.explorerSortBy, "name")
    assert.equal(state.explorerSortDir, "asc")
    // Pressing 'on' again toggles name descending
    app.type("on")
    assert.equal(state.explorerSortBy, "name")
    assert.equal(state.explorerSortDir, "desc")
    assert.deepEqual(entryNames(state.explorerEntries), [
      "beta-dir",
      "alpha-dir",
      "zebra.txt",
      "middle.md",
      "banana.json",
      "apple.ts",
    ])
  })
})
