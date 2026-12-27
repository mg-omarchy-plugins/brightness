const test = require("node:test")
const assert = require("node:assert")
const Model = require("../Model.js")

const laptop = { name: "eDP-1", make: "BOE", model: "NE180", enabled: true, brightness: 33 }
const samsung = { name: "HDMI-A-1", make: "Samsung", model: "Odyssey", enabled: true, brightness: 87 }
const plain = { name: "DP-1", make: "Acme", model: "Plain", enabled: true, brightness: null }
const state = displays => "33\neDP-1\n\n1\n" + JSON.stringify(displays) + "\n\n"

test("the displays are found in what omarchy-monitor-state prints", () => {
  assert.deepEqual(Model.parseDisplays(state([laptop, samsung])).map(d => d.name), ["eDP-1", "HDMI-A-1"])
})

test("output that can't be read is told apart from no displays", () => {
  assert.equal(Model.parseDisplays(""), null)
  assert.equal(Model.parseDisplays("[{broken"), null)
  assert.deepEqual(Model.parseDisplays("[]"), [])
})

test("odd names and displays that are off are left out", () => {
  const off = Object.assign({}, samsung, { enabled: false })
  const odd = Object.assign({}, samsung, { name: "--no-osd" })
  const proto = Object.assign({}, samsung, { name: "__proto__" })
  assert.deepEqual(Model.parseDisplays(state([off, odd, proto, null, laptop])).map(d => d.name), ["eDP-1"])
})

test("a display without a brightness control has no level", () => {
  const levels = Model.nextLevels({}, [laptop, plain], {})
  assert.equal(Model.levelOf(levels, "eDP-1"), 33)
  assert.equal(Model.levelOf(levels, "DP-1"), -1)
})

test("a failed read keeps the last level, but not for another display on that port", () => {
  const levels = Model.nextLevels({}, [samsung], {})
  const silent = Object.assign({}, samsung, { brightness: null })
  assert.equal(Model.levelOf(Model.nextLevels(levels, [silent], {}), "HDMI-A-1"), 87)
  const other = Object.assign({}, silent, { model: "Other" })
  assert.equal(Model.levelOf(Model.nextLevels(levels, [other], {}), "HDMI-A-1"), -1)
})

test("a level set during a read is not put back by it", () => {
  const levels = Model.withLevel(Model.nextLevels({}, [laptop, samsung], {}), "HDMI-A-1", 40)
  const next = Model.nextLevels(levels, [Object.assign({}, laptop, { brightness: 50 }), samsung], { "HDMI-A-1": true })
  assert.equal(Model.levelOf(next, "HDMI-A-1"), 40)
  assert.equal(Model.levelOf(next, "eDP-1"), 50)
})

test("an unplugged display goes away", () => {
  const levels = Model.nextLevels({}, [laptop, samsung], {})
  assert.equal(Model.levelOf(Model.nextLevels(levels, [laptop], {}), "HDMI-A-1"), -1)
})

test("levels stay from 1 to 100", () => {
  assert.deepEqual([-5, 0, 1, 49.6, 100, 140, NaN].map(Model.clamp), [1, 1, 1, 50, 100, 100, 1])
})

test("rows: the laptop first, only what can be dimmed, and no levels in them", () => {
  const displays = [samsung, plain, laptop]
  const levels = Model.nextLevels({}, displays, {})
  assert.deepEqual(Model.rows(displays, levels, "Laptop"), [
    { name: "eDP-1", title: "Laptop" },
    { name: "HDMI-A-1", title: "Odyssey" }
  ])
})

test("two of the same display are told apart by their port", () => {
  const twin = Object.assign({}, samsung, { name: "DP-2" })
  const levels = Model.nextLevels({}, [samsung, twin], {})
  assert.deepEqual(Model.rows([samsung, twin], levels, "Laptop").map(r => r.title), ["Odyssey HDMI-A-1", "Odyssey DP-2"])
})

test("a display with only a number for a model goes by its make, then its port", () => {
  assert.equal(Model.title({ name: "DP-1", make: "Acme", model: "0x1A2B" }, "Laptop"), "Acme")
  assert.equal(Model.title({ name: "DP-1", make: "", model: "" }, "Laptop"), "DP-1")
})

test("the display's name reaches the command as an argument of its own", () => {
  const command = Model.setCommand("HDMI-A-1", 40)
  assert.equal(command[0], "sh")
  assert.deepEqual(command.slice(-5), ["omarchy-brightness-display", "--no-osd", "--monitor", "HDMI-A-1", "40%"])
  assert.equal(command[2].includes("HDMI-A-1"), false)
})
