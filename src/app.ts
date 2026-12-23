import type { AppOptions, Frame, Key } from "tui"
import { handleEditorKey } from "./editor.ts"
import type { EditorState } from "./types.ts"
import { renderEditor } from "./view.ts"

export function createNvimAppOptions(
  state: EditorState,
  onQuit?: (code: number) => void,
): AppOptions {
  return {
    mouse: { motion: false },
    view: (frame: Frame) => {
      renderEditor(frame, state)
    },
    keys: (key: Key, frame: Frame) => {
      const handled = handleEditorKey(state, key, frame)
      if (state.shouldQuit && onQuit) {
        onQuit(state.exitCode)
      }
      return handled
    },
  }
}
