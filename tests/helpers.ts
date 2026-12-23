import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createTestApp } from "tui"
import { createNvimAppOptions } from "../src/app.ts"
import { createEditorState } from "../src/editor.ts"

export function createWorkspace(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  return {
    dir,
    path: (name: string) => join(dir, name),
    put: (name: string, content: string | Uint8Array) => writeFileSync(join(dir, name), content),
    bytes: (name: string) => readFileSync(join(dir, name)),
    text: (name: string) => readFileSync(join(dir, name), "utf8"),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  }
}

export function startEditor(dir: string, files: string[] = [], columns = 100, rows = 30) {
  const state = createEditorState(dir, files)
  let quitCode: number | null = null
  const app = createTestApp({
    columns,
    rows,
    ...createNvimAppOptions(state, (code) => {
      quitCode = code
    }),
  })
  const ex = (command: string) => {
    app.press(":")
    app.type(command)
    app.press("enter")
  }
  const keys = (...names: string[]) => {
    for (const name of names) app.press(name)
  }
  return { state, app, ex, keys, quitCode: () => quitCode }
}
