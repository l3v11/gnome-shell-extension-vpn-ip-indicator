import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const REFRESH_INTERVAL = 3;

class VPNIndicator {
    constructor() {
        this._cancellable = new Gio.Cancellable();
        this._process = null;
        this._queryInFlight = false;
        this._lastError = null;
        this._lastSignature = '';
        this._primaryAddress = null;
        this._primaryInterfaceName = null;
        this._menuRegistered = false;

        this._ipCommand = GLib.find_program_in_path('ip') ??
            ['/usr/bin/ip', '/usr/sbin/ip', '/bin/ip', '/sbin/ip']
                .find(path => GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE));

        this._connectionOrder = new Map();
        this._nextConnectionOrder = 0;

        this.button = new PanelMenu.Button(
            0.0,
            'VPN IP Indicator'
        );

        // Disable only the menu gesture, preserving other actor actions.
        for (const action of this.button.get_actions()) {
            if (action instanceof Clutter.ClickGesture)
                action.set_enabled(false);
        }

        const box = new St.BoxLayout({
            style_class: 'panel-status-menu-box',
        });

        this._ipLabel = new St.Label({
            text: '',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._ipButton = new St.Button({
            child: this._ipLabel,
            style_class: 'vpn-ip-control',
            style: 'padding: 0 6px; background-color: transparent; border: none; box-shadow: none;',
            can_focus: true,
            track_hover: true,
        });

        this._ipButtonSignal = this._ipButton.connect('clicked', () => {
            this._copyIP(
                this._primaryAddress,
                this._primaryInterfaceName
            );
        });

        const arrowLabel = new St.Label({
            text: '▾',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._arrowButton = new St.Button({
            child: arrowLabel,
            style_class: 'vpn-ip-control',
            style: 'padding: 0 2px 0 8px; background-color: transparent; border: none; box-shadow: none;',
            can_focus: true,
            track_hover: true,
        });

        this._arrowButtonSignal = this._arrowButton.connect('clicked', () => {
            this.button.menu.toggle();
        });

        box.add_child(this._ipButton);
        box.add_child(this._arrowButton);

        this.button.add_child(box);
        this.button.visible = false;

        this._refresh();

        this._refreshTimer = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            REFRESH_INTERVAL,
            () => {
                this._refresh();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _refresh() {
        if (!this._ipCommand) {
            this._logError("'ip' command not found");
            return;
        }

        if (this._queryInFlight || this._cancellable.is_cancelled())
            return;

        this._queryInFlight = true;

        try {
            this._process = Gio.Subprocess.new(
                [
                    this._ipCommand,
                    '-j',
                    '-d',
                    '-4',
                    'address',
                    'show',
                    'up',
                ],
                Gio.SubprocessFlags.STDOUT_PIPE |
                Gio.SubprocessFlags.STDERR_PIPE
            );

            this._process.communicate_utf8_async(
                null,
                this._cancellable,
                (proc, result) => {
                    this._queryInFlight = false;
                    this._process = null;

                    let stdout;
                    let stderr;

                    try {
                        const [communicated, output, errorOutput] =
                            proc.communicate_utf8_finish(result);

                        stdout = output;
                        stderr = errorOutput;

                        if (!communicated) {
                            if (!this._cancellable.is_cancelled()) {
                                this._logError(
                                    stderr?.trim() ||
                                    'Failed to communicate with ip command'
                                );
                            }

                            return;
                        }
                    } catch (error) {
                        if (!this._cancellable.is_cancelled())
                            this._logError(error.message);

                        return;
                    }

                    if (this._cancellable.is_cancelled())
                        return;

                    if (!proc.get_successful()) {
                        let status = 'terminated unsuccessfully';

                        if (proc.get_if_exited()) {
                            status = `exited with status ${proc.get_exit_status()}`;
                        } else if (proc.get_if_signaled()) {
                            status = `terminated by signal ${proc.get_term_sig()}`;
                        }

                        const details = stderr?.trim();
                        const message = details
                            ? `ip command ${status}: ${details}`
                            : `ip command ${status}`;

                        this._logError(message);
                        return;
                    }

                    try {
                        if (!stdout?.trim()) {
                            this._logError(
                                'ip command returned empty output'
                            );
                            return;
                        }

                        const links = JSON.parse(stdout);

                        this._lastError = null;

                        const interfaces = this._getVPNInterfaces(links);

                        this._updateMenu(interfaces);
                    } catch (error) {
                        this._logError(error.message);
                    }
                }
            );
        } catch (error) {
            if (this._process) {
                this._process.force_exit();
                this._process = null;
            }

            this._queryInFlight = false;
            this._logError(error.message);
        }
    }

    _logError(message) {
        if (message === this._lastError)
            return;

        this._lastError = message;

        console.error(
            `[VPN IP Indicator] ${message}`
        );
    }

    _getVPNInterfaces(links) {
        const interfaces = [];

        for (const link of links) {
            const name = link.ifname;
            const kind = link.linkinfo?.info_kind;

            if (!name)
                continue;

            const isTunnel =
                /^(tun|tap)\d*$/i.test(name) ||
                /^wg\d*$/i.test(name) ||
                ['tun', 'tap', 'wireguard'].includes(kind);

            if (!isTunnel)
                continue;

            const address = link.addr_info?.find(addr => {
                const flags = addr.flags ?? [];

                return (
                    addr.family === 'inet' &&
                    addr.scope === 'global' &&
                    addr.local &&
                    !addr.local.startsWith('127.') &&
                    !addr.local.startsWith('169.254.') &&
                    !flags.includes('tentative') &&
                    !flags.includes('dadfailed')
                );
            });

            if (!address)
                continue;

            interfaces.push({
                name,
                address: address.local,
            });
        }

        return interfaces.sort((a, b) =>
            a.name.localeCompare(b.name)
        );
    }

    _updateMenu(interfaces) {
        const activeNames = new Set(
            interfaces.map(vpn => vpn.name)
        );

        for (const name of this._connectionOrder.keys()) {
            if (!activeNames.has(name))
                this._connectionOrder.delete(name);
        }

        for (const vpn of interfaces) {
            if (!this._connectionOrder.has(vpn.name)) {
                this._connectionOrder.set(
                    vpn.name,
                    this._nextConnectionOrder++
                );
            }
        }

        // Keep the first detected VPN primary until it disconnects.
        const orderedInterfaces = [...interfaces].sort((a, b) =>
            this._connectionOrder.get(a.name) -
            this._connectionOrder.get(b.name)
        );

        this._primaryAddress =
            orderedInterfaces[0]?.address ?? null;

        this._primaryInterfaceName =
            orderedInterfaces[0]?.name ?? null;

        this._ipLabel.text = this._primaryAddress ?? '';

        this.button.visible = orderedInterfaces.length > 0;
        this._arrowButton.visible = orderedInterfaces.length > 1;

        // Menu registration controls panel hover-switching.
        this._setMenuRegistered(orderedInterfaces.length > 1);

        const signature = JSON.stringify(orderedInterfaces);

        if (signature === this._lastSignature)
            return;

        this._lastSignature = signature;

        this.button.menu.removeAll();

        for (const vpn of orderedInterfaces) {
            const item = new PopupMenu.PopupMenuItem(vpn.address);

            item.set_style(
                'padding: 10px 16px; margin: 3px 0;'
            );

            item.label.x_expand = false;

            const interfaceLabel = new St.Label({
                text: vpn.name,
                style_class: 'popup-status-menu-item',
                style: 'padding-left: 32px;',
                x_expand: true,
                x_align: Clutter.ActorAlign.END,
                y_align: Clutter.ActorAlign.CENTER,
            });

            item.add_child(interfaceLabel);

            item.connect('activate', () => {
                this._copyIP(vpn.address, vpn.name);
            });

            this.button.menu.addMenuItem(item);
        }
    }

    _setMenuRegistered(registered) {
        if (this._menuRegistered === registered)
            return;

        if (registered) {
            Main.panel.menuManager.addMenu(this.button.menu);
        } else {
            Main.panel.menuManager.removeMenu(this.button.menu);
        }

        this._menuRegistered = registered;
    }

    _copyIP(address, interfaceName) {
        if (!address)
            return;

        St.Clipboard.get_default().set_text(
            St.ClipboardType.CLIPBOARD,
            address
        );

        Main.notify(
            'VPN IP copied',
            `${interfaceName}: ${address}`
        );
    }

    destroy() {
        if (this._refreshTimer) {
            GLib.Source.remove(this._refreshTimer);
            this._refreshTimer = null;
        }

        this._cancellable.cancel();

        if (this._process) {
            this._process.force_exit();
            this._process = null;
        }

        this._setMenuRegistered(false);

        if (this._ipButtonSignal) {
            this._ipButton.disconnect(this._ipButtonSignal);
            this._ipButtonSignal = null;
        }

        if (this._arrowButtonSignal) {
            this._arrowButton.disconnect(this._arrowButtonSignal);
            this._arrowButtonSignal = null;
        }

        this._ipLabel.destroy();
        this._ipButton.destroy();
        this._arrowButton.destroy();
        this.button.destroy();

        this._ipLabel = null;
        this._ipButton = null;
        this._arrowButton = null;
        this.button = null;
    }
}

export default class VPNIPIndicatorExtension extends Extension {
    enable() {
        this._indicator = new VPNIndicator();

        Main.panel.addToStatusArea(
            this.uuid,
            this._indicator.button
        );

        this._indicator._menuRegistered = true;
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
