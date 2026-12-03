import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {UsageProvider} from './base.js';
import {antigravityCredentials, expandPath} from '../services/credentials.js';
import {normalizeAntigravity} from './normalize.js';

const ANTIGRAVITY_UA = 'antigravity/hub/2.9.1 linux/amd64';

export function antigravityHome(profilePath) {
    const clean = expandPath(profilePath).replace(/\/+$/, '');
    if (clean.endsWith('/.gemini/antigravity-cli')) return clean.slice(0, -'/.gemini/antigravity-cli'.length) || '/';
    if (clean.endsWith('/.gemini')) return clean.slice(0, -'/.gemini'.length) || '/';
    return clean;
}

function findAgyBinary() {
    const fromPath = GLib.find_program_in_path('agy');
    if (fromPath) return fromPath;
    const localBin = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'agy']);
    return GLib.file_test(localBin, GLib.FileTest.IS_EXECUTABLE) ? localBin : null;
}

async function runAgyUsage(account, cancellable) {
    const binary = findAgyBinary();
    if (!binary) return null;
    const home = antigravityHome(account.profilePath);
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    launcher.setenv('HOME', home, true);
    let proc;
    try {
        proc = launcher.spawnv([binary, 'usage', '--json']);
    } catch {
        return null;
    }
    const [stdout] = await new Promise((resolve, reject) => {
        proc.communicate_utf8_async(null, cancellable, (p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                resolve([out ?? '', err ?? '']);
            } catch (error) {
                reject(error);
            }
        });
    });
    if (!proc.get_successful()) return null;
    try {
        const parsed = JSON.parse(stdout.trim());
        return parsed?.status === 'SUCCESS' ? parsed : null;
    } catch {
        return null;
    }
}

export default class AntigravityProvider extends UsageProvider {
    constructor(credentials = antigravityCredentials, cliUsage = runAgyUsage) {
        super();
        this.credentials = credentials;
        this.cliUsage = cliUsage;
    }
    async getUsage(account, cancellable) {
        if (this.cliUsage) {
            try {
                const cliRaw = await this.cliUsage(account, cancellable);
                if (cliRaw) return normalizeAntigravity(cliRaw);
            } catch (error) {
                if (cancellable?.is_cancelled?.()) throw error;
            }
        }
        const {token, projectId: storedProjectId} = await this.credentials(account, cancellable);
        const headers = {Authorization: `Bearer ${token}`, 'User-Agent': ANTIGRAVITY_UA};
        const codeAssist = await this.request('https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
            headers, cancellable, {
                method: 'POST',
                body: {metadata: {ideType: 'ANTIGRAVITY', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI'}},
            });
        const proj = codeAssist?.cloudaicompanionProject;
        const projectId = storedProjectId ?? (typeof proj === 'string' ? proj : proj?.id ?? proj?.projectId) ?? null;
        const plan = codeAssist?.paidTier?.name ?? codeAssist?.currentTier?.name ?? codeAssist?.planInfo?.planType ?? null;
        const raw = await this.request('https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
            headers, cancellable, {
                method: 'POST',
                body: projectId ? {project: projectId} : {},
            });
        return normalizeAntigravity(raw, plan);
    }
}
