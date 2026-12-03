const { test, expect } = require('bun:test');
const { normalizeClaude, normalizeOpenAI, normalizeResetCredits, normalizeAntigravity, extractAntigravityToken, extractAntigravityRefreshToken, oauthClientCandidates, redeemClaudeResetCredit, resetMs, keepStale, backoffMs } = require('../src/usage');

test('Claude: 5h e semanal com restante calculado', () => {
  const r = normalizeClaude({ five_hour: { utilization: 38, resets_at: '2026-10-24T18:00:00Z' }, seven_day: { utilization: 19 } });
  expect(r.windows.map(w => [w.label, w.remaining])).toEqual([['5 horas', 62], ['Semanal', 81]]);
  expect(r.windows[0].reset).toBe(Date.parse('2026-10-24T18:00:00Z'));
  expect(r.windows[1].reset).toBeNull();
});

test('Claude sem janelas gera erro legível', () => {
  expect(() => normalizeClaude({})).toThrow('O Claude não informou limites de uso.');
});

test('Codex: janelas primária e secundária, reset em segundos', () => {
  const r = normalizeOpenAI({ plan_type: 'plus', rate_limit: {
    primary_window: { used_percent: 88, limit_window_seconds: 18000, reset_at: 1793000000 },
    secondary_window: { used_percent: 120, limit_window_seconds: 604800 } } });
  expect(r.plan).toBe('plus');
  expect(r.windows.map(w => [w.label, w.remaining])).toEqual([['5 horas', 12], ['Semanal', 0]]);
  expect(r.windows[0].reset).toBe(1793000000 * 1000);
  expect(r.resetCredits).toEqual([]);
});

test('Codex: normaliza créditos de redefinição disponíveis ordenados por expiração', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const credits = normalizeResetCredits({
    credits: [
      { id: 'late', status: 'available', is_supported_by_plan: true, title: 'Full reset', expires_at: '2026-12-26T06:30:31Z' },
      { id: 'soon', status: 'available', is_supported_by_plan: true, title: 'Full reset', expires_at: '2026-12-03T12:00:00Z' },
      { id: 'used', status: 'redeemed', is_supported_by_plan: true, title: 'Full reset', expires_at: '2026-12-02T12:00:00Z' },
      { id: 'past', status: 'available', is_supported_by_plan: true, title: 'Full reset', expires_at: '2026-11-30T12:00:00Z' },
    ],
  }, now);
  expect(credits.map(c => c.id)).toEqual(['soon', 'late']);
  expect(credits[0].expiresAt).toBe(Date.parse('2026-12-03T12:00:00Z'));
});

test('resetMs aceita ms, segundos e texto inválido', () => {
  expect(resetMs(1793000000000)).toBe(1793000000000);
  expect(resetMs('x')).toBeNull();
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { profileName, discoverProfiles, loginCommand } = require('../src/usage');

test('profileName gera nome e iniciais a partir do diretório', () => {
  expect(profileName('.claude', '.claude')).toEqual({ name: 'Principal', initials: 'P' });
  expect(profileName('.claude-trabalho', '.claude')).toEqual({ name: 'Trabalho', initials: 'TR' });
  expect(profileName('.codex-cliente_acme', '.codex')).toEqual({ name: 'Cliente Acme', initials: 'CA' });
});

test('discoverProfiles inclui o padrão e só irmãos com login', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-'));
  for (const [dir, file] of [['.claude-work', '.credentials.json'], ['.codex-b', 'auth.json']]) {
    fs.mkdirSync(path.join(home, dir));
    fs.writeFileSync(path.join(home, dir, file), '{}');
  }
  fs.mkdirSync(path.join(home, '.claude-vazio'));
  fs.mkdirSync(path.join(home, '.claudette'));
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  return discoverProfiles(home).then(list => {
    expect(list.map(p => `${p.provider}:${p.name}`).sort()).toEqual(['claude:Principal', 'claude:Work', 'codex:B', 'codex:Principal']);
  });
});

test('falha com dados anteriores mantém os números como desatualizados', () => {
  const prev = { id: 'claude:x', ok: true, windows: [{ minutes: 300, remaining: 40 }], fetchedAt: 1000 };
  const s = keepStale(prev, 'Login recusado.', 0);
  expect(s).toMatchObject({ ok: true, stale: true, error: 'Login recusado.', staleSince: 1000 });
  expect(s.windows).toEqual(prev.windows);
  expect(keepStale({ ...s, fetchedAt: 5000 }, 'de novo').staleSince).toBe(1000);
  expect(keepStale({ ok: false }, 'x')).toBeNull();
  expect(keepStale(undefined, 'x')).toBeNull();
});

test('espera progressiva de 5 a 60 minutos respeita o Retry-After maior', () => {
  const min = m => m * 60e3;
  expect([1, 2, 3, 4, 5, 9].map(n => backoffMs(n))).toEqual([min(5), min(10), min(20), min(40), min(60), min(60)]);
  expect(backoffMs(1, min(90))).toBe(min(90));
  expect(backoffMs(3, min(2))).toBe(min(20));
});

test('discoverProfiles aplica nome, iniciais, ocultação e pastas adicionadas', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-'));
  const extra = path.join(home, 'projetos', 'cliente-acme');
  fs.mkdirSync(extra, { recursive: true });
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  const std = path.join(home, '.claude');
  const list = await discoverProfiles(home, {
    custom: [{ provider: 'codex', dir: extra }],
    overrides: { [std]: { name: 'Pessoal Dev', hidden: true } },
  });
  const claude = list.find(p => p.dir === std);
  expect(claude).toMatchObject({ name: 'Pessoal Dev', initials: 'PD', hidden: true, custom: false });
  expect(list.find(p => p.dir === extra)).toMatchObject({ provider: 'codex', name: 'cliente-acme', initials: 'CL', custom: true, hidden: false });
});

test('loginCommand usa a pasta do perfil no shell de cada sistema', () => {
  expect(loginCommand('claude', '/home/u/.claude-x', 'linux', '/home/u')).toBe(`CLAUDE_CONFIG_DIR="$HOME"/'.claude-x' claude`);
  expect(loginCommand('codex', "/srv/it's", 'linux', '/home/u')).toBe(`CODEX_HOME='/srv/it'\\''s' codex login`);
  expect(loginCommand('codex', "C:\\Users\\u\\.codex-b", 'win32')).toBe(`$env:CODEX_HOME='C:\\Users\\u\\.codex-b'; codex login`);
});

test('discoverProfiles respeita a ordem, oculta as removidas e informa o login', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-'));
  for (const d of ['.claude-a', '.claude-b']) { fs.mkdirSync(path.join(home, d)); fs.writeFileSync(path.join(home, d, '.credentials.json'), '{}'); }
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  const j = d => path.join(home, d);
  const list = await discoverProfiles(home, { order: [j('.claude-b'), j('.claude-a')], removed: [j('.codex')] });
  expect(list.map(p => path.basename(p.dir))).toEqual(['.claude-b', '.claude-a', '.claude']);
  expect(list.find(p => p.dir === j('.claude-a')).loggedIn).toBe(true);
  expect(list.find(p => p.dir === j('.claude')).loggedIn).toBe(false);
});

test('Antigravity: normaliza buckets por família e extrai token base64/JSON', () => {
  const r = normalizeAntigravity({
    buckets: [
      { modelId: 'gemini-3-pro', remainingFraction: 0.72, resetTime: '2026-11-25T18:00:00Z' },
      { modelId: 'gemini-3-pro-high', remainingFraction: 0.45, resetTime: '2026-11-25T18:00:00Z' },
      { modelId: 'gemini-3-flash', remainingFraction: 0.9, resetTime: '2026-11-25T18:00:00Z' },
      { modelId: 'claude-sonnet-4-5', remainingFraction: 0.6, resetTime: '2026-11-25T18:00:00Z' },
    ],
  });
  expect(r.windows.map(w => [w.group, w.remaining])).toEqual([['Pro', 45], ['Flash', 90], ['Claude', 60]]);
  expect(r.windows.every(w => w.label === '5 horas')).toBe(true);
  expect(() => normalizeAntigravity({})).toThrow('Antigravity');
  const b64 = Buffer.from('\x0a\x10ya29.test_token_123\x12\x00', 'latin1').toString('base64');
  expect(extractAntigravityToken(b64)).toBe('ya29.test_token_123');
  const nested = Buffer.from(`\x0a\x05oauth\x12${Buffer.from('\x0a\x20ya29.nested_token_4567890123456789012345', 'latin1').toString('base64')}`, 'latin1').toString('base64');
  expect(extractAntigravityToken(nested)).toBe('ya29.nested_token_4567890123456789012345');
  expect(extractAntigravityToken('{"access_token":"ya29.json_tok"}')).toBe('ya29.json_tok');
});

test('Antigravity: normaliza o resumo de cotas com 5 horas e semanal por grupo', () => {
  const r = normalizeAntigravity({ response: { groups: [
    { displayName: 'Gemini Models', buckets: [
      { window: 'weekly', remainingFraction: 0.67, resetTime: '2026-12-01T19:34:13Z' },
      { window: '5h', remainingFraction: 0.71, resetTime: '2026-11-25T15:49:19Z' }] },
    { displayName: 'Claude and GPT models', buckets: [
      { window: 'weekly', remainingFraction: 1, resetTime: '2026-12-02T13:00:36Z' },
      { window: '5h', remainingFraction: 1, resetTime: '2026-11-25T18:00:36Z' },
      { window: 'daily', remainingFraction: 0.5 }] },
  ] } });
  expect(r.windows.map(w => [w.group, w.label, w.minutes, w.remaining])).toEqual([
    ['Gemini', '5 horas', 300, 71], ['Gemini', 'Semanal', 10080, 67],
    ['Claude e GPT', '5 horas', 300, 100], ['Claude e GPT', 'Semanal', 10080, 100]]);
  expect(r.windows.map(w => w.isClaudeQuota)).toEqual([false, false, true, true]);
  expect(r.windows[1].reset).toBe(Date.parse('2026-12-01T19:34:13Z'));
  expect(() => normalizeAntigravity({ response: { groups: [] } })).toThrow('Antigravity');
  // A API do Google devolve os grupos sem o envelope `response` do servidor local.
  const cloud = normalizeAntigravity({ groups: [{ displayName: 'Gemini Models', buckets: [{ window: '5h', remainingFraction: 0.5 }] }] });
  expect(cloud.windows.map(w => [w.group, w.remaining])).toEqual([['Gemini', 50]]);
});

test('Antigravity: normaliza o GetUserStatus do servidor local', () => {
  const reset = '2026-11-25T18:00:00Z';
  const r = normalizeAntigravity({ userStatus: { cascadeModelConfigData: { clientModelConfigs: [
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', quotaInfo: { remainingFraction: 0.64, resetTime: reset } },
    { label: 'Gemini 3.8 Flash (Low)', modelId: 'gemini-3.8-flash-low', quotaInfo: { remainingFraction: 0.64, resetTime: reset } },
    { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', quotaInfo: { remainingFraction: 0.64, resetTime: reset } },
    { label: 'GPT-OSS 120B (Medium)', modelId: 'gpt-oss-120b-medium', quotaInfo: { remainingFraction: 0.64, resetTime: reset } },
    { label: 'Sem cota', modelId: 'x' },
  ] } } });
  expect(r.windows.map(w => [w.group, w.remaining, w.isClaudeQuota])).toEqual([
    ['Gemini', 64, false], ['Claude + GPT-OSS', 64, true],
  ]);
  expect(r.windows[0].reset).toBe(Date.parse(reset));
});

test('Antigravity: lê o token de renovação do login salvo', () => {
  const inner = Buffer.from('\x0a\x20ya29.access_token_1234567890\x1a\x281//0abcdefghijklmnopqrstuvwxyz_-123', 'latin1').toString('base64');
  const raw = Buffer.from(`\x0a\x05oauth\x12${inner}`, 'latin1').toString('base64');
  expect(extractAntigravityRefreshToken(raw)).toBe('1//0abcdefghijklmnopqrstuvwxyz_-123');
  expect(extractAntigravityRefreshToken('{"refresh_token":"1//json"}')).toBe('1//json');
  expect(extractAntigravityRefreshToken('')).toBeNull();
});

test('Antigravity: separa clientes OAuth das strings coladas do binário', () => {
  const id = `123456789-${'a'.repeat(32)}.apps.googleusercontent.com`;
  const secret = `GOCSPX-${'B'.repeat(28)}`;
  const pairs = oauthClientCandidates(`xx${id}yy${secret}continua_sem_separador`);
  expect(pairs).toEqual([{ id, secret }]);
  expect(oauthClientCandidates('nada')).toEqual([]);
});

test('Antigravity: normaliza saída JSON do comando agy usage --json', () => {
  const out = normalizeAntigravity({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.7, reset_time: '2026-12-10T00:00:00Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-03T18:00:00Z' },
            ],
          },
          { name: 'Modelos de terceiros', buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 0.5 }] },
        ],
      },
    },
  });
  expect(out.windows).toHaveLength(3);
  expect(out.windows[0]).toMatchObject({ group: 'Gemini', label: '5 horas', remaining: 90 });
  expect(out.windows[1]).toMatchObject({ group: 'Gemini', label: 'Semanal', remaining: 70 });
  expect(out.windows[2]).toMatchObject({ group: 'Modelos de terceiros', isClaudeQuota: true });
});

test.skipIf(process.platform === 'win32')('Antigravity: encontra agy fora do PATH quando falta a cota semanal do Gemini', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-agy-'));
  const cliDir = path.join(home, '.local', 'bin');
  const daemonDir = path.join(home, '.gemini', 'antigravity', 'daemon');
  try {
    fs.mkdirSync(cliDir, { recursive: true });
    fs.mkdirSync(daemonDir, { recursive: true });
    fs.writeFileSync(path.join(daemonDir, 'hub_123.json'), JSON.stringify({ httpPort: 123, csrfToken: 'test' }));
    const groups = [{ name: 'Gemini Models', buckets: [
      { window: '5h', remaining_fraction: 0.6 }, { window: 'weekly', remaining_fraction: 0.2 },
    ] }];
    const response = JSON.stringify({ status: 'SUCCESS', command: { data: { groups } } });
    fs.writeFileSync(path.join(cliDir, 'agy'), `#!/bin/sh\n[ "$1 $2" = 'usage --json' ] || exit 1\nprintf '%s' '${response}'\n`, { mode: 0o755 });

    const script = `
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remainingFraction: 0.6 }] }] }),
      });
      const { fetchAll } = require('./src/usage');
      fetchAll(undefined, [], { accounts: [{ provider: 'antigravity', profilePath: '~/.config/Antigravity' }] })
        .then(([account]) => console.log(JSON.stringify(account.windows)));
    `;
    const stdout = execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'), env: { HOME: home, PATH: '' }, encoding: 'utf8',
    });
    expect(JSON.parse(stdout).map(w => [w.group, w.minutes, w.remaining])).toEqual([
      ['Gemini', 300, 60], ['Gemini', 10080, 20],
    ]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Claude: normaliza créditos de redefinição (cedar_ember)', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const out = normalizeClaude({
    five_hour: { utilization: 30, resets_at: '2026-12-03T15:00:00Z' },
    cedar_ember: {
      eligible: true,
      grants: [
        { id: 'g1', type: 'session', resets_left: 1, usable_now: true, ends_at: '2026-12-05T00:00:00Z' },
        { id: 'g2', type: 'weekly', resets_left: 0, usable_now: true, ends_at: '2026-12-06T00:00:00Z' },
      ],
    },
  }, now);
  expect(out.resetCredits).toEqual([{ id: 'g1', title: 'Redefinição de 5 horas', expiresAt: Date.parse('2026-12-05T00:00:00Z') }]);
});

test('Codex: plano free usa janela mensal quando duração não é informada', () => {
  const out = normalizeOpenAI({
    plan_type: 'free',
    rate_limit: { primary_window: { used_percent: 20, reset_at: 1800000000 } },
  });
  expect(out.windows[0]).toMatchObject({ label: 'Mensal', minutes: 43200, remaining: 80 });
});

test('Codex: inclui individualLimit e Claude inclui spend e zeroSpendCap', () => {
  const codex = normalizeOpenAI({
    plan_type: 'team',
    rate_limit: {
      primary_window: { used_percent: 15, limit_window_seconds: 18000 },
      individualLimit: { remainingPercent: 72, resetsAt: 1800000000 },
    },
  });
  expect(codex.windows.find(w => w.label === 'Crédito mensal')).toMatchObject({ remaining: 72, minutes: 43200 });

  const claudeSpend = normalizeClaude({
    five_hour: { utilization: 10 },
    spend: { enabled: true, used: { amount_minor: 3000, currency: 'USD', exponent: 2 }, limit: { amount_minor: 10000, currency: 'USD', exponent: 2 } },
  });
  expect(claudeSpend.windows.find(w => w.label === 'Gasto mensal')).toMatchObject({ remaining: 70, isSpend: true });

  const claudeZero = normalizeClaude({
    five_hour: { utilization: 10 },
    extra_usage: { is_enabled: true, monthly_limit: 0, used_credits: 0 },
  });
  expect(claudeZero.zeroSpendCap).toBe(true);
});

test('Claude: redeemClaudeResetCredit envia POST idempotente para a organização', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ai-notch-redeem-'));
  try {
    await fs.promises.writeFile(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-123' } }));
    await fs.promises.writeFile(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: 'org-abc' } }));
    let seen = null;
    const res = await redeemClaudeResetCredit(dir, 'grant_5h', {
      home: dir,
      fetchFn: async (url, opts) => {
        seen = { url, method: opts.method, body: JSON.parse(opts.body) };
        return { ok: true, status: 200, json: async () => ({ result: 'reset' }) };
      },
    });
    expect(res.ok).toBe(true);
    expect(seen.url).toBe('https://api.anthropic.com/api/organizations/org-abc/reset_rate_limits');
    expect(seen.method).toBe('POST');
    expect(seen.body.program).toBe('cedar_ember');
    expect(seen.body.grant_id).toBe('grant_5h');
    expect(typeof seen.body.request_id).toBe('string');
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});
