import {UsageProvider} from './base.js';
import {antigravityCredentials} from '../services/credentials.js';
import {normalizeAntigravity} from './normalize.js';

const ANTIGRAVITY_UA = 'antigravity/hub/2.9.1 linux/amd64';

export default class AntigravityProvider extends UsageProvider {
    constructor(credentials = antigravityCredentials) {
        super();
        this.credentials = credentials;
    }
    async getUsage(account, cancellable) {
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
