const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const EDGES = [['top', 'Topo'], ['bottom', 'Base'], ['left', 'Esquerda'], ['right', 'Direita']];
const SERVICES = [['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']];
const PROVIDERS = {
  claude: { name: 'Claude', icon: '#i-claude', cls: 'prov-logo claude' },
  codex: { name: 'Codex', icon: '#i-openai', cls: 'prov-logo' },
  antigravity: { name: 'Antigravity', icon: '#i-antigravity', cls: 'prov-logo' },
};
let state = null, editing = false;
const liquidBg = window.LiquidGlass && $('liquidBg')
  ? window.LiquidGlass.createSettingsRenderer({
    canvas: $('liquidBg'),
    onFallback: () => document.body.classList.toggle('css-glass', document.body.dataset.style === 'liquid'),
  })
  : null;

function applySurfaceStyle(style) {
  const next = style === 'glass' || style === 'liquid' ? style : 'solid';
  if (document.body.dataset.style === next) return;
  document.body.dataset.style = next;
  const active = next === 'liquid';
  const ready = liquidBg?.setActive(active);
  document.body.classList.toggle('css-glass', active && !ready);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function svgIcon(id, cls = 'ic') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', id);
  svg.append(use);
  return svg;
}
function button(text, onClick, cls, label, iconId) {
  const b = el('button', cls);
  b.type = 'button';
  if (iconId) b.append(svgIcon(iconId));
  if (text) b.append(document.createTextNode(text));
  if (label) { b.setAttribute('aria-label', label); b.title = label; }
  b.addEventListener('click', onClick);
  return b;
}

// ---- Abas ----
const TABS = ['ajustes', 'contas', 'monitores'];
function showTab(name) {
  const tab = TABS.includes(name) ? name : 'ajustes';
  for (const t of TABS) {
    $(`tab-${t}`).hidden = t !== tab;
    $(`t-${t}`).setAttribute('aria-selected', String(t === tab));
    $(`t-${t}`).tabIndex = t === tab ? 0 : -1;
  }
}
for (const t of TABS) $(`t-${t}`).addEventListener('click', () => { showTab(t); history.replaceState(null, '', `#${t}`); });
window.settings.onTab(showTab);

// Abas e seletores mantêm um único ponto de entrada pelo Tab.
document.addEventListener('keydown', e => {
  const host = e.target.closest('[role="tablist"], .seg[role="radiogroup"]');
  if (!host || e.altKey || e.ctrlKey || e.metaKey) return;
  const buttons = [...host.querySelectorAll('button:enabled')];
  const i = buttons.indexOf(e.target);
  const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: buttons.length - 1 }[e.key];
  if (i < 0 || next === undefined) return;
  e.preventDefault();
  const target = buttons[(next + buttons.length) % buttons.length];
  target.focus();
  target.click();
});

// ---- Ajustes ----
function segmented(host, label, options, value, onPick) {
  if (!host.childElementCount) host.replaceChildren(...options.map(([v, text]) => {
    const b = button(text, () => onPick(v), null);
    b.setAttribute('role', 'radio');
    b.dataset.value = v;
    return b;
  }));
  for (const b of host.children) {
    const selected = b.dataset.value === value;
    b.setAttribute('aria-checked', String(selected));
    b.tabIndex = selected ? 0 : -1;
  }
}
function renderAjustes() {
  const p = state.prefs;
  const surfaceStyle = p.surfaceStyle || 'solid';
  applySurfaceStyle(surfaceStyle);
  segmented($('theme'), 'Tema', [['light', 'Claro'], ['dark', 'Escuro'], ['system', 'Sistema']], p.theme, v => update({ theme: v }));
  segmented($('surfaceStyle'), 'Estilo', [['solid', 'Sólido'], ['glass', 'Vidro'], ['liquid', 'Liquid Glass']], surfaceStyle, v => update({ surfaceStyle: v }));
  segmented($('resetFormat'), 'Formato do reset', [['24h', '24 h'], ['12h', '12 h'], ['relative', 'Relativo']], p.resetFormat, v => update({ resetFormat: v }));
  if (p.linux) {
    $('refractionRow').querySelector('strong').textContent = 'Refratar o fundo do GNOME';
    $('refractionRow').querySelector('small').textContent = 'Requer o AI Notch Helper atualizado. Autorize no GNOME o acesso à área atrás do notch.';
  }
  $('refractionRow').hidden = !p.canRefract || surfaceStyle !== 'liquid';
  $('refractDesktop').checked = p.refractDesktop === true;
  $('coloredBars').checked = p.coloredBars;
  $('autoStart').checked = p.autoStart;
  if ($('appVersion') && state.version) $('appVersion').textContent = `v${state.version}`;
}
$('refractDesktop').addEventListener('change', e => update({ refractDesktop: e.target.checked }));
$('coloredBars').addEventListener('change', e => update({ coloredBars: e.target.checked }));
$('autoStart').addEventListener('change', e => update({ autoStart: e.target.checked }));

// ---- Contas: lista ----
function badge(a) {
  const b = el('span', 'badge', a.initials);
  b.style.background = a.color;
  b.style.color = textOn(a.color);
  return b;
}
function renderList() {
  const list = $('list');
  const countEl = $('tab-accounts-count');
  if (countEl) {
    countEl.textContent = String(state.accounts.length);
    countEl.hidden = state.accounts.length === 0;
  }
  const head = el('div', 'list-head');
  head.append(
    el('p', 'hint', 'As contas usam o login dos CLIs já autenticados no computador. Nenhuma credencial é copiada.'),
    button('Adicionar conta', () => openEditor({}), 'primary', null, '#i-plus'),
  );
  const rows = state.accounts.map((a, i) => {
    const prov = PROVIDERS[a.provider] ?? PROVIDERS.claude;
    const row = el('div', a.visible ? 'acct' : 'acct dim');
    const names = el('div', 'names');
    const nameRow = el('div', 'name-row');
    nameRow.append(svgIcon(prov.icon, prov.cls), el('strong', null, a.name));
    const meta = el('div', 'meta-row');
    const pathChip = el('span', 'path-chip', a.profilePath);
    pathChip.title = `${prov.name} · ${a.profilePath}`;
    meta.append(el('span', 'tag', prov.name), pathChip);
    if (!a.visible) meta.append(el('span', 'tag', 'Oculta'));
    if (a.autoResetMessage) meta.append(el('span', 'tag auto', 'Auto-reset'));
    names.append(nameRow, meta);

    const actions = el('div', 'acts');
    const up = button('', () => account({ type: 'move', id: a.id, offset: -1 }), 'icon-btn', `Mover ${a.name} para cima`, '#i-up');
    const down = button('', () => account({ type: 'move', id: a.id, offset: 1 }), 'icon-btn', `Mover ${a.name} para baixo`, '#i-down');
    up.disabled = i === 0; down.disabled = i === state.accounts.length - 1;
    const eye = button('', () => account({ type: 'visible', id: a.id, visible: !a.visible }), 'icon-btn',
      a.visible ? `Ocultar ${a.name} do notch` : `Mostrar ${a.name} no notch`, a.visible ? '#i-eye' : '#i-eye-off');
    const edit = button('', () => openEditor(a), 'icon-btn', `Editar ${a.name}`, '#i-edit');
    actions.append(up, down, eye, edit);
    row.append(badge(a), names, actions);
    return row;
  });
  if (!rows.length) {
    const empty = el('div', 'line');
    empty.append(el('p', 'hint', 'Nenhuma conta cadastrada. Adicione uma conta do Claude, Codex ou Antigravity para acompanhar os limites no notch.'));
    rows.push(empty);
  }
  const group = el('div', 'group accts');
  group.append(...rows);
  list.replaceChildren(head, group);
}

// ---- Contas: editor ----
const form = $('editor');
async function openEditor(a) {
  editing = true;
  $('list').hidden = true; form.hidden = false;
  const f = {
    id: a.id, provider: a.provider ?? 'claude', name: a.name ?? '', profilePath: a.profilePath ?? state.defaults.dirs[a.provider ?? 'claude'],
    initials: a.initials ?? '', color: a.color ?? state.defaults.palette[state.accounts.length % state.defaults.palette.length],
    visible: a.visible !== false, autoResetMessage: a.autoResetMessage === true, resetPrompt: a.resetPrompt ?? state.defaults.prompt,
  };
  let manualInitials = Boolean(a.id);
  form.replaceChildren();
  const editorHead = el('div', 'editor-head');
  editorHead.append(button('Voltar', () => closeEditor(), 'ghost small', 'Voltar para a lista de contas', '#i-back'), el('h2', null, a.id ? 'Editar conta' : 'Nova conta'));

  const field = (title, value, opts = {}) => {
    const label = el('label', 'field');
    const input = el('input');
    input.type = 'text'; input.value = value; input.autocomplete = 'off'; input.spellcheck = false;
    if (opts.max) input.maxLength = opts.max;
    label.append(el('span', null, title), input);
    return { label, input };
  };

  const preview = el('div', 'acct preview');
  const pBadge = el('span', 'badge'), pNames = el('div', 'names'), pName = el('strong'), pSub = el('small');
  pNames.append(pName, pSub); preview.append(pBadge, pNames);

  const provider = el('div', 'seg'); provider.setAttribute('role', 'radiogroup'); provider.setAttribute('aria-label', 'Serviço');
  const name = field('Nome', f.name, { max: 80 });
  const dir = field('Diretório do perfil', f.profilePath);
  const pick = button('Escolher…', async () => { const p = await window.settings.pick(); if (p) { dir.input.value = p; sync(); } }, 'small');
  dir.label.append(pick);
  dir.label.classList.add('with-btn');

  const login = el('div', 'login');
  const loginHint = el('small'), loginCode = el('code'), copy = button('Copiar', async () => {
    try { await navigator.clipboard.writeText(loginCode.textContent); loginHint.textContent = 'Comando copiado para a área de transferência.'; }
    catch { loginHint.textContent = 'Não foi possível copiar. Selecione o comando e use Ctrl+C.'; }
  }, 'small');
  let installingCli = false;
  const installBtn = button('Instalar CLI', async () => {
    if (installingCli) return;
    installingCli = true;
    installBtn.disabled = true;
    installBtn.textContent = 'Instalando…';
    loginHint.textContent = `Instalando o CLI do ${PROVIDERS[f.provider].name}…`;
    const res = await window.settings.accounts({ type: 'install-cli', provider: f.provider });
    installingCli = false;
    installBtn.disabled = false;
    if (res?.ok) {
      await sync();
      loginHint.textContent = `CLI ${res.cliName} instalado. Agora rode o comando abaixo para entrar:`;
    } else {
      installBtn.textContent = 'Instalar CLI';
      loginHint.textContent = res?.error || 'Não foi possível instalar o CLI.';
    }
  }, 'small');
  installBtn.hidden = true;
  const loginActs = el('div', 'acts'); loginActs.append(installBtn, copy);
  const loginTop = el('div', 'login-top'); loginTop.append(loginHint, loginActs);
  login.append(loginTop, loginCode);

  const initials = field('Iniciais', f.initials, { max: 3 });
  const quota = el('label', 'line toggle-line');
  const quotaText = el('div', 'line-text');
  const quotaTitle = el('strong', null, 'Mostrar cotas do Claude');
  quotaTitle.id = 'claude-quota-title';
  const quotaDesc = el('small', null, 'Inclui GPT quando a cota é compartilhada');
  quotaDesc.id = 'claude-quota-description';
  quotaText.append(quotaTitle, quotaDesc);
  const quotaBox = el('input', 'switch');
  quotaBox.type = 'checkbox';
  quotaBox.checked = a.showAntigravityClaude !== false;
  quotaBox.setAttribute('aria-labelledby', quotaTitle.id);
  quotaBox.setAttribute('aria-describedby', quotaDesc.id);
  quota.append(quotaText, quotaBox);

  const hex = field('Cor (hexadecimal)', f.color, { max: 7 });
  const palette = el('div', 'palette'); palette.setAttribute('role', 'group'); palette.setAttribute('aria-label', 'Cores sugeridas');
  const swatches = state.defaults.palette.map(c => {
    const b = button('', () => { hex.input.value = c; sync(); }, 'swatch', `Cor ${c}`);
    b.style.background = c;
    palette.append(b);
    return [b, c];
  });

  const auto = el('label', 'line toggle-line');
  const autoBox = el('input', 'switch'); autoBox.type = 'checkbox'; autoBox.checked = f.autoResetMessage;
  const autoDesc = el('small', null, '');
  const autoText = el('div', 'line-text'); autoText.append(el('strong', null, 'Mensagem após o reset de 5 h'), autoDesc);
  auto.append(autoText, autoBox);
  const prompt = field('Prompt', f.resetPrompt, { max: 2000 });

  const error = el('p', 'error'); error.hidden = true; error.setAttribute('role', 'alert');

  const draw = () => {
    quota.hidden = f.provider !== 'antigravity';
    segmented(provider, 'Serviço', SERVICES, f.provider, v => {
      if (state.defaults.dirs[f.provider] === dir.input.value) dir.input.value = state.defaults.dirs[v];
      f.provider = v; draw(); sync();
    });
  };
  let syncToken = 0;
  async function sync() {
    const color = /^#[0-9a-f]{6}$/i.test(hex.input.value.trim()) ? hex.input.value.trim() : '#8E8E93';
    pBadge.textContent = initials.input.value.trim().toUpperCase() || '··';
    pBadge.style.background = color;
    pBadge.style.color = textOn(color);
    pName.textContent = name.input.value.trim() || 'Nome da conta';
    pSub.textContent = `${PROVIDERS[f.provider].name} · prévia no notch`;
    for (const [b, c] of swatches) b.setAttribute('aria-pressed', String(c.toLowerCase() === hex.input.value.trim().toLowerCase()));
    const token = ++syncToken;
    const cmd = await window.settings.accounts({ type: 'login', provider: f.provider, dir: dir.input.value });
    if (token !== syncToken) return;
    loginCode.textContent = cmd.login ?? '';
    loginCode.hidden = copy.hidden = !cmd.login;
    const missingCli = Boolean(cmd.cliName && !cmd.cliInstalled);
    installBtn.hidden = !missingCli;
    if (missingCli && !installingCli) installBtn.textContent = `Instalar ${cmd.cliName}`;
    const shellName = /win/i.test(navigator.platform) ? 'PowerShell' : 'terminal';
    loginHint.textContent = !cmd.login
      ? 'Informe um diretório válido para ver o comando de login.'
      : missingCli
        ? `CLI ${cmd.cliName} não encontrado. Instale-o ou rode no ${shellName}:`
        : `Para entrar nesta conta, rode no ${shellName}:`;
    const agyNote = f.provider === 'antigravity' && cmd.login && !cmd.login.includes('agy')
      ? ' Para o envio automático, rode também "agy" no terminal para autenticar o CLI.'
      : '';
    autoDesc.textContent = `Quando a janela de 5 h ficar livre, envia uma mensagem curta pelo CLI desta conta para iniciar a próxima janela. Uma tentativa a cada 5 minutos, no máximo.${agyNote}`;
  }

  name.input.addEventListener('input', () => {
    if (!manualInitials) initials.input.value = initialsOf(name.input.value);
    sync();
  });
  initials.input.addEventListener('input', () => { manualInitials = true; sync(); });
  for (const i of [dir.input, hex.input]) i.addEventListener('input', sync);

  const actions = el('div', 'form-actions');
  const submit = async () => {
    error.hidden = true;
    const r = await window.settings.accounts({
      type: 'put', account: {
        ...f, name: name.input.value, profilePath: dir.input.value, initials: initials.input.value,
        ...(f.provider === 'antigravity' && { showAntigravityClaude: quotaBox.checked }),
        color: hex.input.value.trim(), autoResetMessage: autoBox.checked, resetPrompt: prompt.input.value,
      },
    });
    if (r.error) { error.textContent = r.error; error.hidden = false; return; }
    closeEditor(r);
  };
  if (a.id) {
    const remove = button('Remover conta', () => {
      actions.replaceChildren(el('span', 'confirm', 'Remover esta conta? Só o cadastro é apagado; o login do CLI continua no disco.'),
        button('Cancelar', () => openEditor(a)), button('Remover', async () => closeEditor(await window.settings.accounts({ type: 'remove', id: a.id })), 'danger'));
    }, 'danger-outline');
    actions.append(remove);
  }
  actions.append(el('span', 'grow'), button('Cancelar', () => closeEditor()), button(a.id ? 'Salvar alterações' : 'Adicionar conta', submit, 'primary'));
  for (const i of [name.input, dir.input, initials.input, hex.input, prompt.input]) i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  form.addEventListener('submit', e => e.preventDefault());

  const h = (t) => el('h3', 'sub', t);
  form.append(editorHead, preview, el('div', 'group stack'), h('Cor do indicador'), el('div', 'group stack'), h('Automação após o reset'), el('div', 'group stack'), error, actions);
  const [g1, g2, g3] = form.querySelectorAll('.group');
  const svcLine = el('div', 'line'); svcLine.append(el('strong', null, 'Serviço'), provider);
  g1.append(svcLine, name.label, dir.label, login, initials.label, quota);
  g2.append(palette, hex.label);
  g3.append(auto, prompt.label);
  draw(); sync();
  if (!a.id) name.input.focus();
}
function initialsOf(name) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return '';
  const chars = words.length === 1 ? Array.from(words[0]).slice(0, 2) : [Array.from(words[0])[0], Array.from(words.at(-1))[0]];
  return chars.join('').toLocaleUpperCase('pt-BR');
}
function closeEditor(next) {
  editing = false;
  state = null;
  form.hidden = true; $('list').hidden = false;
  if (next) render(next); else window.settings.get().then(render);
}

// ---- Monitores e posição ----
function card(m) {
  const c = el('section', m.show ? 'card' : 'card off');
  const head = el('div', 'card-head');
  const title = el('div', 'card-title');
  const h = el('h2', null, `Monitor ${m.index}`);
  if (m.primary) h.append(el('span', 'tag', 'Principal'));
  title.append(h, el('small', null, `${m.width} × ${m.height}`));

  const cb = el('input', 'switch');
  cb.type = 'checkbox'; cb.checked = m.show;
  cb.setAttribute('aria-label', `Mostrar o notch no Monitor ${m.index}`);
  cb.addEventListener('change', () => update({ id: m.id, show: cb.checked }));
  head.append(title, cb);

  const stage = el('div', 'monitor-stage');
  const frame = el('div', m.show ? 'monitor-frame' : 'monitor-frame off');
  const ratio = Math.max(0.56, Math.min(2.35, (m.width || 16) / (m.height || 9)));
  frame.style.aspectRatio = String(ratio);
  const screen = el('div', 'preview-mon');
  const wallpaper = el('span', 'mon-wall');
  const dock = el('span', 'mon-dock');
  const notch = el('i', m.edge);
  notch.append(el('span'), el('span'));
  screen.append(wallpaper, dock, notch);
  const stand = el('div', 'monitor-stand');
  stand.append(el('span', 'stand-neck'), el('span', 'stand-base'));
  frame.append(screen);
  stage.append(frame, stand);

  const edges = el('div', 'edges');
  edges.setAttribute('role', 'group');
  edges.setAttribute('aria-label', `Borda do monitor ${m.index}`);
  for (const [value, label] of EDGES) {
    const b = button(label, () => update({ id: m.id, edge: value }));
    b.setAttribute('aria-pressed', String(m.edge === value));
    b.disabled = !m.show;
    edges.append(b);
  }

  const center = button('Centralizar', () => update({ id: m.id, center: true }), 'center ghost', `Centralizar notch no Monitor ${m.index}`, '#i-center');
  center.disabled = !m.show;

  c.append(head, stage, edges, center);
  return c;
}

function render(s) {
  const changed = key => !state || JSON.stringify(state[key]) !== JSON.stringify(s[key]);
  const prefsChanged = changed('prefs'), accountsChanged = changed('accounts'), monitorsChanged = changed('monitors');
  state = s;
  if (prefsChanged) renderAjustes();
  if (!editing && accountsChanged) renderList();
  if (monitorsChanged) $('monitors').replaceChildren(...s.monitors.map(card));
  $('locked').checked = s.locked;
}

const update = s => window.settings.set(s).then(render);
const account = op => window.settings.accounts(op).then(r => { render(r); return r; });
$('locked').addEventListener('change', () => update({ locked: $('locked').checked }));
window.addEventListener('focus', () => window.settings.get().then(render));
showTab(location.hash.slice(1));
window.settings.get().then(render);
