const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const { demo } = require('../src/usage');
const path = require('node:path');
const assert = require('node:assert/strict');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const prefs = { theme: 'dark', surfaceStyle: 'liquid', edge: 'top', resetFormat: '24h', coloredBars: true };
ipcMain.handle('prefs', () => prefs);
ipcMain.handle('settings:get', () => ({ prefs, accounts: [], monitors: [] }));
app.whenReady().then(async () => {
  for (const webgl of [true, false]) {
    for (const settings of [false, true]) {
      const src = path.resolve(__dirname, '../src');
      nativeTheme.themeSource = settings ? 'light' : 'dark';
      const win = new BrowserWindow({ show: false, opacity: 0.01, x: 0, y: 0, skipTaskbar: true, width: settings ? 720 : 460, height: 640,
        frame: false, transparent: !settings, webPreferences: { webgl, backgroundThrottling: false,
          preload: path.join(src, settings ? 'settings-preload.js' : 'preload.js') } });
      win.setIgnoreMouseEvents(true);
      win.showInactive();
      const wc = win.webContents;
      const run = code => wc.executeJavaScript(code);
      wc.on('console-message', event => console.log(event.message));
      await win.loadFile(path.join(src, settings ? 'settings.html' : 'index.html'));
      if (!settings) {
        wc.send('usage', { accounts: demo(2), at: Date.now() });
        await wait(120);
        assert.equal(await run('document.querySelectorAll(".chip").length'), 4);
        assert.equal(await run('document.querySelectorAll(".row").length'), 0);
        await run('document.querySelector("#notch").dispatchEvent(new MouseEvent("mouseenter"))');
      }
      await wait(750);
      const mode = await run('[document.body.dataset.style,document.body.classList.contains("css-glass"),document.querySelector("canvas").width]');
      console.log({ settings, webgl, mode }, await run('[document.visibilityState,document.querySelector(\"canvas\").offsetWidth]'));
      assert.equal(mode[0], 'liquid');
      if (!webgl) assert.equal(mode[1], true);
      if (!mode[1]) assert.ok(mode[2] > 390);
      if (settings) {
        assert.ok(await run('document.querySelector(".brand img").naturalWidth > 0'), 'O ícone dos ajustes não carregou');
        await run('document.querySelector("#t-ajustes").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');
        assert.equal(await run('document.querySelector("#tab-contas").hidden'), false);
      } else {
        assert.equal(await run('document.querySelectorAll(".row").length'), 6);
        assert.ok(await run('document.querySelector("#panel").offsetHeight <= 640'));
      }
      for (const style of ['solid', 'glass', 'liquid']) {
        await run("applySurfaceStyle('" + style + "')");
        assert.equal(await run('document.body.dataset.style'), style);
        assert.equal(await run('document.body.classList.contains("css-glass")'), style === 'liquid' && mode[1]);
      }
      win.destroy();
    }
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => {});
