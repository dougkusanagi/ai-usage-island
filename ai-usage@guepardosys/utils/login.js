// Quote the directory as shell data, preserving only the supported home shorthand.
export function loginCommand(provider, profilePath) {
    const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
    const path = profilePath.trim();
    if (!path) return '';
    const format = p => (p === '~' ? '"$HOME"' : p.startsWith('~/') ? `"$HOME"/${quote(p.slice(2))}` : quote(p));
    if (provider === 'openai') return `CODEX_HOME=${format(path)} codex login`;
    if (provider === 'antigravity') {
        const clean = path.replace(/\/+$/, '');
        const home = clean === '~/.gemini/antigravity-cli' || clean === '~/.gemini' ? '~'
            : clean.endsWith('/.gemini/antigravity-cli') ? clean.slice(0, -'/.gemini/antigravity-cli'.length) || '/'
            : clean.endsWith('/.gemini') ? clean.slice(0, -'/.gemini'.length) || '/' : clean;
        return `HOME=${format(home)} SSH_TTY=1 agy`;
    }
    return `CLAUDE_CONFIG_DIR=${format(path)} claude`;
}
