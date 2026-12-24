import { runApp } from "tui"
import { createNvimAppOptions } from "./app.ts"
import { createEditorState } from "./editor.ts"
import type { ThemeName } from "./types.ts"
import { VERSION } from "./version.ts"

const USAGE = `tui-nvim - Neovim rebuilt with Vercel Labs tui

Usage: tui-nvim [options] [files...]

Options:
  --theme <monochrome|tokyonight|catppuccin|gruvbox>   Set initial colorscheme
  -v, --version                                        Show version
  -h, --help                                           Show this help
  --                                                   Treat everything after this as a file
`

interface Args {
  files: string[]
  theme: ThemeName | null
  showHelp: boolean
  showVersion: boolean
  error: string | null
}

function parseArgs(argv: string[]): Args {
  const args: Args = { files: [], theme: null, showHelp: false, showVersion: false, error: null }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--") {
      args.files.push(...argv.slice(i + 1))
      break
    }
    if (arg === "-h" || arg === "--help") {
      args.showHelp = true
    } else if (arg === "-v" || arg === "--version") {
      args.showVersion = true
    } else if (arg === "--theme") {
      const name = argv[++i] ?? ""
      if (name === "monochrome" || name === "tokyonight" || name === "catppuccin" || name === "gruvbox") {
        args.theme = name
      } else {
        args.error = `unknown theme "${name}" (monochrome, tokyonight, catppuccin, or gruvbox)`
      }
    } else if (arg.startsWith("-") && arg !== "-") {
      args.error = `unknown option "${arg}"`
    } else {
      args.files.push(arg)
    }
  }
  return args
}

const parsed = parseArgs(process.argv.slice(2))

if (parsed.showVersion) {
  process.stdout.write(`tui-nvim ${VERSION}\n`)
  process.exit(0)
}

if (parsed.showHelp) {
  process.stdout.write(USAGE)
  process.exit(0)
}

if (parsed.error) {
  process.stderr.write(`tui-nvim: ${parsed.error}\nRun tui-nvim --help for usage.\n`)
  process.exit(2)
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  process.stderr.write("tui-nvim: needs an interactive terminal\n")
  process.exit(1)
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
