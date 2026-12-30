# Brightness

[![Version](https://img.shields.io/github/v/release/mg-omarchy-plugins/brightness?label=version)](https://github.com/mg-omarchy-plugins/brightness/releases)

A brightness icon for [Omarchy](https://omarchy.org)'s bar, with a slider for
each attached display.

- **Click** the icon for the sliders. The list follows the displays as you plug
  them in and out. One without a brightness control is left out.
- **Scroll** on the icon to change the display you are working on.
- **Keys** in the panel: up and down pick a display, left and right change it by 5.

It sets levels with Omarchy's own `omarchy-brightness-display`: the backlight of
a laptop, DDC/CI for a monitor. A monitor without DDC/CI, such as Samsung's smart
monitors, is left out, unless you add [software dimming](#monitors-without-a-brightness-control).

## Install

```sh
omarchy plugin add https://github.com/mg-omarchy-plugins/brightness
omarchy plugin enable mg.brightness --section right
```

To open it with a key, bind `omarchy-shell mg.brightness toggle`.

## Monitors without a brightness control

Software dimming gives them a slider too. It is optional:

```sh
omarchy pkg add gcc wayland pkgconf jq
~/.config/omarchy/plugins/mg.brightness/setup install
```

It builds a small service for your user; nothing runs as root. Run it again after
updating the plugin. `setup remove` takes it out again, which you should do before
removing the plugin.

- The picture is dimmed by scaling the monitor's gamma ramp. Screenshots are not
  affected. On an OLED this lowers the light the panel gives off; on an LCD the
  backlight stays as it is.
- DDC/CI is tried first, so a monitor that has it is never dimmed in software.
- A level belongs to one monitor. Another one on the same port is left alone.
- The lowest level is 10%, so the screen can't get too dark to find the slider.

Omarchy's brightness keys don't know about it. To have them dim these monitors as
well, add this to `~/.config/hypr/bindings.lua`:

```lua
o.rebind("XF86MonBrightnessUp", "Brightness up", "mg-soft-brightness key raise", { locked = true, repeating = true })
o.rebind("XF86MonBrightnessDown", "Brightness down", "mg-soft-brightness key lower", { locked = true, repeating = true })
```

In a script, `mg-soft-brightness set HDMI-A-1 60` sets a level and
`mg-soft-brightness get HDMI-A-1` prints it.

## Tests

```sh
node --test tests/
```

## Versions

The [releases page](https://github.com/mg-omarchy-plugins/brightness/releases) says what changed in each version. The middle number goes up for new features, the last one for fixes. `omarchy plugin update mg.brightness` brings the newest.

## License

[MIT](LICENSE). The gamma protocol in `soft-brightness/` has its own notice.
