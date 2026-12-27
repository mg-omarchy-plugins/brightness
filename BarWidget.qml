import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// A sun in the bar, with a brightness slider for each attached display.
Panel {
  id: root
  moduleName: "mg.brightness"
  ipcTarget: "mg.brightness"

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  property var displays: []
  // { name: { model, percent } }, for the displays that can be dimmed.
  property var levels: ({})
  // Through text, so the rows are only rebuilt when they differ: a new list
  // would drop the slider being dragged.
  readonly property string rowsJson: JSON.stringify(Model.rows(displays, levels, strings.t("laptop")))
  readonly property var rows: JSON.parse(rowsJson)
  readonly property string focusedName: Hyprland.focusedMonitor ? String(Hyprland.focusedMonitor.name || "") : ""

  property string selectedName: ""
  property bool cursorActive: false
  property real wheelAccumulator: 0

  // Levels waiting to be set, by display. A newer one takes the place of an
  // older one, so a drag never falls behind.
  property var waiting: ({})
  // The displays set since the running read began.
  property var held: ({})

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  function refresh() {
    if (reader.running) return
    // Reading while a level is on its way gives the old one.
    if (setter.running) { settle.restart(); return }
    held = {}
    reader.running = true
  }

  function setLevel(name, percent) {
    if (Model.levelOf(levels, name) < 0) return
    levels = Model.withLevel(levels, name, percent)
    held[name] = true
    waiting[name] = Model.levelOf(levels, name)
    setNext()
  }

  // One at a time: omarchy-brightness-display drops a call that overlaps
  // another.
  function setNext() {
    if (setter.running) return
    for (var name in waiting) {
      var percent = waiting[name]
      delete waiting[name]
      setter.command = Model.setCommand(name, percent)
      setter.running = true
      return
    }
    settle.restart()
  }

  function step(name, delta) {
    var level = Model.levelOf(levels, name)
    if (level >= 0) setLevel(name, level + delta)
  }

  function moveCursor(delta) {
    if (rows.length === 0) return
    var index = rows.findIndex(function(row) { return row.name === selectedName })
    selectedName = rows[Math.max(0, Math.min(rows.length - 1, index + delta))].name
  }

  function showOsd(percent) {
    if (bar && bar.shell) bar.shell.summon("omarchy.osd", JSON.stringify({ icon: "brightness", value: percent }))
  }

  onOpenedChanged: {
    if (!opened) return
    cursorActive = false
    selectedName = Model.levelOf(levels, focusedName) >= 0 || rows.length === 0 ? focusedName : rows[0].name
    refresh()
  }

  Component.onCompleted: refresh()

  // A display takes a moment to answer after it is plugged in.
  Connections {
    target: Quickshell
    function onScreensChanged() { settle.restart() }
  }

  // Shows where a level really ended up, such as at the least a display allows.
  Timer {
    id: settle
    interval: 1500
    onTriggered: root.refresh()
  }

  Timer {
    interval: 5000
    repeat: true
    running: root.opened
    onTriggered: root.refresh()
  }

  Process {
    id: reader
    command: Model.readCommand()
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var next = Model.parseDisplays(text)
        if (!next) return
        root.levels = Model.nextLevels(root.levels, next, root.held)
        root.displays = next
      }
    }
  }

  Process {
    id: setter
    onExited: Qt.callLater(root.setNext)
  }

  // The keys may have moved a level since the last read, and the wheel steps
  // from the one known here.
  HoverHandler {
    onHoveredChanged: if (hovered && !root.opened) root.refresh()
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: "\u{F00E0}"
    tooltipText: strings.t("title")
    onPressed: root.toggle()
    onWheelMoved: function(delta) {
      var name = root.focusedName
      if (Model.levelOf(root.levels, name) < 0) return
      var wheel = Util.wheelSteps(root.wheelAccumulator, delta)
      root.wheelAccumulator = wheel.remainder
      if (wheel.steps === 0) return
      root.step(name, wheel.steps * 5)
      root.showOsd(Model.levelOf(root.levels, name))
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: panel.loadedContent
    contentWidth: panel.fittedContentWidth(Style.space(380))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight)

    content: PanelKeyCatcher {
      anchors.fill: parent
      implicitHeight: column.implicitHeight
      onMoveRequested: function(dx, dy) {
        if (!root.cursorActive) root.cursorActive = true
        else if (dy !== 0) root.moveCursor(dy)
        if (dx !== 0) root.step(root.selectedName, dx * 5)
      }
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }

      Column {
        id: column
        width: parent.width
        spacing: Style.space(10)

        // As wide as the longest name, up to a third of the panel.
        readonly property real nameWidth: {
          var widest = 0
          for (var i = 0; i < names.count; i++) {
            var row = names.itemAt(i)
            if (row) widest = Math.max(widest, row.titleWidth)
          }
          return Math.min(Math.ceil(widest), Math.round(width * 0.34))
        }

        PanelHero {
          width: parent.width
          title: strings.t("title")
          foreground: root.barForeground
          fontFamily: root.bar.fontFamily
          iconComponent: Text {
            textFormat: Text.PlainText
            text: "\u{F00E0}"
            color: root.barForeground
            font.family: root.bar.fontFamily
            font.pixelSize: Style.font.display
          }
        }

        PanelSeparator { foreground: root.barForeground }

        Text {
          visible: root.rows.length === 0
          width: parent.width
          textFormat: Text.PlainText
          text: strings.t("none")
          wrapMode: Text.WordWrap
          color: Qt.darker(root.barForeground, 1.4)
          font.family: root.bar.fontFamily
          font.pixelSize: Style.font.body
        }

        Column {
          width: parent.width
          spacing: Style.space(4)

          Repeater {
            id: names
            model: root.rows

            CursorSurface {
              id: row
              required property var modelData
              readonly property real titleWidth: label.implicitWidth
              readonly property int level: Math.max(1, Model.levelOf(root.levels, modelData.name))

              width: parent.width
              height: slider.implicitHeight + Style.spacing.controlGap
              hasCursor: root.cursorActive && root.selectedName === modelData.name
              foreground: root.barForeground
              outline: true

              Text {
                id: label
                anchors.left: parent.left
                anchors.leftMargin: Style.space(6)
                anchors.verticalCenter: parent.verticalCenter
                width: column.nameWidth
                textFormat: Text.PlainText
                text: row.modelData.title
                elide: Text.ElideRight
                color: root.barForeground
                font.family: root.bar.fontFamily
                font.pixelSize: Style.font.body
              }

              PanelSlider {
                id: slider
                bar: root.bar
                anchors.left: label.right
                anchors.leftMargin: Style.space(10)
                anchors.right: percent.left
                anchors.rightMargin: Style.space(6)
                anchors.verticalCenter: parent.verticalCenter
                minimum: 1
                maximum: 100
                step: 1
                integer: true
                value: row.level
                onMoved: function(v) { root.setLevel(row.modelData.name, v) }
                onReleased: function(v) { root.setLevel(row.modelData.name, v) }
              }

              Text {
                id: percent
                anchors.right: parent.right
                anchors.rightMargin: Style.space(6)
                anchors.verticalCenter: parent.verticalCenter
                width: widestPercent.implicitWidth
                horizontalAlignment: Text.AlignRight
                textFormat: Text.PlainText
                text: Commons.I18n.formatNumber(Math.round(slider.dragging ? slider.liveValue : row.level)) + "%"
                color: Qt.darker(root.barForeground, 1.4)
                font.family: root.bar.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              Text {
                id: widestPercent
                visible: false
                textFormat: Text.PlainText
                text: Commons.I18n.formatNumber(100) + "%"
                font: percent.font
              }

              HoverHandler {
                onHoveredChanged: {
                  if (!hovered) return
                  root.cursorActive = true
                  root.selectedName = row.modelData.name
                }
              }
            }
          }
        }
      }
    }
  }
}
