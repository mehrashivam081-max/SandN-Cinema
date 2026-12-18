// ==========================================
// ✨ SNEVIO SPARK — Phase 2.8 Provider Failover & Key Pools
// Comma-separated multi-key env pools + 15-minute in-memory cooldown cache.
// Strictly isolated — no secrets are logged or exposed.
// ==========================================

const COOLDOWN_MS = 15 * 60 * 1000;
const cooldowns = new Map(); // "provider:keyId" -> expiry timestamp

const uniq = (arr) => [...new Set(arr.filter(Boolean))];

/**
 * Parse one or more env vars as comma-separated key pools.
 * e.g. keyPool('HF_TOKENS', 'HF_TOKEN') supports both.
 */
const keyPool = (...envNames) => {
    const out = [];
    for (const name of envNames) {
        const raw = process.env[name];
        if (!raw) continue;
        for (const part of String(raw).split(',')) {
            const k = String(part).trim();
            if (k) out.push(k);
        }
    }
    return uniq(out);
};

/**
 * Cloudflare Workers AI account pairs.
 * CF_ACCOUNTS="acctId:token,acctId2:token2"  OR  CF_ACCOUNT_ID + CF_API_TOKEN
 * Returns [{ accountId, apiToken }].
 */
const cfAccounts = () => {
    const out = [];
    const raw = process.env.CF_ACCOUNTS;
    if (raw) {
        for (const pair of String(raw).split(',')) {
            const idx = pair.indexOf(':');
            if (idx > 0) {
                const accountId = pair.slice(0, idx).trim();
                const apiToken = pair.slice(idx + 1).trim();
                if (accountId && apiToken) out.push({ accountId, apiToken });
            }
        }
    }
    if (!out.length && process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN) {
        out.push({ accountId: String(process.env.CF_ACCOUNT_ID).trim(), apiToken: String(process.env.CF_API_TOKEN).trim() });
    }
    return out;
};

const cooldownKey = (provider, keyId) => `${provider}:${keyId}`;

const isCooling = (provider, keyId) => {
    const exp = cooldowns.get(cooldownKey(provider, keyId));
    if (!exp) return false;
    if (exp <= Date.now()) { cooldowns.delete(cooldownKey(provider, keyId)); return false; }
    return true;
};

const markCooldown = (provider, keyId, reason = '') => {
    cooldowns.set(cooldownKey(provider, keyId), Date.now() + COOLDOWN_MS);
    console.warn(`⏸️ Spark ${provider} key cooled down for 15m — ${String(reason).slice(0, 140)}`);
};

const clearCooldown = (provider, keyId) => cooldowns.delete(cooldownKey(provider, keyId));

const httpStatus = (e) => e?.response?.status || e?.status || 0;
const errorDetail = (e) => {
    const d = e?.response?.data;
    if (typeof d === 'string') return d.slice(0, 200);
    return d?.error?.message || d?.error?.status || d?.error || d?.message || e?.message || 'unknown error';
};

// 402 payment / 429 rate / 403 quota / explicit "limit: 0" style quota errors.
const isCooldownWorthy = (status, detail = '') =>
    status === 402 || status === 429 || status === 403 ||
    /quota|rate.?limit|limit.{0,4}0|exceeded|insufficient|billing|payment/i.test(String(detail));

/**
 * Rotate through a provider's key pool, skipping cooled-down keys.
 * fn(key) -> result. Marks a key on cooldown-worthy failures and tries the next.
 * If EVERY key is cooling, allows one fresh probe on the first key.
 * Throws an enriched Error if all keys fail.
 */
const withKeyRotation = async (provider, poolOrFn, fn) => {
    const keys = typeof poolOrFn === 'function' ? poolOrFn() : poolOrFn;
    if (!keys || !keys.length) {
        const err = new Error(`${provider}: no API key configured`);
        err.code = 'NO_KEY';
        throw err;
    }
    let lastErr = null;
    let tried = 0;
    for (const key of keys) {
        if (isCooling(provider, key)) continue;
        tried++;
        try {
            const result = await fn(key);
            clearCooldown(provider, key);
            return result;
        } catch (e) {
            // Phase 6A — fatal errors (e.g. Fal 401/403 auth/billing) bypass key
            // rotation entirely: no point burning the pool on a dead credential.
            if (e && e.fatal) throw e;
            lastErr = e;
            if (isCooldownWorthy(httpStatus(e), errorDetail(e))) {
                markCooldown(provider, key, `${httpStatus(e)} ${errorDetail(e)}`);
            }
        }
    }
    if (!tried) {
        // All keys cooling — one fresh probe so a recovered quota isn't blocked for 15m.
        try { return await fn(keys[0]); }
        catch (e) { lastErr = e; }
    }
    const err = new Error(`${provider} failed: ${errorDetail(lastErr)}`);
    err.status = httpStatus(lastErr);
    err.cause = lastErr;
    throw err;
};

module.exports = {
    keyPool,
    cfAccounts,
    isCooling,
    markCooldown,
    clearCooldown,
    withKeyRotation,
    isCooldownWorthy,
    httpStatus,
    errorDetail,
    COOLDOWN_MS
};
