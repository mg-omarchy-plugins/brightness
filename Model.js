// What the brightness panel works out without QML, so node can test it.

// Runs an Omarchy command through soft-brightness where that is installed, so
// monitors without a brightness control of their own are covered as well.
var RUN = 'if command -v mg-soft-brightness >/dev/null 2>&1; then exec mg-soft-brightness run "$@"; fi; exec "$@"'

function throughSoftBrightness(argv) {
  return ["sh", "-c", RUN, "sh"].concat(argv)
}

function readCommand() {
  return throughSoftBrightness(["omarchy-monitor-state"])
}

function setCommand(name, percent) {
  return throughSoftBrightness(["omarchy-brightness-display", "--no-osd", "--monitor", name, clamp(percent) + "%"])
}

function clamp(value) {
  var n = Number(value)
  if (!isFinite(n)) return 1
  return Math.max(1, Math.min(100, Math.round(n)))
}

function builtIn(name) {
  return /^(eDP|LVDS|DSI)-/.test(name)
}

// The displays that are on, from the one line of omarchy-monitor-state that is
// a JSON list, or null when there is no such line to read.
function parseDisplays(text) {
  var lines = String(text || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].charAt(0) !== "[") continue
    var list
    try { list = JSON.parse(lines[i]) } catch (e) { return null }
    return list.filter(function(display) {
      return !!display && display.enabled === true && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(display.name))
    })
  }
  return null
}

// Levels are kept as { name: { model, percent } }. The model tells another
// display on the same port from the one that was there.
function known(levels, name) {
  return Object.prototype.hasOwnProperty.call(levels, name) ? levels[name] : null
}

function levelOf(levels, name) {
  var entry = known(levels, name)
  return entry ? entry.percent : -1
}

function withLevel(levels, name, percent) {
  var entry = known(levels, name)
  if (!entry) return levels
  var next = {}
  for (var key in levels) next[key] = levels[key]
  next[name] = { model: entry.model, percent: clamp(percent) }
  return next
}

// The levels after a read. One set since the read began (held) stands, and a
// display that didn't answer this time keeps the level it had.
function nextLevels(levels, displays, held) {
  var next = {}
  for (var i = 0; i < displays.length; i++) {
    var display = displays[i]
    var model = String(display.make || "") + " " + String(display.model || "")
    var before = known(levels, display.name)
    if (before && before.model !== model) before = null
    if (before && held[display.name]) next[display.name] = before
    else if (typeof display.brightness === "number") next[display.name] = { model: model, percent: clamp(display.brightness) }
    else if (before) next[display.name] = before
  }
  return next
}

function title(display, laptopLabel) {
  if (builtIn(display.name)) return laptopLabel
  var model = String(display.model || "").trim()
  if (model && !/^(0x)?[0-9a-f]+$/i.test(model)) return model.slice(0, 60)
  return String(display.make || "").trim().slice(0, 60) || display.name
}

// One row per display that can be dimmed, the laptop's own first. Levels stay
// out of it, so a slider that moves doesn't rebuild the rows.
function rows(displays, levels, laptopLabel) {
  var list = displays.filter(function(display) { return !!known(levels, display.name) })
  list = list.filter(function(display) { return builtIn(display.name) })
    .concat(list.filter(function(display) { return !builtIn(display.name) }))
  var titles = list.map(function(display) { return title(display, laptopLabel) })
  return list.map(function(display, i) {
    var twin = titles.indexOf(titles[i]) !== titles.lastIndexOf(titles[i])
    return { name: display.name, title: twin ? titles[i] + " " + display.name : titles[i] }
  })
}

if (typeof module !== "undefined") {
  module.exports = {
    readCommand: readCommand,
    setCommand: setCommand,
    clamp: clamp,
    parseDisplays: parseDisplays,
    levelOf: levelOf,
    withLevel: withLevel,
    nextLevels: nextLevels,
    title: title,
    rows: rows
  }
}
