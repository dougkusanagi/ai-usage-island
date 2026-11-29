// Detecção e instalação dos CLIs suportados (claude, codex e agy).
const { spawn } = require('node:child_process');
const { findCli, launchSpec } = require('./reset-message');

const CLI_NAMES = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

function cliNameFor(provider) {
  return CLI_NAMES[provider] ?? null;
}

function cliInstalled(provider, find = findCli) {
  const name = cliNameFor(provider);
  return Boolean(name && find(name));
}

function installSpec(provider, { platform = process.platform, find = findCli } = {}) {
  if (provider === 'claude') {
    if (platform === 'win32') {
      return {
        file: 'powershell.exe',
        args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'],
      };
    }
    return { file: 'bash', args: ['-lc', 'curl -fsSL https://claude.ai/install.sh | bash'] };
  }
  if (provider === 'codex') {
    const bun = find('bun');
    if (bun) {
      const [file, args, opts] = launchSpec(bun, ['add', '-g', '@openai/codex']);
      return { file, args, opts };
    }
    const npm = find('npm');
    if (npm) {
      const [file, args, opts] = launchSpec(npm, ['install', '-g', '@openai/codex']);
      return { file, args, opts };
    }
    throw new Error('Instale o Bun ou o Node.js (npm) para instalar o Codex CLI.');
  }
  if (provider === 'antigravity') {
    if (platform === 'win32') {
      const winget = find('winget') ?? 'winget';
      return {
        file: winget,
        args: ['install', '--id', 'Google.AntigravityCLI', '--accept-package-agreements', '--accept-source-agreements'],
      };
    }
    return { file: 'bash', args: ['-lc', 'curl -fsSL https://antigravity.google/install.sh | bash'] };
  }
  throw new Error('Serviço não suportado para instalação automática.');
}

async function installCli(provider, { platform = process.platform, find = findCli, run = spawn } = {}) {
  const name = cliNameFor(provider);
  if (!name) throw new Error('Serviço não suportado.');
  const spec = installSpec(provider, { platform, find });
  await new Promise((resolve, reject) => {
    let diag = '', done = false;
    const finish = fn => v => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const child = run(spec.file, spec.args, {
      ...(spec.opts ?? {}),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(reject)(new Error(`A instalação do CLI ${name} demorou demais.`));
    }, 5 * 60e3);
    const keep = chunk => { if (diag.length < 4000) diag += chunk.toString('utf8'); };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', e => finish(reject)(new Error(`Não foi possível iniciar o instalador do CLI ${name}: ${e.message}`)));
    child.on('close', code => {
      if (code === 0) return finish(resolve)();
      const tail = diag.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' · ');
      finish(reject)(new Error(tail ? `Falha ao instalar o CLI ${name}: ${tail}` : `Falha ao instalar o CLI ${name} (código ${code}).`));
    });
  });
  return { ok: true, cliName: name, cliInstalled: cliInstalled(provider, find) };
}

module.exports = { cliNameFor, cliInstalled, installSpec, installCli };
