import { runApp } from "tui"
import { createNvimAppOptions } from "./app.ts"
import { createEditorState } from "./editor.ts"
import type { ThemeName } from "./types.ts"

function parseArgs(argv: string[]): {
  files: string[]
  theme: ThemeName | null
  showHelp: boolean
  showVersion: boolean
} {
  const files: string[] = []
  let theme: ThemeName | null = null
  let showHelp = false
  let showVersion = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "-h" || arg === "--help") {
      showHelp = true
    } else if (arg === "-v" || arg === "--version") {
      showVersion = true
    } else if (arg === "--theme" && i + 1 < argv.length) {
      const next = argv[++i]
      if (next === "tokyonight" || next === "catppuccin" || next === "gruvbox") {
        theme = next
      }
    } else if (!arg.startsWith("-")) {
      files.push(arg)
    }
  }
  return { files, theme, showHelp, showVersion }
}

const parsed = parseArgs(process.argv.slice(2))

if (parsed.showVersion) {
  process.stdout.write("tui-nvim 0.1.0 (Vercel tui + scriptc)\n")
  process.exit(0)
}

if (parsed.showHelp) {
  process.stdout.write(
    [
      "tui-nvim - Neovim rebuilt with Vercel Labs tui",
      "",
      "Usage: tui-nvim [options] [files...]",
      "",
      "Options:",
      "  --theme <tokyonight|catppuccin|gruvbox>   Set initial colorscheme",
      "  -v, --version                             Show version",
      "  -h, --help                                Show this help",
      "",
    ].join("\n"),
  )
  process.exit(0)
}

const state = createEditorState(process.cwd(), parsed.files)
if (parsed.theme) {
  state.options.theme = parsed.theme
}

let appHandle: ReturnType<typeof runApp> | null = null
appHandle = runApp(
  createNvimAppOptions(state, (code) => {
    appHandle?.exit(code)
  }),
)
await appHandle.done()
