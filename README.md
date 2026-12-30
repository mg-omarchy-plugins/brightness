# Brightness

[![Version](https://img.shields.io/github/v/release/mg-omarchy-plugins/brightness?label=version)](https://github.com/mg-omarchy-plugins/brightness/releases)

A brightness icon for [Omarchy](https://omarchy.org)'s bar, with a slider for
each attached display.

- **Click** the icon for the sliders. The list follows the displays as you plug
  them in and out. One without a brightness control is left out.
- **Scroll** on the icon to change the display you are working on.
- **Keys** in the panel: up and down pick a display, left and right change it by 5.

It sets levels with Omarchy's own `omarchy-brightness-display`: the backlight of
a laptop, DDC/CI for a monitor. A monitor without DDC/CI is left out, unless a
command named `mg-soft-brightness` is there to dim it in software. That is a
helper of mine that isn't published.

## Install

```sh
omarchy plugin add https://github.com/mg-omarchy-plugins/brightness
omarchy plugin enable mg.brightness --section right
```

To open it with a key, bind `omarchy-shell mg.brightness toggle`.

## Tests

```sh
node --test tests/
```

## Versions

The [releases page](https://github.com/mg-omarchy-plugins/brightness/releases) says what changed in each version. The middle number goes up for new features, the last one for fixes. `omarchy plugin update mg.brightness` brings the newest.

## License

[MIT](LICENSE)
