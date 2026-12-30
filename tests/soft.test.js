// Software dimming, with fake monitors and a home folder of its own, so that
// nothing here reaches the real ones.
const test = require("node:test")
const assert = require("node:assert")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const Model = require("../Model.js")

const repo = path.join(__dirname, "..")
const source = path.join(repo, "soft-brightness")
const has = tool => spawnSync("sh", ["-c", "command -v " + tool]).status === 0

function desk(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "brightness-"))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const bin = path.join(home, "fake"), library = path.join(home, ".local/lib/mg-soft-brightness")
  const script = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "#!/bin/bash\n" + text + "\n", { mode: 0o755 })
  }
  const monitors = list => fs.writeFileSync(path.join(home, "monitors"), JSON.stringify(list))
  monitors([{ name: "HDMI-A-1", description: "Samsung Smart 1", focused: true }, { name: "DP-1", description: "Acme DDC 2", focused: false }])
  script(path.join(bin, "hyprctl"), `if [[ $1 == monitors ]]; then cat "$HOME/monitors"; else echo "$*" >>"$HOME/hyprctl.log"; fi`)
  script(path.join(bin, "systemctl"), `echo "$*" >>"$HOME/systemctl.log"`)
  // Only DP-1 answers over DDC.
  script(path.join(bin, "omarchy-brightness-display-ddc"), `echo "$*" >>"$HOME/ddc.log"; [[ $1 == DP-1 ]] || exit 1; echo 42`)
  script(path.join(bin, "omarchy-brightness-display"), `exec omarchy-brightness-display-ddc HDMI-A-1 "\${!#}"`)

  const env = {
    HOME: home, XDG_RUNTIME_DIR: path.join(home, "run"),
    PATH: [bin, path.join(home, ".local/bin"), "/usr/local/bin", "/usr/bin", "/bin"].join(":")
  }
  const run = (...argv) => {
    const result = spawnSync(argv[0], argv.slice(1), { env, encoding: "utf8" })
    return { status: result.status, out: result.stdout.trim(), err: result.stderr }
  }
  const read = name => { try { return fs.readFileSync(path.join(home, name), "utf8") } catch (e) { return "" } }
  const put = () => {
    fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true })
    fs.mkdirSync(path.join(library, "shim"), { recursive: true })
    fs.copyFileSync(path.join(source, "mg-soft-brightness"), path.join(home, ".local/bin/mg-soft-brightness"))
    fs.copyFileSync(path.join(source, "omarchy-brightness-display-ddc"), path.join(library, "shim/omarchy-brightness-display-ddc"))
  }
  return { home, run, read, put, monitors, levels: () => read(".local/state/mg-soft-brightness/levels") }
}

test("a level is kept for its monitor, between 10 and 100", t => {
  const d = desk(t); d.put()
  assert.equal(d.run("mg-soft-brightness", "get", "HDMI-A-1").out, "100")
  assert.equal(d.run("mg-soft-brightness", "set", "HDMI-A-1", "60").out, "60")
  assert.equal(d.levels(), "60\tHDMI-A-1\tSamsung Smart 1\n")
  assert.equal(d.run("mg-soft-brightness", "get", "HDMI-A-1").out, "60")
  assert.equal(d.run("mg-soft-brightness", "set", "HDMI-A-1", "3").out, "10")
  assert.equal(d.run("mg-soft-brightness", "set", "HDMI-A-1", "100").out, "100")
  assert.equal(d.levels(), "")
  assert.notEqual(d.run("mg-soft-brightness", "set", "DP-9", "50").status, 0)
})

test("another monitor on the same port is left alone", t => {
  const d = desk(t); d.put()
  d.run("mg-soft-brightness", "set", "HDMI-A-1", "60")
  d.monitors([{ name: "HDMI-A-1", description: "Other 9", focused: true }])
  assert.equal(d.run("mg-soft-brightness", "get", "HDMI-A-1").out, "100")
})

test("a monitor that answers over DDC is never dimmed in software", t => {
  const d = desk(t); d.put()
  d.run("mg-soft-brightness", "set", "DP-1", "50")
  assert.equal(d.run("mg-soft-brightness", "run", "omarchy-brightness-display-ddc", "DP-1", "42%").out, "42")
  assert.equal(d.levels(), "")
  assert.match(d.read("ddc.log"), /^DP-1 42%$/m)
})

test("one that does not answer is, and is not asked again each time", t => {
  const d = desk(t); d.put()
  const step = by => d.run("mg-soft-brightness", "run", "omarchy-brightness-display-ddc", "HDMI-A-1", by).out
  assert.deepEqual([step("50%"), step("+5%"), step("5%-"), step("200%")], ["50", "55", "50", "100"])
  assert.equal(d.read("ddc.log").trim().split("\n").length, 1)
})

test("the keys dim the monitor in use, and leave a laptop's own panel to Omarchy", t => {
  const d = desk(t); d.put()
  assert.equal(d.run("mg-soft-brightness", "key", "lower").out, "95")
  d.monitors([{ name: "eDP-1", description: "BOE", focused: true }])
  d.run("mg-soft-brightness", "key", "raise")
  assert.match(d.read("hyprctl.log"), /omarchy:brightness\.raise/)
})

test("the sliders go through it only where it is installed", t => {
  const d = desk(t)
  const set = () => d.run(...Model.setCommand("HDMI-A-1", 70))
  assert.notEqual(set().status, 0)
  d.put()
  assert.equal(set().out, "70")
})

test("setup installs what the plugin looks for, and takes it out again",
  { skip: !["gcc", "wayland-scanner", "pkg-config", "jq"].every(has) && "needs the build tools" }, t => {
  const d = desk(t), setup = path.join(repo, "setup")
  const files = () => d.run("find", d.home, "-path", "*mg-soft-brightness*", "-type", "f", "-printf", "%P\n").out.split("\n").filter(Boolean).sort()
  const installed = d.run(setup, "install")
  assert.equal(installed.status, 0, installed.err)
  assert.doesNotMatch(installed.err, /warning/)
  assert.deepEqual(files(), [
    ".config/systemd/user/mg-soft-brightness.service",
    ".local/bin/mg-soft-brightness",
    ".local/lib/mg-soft-brightness/dimmer",
    ".local/lib/mg-soft-brightness/shim/omarchy-brightness-display-ddc"
  ])
  assert.match(d.read("systemctl.log"), /restart mg-soft-brightness\.service/)
  assert.equal(d.run("mg-soft-brightness", "set", "HDMI-A-1", "60").out, "60")
  assert.equal(d.run(setup, "install").status, 0)
  assert.equal(d.run("mg-soft-brightness", "get", "HDMI-A-1").out, "60", "a new install keeps the levels")
  assert.equal(d.run(setup, "remove").status, 0)
  assert.deepEqual(files(), [])
  assert.equal(d.run(setup, "remove").status, 0)
  assert.equal(d.run(setup).status, 2)
})
