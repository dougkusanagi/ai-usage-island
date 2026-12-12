const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const { readBackdrop, stopBackdrop, supported } = require('../src/backdrop');
const { demo } = require('../src/usage');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  assert.ok(supported(false));
  const options = { x: 80, y: 100, width: 460, height: 640, hasShadow: false, resizable: false, frame: false, show: false, alwaysOnTop: true, skipTaskbar: true };
  const pattern = new BrowserWindow({ ...options, width: 550, height: 720, x: 60, y: 80, backgroundColor: '#ff3010' });
  await pattern.loadURL('data:text/html,' + encodeURIComponent('<body style="background:#ff3010">'));
  pattern.show();
  await wait(450);
  const win = new BrowserWindow({ ...options, transparent: true, webPreferences: { preload: path.resolve(__dirname, '../src/preload.js') } });
  win.setIgnoreMouseEvents(true);
  await win.loadURL('data:text/html,' + encodeURIComponent('<body style="background:#10ff30aa">'));
  win.showInactive();
  win.moveTop();
  await wait(500);
  const size = { width: 140, height: 30 };
  win.setContentProtection(true);
  await wait(250);
  const sample = await readBackdrop(win, false, 'top', size);
  assert.ok(sample?.pixels, 'No sample returned');
  const center = 4 * (size.width * 15 + 70);
  const [blue, green, red] = sample.pixels.subarray(center, center + 3);

  await pattern.webContents.executeJavaScript('document.body.style.backgroundColor = "blue"');
  await wait(600);
  const check = await readBackdrop(win, false, 'top', size);
  assert.ok(check?.pixels && check.pixels[center] > 200, 'Changed background should be blue');
  assert.ok(red > 200 && green < 110 && blue < 110, 'Expected red pattern behind green overlay');
  console.log('Native backdrop excludes the overlay');
  stopBackdrop(win);
  let native = true;
  const prefs = { theme: 'dark', surfaceStyle: 'liquid', edge: 'top', canRefract: true, refractDesktop: true };
  ipcMain.handle('prefs', () => prefs);
  ipcMain.handle('backdrop', (_, size) => {
    if (!size) return stopBackdrop(win);
    if (native) return readBackdrop(win, false, 'top', size);
    // Synthetic diagonal bars for repeatable optical tests, independent of the desktop.
    const width = Math.round(size.width), height = Math.round(size.height);
    const pixels = Buffer.alloc(width*height*4);
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      const v = (x+y)%48 < 24 ? 255 : 20;
      pixels.writeUInt32LE((v << 16) | (90 << 8) | (255-v), (y*width+x)*4);
    }
    return { width, height, pixels };
  });
  const wc = win.webContents;
  const run = code => wc.executeJavaScript(code);
  nativeTheme.themeSource = 'dark';
  await win.loadFile(path.resolve(__dirname, '../src/index.html'));
  wc.send('usage', { accounts: demo(2), at: Date.now() });
  await wait(850);
  assert.equal(await run('document.querySelector("canvas").dataset.live'), 'true');
  assert.ok(win.isContentProtected());
  wc.send('prefs', { ...prefs, refractDesktop: false });
  await wait(150);
  assert.ok(!win.isContentProtected());
  native = false;
  pattern.destroy();
  wc.send('prefs', prefs);
  await run('document.querySelector("#notch").dispatchEvent(new MouseEvent("mouseenter"))');
  await wait(950);
  assert.equal(await run('document.querySelector("canvas").dataset.live'), 'true');
  assert.equal(await run('document.querySelectorAll(".row").length'), 6);
  await run('document.querySelector("#panel").style.visibility = "hidden"');
  await wait(100);
  const lens = await wc.capturePage();
  const bitmap = lens.toBitmap();
  const { width } = lens.getSize();
  const delta = (x,y) => {
    const i = (y*width+x)*4;
    return bitmap[i+2] - bitmap[i];
  };
  // Diagonal stripes have identical colour along x+y=constant. Compare
  // their phase near the curved left edge to the undistorted interior.
  let flips = 0;
  for (let y=70; y<270; y++) {
    if (delta(35,y)*delta(83,y-48) < 0) flips++;
  }
  console.log('Refracted samples:', flips);
  assert.ok(flips > 25);
  wc.send('prefs', { ...prefs, surfaceStyle: 'solid' });
  await wait(100);
  assert.equal(await run('document.querySelector("canvas").dataset.live'), undefined);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
