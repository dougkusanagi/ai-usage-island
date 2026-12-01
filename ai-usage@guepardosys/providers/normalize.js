export function resetSeconds(value) {
    if (typeof value === 'number') return value > 1e12 ? value / 1000 : value;
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed / 1000 : null;
    }
    return null;
}
function window(id, label, raw, minutes, kind) {
    if (!raw) return null;
    const used = raw.used_percent ?? raw.usedPercent ?? raw.utilization ?? raw.percent;
    const remaining = raw.percent_left ?? (typeof used === 'number' ? 100 - used : null);
    if (!Number.isFinite(remaining)) return null;
    const duration = raw.limit_window_seconds ? raw.limit_window_seconds / 60 :
        raw.window_minutes ?? raw.windowDurationMins ?? minutes;
    return {id, label, remaining: Math.max(0, Math.min(100, remaining)),
        reset: resetSeconds(raw.reset_at ?? raw.resets_at ?? raw.resetsAt), minutes: duration, kind};
}
export function primaryWindow(windows) {
    return windows.find(w => w.kind !== 'scoped' && w.minutes >= 240 && w.minutes <= 360) ??
        windows.find(w => w.kind !== 'scoped' && w.minutes === 10080) ??
        windows.find(w => w.kind !== 'scoped') ?? windows[0] ?? null;
}
export const RESET_CREDIT_SOON_SECONDS = 3 * 24 * 60 * 60;

export function normalizeResetCredits(raw, nowSeconds = Date.now() / 1000) {
    const list = Array.isArray(raw?.credits) ? raw.credits : [];
    return list
        .filter(c => c && c.status === 'available' && c.is_supported_by_plan !== false)
        .map(c => ({id: c.id ?? null, title: c.title ?? 'Redefinição de limite', expiresAt: resetSeconds(c.expires_at ?? c.expiresAt)}))
        .filter(c => Number.isFinite(c.expiresAt) && c.expiresAt > nowSeconds)
        .sort((a, b) => a.expiresAt - b.expiresAt);
}

export function expiringResetCredits(usage, nowSeconds = Date.now() / 1000, thresholdSeconds = RESET_CREDIT_SOON_SECONDS) {
    if (!Array.isArray(usage?.resetCredits)) return [];
    return usage.resetCredits.filter(c => Number.isFinite(c?.expiresAt) && c.expiresAt > nowSeconds && c.expiresAt - nowSeconds <= thresholdSeconds);
}

export function normalizeOpenAI(raw, creditsRaw = null, nowSeconds = Date.now() / 1000) {
    const windows = [];
    const add = (rate, prefix = '', scoped = false) => {
        if (!rate) return;
        for (const [key, fallback] of [['primary_window', 300], ['secondary_window', 10080]]) {
            const item = rate[key] ?? rate[key === 'primary_window' ? 'primary' : 'secondary'];
            const w = window(`${prefix}${key}`, '', item, fallback, scoped ? 'scoped' : 'main');
            if (w) {
                w.label = `${prefix}${w.minutes === 300 ? '5 horas' : w.minutes === 10080 ? 'Semanal' : `${w.minutes / 60} horas`}`;
                windows.push(w);
            }
        }
    };
    add(raw.rate_limit ?? raw.rate_limits);
    for (const rate of raw.additional_rate_limits ?? []) add(rate.rate_limit, `${rate.limit_name ?? rate.limit_id ?? 'Adicional'} · `, true);
    if (!windows.length) throw new Error('O provider não retornou limites de assinatura compatíveis.');
    const resetCredits = creditsRaw ? normalizeResetCredits(creditsRaw, nowSeconds) : [];
    return {windows, primary: primaryWindow(windows), plan: raw.plan_type ?? null, resetCredits};
}
export function normalizeClaude(raw) {
    // Only the session (5h) and weekly windows are real limits. Other top-level
    // keys (per-model or codenamed buckets) are internal and are not shown.
    const windows = [];
    for (const [key, label, minutes] of [['five_hour', '5 horas', 300], ['seven_day', 'Semanal', 10080]]) {
        const w = window(key, label, raw[key], minutes, 'main');
        if (w) windows.push(w);
    }
    for (const [index, item] of (raw.limits ?? []).entries()) {
        if (item.is_active === false || item.scope?.model) continue;
        const isWeekly = item.group === 'weekly' || item.kind?.startsWith('weekly');
        const isSession = item.kind === 'five_hour';
        if (!isWeekly && !isSession) continue;
        const minutes = isWeekly ? 10080 : 300;
        const w = window(`limit-${index}`, isWeekly ? 'Semanal' : '5 horas', item, minutes, 'main');
        if (w && !windows.some(old => old.minutes === w.minutes)) windows.push(w);
    }
    windows.sort((a, b) => a.minutes - b.minutes);
    if (!windows.length) throw new Error('O Claude não retornou janelas de uso compatíveis.');
    const extra = raw.extra_usage;
    return {windows, primary: primaryWindow(windows), extra: extra?.is_enabled ? {
        used: extra.used_credits, limit: extra.monthly_limit, utilization: extra.utilization,
    } : null};
}
function antigravityCadence(bucket) {
    const rawValues = bucket.window ? [bucket.window] : [bucket.bucketId ?? bucket.id, bucket.displayName ?? bucket.name];
    for (const raw of rawValues) {
        const s = String(raw ?? '').trim().toLowerCase().replaceAll('_', '-').replace(/\s+limit$/, '');
        if (!s) continue;
        if (/(?:^|[-/\s])(5\s*h(?:our|r)?s?|five[-/\s]?hour|session)(?:$|[-/\s])/.test(s)) return 300;
        if (/(?:^|[-/\s])(weekly|week|7\s*d(?:ay)?s?|seven[-/\s]?day)(?:$|[-/\s])/.test(s)) return 10080;
    }
    return null;
}
function antigravityRemaining(bucket) {
    const direct = bucket.remainingFraction ?? bucket.remaining_fraction ?? bucket.remaining?.remainingFraction ?? bucket.remaining?.remaining_fraction;
    if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
    if (bucket.remaining?.case === 'remainingFraction' && typeof bucket.remaining.value === 'number' && Number.isFinite(bucket.remaining.value)) {
        return bucket.remaining.value;
    }
    return null;
}
export function normalizeAntigravity(raw, plan = null) {
    // Only the Gemini 5h and weekly windows are tracked; Claude/GPT/3P limits are ignored.
    const payload = raw?.command?.data ?? raw?.response ?? raw?.summary ?? raw;
    const groups = Array.isArray(payload?.groups) ? payload.groups : [];
    const picked = new Map();
    const isThirdParty = s => /\b(3p|third[-_\s]?party|claude|gpt)\b/i.test(s) || /(?:^|[-_])3p(?:$|[-_])/i.test(s);
    for (const group of groups) {
        const gName = String(group?.displayName ?? group?.display_name ?? group?.name ?? '').trim();
        if (isThirdParty(gName)) continue;
        const gIsGemini = /gemini/i.test(gName);
        const gVersioned = gIsGemini && /\d/.test(gName);
        for (const bucket of group?.buckets ?? []) {
            if (!bucket || bucket.disabled) continue;
            const bId = String(bucket.bucketId ?? bucket.bucket_id ?? bucket.id ?? '').trim();
            const bName = String(bucket.displayName ?? bucket.display_name ?? bucket.name ?? '').trim();
            if (isThirdParty(bId) || isThirdParty(bName)) continue;
            const bIsGemini = /gemini/i.test(bId) || /gemini/i.test(bName);
            if (!gIsGemini && !bIsGemini) continue;
            const minutes = antigravityCadence(bucket);
            if (minutes !== 300 && minutes !== 10080) continue;
            const frac = antigravityRemaining(bucket);
            if (frac === null) continue;
            const rank = gVersioned ? 1 : 0;
            const prev = picked.get(minutes);
            if (prev && prev.rank <= rank) continue;
            picked.set(minutes, {
                rank,
                window: {
                    id: minutes === 300 ? 'gemini_five_hour' : 'gemini_weekly',
                    label: minutes === 300 ? '5 horas' : 'Semanal',
                    remaining: Math.max(0, Math.min(100, frac * 100)),
                    reset: resetSeconds(bucket.resetTime ?? bucket.reset_time),
                    minutes,
                    kind: 'main',
                },
            });
        }
    }
    const windows = [picked.get(300)?.window, picked.get(10080)?.window].filter(Boolean);
    if (!windows.length) throw new Error('O Antigravity não informou limites de uso do Gemini.');
    return {windows, primary: primaryWindow(windows), plan: plan ?? null};
}
