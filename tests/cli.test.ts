import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, test } from "node:test"
import { VERSION } from "../src/version.ts"

const root = join(import.meta.dirname, "..")

function run(...args: string[]) {
  return spawnSync(process.execPath, [join(root, "src/main.ts"), ...args], { encoding: "utf8", timeout: 20_000 })
}

describe("Command line", () => {
  test("the version matches package.json", () => {
    assert.equal(VERSION, JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version)
    const res = run("--version")
    assert.equal(res.stdout, `tui-nvim ${VERSION}\n`)
    assert.equal(res.status, 0)
  })

  test("--help lists the options", () => {
    const res = run("--help")
    assert.match(res.stdout, /--theme/)
    assert.equal(res.status, 0)
  })

  test("a mistyped option or theme is an error", () => {
    for (const args of [["--them", "gruvbox"], ["--theme", "nope"], ["--theme"]]) {
      const res = run(...args)
      assert.equal(res.status, 2, args.join(" "))
      assert.match(res.stderr, /unknown/)
    }
  })

  test("running without a terminal is an error", () => {
    const res = run("file.txt")
    assert.equal(res.status, 1)
    assert.match(res.stderr, /interactive terminal/)
  })
})
