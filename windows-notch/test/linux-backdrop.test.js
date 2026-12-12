const { test, expect } = require('bun:test');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { readLinuxBackdrop } = require('../src/linux-backdrop');
const { stopBackdrop } = require('../src/backdrop');

test('GNOME recebe só o título, descarta quadros repetidos e recupera após falha', async () => {
  const id = 'notch-' + process.pid;
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\' + id : path.join(os.tmpdir(), id + '.sock');
  const win = { displayId: 42 };
  const png = Buffer.alloc(24);
  png.writeUInt32BE(2, 16);
  png.writeUInt32BE(1, 20);
  const requests = [];
  const server = net.createServer(socket => socket.once('data', data => {
    requests.push(data.toString());
    socket.end(png);
  }));
  await new Promise(resolve => server.listen(address, resolve));
  const read = () => readLinuxBackdrop(win, () => Buffer.alloc(8), address);
  try {
    const first = read();
    expect(read()).toBeNull();
    expect(await first).toMatchObject({ width: 2, height: 1 });
    expect(await read()).toEqual({ same: true });
    png.writeUInt32BE(221, 16);
    expect(await read()).toBeNull();
    png.writeUInt32BE(2, 16);
    expect((await read()).pixels.length).toBe(8);
    expect(requests).toEqual(Array(4).fill('ai-notch:42\n'));
    stopBackdrop(win);
    expect(win.glassFrame).toBeUndefined();
  } finally {
    server.close();
  }
});
