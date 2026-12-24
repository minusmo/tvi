// Builds the native executable and packs it with its docs and the licenses of what's linked into it.
// Writes dist/tui-nvim-<version>-<platform>-<arch>.tar.gz and its .sha256.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const root = join(import.meta.dirname, "..")
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const target = `${process.platform}-${process.arch}`
const name = `tui-nvim-${version}-${target}`
const dist = join(root, "dist")
const stage = join(dist, name)
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: "inherit", ...options })

rmSync(stage, { recursive: true, force: true })
mkdirSync(join(stage, "licenses"), { recursive: true })

const binary = join(stage, "tui-nvim")
// The executable keeps the paths of its sources for stack traces. Building from a copy in the
// temporary folder keeps the home folder's name, and so the user's, out of the release.
const copy = mkdtempSync(join(tmpdir(), "tui-nvim-build-"))
try {
  for (const entry of ["src", "node_modules", "package.json", "tsconfig.json"]) {
    cpSync(join(root, entry), join(copy, entry), {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    })
  }
  run(process.execPath, ["node_modules/tui/bin/tui.js", "build", "src/main.ts", "-o", binary], { cwd: copy })
} finally {
  rmSync(copy, { recursive: true, force: true })
}
if (readFileSync(binary).includes(homedir())) {
  throw new Error("The executable contains the path of your home folder")
}
const reported = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim()
if (reported !== `tui-nvim ${version}`) {
  throw new Error(`The executable says "${reported}", but package.json is at ${version}`)
}

for (const file of ["README.md", "CHANGELOG.md", "LICENSE"]) {
  if (existsSync(join(root, file))) cpSync(join(root, file), join(stage, file))
}
cpSync(join(root, "node_modules/tui/LICENSE"), join(stage, "licenses/tui.txt"))
const scriptcDir = join(root, "node_modules/@scriptc")
const runtimePkg = readdirSync(scriptcDir).find((entry) => entry === `runtime-${target}` || entry.startsWith(`runtime-${target}-`))
if (!runtimePkg) {
  throw new Error(`Could not find @scriptc/runtime-${target} package`)
}
const runtimeLicenses = join(scriptcDir, runtimePkg, "artifacts/licenses")
for (const file of readdirSync(runtimeLicenses)) {
  cpSync(join(runtimeLicenses, file), join(stage, "licenses", file))
}

const archive = `${name}.tar.gz`
const noOwner =
  process.platform === "darwin"
    ? ["--uid", "0", "--gid", "0", "--uname", "", "--gname", ""]
    : ["--owner=0", "--group=0", "--numeric-owner"]
run("tar", [...noOwner, "-czf", archive, name], { cwd: dist, env: { ...process.env, COPYFILE_DISABLE: "1" } })
const sum = createHash("sha256").update(readFileSync(join(dist, archive))).digest("hex")
writeFileSync(join(dist, `${archive}.sha256`), `${sum}  ${archive}\n`)
console.log(`\ndist/${archive}\nsha256 ${sum}`)
