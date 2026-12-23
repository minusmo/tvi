import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import { getActiveBuffer, getActivePane } from "../src/editor.ts"
import { createWorkspace, startEditor } from "./helpers.ts"

const ws = createWorkspace("tui-nvim-vim-")
after(() => ws.remove())

// Text, cursor line and column, keys, then the text and cursor that Neovim 0.13 ends with.
// Recorded from `nvim --clean` with: set sw=2 ts=2 et ai sol ignorecase smartcase
const CASES: [string, number, number, string, string, number, number][] = [
  ["foo bar\nbaz qux", 0, 4, "dw", "foo \nbaz qux", 0, 3],
  ["foo bar\nbaz qux", 0, 0, "dw", "bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "d2w", "\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 4, "d2w", "foo qux", 0, 4],
  ["foo bar\nbaz qux", 1, 4, "dw", "foo bar\nbaz ", 1, 3],
  ["foo bar\nbaz qux", 0, 4, "ywP", "foo barbar\nbaz qux", 0, 6],
  ["foo bar\nbaz qux", 0, 0, "cwZ<Esc>", "Z bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 4, "cwZ<Esc>", "foo Z\nbaz qux", 0, 4],
  ["foo bar\nbaz qux", 0, 2, "cwZ<Esc>", "foZ bar\nbaz qux", 0, 2],
  ["foo bar\nbaz qux", 0, 0, "c2wZ<Esc>", "Z\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 3, "cwZ<Esc>", "fooZbar\nbaz qux", 0, 3],
  ["foo bar\nbaz qux", 1, 0, "db", "foo \nbaz qux", 0, 3],
  ["foo bar\nbaz qux", 0, 0, "dl", "oo bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 6, "dl", "foo ba\nbaz qux", 0, 5],
  ["foo bar\nbaz qux", 0, 4, "dh", "foobar\nbaz qux", 0, 3],
  ["foo bar\nbaz qux", 0, 0, "d2l", "o bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 4, "yb", "foo bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 6, "y0P", "foo bafoo bar\nbaz qux", 0, 5],
  ["foo bar\nbaz qux", 0, 4, "de", "foo \nbaz qux", 0, 3],
  ["foo bar\nbaz qux", 0, 6, "daw", "foo\nbaz qux", 0, 2],
  ["foo bar\nbaz qux", 0, 0, "daw", "bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 3, "daw", "foo\nbaz qux", 0, 2],
  ["a = f(x, y) + 1", 0, 0, "dtx", "x, y) + 1", 0, 0],
  ["a = f(x, y) + 1", 0, 5, "dtx", "a = fx, y) + 1", 0, 5],
  ["a = f(x, y) + 1", 0, 0, "dfx", ", y) + 1", 0, 0],
  ["a = f(x, y) + 1", 0, 9, "dFx", "a = f(y) + 1", 0, 6],
  ["a = f(x, y) + 1", 0, 9, "dTx", "a = f(xy) + 1", 0, 7],
  ["a = f(x, y) + 1", 0, 0, "tx;", "a = f(x, y) + 1", 0, 5],
  ["a = f(x, y) + 1", 0, 6, "ci(Z<Esc>", "a = f(Z) + 1", 0, 6],
  ["a = f(x, y) + 1", 0, 6, "da(", "a = f + 1", 0, 5],
  ["a = f(x, y) + 1", 0, 5, "d%", "a = f + 1", 0, 5],
  ["a = f(x, y) + 1", 0, 5, "y%P", "a = f(x, y)(x, y) + 1", 0, 10],
  ["x = \"a b\" ;", 0, 6, "da\"", "x = ;", 0, 4],
  ["x = \"a b\"", 0, 6, "da\"", "x =", 0, 2],
  ["x = \"a b\" ;", 0, 6, "ci\"Z<Esc>", "x = \"Z\" ;", 0, 5],
  ["one\ntwo\n\nthree\nfour\n\nfive", 0, 0, "}", "one\ntwo\n\nthree\nfour\n\nfive", 2, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 1, 0, "}", "one\ntwo\n\nthree\nfour\n\nfive", 2, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 2, 0, "}", "one\ntwo\n\nthree\nfour\n\nfive", 5, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 4, 0, "{", "one\ntwo\n\nthree\nfour\n\nfive", 2, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 6, 0, "{", "one\ntwo\n\nthree\nfour\n\nfive", 5, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 5, 0, "}", "one\ntwo\n\nthree\nfour\n\nfive", 6, 3],
  ["one\ntwo\n\nthree\nfour\n\nfive", 0, 0, "d}", "\nthree\nfour\n\nfive", 0, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 1, 1, "d}", "one\nt\n\nthree\nfour\n\nfive", 1, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 4, 2, "d{", "one\ntwo\nur\n\nfive", 2, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 4, 0, "d{", "one\ntwo\nfour\n\nfive", 2, 0],
  ["one\ntwo\n\nthree\nfour\n\nfive", 2, 0, "dw", "one\ntwo\nthree\nfour\n\nfive", 2, 0],
  ["1\n2\n3\n4\n5", 0, 0, "3J", "1 2 3\n4\n5", 0, 3],
  ["1\n2\n3\n4\n5", 0, 0, "J", "1 2\n3\n4\n5", 0, 1],
  ["1\n2\n3\n4\n5", 0, 0, "dj", "3\n4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 4, 0, "dj", "1\n2\n3\n4\n5", 4, 0],
  ["1\n2\n3\n4\n5", 0, 0, "dk", "1\n2\n3\n4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 4, 0, "2dd", "1\n2\n3\n4\n5", 4, 0],
  ["1\n2\n3\n4\n5", 3, 0, "5dd", "1\n2\n3", 2, 0],
  ["1\n2\n3\n4\n5", 1, 0, "dG", "1", 0, 0],
  ["1\n2\n3\n4\n5", 2, 0, "dgg", "4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "cGZ<Esc>", "Z", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "2ddp", "3\n1\n2\n4\n5", 1, 0],
  ["1\n2\n3\n4\n5", 0, 0, "yy3p", "1\n1\n1\n1\n2\n3\n4\n5", 1, 0],
  ["1\n2\n3\n4\n5", 1, 0, "ykP", "1\n2\n1\n2\n3\n4\n5", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "yw3P", "foo foo foo foo bar\nbaz qux", 0, 11],
  ["foo bar\nbaz qux", 0, 0, "2d1w", "\nbaz qux", 0, 0],
  ["a b c d e f g h", 0, 0, "2d3w", "g h", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "ciwZ<Esc>w.", "Z Z\nbaz qux", 0, 2],
  ["foo bar\nbaz qux", 0, 0, "AZ<Esc>j.", "foo barZ\nbaz quxZ", 1, 7],
  ["foo bar\nbaz qux", 0, 0, "oZ<Esc>.", "foo bar\nZ\nZ\nbaz qux", 2, 0],
  ["foo bar\nbaz qux", 0, 0, "cwZ<Esc>j0.", "Z bar\nZ qux", 1, 0],
  ["foo bar\nbaz qux", 0, 0, "IZ<Esc>j.", "Zfoo bar\nZbaz qux", 1, 0],
  ["foo bar\nbaz qux", 0, 0, "iZ<Esc>..", "ZZZfoo bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "x.", "o bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "x3.", "bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "2x.", "bar\nbaz qux", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "dd.", "3\n4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "dd2.", "4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "dd.u", "2\n3\n4\n5", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "rZl.", "ZZo bar\nbaz qux", 0, 1],
  ["foo bar\nbaz qux", 0, 0, "xu.", "oo bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "vld.", "bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 0, "~.", "FOo bar\nbaz qux", 0, 2],
  ["1\n2\n3\n4\n5", 0, 0, "yyp.", "1\n1\n1\n2\n3\n4\n5", 2, 0],
  ["foo bar\nbaz qux", 0, 0, "RZZ<Esc>", "ZZo bar\nbaz qux", 0, 1],
  ["  if (a) {\n    b()\n  }\nend", 0, 0, ">j.", "      if (a) {\n        b()\n  }\nend", 0, 6],
  ["  if (a) {\n    b()\n  }\nend", 2, 2, "de", "  if (a) {\n    b()", 1, 4],
  ["  if (a) {\n    b()\n  }\nend", 0, 9, "d%", "  if (a) \nend", 0, 8],
  ["  if (a) {\n    b()\n  }\nend", 0, 2, "d3w", "  ) {\n    b()\n  }\nend", 0, 2],
  ["foo bar\nbaz qux", 0, 0, "fa;", "foo bar\nbaz qux", 0, 5],
  ["1\n2\n3\n4\n5", 0, 0, "S9<Esc>", "9\n2\n3\n4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "2S9<Esc>", "9\n3\n4\n5", 0, 0],
  ["1\n2\n3\n4\n5", 0, 0, "ccx<Esc>", "x\n2\n3\n4\n5", 0, 0],
  ["one\n\ntwo", 1, 0, "vd", "one\ntwo", 1, 0],
  ["one\n\ntwo", 1, 0, "ciwZ<Esc>", "one\nZ\ntwo", 1, 0],
  ["foo bar\nbaz qux", 0, 0, ":%s/a/Q/g<CR>", "foo bQr\nbQz qux", 1, 0],
  ["foo bar\nbaz qux", 0, 0, "*", "foo bar\nbaz qux", 0, 0],
  ["foo bar\nbaz qux", 0, 3, "*", "foo bar\nbaz qux", 0, 4],
  ["ab 한글 cd\n가나 xy", 0, 4, "j", "ab 한글 cd\n가나 xy", 1, 3],
  ["ab 한글 cd\n가나 xy", 1, 3, "k", "ab 한글 cd\n가나 xy", 0, 4],
  ["ab 한글 cd\n가나 xy", 0, 3, "dw", "ab cd\n가나 xy", 0, 3],
  ["ab 한글 cd\n가나 xy", 0, 3, "x", "ab 글 cd\n가나 xy", 0, 3],
  ["ab 한글 cd\n가나 xy", 0, 0, "wcwZ<Esc>", "ab Z cd\n가나 xy", 0, 3],
  ["ab 한글 cd\n가나 xy", 0, 3, "vjd", "ab  xy", 0, 3],
]

const NAMED: Record<string, string> = { "<Esc>": "escape", "<CR>": "enter" }

describe("Editing matches Neovim", () => {
  for (const [text, line, col, keys, expected, expectedLine, expectedCol] of CASES) {
    test(`${keys} at ${line},${col} in ${JSON.stringify(text)}`, () => {
      ws.put("case.txt", `${text}\n`)
      const { state, app } = startEditor(ws.dir, ["case.txt"])
      const pane = getActivePane(state)
      for (let i = 0; i < line; i++) app.press("j")
      while (pane.cursor.col < col) app.press("l")
      for (const key of keys.match(/<\w+>|[^]/g) ?? []) {
        if (NAMED[key]) app.press(NAMED[key])
        else app.type(key)
      }
      assert.equal(getActiveBuffer(state).lines.join("\n"), expected)
      assert.deepEqual(pane.cursor, { line: expectedLine, col: expectedCol })
    })
  }
})
