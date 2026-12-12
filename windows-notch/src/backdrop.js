'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

function backdropPath(packaged) {
  return packaged ? path.join(process.resourcesPath, 'Backdrop.exe') : path.join(__dirname, '../build/Backdrop.exe');
}

function supported(packaged) {
  if (process.platform === 'linux') return Boolean(process.env.XDG_RUNTIME_DIR && process.env.WAYLAND_DISPLAY);
  return process.platform === 'win32' && Number(require('node:os').release().split('.')[2]) >= 19041 &&
    fs.existsSync(backdropPath(packaged));
}

// The renderer can specify the size of its notch, never desktop coordinates.
// Keep the texture small: fine detail is deliberately diffused behind text.
function region({ width, height }, edge, size) {
  if (!Number.isFinite(size?.width) || !Number.isFinite(size?.height)) return null;
  const side = edge === 'left' || edge === 'right';
  const w = Math.min(width, 396 + (side ? 0 : 20), Math.ceil(size.width));
  const h = Math.min(height, 640, Math.ceil(size.height));
  if (w <= 0 || h <= 0) return null;
  const x = side ? (edge === 'left' ? 0 : width - w) : Math.round((width - w) / 2);
  const y = side ? Math.round((height - h) / 2) : (edge === 'top' ? 0 : height - h);
  const scale = Math.min(1, 220 / Math.max(w, h));
  return [x, y, w, h, width, height, Math.ceil(w * scale), Math.ceil(h * scale)];
}

function stopBackdrop(win) {
  if (win?.glassSocket) {
    win.glassSocket.destroy();
    delete win.glassSocket;
  }
  if (win) delete win.glassFrame;
  const session = win?.backdrop;
  if (!session) return;
  delete win.backdrop;
  clearTimeout(session.timeout);
  session.resolve?.(null);
  session.child.kill();
  if (!win.isDestroyed()) win.setContentProtection(false);
}

function start(win, packaged) {
  const handle = win.getNativeWindowHandle().readBigUInt64LE().toString();
  win.setContentProtection(true);
  const child = spawn(backdropPath(packaged), [handle], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const session = win.backdrop = { child };
  const stop = () => { if (win.backdrop === session) stopBackdrop(win); };
  child.once('error', stop);
  child.once('exit', stop);
  child.stdin.on('error', stop);
  child.stdout.on('data', chunk => {
    if (!session.resolve || win.backdrop !== session) return;
    const { pixels } = session;
    session.offset += chunk.copy(pixels, session.offset);
    if (session.offset !== pixels.length) return;
    const { resolve, width, height } = session;
    session.resolve = null;
    const same = session.previous?.equals(pixels) && width === session.previousWidth;
    session.previous = pixels;
    session.previousWidth = width;
    resolve(same ? { same } : { width, height, pixels });
  });
  return session;
}

function readBackdrop(win, packaged, edge, size) {
  if (!win.isVisible() || win.isMinimized()) return null;
  const bounds = region(win.getContentBounds(), edge, size);
  if (!bounds) return null;
  if (process.platform === 'linux') {
    const { readLinuxBackdrop } = require('./linux-backdrop');
    return readLinuxBackdrop(win, png => require('electron').nativeImage.createFromBuffer(png).toBitmap());
  }
  const session = win.backdrop || start(win, packaged);
  if (session.resolve) return null;
  const [, , , , , , width, height] = bounds;
  // A stalled helper or a suspended renderer must not leave capture exclusion on.
  clearTimeout(session.timeout);
  session.timeout = setTimeout(() => stopBackdrop(win), 2500);
  return new Promise(resolve => {
    Object.assign(session, { resolve, width, height, offset: 0, pixels: Buffer.allocUnsafe(width * height * 4) });
    session.child.stdin.write(bounds.join(' ') + '\n');
  });
}

module.exports = { supported, region, readBackdrop, stopBackdrop };
