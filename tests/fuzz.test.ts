import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import { createWorkspace, startEditor } from "./helpers.ts"

const ws = createWorkspace("tui-nvim-fuzz-")
after(() => ws.remove())

const KEYS = [
  ...`hjklwWbBeE0^$GgHMLfFtT;,zdcy><DCYxXsSJ~pPuiaoOIAvVrR.nN*#{}%()[]"'123459/?:`,
  "escape", "escape", "escape", "enter", "backspace", "delete", "tab", "shift+tab", "space",
  "left", "right", "up", "down", "home", "end", "pageup", "pagedown",
  "ctrl+r", "ctrl+d", "ctrl+u", "ctrl+f", "ctrl+b", "ctrl+w", "ctrl+n", "ctrl+p", "ctrl+c",
]
const COMMANDS = [
  "vsp", "sp", "q", "close", "bn", "bp", "bd", "bd!", "enew", "e a.ts", "e b.txt", "e", "e!",
  "%s/a/bb/g", "s/b//", "set nonumber", "set number", "set ts=4", "noh", "1", "999", "ls", "help",
]
const TEXTS = ["foo(bar)", "한글", "😀", "{", "}", "\t", '"q"', "a b"]
const SIZES: [number, number][] = [[100, 30], [80, 24], [40, 8], [12, 3]]

describe("Random keys", () => {
  test("never crash the editor or leave a buffer or cursor in a bad state", () => {
    for (let seed = 1; seed <= 200; seed++) {
      let random = seed
      const pick = <T>(items: T[]): T => {
        random = (random * 1664525 + 1013904223) >>> 0
        return items[Math.floor((random / 2 ** 32) * items.length)]
      }
      ws.put("a.ts", "function a() {\n  return [1, (2), { b: '😀' }]\n}\n\n// 한글 주석\n\tlet x = \"q\"\n")
      ws.put("b.txt", "")
      const [columns, rows] = pick(SIZES)
      const { state, app, ex } = startEditor(ws.dir, pick([[], ["a.ts"], ["b.txt"], ["a.ts", "b.txt"]]), columns, rows)
      const typed: string[] = []
      const describeRun = () => `seed ${seed}, after ${typed.slice(-12).join(" ")}`
      try {
        for (let i = 0; i < 200; i++) {
          const kind = pick([0, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2])
          if (kind === 0) {
            const command = pick(COMMANDS)
            typed.push(`:${command}`)
            app.press("escape")
            ex(command)
          } else if (kind === 1) {
            const text = pick(TEXTS)
            typed.push(JSON.stringify(text))
            app.type(text)
          } else {
            const key = pick(KEYS)
            typed.push(key)
            app.press(key)
          }
          for (const buf of state.buffers) {
            assert.ok(buf.lines.length > 0, "a buffer has a line")
            assert.ok(buf.lines.every((l) => l.isWellFormed() && !l.includes("\n")), "lines hold whole characters")
          }
          for (const pane of state.panes) {
            const buf = state.buffers.find((b) => b.id === pane.bufferId)
            assert.ok(buf, "a pane shows a buffer that exists")
            const line = buf.lines[pane.cursor.line]
            assert.ok(line !== undefined && pane.cursor.col >= 0 && pane.cursor.col <= line.length, "the cursor is in the text")
          }
        }
        app.screen()
      } catch (err) {
        throw new Error(describeRun(), { cause: err })
      }
    }
  })
})
