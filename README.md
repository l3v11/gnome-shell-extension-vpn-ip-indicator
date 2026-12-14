# VPN IP Indicator

A lightweight GNOME Shell extension that displays active VPN tunnel IPv4 addresses directly in the top panel and lets you copy them with one click.

<p align="center">
  <img src="assets/multiple-vpn-interfaces.png" alt="VPN IP Indicator showing multiple active VPN interfaces and their IPv4 addresses">
</p>

## Features

- Displays the primary active VPN IPv4 address in the GNOME top panel.
- Supports multiple active VPN interfaces.
- Shows a dropdown containing each active VPN IP address and its interface name.
- Copies an IP address to the clipboard when clicked.
- Displays a notification after copying an address.
- Automatically selects the next available VPN as the primary address when the current primary interface disconnects.
- Hides the indicator when no supported active VPN interface has a valid global IPv4 address.
- Hides the dropdown arrow when only one VPN interface is active.
- Updates interface information automatically.

## Supported Interfaces

The extension detects VPN tunnel interfaces, including:

- TUN
- TAP
- WireGuard

Detection is based on interface names and Linux interface link information.

## Installation

### From GNOME Extensions

Once published, install **VPN IP Indicator** from [extensions.gnome.org](https://extensions.gnome.org/).

### Manual Installation

Download the latest release from the [Releases](https://github.com/l3v11/gnome-shell-extension-vpn-ip-indicator/releases/latest) page.

Install the downloaded archive:

```bash
gnome-extensions install vpn-ip-indicator@l3v11.github.io.shell-extension.zip
```

Log out and log back in, then enable the extension using GNOME Extensions or:

```bash
gnome-extensions enable vpn-ip-indicator@l3v11.github.io
```

## Usage

1. Connect to a supported VPN.
2. The VPN IP address appears in the GNOME top panel.
3. Click the displayed IP address to copy it to the clipboard.
4. When multiple VPN interfaces are active, click the dropdown arrow to view their IP addresses and interface names.
5. Select an address from the dropdown to copy that specific IP.

The extension automatically updates when VPN interfaces connect or disconnect.

## How It Works

The extension uses the `ip` command provided by `iproute2` to retrieve active IPv4 interface information:

```bash
ip -j -d -4 address show up
```

It identifies supported VPN interfaces, filters out invalid or non-global IPv4 addresses, and displays the available addresses in the panel.

Interface information is refreshed every 3 seconds.

## Privacy

VPN IP Indicator works locally on your system.

- No external IP lookup services.
- No telemetry or analytics.
- No user data collection.
- No network requests.

## License

This program is distributed under the terms of the GNU General Public License, version 3 or later.
