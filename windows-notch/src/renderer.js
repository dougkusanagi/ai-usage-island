const $ = (s, el = document) => el.querySelector(s);
const api = window.notch;
const notchEl = $('#notch');
const liquidCanvas = $('#liquidCanvas');
const liquid = window.LiquidGlass && liquidCanvas
  ? window.LiquidGlass.createNotchRenderer({
    canvas: liquidCanvas,
    notchEl,
    onFallback: () => document.body.classList.toggle('css-glass', document.body.dataset.style === 'liquid'),
  })
  : null;
const PROVIDERS = {
  claude: { name: 'Claude', icon: '#i-claude', cls: 'logo claude' },
  codex: { name: 'Codex', icon: '#i-openai', cls: 'logo' },
  antigravity: { name: 'Antigravity', icon: '#i-antigravity', cls: 'logo' },
};
const SVG = 'http://www.w3.org/2000/svg';
let data = null, closeTimer = null;
let view = { resetFormat: '24h', coloredBars: true };

// Verde, âmbar e vermelho conforme o que resta; com "Barras coloridas" desligado, usa a cor do texto.
const color = r => !view.coloredBars ? 'var(--fg)' : r > 40 ? 'var(--ok)' : r > 15 ? 'var(--warn)' : 'var(--bad)';
const mainWindow = a => a.ok ? a.windows.find(w => w.minutes === 300) ?? a.windows[0] : null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// Anel de progresso; com várias contas, as iniciais ficam no centro.
function ring(account, withInitials) {
  const wrap = el('span', withInitials ? 'ring big' : 'ring');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  for (const cls of ['track', 'val']) {
    const c = document.createElementNS(SVG, 'circle');
    c.setAttribute('cx', 10); c.setAttribute('cy', 10); c.setAttribute('r', 8);
    c.setAttribute('pathLength', 100); c.setAttribute('class', cls);
    svg.append(c);
  }
  const w = mainWindow(account);
  const val = svg.lastChild;
  val.style.strokeDashoffset = w ? 100 - w.remaining : 100;
  if (w) val.style.stroke = color(w.remaining);
  if (withInitials && account.ok && account.color) {
    // A cor da conta preenche o centro e o texto usa preto ou branco, o que contrastar mais.
    const disc = document.createElementNS(SVG, 'circle');
    disc.setAttribute('cx', 10); disc.setAttribute('cy', 10); disc.setAttribute('r', 6.4);
    disc.setAttribute('class', 'disc');
    disc.style.fill = account.color;
    svg.prepend(disc);
  }
  wrap.append(svg);
  if (withInitials) {
    const i = el('i', null, account.ok ? account.initials : '!');
    if (account.ok && account.color) i.style.color = textOn(account.color);
    wrap.append(i);
  }
  return wrap;
}

function relTime(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60e3));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}`;
  return `${Math.round(m / 1440)} dias`;
}
function ageText(ms) {
  const m = Math.floor((Date.now() - ms) / 60e3);
  return m < 1 ? 'agora há pouco' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h`;
}
function resetText(w) {
  if (!w.reset) return w.minutes === 300 ? 'sem uso' : '—';
  if (w.reset <= Date.now()) return 'agora';
  if (view.resetFormat === 'relative') return relTime(w.reset);
  const d = new Date(w.reset), hour12 = view.resetFormat === '12h';
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hour12 });
  return d.toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12 }).replace('.', '');
}
function resetTitle(w, pace = null) {
  if (!w.reset) return w.minutes === 300 ? 'Janela sem uso: começa na próxima mensagem' : 'Renovação não informada';
  const base = `Renova em ${relTime(w.reset)} (${new Date(w.reset).toLocaleString('pt-BR')})`;
  return pace === null ? base : `${base} · ritmo constante: ${Math.round(pace)}% restante`;
}

function formatExpiry(ms) {
  return new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function label(a) {
  const w = mainWindow(a);
  const base = `${PROVIDERS[a.provider].name} ${a.name}: ${a.ok ? `${Math.round(w.remaining)}% restante${a.stale ? ' (desatualizado)' : ''}` : a.error}`;
  const expiring = expiringResetCredits(a);
  if (!expiring.length) return base;
  const next = expiring[0];
  return expiring.length === 1
    ? `${base} · 1 redefinição expira em ${relTime(next.expiresAt)}`
    : `${base} · ${expiring.length} redefinições perto de expirar (próxima em ${relTime(next.expiresAt)})`;
}

function renderCompact(byProv) {
  let anyExpiring = false;
  for (const p of Object.keys(PROVIDERS)) {
    const list = byProv[p];
    const items = $(`.group[data-p="${p}"] .items`);
    const multi = list.length > 1;
    items.replaceChildren(...list.map(a => {
      const expiring = expiringResetCredits(a).length > 0;
      if (expiring) anyExpiring = true;
      const chip = el('span', `${a.ok && !a.stale ? 'chip' : 'chip err'}${expiring ? ' reset-soon' : ''}`);
      chip.title = label(a);
      const r = ring(a, multi);
      if (expiring) r.append(el('span', 'soon-dot'));
      chip.append(r);
      if (!multi) {
        const w = mainWindow(a);
        chip.append(el('b', null, w ? `${a.stale ? '!' : ''}${Math.round(w.remaining)}%` : '--'));
      }
      return chip;
    }));
    $(`.group[data-p="${p}"]`).hidden = !list.length;
  }
  $('#pulse').classList.toggle('soon', anyExpiring);
  $('#pulse').title = anyExpiring ? 'Há redefinições de limite perto de expirar' : '';
}

function windowRow(w) {
  const r = Math.round(w.remaining);
  const pace = pacePercent(w);
  const row = el('div', 'row');
  const bar = el('div', 'bar');
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-label', w.label + ' · cota restante');
  bar.setAttribute('aria-valuenow', r);
  bar.setAttribute('aria-valuemax', 100);
  const fill = el('i');
  fill.style.width = `${r}%`; fill.style.background = color(r);
  bar.append(fill);
  if (pace !== null) {
    const tick = el('span', 'pace');
    tick.style.left = `${pace}%`;
    bar.append(tick);
  }
  const reset = el('span', 'reset', resetText(w));
  row.title = resetTitle(w, pace);
  // Rótulos de tempo encurtados; os demais (ex.: modelos do Antigravity) usam o nome informado.
  const lbl = el('span', 'lbl', { '5 horas': '5h', Semanal: 'Semana', Mensal: 'Mês', 'Gasto mensal': 'Gasto', 'Crédito mensal': 'Crédito' }[w.label] ?? w.label);
  lbl.title = w.label;
  row.append(lbl, bar, el('span', 'pct', `${r}%`), reset);
  return row;
}

const redeemFeedback = new Map();

function renderPanel(byProv) {
  const body = $('#body');
  body.replaceChildren();
  for (const [p, info] of Object.entries(PROVIDERS)) {
    const list = byProv[p];
    if (!list.length) continue;
    const multi = list.length > 1;
    const sec = el('section', 'prov');
    const head = el('header');
    const iconBox = el('span', 'prov-icon');
    const logo = document.createElementNS(SVG, 'svg');
    logo.setAttribute('class', info.cls);
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', info.icon);
    logo.append(use);
    iconBox.append(logo);
    head.append(iconBox, el('h2', null, info.name));
    if (multi) head.append(el('span', 'prov-count', `${list.length} contas`));
    else if (list[0].plan) head.append(el('span', 'plan', list[0].plan));
    sec.append(head);
    for (const a of list) {
      const acc = el('div', 'account');
      if (multi) {
        const ah = el('div', 'acc-head');
        const badge = el('span', 'badge', a.initials);
        if (a.color) { badge.style.background = a.color; badge.style.color = textOn(a.color); }
        ah.append(badge, el('span', 'acc-name', a.name));
        if (a.plan) ah.append(el('span', 'plan', a.plan));
        acc.append(ah);
      }
      if (a.ok && a.stale) acc.append(el('p', 'error stale', `Dados desatualizados: ${a.error}`));
      if (a.resetMsg?.sending) acc.append(el('p', 'error', 'Enviando a mensagem após o reset…'));
      else if (a.resetMsg?.ok === false) acc.append(el('p', 'error stale', `Mensagem após o reset não enviada: ${a.resetMsg.error}`));
      if (a.ok && a.zeroSpendCap) acc.append(el('p', 'error stale', 'Uso extra ativado com limite mensal zerado.'));
      const expiring = expiringResetCredits(a);
      const fb = redeemFeedback.get(a.id);
      if (fb) acc.append(el('p', fb.ok ? 'error' : 'error stale', fb.message));
      if (expiring.length) {
        const next = expiring[0];
        const msg = expiring.length === 1
          ? `Redefinição expira em ${relTime(next.expiresAt)} (${formatExpiry(next.expiresAt)})`
          : `${expiring.length} redefinições perto de expirar · próxima em ${relTime(next.expiresAt)}`;
        const bar = el('div', 'reset-credit-bar');
        const warn = el('span', 'reset-credit-warn', msg);
        warn.title = expiring.map(c => `${c.title}: expira em ${formatExpiry(c.expiresAt)}`).join('\n');
        bar.append(warn);
        if (a.provider === 'claude' && next.id && typeof api.redeemResetCredit === 'function') {
          const btn = el('button', 'redeem-btn', 'Resgatar');
          btn.type = 'button';
          btn.title = `Usar "${next.title}" agora`;
          btn.addEventListener('click', async e => {
            e.stopPropagation();
            btn.disabled = true;
            btn.textContent = 'Resgatando…';
            const res = await api.redeemResetCredit(a.id, next.id);
            redeemFeedback.set(a.id, { ok: Boolean(res?.ok), message: res?.message || 'Não foi possível resgatar.' });
            render();
            setTimeout(() => { redeemFeedback.delete(a.id); render(); }, 10000);
          });
          bar.append(btn);
        }
        acc.append(bar);
      }
      // Antigravity: as cotas vêm por grupo de modelos, com um título antes de cada grupo.
      if (a.ok) a.windows.forEach((w, i) => {
        if (w.group && w.group !== a.windows[i - 1]?.group) acc.append(el('p', 'win-group', w.group));
        acc.append(windowRow(w));
      });
      else acc.append(el('p', 'error', a.error));
      sec.append(acc);
    }
    body.append(sec);
  }
  if (!body.children.length) {
    const message = data.accounts.length
      ? 'As cotas do Antigravity estão ocultas. Altere a exibição na edição da conta.'
      : 'Nenhuma conta para mostrar. Adicione ou mostre uma conta em Configurações (⋯ > Configurações e contas).';
    body.append(el('p', 'error', message));
  }
}

let groups, clockTimer;
function render() {
  if (!data) return;
  const byProv = { claude: [], codex: [], antigravity: [] };
  for (const a of data.accounts) {
    if (a.provider === 'antigravity' && a.ok && a.showAntigravityClaude === false) {
      const windows = a.windows.filter(w => !w.isClaudeQuota);
      if (windows.length) byProv.antigravity.push({ ...a, windows });
    } else byProv[a.provider]?.push(a);
  }
  renderCompact(byProv);
  groups = byProv;
  if (notchEl.classList.contains('open')) updatePanel();
  else fit();
}

const clock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
function updatePanel() {
  if (!groups) return fit();
  const body = $('#body');
  const scroll = body.scrollTop;
  renderPanel(groups);
  body.scrollTop = scroll;
  const hm = ms => clock.format(ms);
  // Idade do dado mais antigo: cada serviço atualiza no seu ritmo.
  const times = data.accounts.filter(a => a.ok && a.fetchedAt).map(a => a.fetchedAt);
  const oldest = times.length ? Math.min(...times) : data.at;
  const perProvider = Object.entries(PROVIDERS).map(([p, info]) => {
    const t = data.accounts.filter(a => a.provider === p && a.ok && a.fetchedAt).map(a => a.fetchedAt);
    return t.length ? `${info.name}: ${hm(Math.max(...t))}` : null;
  }).filter(Boolean).join(' · ');
  const retry = data.retryAt && data.retryAt > Date.now() ? ` · nova tentativa às ${hm(data.retryAt)}` : '';
  $('#updated').textContent = `Atualizado ${ageText(oldest)}${retry}`;
  $('#updated').title = [perProvider, retry.slice(3)].filter(Boolean).join(' · ');
  fit();
}

// O notch acompanha o tamanho do conteúdo, fechado ou aberto.
// Nas laterais o notch fechado é uma pílula vertical de 30px de largura.
let edge = 'top';
const sideways = () => edge === 'left' || edge === 'right';
function fit() {
  const open = notchEl.classList.contains('open');
  const panel = $('#panel'), compact = $('#compact');
  const w = open ? panel.offsetWidth : sideways() ? 30 : compact.offsetWidth;
  const h = open ? panel.offsetHeight : sideways() ? compact.offsetHeight : 30;
  if (notchEl.style.width === `${w}px` && notchEl.style.height === `${h}px`) return;
  notchEl.style.width = `${w}px`;
  notchEl.style.height = `${h}px`;
  if (api.platform === 'linux') reportSize(w, h);
  liquid?.notifyResize();
}

// Linux: a janela acompanha o tamanho do notch. Cresce na hora (a animação precisa de espaço)
// e só encolhe depois que a transição de .45s termina.
let sent = { w: 0, h: 0 }, shrinkTimer = null;
function reportSize(w, h) {
  clearTimeout(shrinkTimer);
  const send = (sw, sh) => { sent = { w: sw, h: sh }; api.notchSize({ width: sw, height: sh }); };
  const gw = Math.max(w, sent.w), gh = Math.max(h, sent.h);
  if (gw !== sent.w || gh !== sent.h) send(gw, gh);
  if (gw !== w || gh !== h) shrinkTimer = setTimeout(() => send(w, h), 520);
}
function applySurfaceStyle(style) {
  const next = style === 'glass' || style === 'liquid' ? style : 'solid';
  if (document.body.dataset.style === next) return;
  document.body.dataset.style = next;
  const active = next === 'liquid';
  const ready = liquid?.setActive(active);
  document.body.classList.toggle('css-glass', active && !ready);
}
function applyPrefs(p) {
  view = { resetFormat: p.resetFormat || '24h', coloredBars: p.coloredBars !== false };
  setThemeUI(p.theme);
  edge = p.edge || 'top';
  document.body.dataset.edge = edge;
  document.body.dataset.locked = String(!!p.locked);
  liquid?.setEdge(edge);
  applySurfaceStyle(p.surfaceStyle);
  liquid?.setDesktop(p.refractDesktop === true && p.surfaceStyle === 'liquid' && !document.body.classList.contains('css-glass'));
  if (data) render(); else fit();
}

// Com o menu nativo aberto o notch fica expandido, mesmo com o mouse sobre o menu.
let pinned = false, hovering = false;
function open() {
  clearTimeout(closeTimer);
  api.interactive(true);
  if (notchEl.classList.contains('open')) return;
  api.opened();
  $('#panel').inert = false;
  clockTimer = setInterval(updatePanel, 30e3);
  notchEl.classList.add('open');
  liquid?.setOpen(true);
  updatePanel();
}
function close() {
  closeTimer = setTimeout(() => {
    if (pinned) return;
    clearInterval(clockTimer);
    $('#panel').inert = true;
    notchEl.classList.remove('open');
    liquid?.setOpen(false);
    fit();
    api.interactive(false);
  }, 220);
}
notchEl.addEventListener('mouseenter', () => { hovering = true; open(); });
notchEl.addEventListener('mouseleave', () => { hovering = false; close(); });
api.onPin(on => { pinned = on; if (on) open(); else if (!hovering) close(); });

// Arrastar ao longo da borda (horizontal no topo/base, vertical nas laterais) move o notch; duplo clique volta ao centro.
// Botões do painel não iniciam o arrasto.
// Windows: screenX é confiável, porque a janela muda de lugar na hora.
// Linux/Wayland: quem move a janela é a extensão, com atraso, e o Chromium já considera a
// posição nova; somar deltas de screenX realimenta o erro e o notch dispara. Lá a medida é
// a distância entre o ponteiro e o ponto agarrado, dentro da própria janela, com no máximo
// um movimento a cada 100 ms para a extensão aplicar o anterior.
const LINUX_DRAG = api.platform === 'linux', DRAG_EVERY_MS = 100;
let dragX = null, dragged = false, lastDragAt = 0;
const pos = e => LINUX_DRAG ? (sideways() ? e.clientY : e.clientX) : (sideways() ? e.screenY : e.screenX);
notchEl.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.target.closest('button') || document.body.dataset.locked === 'true') return;
  dragX = pos(e); dragged = false; lastDragAt = 0;
  notchEl.setPointerCapture(e.pointerId);
});
notchEl.addEventListener('pointermove', e => {
  if (dragX === null) return;
  const dx = pos(e) - dragX;
  if (!dragged && Math.abs(dx) < 3) return;
  dragged = true;
  notchEl.classList.add('dragging');
  if (LINUX_DRAG) {
    if (performance.now() - lastDragAt < DRAG_EVERY_MS) return;
    lastDragAt = performance.now();
  } else dragX = pos(e);
  api.drag(dx);
});
const endDrag = () => {
  if (dragX === null) return;
  dragX = null; notchEl.classList.remove('dragging');
  if (dragged) api.dragEnd();
};
notchEl.addEventListener('pointerup', endDrag);
notchEl.addEventListener('pointercancel', endDrag);
notchEl.addEventListener('dblclick', e => {
  if (!e.target.closest('button') && document.body.dataset.locked !== 'true') api.center();
});

document.body.dataset.platform = api.platform;
api.onUsage(d => { data = d; render(); });
api.onLoading(on => {
  $('#pulse').classList.toggle('busy', on);
  $('#refresh').disabled = on;
  $('#refresh').classList.toggle('spin', on);
});
$('#refresh').addEventListener('click', () => api.refresh());
$('#settings').addEventListener('click', () => api.openSettings());
$('#more').addEventListener('click', () => api.menu());

function setThemeUI(t) {
  for (const b of document.querySelectorAll('.theme button')) b.setAttribute('aria-checked', String(b.dataset.t === t));
}
for (const b of document.querySelectorAll('.theme button')) {
  b.addEventListener('click', () => { setThemeUI(b.dataset.t); api.setTheme(b.dataset.t); });
}
api.prefs().then(applyPrefs);
api.onPrefs(applyPrefs);
// Botão direito abre o mesmo menu da bandeja.
notchEl.addEventListener('contextmenu', e => { e.preventDefault(); api.menu(); });
fit();
