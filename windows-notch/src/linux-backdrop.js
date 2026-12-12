const net = require('node:net');
const path = require('node:path');
const { layoutDir, titleFor } = require('./linux-layout');

function readLinuxBackdrop(win, decode, socketPath = path.join(layoutDir(), 'glass.sock')) {
  if (win.glassSocket) return null;
  return new Promise(resolve => {
    const socket = win.glassSocket = net.createConnection(socketPath);
    const chunks = [];
    let length = 0;
    function finish(frame = null) {
      if (win.glassSocket === socket) delete win.glassSocket;
      socket.destroy();
      resolve(frame);
    }
    socket.setTimeout(1500, () => finish());
    socket.on('error', () => finish());
    socket.on('close', () => finish());
    socket.once('connect', () => socket.write(titleFor(win.displayId) + '\n'));
    socket.on('data', chunk => {
      length += chunk.length;
      if (length > 256 * 1024) return finish();
      chunks.push(chunk);
    });
    socket.once('end', () => {
      if (!length || win.glassSocket !== socket) return finish();
      try {
        const png = Buffer.concat(chunks);
        if (win.glassFrame?.equals(png)) return finish({ same: true });
        // Rejeite dimensões estranhas antes de decodificar.
        const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
        if (!width || !height || width > 220 || height > 220) return finish();
        const pixels = decode(png);
        if (pixels.length !== width * height * 4) return finish();
        win.glassFrame = png;
        finish({ width, height, pixels });
      } catch { finish(); }
    });
  }).then(frame => {
    if (!frame) delete win.glassFrame;
    return frame;
  });
}

module.exports = { readLinuxBackdrop };
