import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import {PACKAGE_VERSION} from 'resource:///org/gnome/shell/misc/config.js';

// O cliente informa apenas o título. O compositor determina a região e o PID.
export class GlassService {
    constructor(dir, findWindow) {
        this._find = findWindow;
        this._decisions = new WeakMap();
        this._pending = new Set();
        this._file = dir.get_child('glass.sock');
        if (this._file.query_exists(null)) this._file.delete(null);
        this._service = new Gio.SocketService();
        this._service.add_address(Gio.UnixSocketAddress.new(this._file.get_path()),
            Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT, null);
        this._service.connect('incoming', (_service, connection) => {
            if (this._pending.size >= 8) {
                connection.close(null);
                return true;
            }
            this._pending.add(connection);
            const cancel = new Gio.Cancellable();
            const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
                cancel.cancel();
                return GLib.SOURCE_REMOVE;
            });
            connection.get_input_stream().read_bytes_async(64, GLib.PRIORITY_DEFAULT, cancel, (input, result) => {
                if (!cancel.is_cancelled()) GLib.source_remove(timer);
                if (!this._pending.has(connection)) return;
                try {
                    const line = new TextDecoder().decode(input.read_bytes_finish(result).get_data());
                    if (!/^ai-notch:-?\d+\n$/.test(line)) return this._close(connection);
                    this._send(connection, line.trim()).catch(() => this._close(connection));
                } catch {
                    this._close(connection);
                }
            });
            return true;
        });
        this._service.start();
    }

    _close(connection) {
        if (this._pending.delete(connection)) connection.close(null);
    }

    _allowed(win) {
        if (this._decisions.has(win)) return this._decisions.get(win);
        if (this._dialog) return false;
        const dialog = this._dialog = new ModalDialog.ModalDialog();
        const app = Shell.WindowTracker.get_default().get_window_app(win);
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: 'Permitir a refração do fundo?',
            description: `${app?.get_name() ?? 'Um aplicativo'} quer ler repetidamente a área atrás desta janela do notch, inclusive o conteúdo de outros aplicativos. Permita apenas se você ativou o Liquid Glass.`,
        }));
        const decide = allowed => {
            this._decisions.set(win, allowed);
            dialog.close();
            this._dialog = null;
        };
        dialog.setButtons([
            {label: 'Negar', action: () => decide(false), key: Clutter.KEY_Escape},
            {label: 'Permitir nesta janela', action: () => decide(true)},
        ]);
        if (!dialog.open()) {
            dialog.destroy();
            this._dialog = null;
        }
        return false;
    }

    async _send(connection, title) {
        const win = this._find(title);
        const actor = win?.get_compositor_private();
        if (!actor?.mapped || !actor.opacity || win.minimized || Main.sessionMode.isLocked || Main.sessionMode.isGreeter ||
            Main.overview.visible || Main.modalCount || win.get_pid() <= 0 ||
            connection.get_socket().get_credentials().get_unix_pid() !== win.get_pid() ||
            !this._allowed(win)) return this._close(connection);

        const {x, y, width, height} = win.get_frame_rect();
        if (width < 1 || height < 1 || width > 460 || height > 640)
            return this._close(connection);
        const rect = new Mtk.Rectangle({x, y, width, height});
        const scale = Math.min(1, 220 / Math.max(width, height));
        const opacity = actor.opacity;
        let content;
        try {
            // Restaure a opacidade antes de devolver o controle ao compositor.
            actor.opacity = 0;
            content = Number.parseInt(PACKAGE_VERSION) >= 50
                ? global.stage.paint_to_content(rect, scale, global.stage.get_color_state(), Clutter.PaintFlag.NO_CURSORS)
                : global.stage.paint_to_content(rect, scale, Clutter.PaintFlag.NO_CURSORS);
        } finally {
            actor.opacity = opacity;
        }
        const stream = Gio.MemoryOutputStream.new_resizable();
        await Shell.Screenshot.composite_to_stream(content.get_texture(), 0, 0, -1, -1, 1, null, 0, 0, 1, stream);
        stream.close(null);
        if (!this._pending.has(connection) || this._find(title) !== win) return this._close(connection);
        connection.get_output_stream().write_all_async(stream.steal_as_bytes().get_data(),
            GLib.PRIORITY_DEFAULT, null, (output, result) => {
                try { output.write_all_finish(result); } catch { /* cliente desconectado */ }
                this._close(connection);
            });
    }

    destroy() {
        this._service.stop();
        this._service.close();
        this._dialog?.destroy();
        for (const connection of this._pending) this._close(connection);
        if (this._file.query_exists(null)) this._file.delete(null);
    }
}
