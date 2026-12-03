// Leitura dos limites de assinatura. Tokens ficam só em memória e nunca são registrados.
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { antigravityCliHome, expandPath } = require('./accounts');
const { findCli, launchSpec } = require('./reset-message');

const clamp = v => Math.max(0, Math.min(100, v));

function resetMs(value) {
  if (typeof value === 'number') return value > 0 ? (value > 1e12 ? value : value * 1000) : null;
  if (typeof value === 'string') { const t = Date.parse(value); return Number.isFinite(t) && t > 0 ? t : null; }
  return null;
}

function toWindow(label, raw, minutes) {
  if (!raw) return null;
  const used = raw.used_percent ?? raw.utilization ?? raw.percent;
  if (typeof used !== 'number') return null;
  const mins = raw.limit_window_seconds ? raw.limit_window_seconds / 60 : minutes;
  return { label, minutes: mins, remaining: clamp(100 - used), reset: resetMs(raw.reset_at ?? raw.resets_at) };
}

function normalizeClaudeResetCredits(block, now = Date.now()) {
  if (!block?.eligible || !Array.isArray(block.grants)) return [];
  const titleFor = grant => {
    if (grant.gives_back_weekly) return 'Redefinição Fable';
    if (grant.type === 'session') return 'Redefinição de 5 horas';
    if (grant.type === 'weekly') return 'Redefinição semanal';
    if (grant.type === 'full') return 'Redefinição completa';
    const clears = Array.isArray(grant.clears) ? grant.clears : [];
    const session = clears.includes('five_hour');
    const other = clears.some(limit => limit !== 'five_hour');
    return session && !other ? 'Redefinição de 5 horas' : other && !session ? 'Redefinição semanal' : 'Redefinição completa';
  };
  return block.grants
    .filter(g => g && !g.paused && g.usable_now && (g.resets_left ?? 1) > 0 && g.ends_at != null)
    .map(g => ({ id: g.id ?? null, title: titleFor(g), expiresAt: resetMs(g.ends_at) }))
    .filter(c => Number.isFinite(c.expiresAt) && c.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

function readClaudeSpend(raw) {
  const spend = raw?.spend;
  if (spend?.enabled && spend.used && spend.limit) {
    const used = spend.used.amount_minor, limit = spend.limit.amount_minor;
    if (typeof used === 'number' && typeof limit === 'number' && limit > 0 && used >= 0) {
      return { percent: clamp((used / limit) * 100), zeroSpendCap: false };
    }
  }
  const extra = raw?.extra_usage;
  if (extra?.is_enabled) {
    const zeroSpendCap = extra.monthly_limit === 0;
    const rawPct = typeof extra.used_credits === 'number' && typeof extra.monthly_limit === 'number' && extra.monthly_limit > 0
      ? (extra.used_credits / extra.monthly_limit) * 100
      : extra.utilization;
    const percent = typeof rawPct === 'number' && Number.isFinite(rawPct) ? clamp(rawPct) : null;
    return { percent, zeroSpendCap };
  }
  return null;
}

function normalizeClaude(raw, now = Date.now()) {
  const windows = [toWindow('5 horas', raw.five_hour, 300), toWindow('Semanal', raw.seven_day, 10080)].filter(Boolean);
  if (!windows.length) throw new Error('O Claude não informou limites de uso.');
  const spend = readClaudeSpend(raw);
  if (spend && spend.percent !== null) {
    windows.push({ label: 'Gasto mensal', minutes: 43200, remaining: clamp(100 - spend.percent), reset: null, isSpend: true });
  }
  const resetCredits = normalizeClaudeResetCredits(raw.cedar_ember, now);
  return { windows, resetCredits, ...(spend?.zeroSpendCap ? { zeroSpendCap: true } : {}) };
}

function normalizeResetCredits(raw, now = Date.now()) {
  const list = Array.isArray(raw?.credits) ? raw.credits : [];
  return list
    .filter(c => c && c.status === 'available' && c.is_supported_by_plan !== false)
    .map(c => ({ id: c.id ?? null, title: c.title ?? 'Redefinição de limite', expiresAt: resetMs(c.expires_at ?? c.expiresAt) }))
    .filter(c => Number.isFinite(c.expiresAt) && c.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

function normalizeOpenAI(raw, creditsRaw = null, now = Date.now()) {
  const rate = raw.rate_limits_by_limit_id?.codex ?? raw.rate_limit ?? raw.rate_limits ?? {};
  const isMonthlyPlan = raw.plan_type === 'free' || raw.plan_type === 'go';
  const windows = [
    toWindow(isMonthlyPlan ? 'Mensal' : '5 horas', rate.primary_window ?? rate.primary, isMonthlyPlan ? 43200 : 300),
    toWindow('Semanal', rate.secondary_window ?? rate.secondary, 10080),
  ].filter(Boolean);
  for (const w of windows) {
    if (w.minutes === 10080) w.label = 'Semanal';
    else if (w.minutes >= 43200) w.label = 'Mensal';
    else if (w.minutes !== 300) w.label = `${Math.round(w.minutes / 60)} horas`;
  }
  const individual = rate.individual_limit ?? rate.individualLimit ?? raw.individual_limit ?? raw.individualLimit;
  const indRemaining = individual?.remaining_percent ?? individual?.remainingPercent;
  if (typeof indRemaining === 'number' && Number.isFinite(indRemaining)) {
    windows.push({
      label: 'Crédito mensal',
      minutes: 43200,
      remaining: clamp(indRemaining),
      reset: resetMs(individual.reset_at ?? individual.resets_at ?? individual.resetsAt),
    });
  }
  if (!windows.length) throw new Error('O Codex não informou limites de uso.');
  const resetCredits = creditsRaw ? normalizeResetCredits(creditsRaw, now) : [];
  return { windows, plan: raw.plan_type ?? null, resetCredits };
}

async function readJSON(file, missing) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) { throw new Error(e.code === 'ENOENT' ? missing : 'Não foi possível ler o login local.'); }
}

async function request(url, headers, opts = {}) {
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers: { 'User-Agent': 'AIQuotaNotch/0.1', ...headers },
    ...(opts.body !== undefined ? { body: opts.body } : {}),
    redirect: 'manual', // nunca repassa o token para outro destino
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401 || res.status === 403) throw new Error('Login recusado. Entre novamente pelo CLI.');
  if (res.status === 429) {
    const e = new Error('Muitas consultas. Tentaremos de novo em alguns minutos.');
    e.retryAfterMs = Math.max(0, Number(res.headers.get('retry-after')) * 1000) || 0;
    throw e;
  }
  if (!res.ok) throw new Error(`O serviço respondeu com erro ${res.status}.`);
  return res.json();
}

const PROVIDERS = {
  claude: { prefix: '.claude', file: '.credentials.json', env: 'CLAUDE_CONFIG_DIR', read: claude,
    missing: 'Entre no Claude Code com uma assinatura neste perfil para ver os limites.' },
  codex: { prefix: '.codex', file: 'auth.json', env: 'CODEX_HOME', read: codex,
    missing: 'Entre no Codex CLI (codex login) para ver os limites.' },
  antigravity: { prefix: '.antigravity', file: 'User/globalStorage/state.vscdb', env: 'ANTIGRAVITY_USER_DATA_DIR', read: antigravity,
    missing: 'Entre no Antigravity para ver os limites.' },
};

async function claude(dir) {
  for (let attempt = 0; ; attempt++) {
    try {
      const auth = await readJSON(path.join(dir, '.credentials.json'), PROVIDERS.claude.missing);
      const o = auth.claudeAiOauth;
      if (!o?.accessToken) throw new Error(PROVIDERS.claude.missing);
      if (o.expiresAt && o.expiresAt < Date.now()) throw new Error('Login expirado. Abra o Claude Code para renovar.');
      const raw = await request('https://api.anthropic.com/api/oauth/usage?cedar_ember=1',
        { Authorization: `Bearer ${o.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' });
      return { ...normalizeClaude(raw), plan: o.subscriptionType ?? null };
    } catch (e) {
      // O Claude Code pode substituir .credentials.json durante a consulta; tenta 1 vez após breve pausa.
      const transient = /Login recusado|Entre no Claude Code|Não foi possível ler o login local/.test(e.message);
      if (!transient || attempt >= 1) throw e;
      await sleep(1500);
    }
  }
}

const CLAUDE_GRANT_ID = /^[a-z0-9_-]{1,40}$/;

async function redeemClaudeResetCredit(dir, grantId, { fetchFn = fetch, home = os.homedir() } = {}) {
  if (!CLAUDE_GRANT_ID.test(String(grantId ?? ''))) throw new Error('Identificador de crédito inválido.');
  const auth = await readJSON(path.join(dir, '.credentials.json'), PROVIDERS.claude.missing);
  const token = auth.claudeAiOauth?.accessToken?.trim();
  if (!token) throw new Error('Entre novamente no Claude Code para resgatar redefinições.');
  const cfgCandidates = [path.join(dir, '.claude.json'), path.join(home, '.claude.json')];
  let organizationUuid = null;
  for (const file of cfgCandidates) {
    try {
      const cfg = JSON.parse(await fs.readFile(file, 'utf8'));
      if (cfg?.oauthAccount?.organizationUuid) {
        organizationUuid = String(cfg.oauthAccount.organizationUuid).trim();
        break;
      }
    } catch { /* tenta o próximo arquivo de conta */ }
  }
  if (!organizationUuid) throw new Error('Não foi possível identificar a organização da conta Claude.');
  const requestId = crypto.randomUUID();
  const res = await fetchFn(`https://api.anthropic.com/api/organizations/${encodeURIComponent(organizationUuid)}/reset_rate_limits`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'anthropic-beta': 'oauth-2025-04-20',
      'Content-Type': 'application/json',
      'User-Agent': 'AIQuotaNotch/0.1',
    },
    body: JSON.stringify({ program: 'cedar_ember', grant_id: grantId, request_id: requestId }),
    redirect: 'manual',
    signal: AbortSignal.timeout(25000),
  });
  if (res.status === 429) throw new Error('O Claude limitou tentativas de resgate. Tente novamente em instantes.');
  if (res.status === 401 || res.status === 403) throw new Error('Entre novamente no Claude Code para resgatar redefinições.');
  if (!res.ok) throw new Error(`Não foi possível resgatar a redefinição (HTTP ${res.status}).`);
  const data = await res.json().catch(() => ({}));
  const messages = {
    reset: 'Limite redefinido com sucesso.',
    not_limited: 'Você não está com limite atingido no momento.',
    already_used: 'Esta redefinição já foi usada.',
    cooldown: 'As redefinições estão em período de espera. Tente mais tarde.',
    ineligible: 'Esta conta não tem redefinição disponível.',
    unavailable: 'Redefinição indisponível no momento.',
  };
  return { ok: data.result === 'reset', result: data.result ?? 'unavailable', message: messages[data.result] ?? 'Não foi possível confirmar a redefinição.' };
}

async function codex(dir) {
  const auth = await readJSON(path.join(dir, 'auth.json'), PROVIDERS.codex.missing);
  const t = auth.tokens;
  if (!t?.access_token) throw new Error('Entre com uma assinatura ChatGPT no Codex CLI.');
  const headers = { Authorization: `Bearer ${t.access_token}`, 'ChatGPT-Account-Id': t.account_id };
  const raw = await request('https://chatgpt.com/backend-api/wham/usage', headers);
  let creditsRaw = null;
  if ((raw.rate_limit_reset_credits?.available_count ?? 0) > 0) {
    try { creditsRaw = await request('https://chatgpt.com/backend-api/wham/rate-limit-reset-credits', headers); }
    catch { creditsRaw = null; }
  }
  return normalizeOpenAI(raw, creditsRaw);
}

function extractAntigravityToken(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed.access_token || parsed.accessToken || parsed.token || null;
    } catch { return null; }
  }
  const direct = trimmed.match(/ya29\.[A-Za-z0-9._-]+/);
  if (direct) return direct[0];
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('latin1');
    const match = decoded.match(/ya29\.[A-Za-z0-9._-]+/);
    if (match) return match[0];
    // O UnifiedStateSync envolve o payload do OAuth em um segundo base64 dentro do protobuf.
    for (const chunk of decoded.match(/[A-Za-z0-9+/=]{40,}/g) ?? []) {
      const inner = Buffer.from(chunk, 'base64').toString('latin1').match(/ya29\.[A-Za-z0-9._-]+/);
      if (inner) return inner[0];
    }
    return null;
  } catch { return null; }
}

// Texto do payload do login com as camadas de base64 abertas (protobuf com base64 interno).
function antigravityPayloadText(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return '';
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('{')) return trimmed;
  let text = trimmed;
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('latin1');
    text += '\n' + decoded;
    for (const chunk of decoded.match(/[A-Za-z0-9+/=]{40,}/g) ?? []) text += '\n' + Buffer.from(chunk, 'base64').toString('latin1');
  } catch { /* valor sem base64: usa o texto como está */ }
  return text;
}

// Token de renovação do Google (não expira em 1 hora como o de acesso).
function extractAntigravityRefreshToken(rawValue) {
  const text = antigravityPayloadText(rawValue);
  if (text.startsWith('{')) {
    try { const j = JSON.parse(text); return j.refresh_token || j.refreshToken || null; } catch { return null; }
  }
  return text.match(/1\/\/[A-Za-z0-9_-]{20,}/)?.[0] ?? null;
}

// Clientes OAuth embutidos no app. As strings do binário não têm separador, então o segredo
// tem tamanho fixo (GOCSPX- + 28) e o ID termina no domínio.
function oauthClientCandidates(text) {
  const ids = [...new Set(text.match(/\d{6,}-[a-z0-9]{32}\.apps\.googleusercontent\.com/g) ?? [])];
  const secrets = [...new Set((text.match(/GOCSPX-[A-Za-z0-9_-]{28}/g) ?? []))];
  return ids.flatMap(id => secrets.map(secret => ({ id, secret })));
}

function antigravityGroupLabel(modelId) {
  const id = String(modelId ?? '').toLowerCase();
  if (id.includes('claude')) return 'Claude';
  if (id.includes('flash')) return 'Gemini Flash';
  if (id.includes('gpt')) return 'GPT-OSS';
  if (id.includes('pro') || id.includes('gemini')) return 'Gemini Pro';
  return modelId ? String(modelId).slice(0, 18) : 'Cota';
}

// Resumo de cotas (RetrieveUserQuotaSummary ou `agy usage --json`): cada grupo tem 5 horas e semanal.
function normalizeAntigravitySummary(raw, plan = null) {
  const groups = (raw?.command?.data?.groups ?? raw?.response?.groups ?? raw?.groups ?? []).slice()
    .sort((a, b) => {
      const aGem = /gemini/i.test(String(a?.displayName ?? a?.name ?? '')) ? 0 : 1;
      const bGem = /gemini/i.test(String(b?.displayName ?? b?.name ?? '')) ? 0 : 1;
      return aGem - bGem;
    });
  const windows = [];
  for (const g of groups) {
    const group = String(g.displayName ?? g.display_name ?? g.name ?? 'Modelos').replace(/\s+models?$/i, '').replace(/\band\b/gi, 'e');
    const claudeGroup = /\bclaude\b/i.test(group);
    const order = { '5h': 0, weekly: 1 };
    const buckets = (g.buckets ?? [])
      .map(b => ({
        id: b?.bucketId ?? b?.bucket_id ?? b?.id,
        window: b?.window,
        remainingFraction: b?.remainingFraction ?? b?.remaining_fraction,
        resetTime: b?.resetTime ?? b?.reset_time,
      }))
      .filter(b => typeof b.remainingFraction === 'number' && b.window in order)
      .sort((a, b) => order[a.window] - order[b.window]);
    for (const b of buckets) {
      const weekly = b.window === 'weekly';
      windows.push({ group, label: weekly ? 'Semanal' : '5 horas', minutes: weekly ? 10080 : 300,
        remaining: clamp(b.remainingFraction * 100), reset: resetMs(b.resetTime),
        isClaudeQuota: claudeGroup || /^3p(?:[-_]|$)/i.test(b.id) });
    }
  }
  if (!windows.length) throw new Error('O Antigravity não informou limites de uso.');
  return { windows, ...(plan ? { plan } : {}) };
}

function normalizeAntigravity(raw, plan = null) {
  if (Array.isArray(raw?.command?.data?.groups) || Array.isArray(raw?.response?.groups) || Array.isArray(raw?.groups)) {
    return normalizeAntigravitySummary(raw, plan);
  }
  // Aceita a resposta da API (buckets) ou o GetUserStatus do servidor local (quotaInfo por modelo).
  const configs = raw?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  const buckets = Array.isArray(raw?.buckets) ? raw.buckets
    : Array.isArray(configs) ? configs.map(c => ({ modelId: c.modelId ?? c.label, ...c.quotaInfo })) : [];
  const grouped = new Map();
  for (const b of buckets) {
    if (typeof b?.remainingFraction !== 'number') continue;
    const label = antigravityGroupLabel(b.modelId);
    const remaining = clamp(b.remainingFraction * 100);
    const reset = resetMs(b.resetTime);
    const prev = grouped.get(label);
    if (!prev || remaining < prev.remaining) {
      grouped.set(label, { label, minutes: 300, remaining, reset });
    }
  }
  // Cotas iguais só são agrupadas dentro da mesma família de modelos.
  const merged = new Map();
  for (const w of grouped.values()) {
    const family = w.label.startsWith('Gemini') ? 'Gemini' : ['Claude', 'GPT-OSS'].includes(w.label) ? 'Claude/GPT' : w.label;
    const key = `${family}|${w.remaining}|${w.reset}`;
    const prev = merged.get(key);
    if (prev) prev.labels.push(w.label); else merged.set(key, { ...w, labels: [w.label] });
  }
  const windows = [...merged.values()].slice(0, 3).map(({ labels, label, ...w }) => ({
    ...w,
    label: '5 horas',
    isClaudeQuota: labels.includes('Claude'),
    group: labels.length > 1 && labels.every(l => l.startsWith('Gemini')) ? 'Gemini'
      : labels.map(l => l.replace(/^Gemini /, '')).join(' + '),
  }));
  if (!windows.length) throw new Error('O Antigravity não informou limites de uso.');
  return { windows };
}

function readSqliteItem(dbFile, key) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key);
      return row?.value ?? null;
    } finally { db.close(); }
  } catch {
    const { Database } = require('bun:sqlite');
    const db = new Database(dbFile, { readonly: true });
    try {
      const row = db.query('SELECT value FROM ItemTable WHERE key = ?').get(key);
      return row?.value ?? null;
    } finally { db.close(); }
  }
}

function antigravityDefaultDir(home = os.homedir()) {
  return process.platform === 'win32'
    ? path.join(home, 'AppData', 'Roaming', 'Antigravity')
    : path.join(home, '.config', 'Antigravity');
}

// Com o app aberto, o servidor local do Antigravity informa as cotas já com o login renovado.
async function antigravityLocal() {
  const daemonDir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
  const names = (await fs.readdir(daemonDir).catch(() => [])).filter(n => /^hub_\d+\.json$/.test(n));
  const files = await Promise.all(names.map(async n => {
    const file = path.join(daemonDir, n);
    return { file, mtime: (await fs.stat(file).catch(() => ({ mtimeMs: 0 }))).mtimeMs };
  }));
  for (const { file } of files.sort((a, b) => b.mtime - a.mtime)) {
    let info;
    try { info = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    const port = Number(info.httpPort);
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || typeof info.csrfToken !== 'string') continue;
    // O resumo traz 5 horas e semanal; o GetUserStatus (versões anteriores) só a cota de 5 horas.
    for (const method of ['RetrieveUserQuotaSummary', 'GetUserStatus']) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/exa.language_server_pb.LanguageServerService/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Codeium-Csrf-Token': info.csrfToken },
          body: '{}',
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) return normalizeAntigravity(await res.json());
      } catch { /* método ausente, resposta sem cotas ou servidor encerrado: tenta o próximo */ }
    }
  }
  return null;
}

// Pastas de instalação do app, onde ficam os clientes OAuth usados para renovar o login.
async function antigravityInstallDirs(home = os.homedir()) {
  const dirs = [];
  if (process.env.ANTIGRAVITY_INSTALL_DIR) dirs.push(process.env.ANTIGRAVITY_INSTALL_DIR);
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of process.platform === 'win32' ? ['antigravity.cmd', 'Antigravity.exe'] : ['antigravity']) {
      const real = await fs.realpath(path.join(dir, name)).catch(() => null);
      if (real) dirs.push(path.dirname(real), path.dirname(path.dirname(real)));
    }
  }
  if (process.platform === 'win32') {
    dirs.push(path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Programs', 'Antigravity'));
  } else {
    dirs.push(path.join(home, '.local', 'opt', 'antigravity'), '/opt/antigravity', '/opt/Antigravity', '/usr/share/antigravity');
  }
  return [...new Set(dirs)];
}

async function antigravityClientFiles() {
  const files = [];
  for (const dir of await antigravityInstallDirs()) {
    for (const bin of [path.join(dir, 'resources', 'bin'), path.join(dir, 'resources', 'app', 'extensions', 'antigravity', 'bin')]) {
      for (const name of await fs.readdir(bin).catch(() => [])) if (name.startsWith('language_server')) files.push(path.join(bin, name));
    }
  }
  return files;
}

// Tokens renovados ficam só em memória, por token de renovação.
const antigravityTokens = new Map();
let antigravityClient = null;

async function refreshWith(client, refreshToken) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  const j = await res.json();
  return typeof j.access_token === 'string' ? { token: j.access_token, expires: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 } : null;
}

// Pede um token de acesso novo ao Google, sem abrir o app.
async function refreshAntigravity(refreshToken) {
  const cached = antigravityTokens.get(refreshToken);
  if (cached && cached.expires > Date.now()) return cached.token;
  const clients = antigravityClient ? [antigravityClient] : [];
  if (!clients.length) {
    for (const file of await antigravityClientFiles()) {
      const text = await fs.readFile(file, 'latin1').catch(() => '');
      clients.push(...oauthClientCandidates(text));
    }
  }
  for (const client of clients) {
    const got = await refreshWith(client, refreshToken).catch(() => null);
    if (got) { antigravityClient = client; antigravityTokens.set(refreshToken, got); return got.token; }
  }
  return null;
}

// A API só aceita o pedido com o User-Agent do app. O resumo traz 5 horas e semanal.
async function quotaWith(token) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'antigravity' };
  const base = 'https://cloudcode-pa.googleapis.com/v1internal:';
  try { return await request(`${base}retrieveUserQuotaSummary`, headers, { method: 'POST', body: '{}' }); }
  catch (e) {
    if (/Login recusado|Muitas consultas/.test(e.message)) throw e;
    return request(`${base}retrieveUserQuota`, headers, { method: 'POST', body: '{}' });
  }
}

const ANTIGRAVITY_UA = `antigravity/hub/2.9.1 ${process.platform === 'darwin' ? 'darwin' : 'linux'}/${process.arch === 'arm64' ? 'arm64' : 'amd64'}`;

async function readAntigravityCliAuth(dir) {
  const candidates = [
    path.join(dir, 'antigravity-oauth-token'),
    path.join(dir, 'antigravity-cli', 'antigravity-oauth-token'),
    path.join(dir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
    path.join(dir, 'oauth_creds.json'),
  ];
  for (const file of candidates) {
    if (await fs.access(file).then(() => true, () => false)) return readJSON(file, PROVIDERS.antigravity.missing);
  }
  return null;
}

async function antigravityCli(auth) {
  const accessToken = auth.token?.access_token ?? auth.access_token ?? auth.accessToken;
  if (!accessToken) throw new Error('Entre com uma conta Google no Antigravity CLI (agy).');
  const expiry = resetMs(auth.token?.expiry ?? auth.expiry_date ?? auth.expiresAt);
  if (expiry && expiry < Date.now()) throw new Error('Login Antigravity expirado. Abra o agy neste perfil para renovar.');
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', 'User-Agent': ANTIGRAVITY_UA };
  const codeAssist = await request('https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist', headers, {
    method: 'POST',
    body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' } }),
  });
  const proj = codeAssist?.cloudaicompanionProject;
  const projectId = auth.project_id ?? auth.projectId ?? (typeof proj === 'string' ? proj : proj?.id ?? proj?.projectId) ?? null;
  const plan = codeAssist?.paidTier?.name ?? codeAssist?.currentTier?.name ?? codeAssist?.planInfo?.planType ?? null;
  const raw = await request('https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary', headers, {
    method: 'POST',
    body: JSON.stringify(projectId ? { project: projectId } : {}),
  });
  return normalizeAntigravity(raw, plan);
}


// `agy usage --json` renova o token OAuth automaticamente e traz Gemini + Claude/GPT.
function runAgyUsageInHome(home) {
  const bin = findCli('agy');
  if (!bin) return null;
  const env = { ...process.env, HOME: home, ...(process.platform === 'win32' ? { USERPROFILE: home } : {}),
    ...(home !== os.homedir() ? { SSH_TTY: '1' } : {}) };
  let spec;
  try { spec = launchSpec(bin, ['usage', '--json']); } catch { return null; }
  const [file, args, opts] = spec;
  return new Promise(resolve => {
    execFile(file, args, { ...opts, env, windowsHide: true, timeout: 25000, maxBuffer: 262144 }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const parsed = JSON.parse(String(stdout).trim());
        resolve(parsed?.status === 'SUCCESS' ? normalizeAntigravity(parsed) : null);
      } catch {
        resolve(null);
      }
    });
  });
}

async function antigravity(dir) {
  const resolved = path.resolve(dir);
  const home = os.homedir();
  if (resolved === antigravityDefaultDir(home)) {
    const local = await antigravityLocal();
    const geminiWindows = usage => new Set(usage?.windows.filter(w => /gemini/i.test(w.group)).map(w => w.minutes)).size;
    if (geminiWindows(local) === 2) return local;
    const cli = await runAgyUsageInHome(home);
    if (geminiWindows(cli) > geminiWindows(local)) return cli;
    if (local) return local;
  }
  const candidates = [path.join(dir, 'User', 'globalStorage', 'state.vscdb'), path.join(dir, 'state.vscdb')];
  let dbFile = null;
  for (const c of candidates) {
    if (await fs.access(c).then(() => true, () => false)) { dbFile = c; break; }
  }
  if (!dbFile) {
    const cliAuth = await readAntigravityCliAuth(dir);
    if (cliAuth) {
      const fromCli = await runAgyUsageInHome(antigravityCliHome(resolved, home) ?? resolved);
      if (fromCli) return fromCli;
      return antigravityCli(cliAuth);
    }
    throw new Error(PROVIDERS.antigravity.missing);
  }
  let rawToken;
  try { rawToken = readSqliteItem(dbFile, 'antigravityUnifiedStateSync.oauthToken'); }
  catch { throw new Error('Não foi possível ler o login local do Antigravity.'); }
  const refreshToken = extractAntigravityRefreshToken(rawToken);
  const cached = refreshToken && antigravityTokens.get(refreshToken);
  const token = cached && cached.expires > Date.now() ? cached.token : extractAntigravityToken(rawToken);
  if (!token && !refreshToken) throw new Error('Entre no Antigravity para ver os limites.');
  let raw;
  try {
    if (!token) throw new Error('Login recusado.');
    raw = await quotaWith(token);
  } catch (e) {
    // O token salvo expira em cerca de 1 hora; renova com o token de renovação.
    if (!/Login recusado/.test(e.message)) throw e;
    const fresh = refreshToken && await refreshAntigravity(refreshToken);
    if (!fresh) throw new Error('Não foi possível renovar o login do Antigravity. Entre novamente no app.');
    raw = await quotaWith(fresh);
  }
  return normalizeAntigravity(raw);
}

// Nome e iniciais a partir do diretório: .claude -> Principal; .claude-trabalho -> Trabalho / TR
function profileName(dirName, prefix) {
  const suffix = dirName.slice(prefix.length).replace(/^[-_.]/, '');
  if (!suffix) return { name: 'Principal', initials: 'P' };
  const name = suffix.split(/[-_.]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  const words = name.split(' ').filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  return { name, initials };
}

// Perfis: o diretório padrão (ou a variável de ambiente), irmãos com sufixo que tenham login
// e pastas adicionadas à mão. `config` = { custom: [{ provider, dir }], overrides: { [dir]: { name, initials, hidden } } }.
async function discoverProfiles(home = os.homedir(), config = {}) {
  const entries = await fs.readdir(home, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const [provider, cfg] of Object.entries(PROVIDERS)) {
    const dirs = new Set();
    if (process.env[cfg.env]) dirs.add(path.resolve(process.env[cfg.env]));
    if (provider !== 'antigravity') dirs.add(path.join(home, cfg.prefix));
    else {
      const defDir = antigravityDefaultDir(home);
      if (await fs.access(path.join(defDir, cfg.file)).then(() => true, () => false)) dirs.add(defDir);
    }
    for (const e of entries) {
      if (!e.isDirectory() || !/^[-_.]./.test(e.name.slice(cfg.prefix.length)) || !e.name.startsWith(cfg.prefix)) continue;
      const dir = path.join(home, e.name);
      if (await fs.access(path.join(dir, cfg.file)).then(() => true, () => false)) dirs.add(dir);
    }
    for (const c of config.custom ?? []) if (c.provider === provider) dirs.add(path.resolve(c.dir));
    const custom = new Set((config.custom ?? []).filter(c => c.provider === provider).map(c => path.resolve(c.dir)));
    const removed = new Set(config.removed ?? []);
    for (const dir of dirs) {
      if (removed.has(dir)) continue;
      const loggedIn = await fs.access(path.join(dir, cfg.file)).then(() => true, () => false);
      const auto = profileName(path.basename(dir), cfg.prefix);
      const o = config.overrides?.[dir] ?? {};
      const name = o.name || (custom.has(dir) && !path.basename(dir).startsWith(cfg.prefix) ? path.basename(dir) : auto.name);
      const initials = o.initials || (o.name ? initialsOf(o.name) : (name === auto.name ? auto.initials : initialsOf(name)));
      out.push({ provider, dir, name, initials, hidden: o.hidden === true, custom: custom.has(dir), loggedIn });
    }
  }
  // Ordem escolhida pelo usuário; contas novas vão para o fim, na ordem da descoberta.
  const order = config.order ?? [];
  const rank = d => { const i = order.indexOf(d); return i < 0 ? order.length : i; };
  return out.map((p, i) => [p, i]).sort((a, b) => rank(a[0].dir) - rank(b[0].dir) || a[1] - b[1]).map(([p]) => p);
}

// Comando que entra na conta usando a pasta do perfil, no shell da plataforma.
function loginCommand(provider, dir, platform = process.platform, home = os.homedir()) {
  const env = PROVIDERS[provider]?.env;
  if (!env) return '';
  const cmd = provider === 'codex' ? 'codex login' : 'claude';
  if (platform === 'win32') return `$env:${env}='${dir.replaceAll("'", "''")}'; ${cmd}`;
  const quote = v => `'${v.replaceAll("'", "'\\''")}'`;
  const value = dir === home ? '"$HOME"' : dir.startsWith(home + '/') ? `"$HOME"/${quote(dir.slice(home.length + 1))}` : quote(dir);
  return `${env}=${value} ${cmd}`;
}

function initialsOf(name) {
  const words = String(name).split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

function demo(accounts = 1, now = Date.now()) {
  const h = 3600e3, d = 24 * h;
  const w = (r5, t5, rw, tw) => [
    { label: '5 horas', minutes: 300, remaining: r5, reset: t5 && now + t5 },
    { label: 'Semanal', minutes: 10080, remaining: rw, reset: now + tw }];
  const list = [
    { id: 'claude:p', provider: 'claude', name: 'Principal', initials: 'P', ok: true, plan: 'max', windows: w(62, 2.3 * h, 81, 3.5 * d) },
    { id: 'codex:p', provider: 'codex', name: 'Principal', initials: 'P', ok: true, plan: 'plus', windows: w(12, 0.8 * h, 34, 5 * d) },
  ];
  if (accounts > 1) list.push(
    { id: 'claude:t', provider: 'claude', name: 'Trabalho', initials: 'TR', ok: true, plan: 'team', windows: w(100, null, 27, 1.2 * d) },
    { id: 'codex:t', provider: 'codex', name: 'Cliente Acme', initials: 'CA', ok: false, error: 'Login recusado. Entre novamente pelo CLI.' });
  return list;
}

// Falha com dados anteriores: mantém os números, marca como desatualizado e guarda o motivo.
function keepStale(prev, error, retryAfterMs) {
  if (!prev?.ok || !prev.windows) return null;
  return { ...prev, stale: true, error, staleSince: prev.staleSince ?? prev.fetchedAt ?? null, retryAfterMs };
}

// Espera progressiva de 5, 10, 20, 40 e até 60 minutos; o Retry-After do serviço vale se for maior.
function backoffMs(failures, retryAfterMs = 0) {
  return Math.max(retryAfterMs, Math.min(60, 5 * 2 ** Math.max(0, failures - 1)) * 60e3);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// `providers` limita a consulta a alguns serviços. Serviços diferentes rodam em paralelo; as
// contas do mesmo serviço rodam em sequência, com pausa de `gapMs` (±50%) entre elas.
// `accounts` (lista cadastrada) substitui a detecção automática; contas ocultas não são consultadas.
async function fetchAll(home, previous = [], { providers, gapMs = 0, accounts } = {}) {
  const found = accounts
    ? accounts.filter(a => a.visible !== false).flatMap(a => {
      try { return [{ ...a, dir: expandPath(a.profilePath, home) }]; } catch { return []; }
    })
    : await discoverProfiles(home);
  const profiles = found.filter(p => !providers || providers.includes(p.provider));
  const before = new Map(previous.map(a => [a.id, a]));
  const one = async ({ id, provider, dir, name, initials, color }) => {
    const base = { id: id ?? `${provider}:${dir}`, provider, name, initials, ...(color && { color }) };
    try { return { ...base, ok: true, fetchedAt: Date.now(), ...(await PROVIDERS[provider].read(dir)) }; }
    catch (e) {
      const stale = keepStale(before.get(base.id), e.message, e.retryAfterMs);
      return stale ?? { ...base, ok: false, error: e.message, retryAfterMs: e.retryAfterMs };
    }
  };
  const groups = new Map();
  for (const p of profiles) groups.set(p.provider, [...(groups.get(p.provider) ?? []), p]);
  const done = await Promise.all([...groups.values()].map(async list => {
    const out = [];
    for (const [i, p] of list.entries()) {
      if (i && gapMs) await sleep(gapMs * (0.5 + Math.random()));
      out.push(await one(p));
    }
    return out;
  }));
  return done.flat();
}

module.exports = { keepStale, backoffMs, normalizeClaude, normalizeClaudeResetCredits, normalizeOpenAI, normalizeResetCredits, normalizeAntigravity, extractAntigravityToken, extractAntigravityRefreshToken, oauthClientCandidates, redeemClaudeResetCredit, resetMs, profileName, initialsOf, loginCommand, discoverProfiles, fetchAll, demo };
