import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import { getActiveBuffer, getActivePane } from "../src/editor.ts"
import { createWorkspace, startEditor } from "./helpers.ts"

const ws = createWorkspace("tui-nvim-unicode-")
after(() => ws.remove())

const FAMILY = "👨‍👩‍👧"

function edit(content: string, ...keys: string[]): string {
  ws.put("u.txt", content + "\n")
  const { state, keys: press } = startEditor(ws.dir, ["u.txt"])
  press(...keys)
  return getActiveBuffer(state).lines.join("\n")
}

describe("Characters made of several code units stay whole", () => {
  const cases: [string, string, string[], string][] = [
    ["x", "😀b", ["x"], "b"],
    ["2x", "😀한b", ["2", "x"], "b"],
    ["x on a joined emoji", `${FAMILY}b`, ["x"], "b"],
    ["X", "a😀b", ["$", "X"], "ab"],
    ["s", "😀b", ["s", "z"], "zb"],
    ["r", "😀b", ["r", "z"], "zb"],
    ["l then x", "😀bc", ["l", "x"], "😀c"],
    ["$ then x", "a😀", ["$", "x"], "a"],
    ["$ h x", "a😀b", ["$", "h", "x"], "ab"],
    ["D", "a😀b", ["l", "D"], "a"],
    ["a inserts after", "😀b", ["a", "z"], "😀zb"],
    ["insert Backspace", "a😀", ["A", "backspace"], "a"],
    ["insert Delete", "😀b", ["i", "delete"], "b"],
    ["insert arrows", "a😀b", ["i", "right", "right", "z"], "a😀zb"],
    ["Replace mode", "😀b", ["R", "z"], "zb"],
    ["yank and put", "😀b", ["y", "l", "p"], "😀😀b"],
    ["visual delete", "a😀b", ["l", "v", "d"], "ab"],
    ["dot repeat", "😀😀b", ["x", "."], "b"],
    ["~ leaves emoji alone", "😀b", ["~", "~"], "😀B"],
    ["j lands on a whole character", "ab\n😀c", ["l", "j", "x"], "ab\nc"],
  ]
  for (const [name, content, keys, expected] of cases) {
    test(name, () => assert.equal(edit(content, ...keys), expected))
  }

  test("emoji and combining marks are drawn whole", () => {
    ws.put("draw.txt", `a😀한글 e\u0301b ${FAMILY}!\n`)
    const { app } = startEditor(ws.dir, ["draw.txt"])
    const row = app.screen()[1]
    assert.ok(row.includes("a😀한글 e\u0301b"), row)
    assert.ok(row.includes(`${FAMILY}!`), row)
  })
})

describe("Wide characters", () => {
  test("the end of a long Korean line scrolls into view", () => {
    ws.put("ko.txt", "가나다라마바사".repeat(20) + "끝\n")
    const { app } = startEditor(ws.dir, ["ko.txt"], 80, 24)
    app.press("$")
    assert.ok(app.screen()[1].includes("끝"), app.screen()[1])
    app.press("0")
    assert.ok(app.screen()[1].includes("  1  가나다"), app.screen()[1])
  })

  test("the end of a long line with tabs scrolls into view", () => {
    ws.put("tabs.txt", "\t".repeat(60) + "END\n")
    const { app } = startEditor(ws.dir, ["tabs.txt"], 80, 24)
    app.press("$")
    assert.ok(app.screen()[1].includes("END"), app.screen()[1])
  })

  test("a click lands on the character under the pointer", () => {
    ws.put("click.txt", "가나다라\n")
    const { state, app } = startEditor(ws.dir, ["click.txt"])
    app.screen()
    const rect = state.paneRects.get(getActivePane(state).id)
    assert.ok(rect)
    app.click(rect.x + rect.gutterWidth + 5, rect.y)
    assert.equal(getActivePane(state).cursor.col, 2)
  })
})
