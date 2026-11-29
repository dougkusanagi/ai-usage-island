const { test, expect } = require('bun:test');
const { EventEmitter } = require('node:events');
const C = require('../src/cli-install');

test('mapeia o nome do CLI de cada serviço', () => {
  expect(C.cliNameFor('claude')).toBe('claude');
  expect(C.cliNameFor('codex')).toBe('codex');
  expect(C.cliNameFor('antigravity')).toBe('agy');
  expect(C.cliNameFor('outro')).toBeNull();
});

test('gera especificação de instalação para Windows e Linux', () => {
  const claudeWin = C.installSpec('claude', { platform: 'win32' });
  expect(claudeWin.file).toBe('powershell.exe');
  expect(claudeWin.args.at(-1)).toContain('claude.ai/install.ps1');

  const agyWin = C.installSpec('antigravity', { platform: 'win32', find: () => null });
  expect(agyWin.file).toBe('winget');
  expect(agyWin.args).toContain('Google.AntigravityCLI');

  const codexBun = C.installSpec('codex', { platform: 'win32', find: n => (n === 'bun' ? 'C:\\bin\\bun.exe' : null) });
  expect(codexBun.file).toBe('C:\\bin\\bun.exe');
  expect(codexBun.args).toEqual(['add', '-g', '@openai/codex']);

  expect(() => C.installSpec('codex', { platform: 'win32', find: () => null })).toThrow('Bun ou o Node.js');
});

test('installCli executa o instalador e reporta erro legível se falhar', async () => {
  const fakeRun = (code, stderr = '') => () => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    setImmediate(() => {
      if (stderr) c.stderr.emit('data', Buffer.from(stderr));
      c.emit('close', code);
    });
    return c;
  };
  const ok = await C.installCli('antigravity', { platform: 'win32', find: () => 'C:\\bin\\agy.exe', run: fakeRun(0) });
  expect(ok).toEqual({ ok: true, cliName: 'agy', cliInstalled: true });

  await expect(C.installCli('antigravity', { platform: 'win32', find: () => null, run: fakeRun(1, 'sem rede') }))
    .rejects.toThrow('sem rede');
});
