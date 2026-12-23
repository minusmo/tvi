import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync } from "node:fs"
import { after, describe, test } from "node:test"
import { getActiveBuffer } from "../src/editor.ts"
import { createWorkspace, startEditor } from "./helpers.ts"

const ws = createWorkspace("tui-nvim-files-")
after(() => ws.remove())

const isRoot = process.getuid?.() === 0

describe("Files are never lost or silently changed", () => {
  test("creating an existing file from the explorer opens it instead of emptying it", () => {
    ws.put("keep.txt", "precious\n")
    const { state, app, keys } = startEditor(ws.dir)
    keys("e", "a")
    app.type("keep.txt")
    app.press("enter")
    assert.equal(ws.text("keep.txt"), "precious\n")
    assert.deepEqual(getActiveBuffer(state).lines, ["precious"])
  })

  test("creating a new file from the explorer makes an empty file, in new folders too", () => {
    const { state, app, keys } = startEditor(ws.dir)
    keys("e", "a")
    app.type("made/new.txt")
    app.press("enter")
    assert.equal(ws.text("made/new.txt"), "")
    assert.equal(getActiveBuffer(state).name, "new.txt")
  })

  test("a file the explorer can't create is reported", () => {
    ws.put("plain.txt", "x\n")
    const { state, app, keys } = startEditor(ws.dir)
    keys("e", "a")
    app.type("plain.txt/child.txt")
    app.press("enter")
    assert.equal(state.message?.kind, "error")
    assert.equal(ws.text("plain.txt"), "x\n")
  })

  test(":wq keeps running while another buffer has unsaved changes", () => {
    ws.put("a.txt", "aa\n")
    ws.put("b.txt", "bb\n")
    const { state, keys, ex, quitCode } = startEditor(ws.dir, ["a.txt", "b.txt"])
    keys("x")
    ex("bn")
    keys("x")
    ex("wq")
    assert.equal(ws.text("b.txt"), "b\n")
    assert.equal(quitCode(), null)
    assert.match(state.message?.text ?? "", /E37.*a\.txt/)
    ex("wqa")
    assert.equal(ws.text("a.txt"), "a\n")
    assert.equal(quitCode(), 0)
  })

  test(":wa writes every changed buffer and :wqa stays open when one can't be written", () => {
    ws.put("wa1.txt", "11\n")
    ws.put("wa2.txt", "22\n")
    const { state, app, keys, ex, quitCode } = startEditor(ws.dir, ["wa1.txt", "wa2.txt"])
    keys("x")
    ex("bn")
    keys("x")
    ex("wa")
    assert.equal(ws.text("wa1.txt") + ws.text("wa2.txt"), "1\n2\n")
    assert.ok(state.buffers.every((b) => !b.modified))
    ex("enew")
    app.press("i")
    app.type("no name")
    app.press("escape")
    ex("wqa")
    assert.equal(quitCode(), null)
  })

  test(":wq! doesn't quit when the write fails", { skip: isRoot }, () => {
    ws.put("locked.txt", "locked\n")
    chmodSync(ws.path("locked.txt"), 0o444)
    const { state, keys, ex, quitCode } = startEditor(ws.dir, ["locked.txt"])
    keys("x")
    ex("wq!")
    assert.equal(quitCode(), null)
    assert.equal(state.message?.kind, "error")
  })

  test("a file that couldn't be read is never overwritten", { skip: isRoot }, () => {
    ws.put("secret.txt", "secret\n")
    chmodSync(ws.path("secret.txt"), 0o200)
    const { state, ex } = startEditor(ws.dir, ["secret.txt"])
    assert.equal(state.message?.kind, "error")
    ex("w")
    ex("w!")
    chmodSync(ws.path("secret.txt"), 0o600)
    assert.equal(ws.text("secret.txt"), "secret\n")
  })

  test("a directory opens read-only with an error", () => {
    mkdirSync(ws.path("folder"))
    const { state, app } = startEditor(ws.dir, ["folder"])
    assert.match(state.message?.text ?? "", /is a directory/)
    assert.ok(app.screen().join("\n").includes("[RO]"))
  })

  test("a file that isn't UTF-8 is never rewritten", () => {
    // F0 9F 98 decodes to one U+FFFD, which is also three bytes, so comparing sizes isn't enough.
    const data = Uint8Array.from([0x61, 0xf0, 0x9f, 0x98, 0x0a])
    ws.put("image.bin", data)
    const { state, ex } = startEditor(ws.dir, ["image.bin"])
    assert.match(state.message?.text ?? "", /UTF-8/)
    ex("w")
    ex("w!")
    assert.deepEqual([...ws.bytes("image.bin")], [...data])
    assert.equal(state.message?.kind, "error")
  })

  test("CRLF, mixed line endings, and a BOM survive an edit", () => {
    ws.put("crlf.txt", "xone\r\ntwo\r\n")
    ws.put("mixed.txt", "xone\r\ntwo\n")
    ws.put("bom.txt", "\ufeffone\n")
    for (const name of ["crlf.txt", "mixed.txt"]) {
      const { keys, ex } = startEditor(ws.dir, [name])
      keys("x")
      ex("w")
    }
    const bom = startEditor(ws.dir, ["bom.txt"])
    bom.ex("w")
    assert.equal(ws.text("crlf.txt"), "one\r\ntwo\r\n")
    assert.equal(ws.text("mixed.txt"), "one\r\ntwo\n")
    assert.equal(ws.text("bom.txt"), "\ufeffone\n")
  })

  test(":w <file> refuses to replace another file, and :w! <file> writes a copy", () => {
    ws.put("one.txt", "one\n")
    ws.put("two.txt", "two\n")
    const { state, ex } = startEditor(ws.dir, ["one.txt"])
    ex("w two.txt")
    assert.equal(ws.text("two.txt"), "two\n")
    assert.match(state.message?.text ?? "", /E13/)
    ex("w! two.txt")
    assert.equal(ws.text("two.txt"), "one\n")
    assert.equal(getActiveBuffer(state).name, "one.txt", "writing a copy keeps editing the original")
  })

  test(":w <file> can't write over a file that another buffer holds", () => {
    ws.put("held1.txt", "1\n")
    ws.put("held2.txt", "2\n")
    const { state, ex } = startEditor(ws.dir, ["held1.txt", "held2.txt"])
    ex("w! held2.txt")
    assert.equal(ws.text("held2.txt"), "2\n")
    assert.match(state.message?.text ?? "", /E139/)
  })

  test(":w <file> names an unnamed buffer", () => {
    const { state, app, ex } = startEditor(ws.dir)
    app.press("n")
    app.press("i")
    app.type("hi")
    app.press("escape")
    ex("w named.md")
    assert.equal(ws.text("named.md"), "hi\n")
    assert.equal(getActiveBuffer(state).name, "named.md")
    assert.equal(getActiveBuffer(state).filetype, "markdown")
    assert.equal(getActiveBuffer(state).modified, false)
  })

  test(":e keeps unsaved changes, and :e! reloads with an undo back", () => {
    ws.put("reload.txt", "hello\n")
    const { state, keys, ex } = startEditor(ws.dir, ["reload.txt"])
    keys("x")
    ex("e")
    assert.deepEqual(getActiveBuffer(state).lines, ["ello"])
    assert.match(state.message?.text ?? "", /E37/)
    ex("e!")
    assert.deepEqual(getActiveBuffer(state).lines, ["hello"])
    assert.equal(getActiveBuffer(state).modified, false)
    keys("u")
    assert.deepEqual(getActiveBuffer(state).lines, ["ello"])
  })

  test(":w refuses when the file changed on disk, and :w! overwrites it", () => {
    ws.put("shared.txt", "v1\n")
    const { state, keys, ex } = startEditor(ws.dir, ["shared.txt"])
    ws.put("shared.txt", "someone else's longer text\n")
    keys("x")
    ex("w")
    assert.equal(ws.text("shared.txt"), "someone else's longer text\n")
    assert.match(state.message?.text ?? "", /changed on disk/)
    ex("w!")
    assert.equal(ws.text("shared.txt"), "1\n")
    keys("x")
    ex("w")
    assert.equal(ws.text("shared.txt"), "\n", "the editor's own writes don't count as outside changes")
  })

  test(":w refuses when a new buffer's file has appeared on disk", () => {
    const { state, app, ex } = startEditor(ws.dir, ["later.txt"])
    ws.put("later.txt", "made elsewhere\n")
    app.press("i")
    app.type("mine")
    app.press("escape")
    ex("w")
    assert.equal(ws.text("later.txt"), "made elsewhere\n")
    assert.match(state.message?.text ?? "", /changed on disk/)
  })

  test("opening a file that doesn't exist creates nothing until it's written", () => {
    const { ex } = startEditor(ws.dir, ["fresh.txt"])
    assert.equal(existsSync(ws.path("fresh.txt")), false)
    ex("w")
    assert.equal(existsSync(ws.path("fresh.txt")), true)
  })

  test(":set wrap says it isn't supported", () => {
    const { state, ex } = startEditor(ws.dir, ["one.txt"])
    ex("set wrap")
    assert.equal(state.message?.kind, "error")
  })
})
