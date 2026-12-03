import {UsageProvider} from './base.js';
import {codexCredentials} from '../services/credentials.js';
import {normalizeOpenAI} from './normalize.js';
export default class OpenAIProvider extends UsageProvider {
    async getUsage(account, cancellable) {
        const {token, accountId} = await codexCredentials(account, cancellable);
        const headers = {Authorization: `Bearer ${token}`, 'ChatGPT-Account-Id': accountId};
        const raw = await this.request('https://chatgpt.com/backend-api/wham/usage', headers, cancellable);
        let creditsRaw = null;
        if ((raw.rate_limit_reset_credits?.available_count ?? 0) > 0) {
            try { creditsRaw = await this.request('https://chatgpt.com/backend-api/wham/rate-limit-reset-credits', headers, cancellable); }
            catch { creditsRaw = null; }
        }
        return normalizeOpenAI(raw, creditsRaw);
    }
}
