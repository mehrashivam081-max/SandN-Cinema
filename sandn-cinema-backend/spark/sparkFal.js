const axios = require('axios');
const { keyPool, withKeyRotation, isCooling, markCooldown, clearCooldown, isCooldownWorthy, httpStatus, errorDetail } = require('./sparkFailover');

// ==========================================
// ✨ SNEVIO SPARK — Phase 4 Fal.ai Queue Client
// Shared by sparkMedia (Kontext character-consistent images) and
// sparkVideoAI (image-to-video clips). PRO tier only — callers must
// enforce tier === 'PRO_PAID' before reaching this module.
// ==========================================

const falKeys = () => keyPool('FAL_KEYS', 'FAL_KEY');
const FAL_QUEUE = 'https://queue.fal.run';

/**
 * Submit a Fal queue request and poll until COMPLETED (or timeout).
 * Returns the parsed response JSON. Throws enriched errors; rotates FAL_KEYS
 * pool and honors the shared 15-min cooldown cache.
 */
const falQueueRun = async (modelId, body = {}, { timeoutMs = 180000, pollMs = 3000 } = {}) => {
    return withKeyRotation('fal', falKeys, async (apiKey) => {
        const headers = { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' };
        // Phase 6A — 401/403 = dead key or empty credits/billing: fail fast, never retry.
        const fatalIfAuth = (e) => {
            const st = e?.response?.status || e?.status || 0;
            if (st === 401 || st === 403) {
                const err = new Error(`Fal.ai credits/access unavailable (HTTP ${st})`);
                err.fatal = true;
                err.status = st;
                throw err;
            }
            throw e;
        };
        let submit;
        try {
            submit = await axios.post(`${FAL_QUEUE}/${modelId}`, body, { headers, timeout: 60000 });
        } catch (e) { fatalIfAuth(e); }
        const statusUrl = submit.data?.status_url;
        const responseUrl = submit.data?.response_url;
        if (!statusUrl || !responseUrl) {
            // Some Fal endpoints respond synchronously — treat body as result.
            if (submit.data && (submit.data.video || submit.data.image || submit.data.images)) return submit.data;
            throw new Error(`Fal ${modelId}: unexpected submit response`);
        }

        const deadline = Date.now() + timeoutMs;
        for (;;) {
            if (Date.now() > deadline) throw new Error(`Fal ${modelId}: timed out after ${Math.round(timeoutMs / 1000)}s`);
            await new Promise(r => setTimeout(r, pollMs));
            let st;
            try {
                st = await axios.get(statusUrl, { headers, timeout: 30000 });
            } catch (e) { fatalIfAuth(e); }
            const status = String(st.data?.status || '').toUpperCase();
            if (status === 'COMPLETED') break;
            if (['FAILED', 'CANCELLED', 'ERROR'].includes(status)) {
                const err = new Error(`Fal ${modelId}: job ${status.toLowerCase()} — ${st.data?.error || st.data?.message || 'unknown'}`);
                err.status = 500;
                throw err;
            }
        }
        let res;
        try {
            res = await axios.get(responseUrl, { headers, timeout: 60000 });
        } catch (e) { fatalIfAuth(e); }
        return res.data;
    });
};

/** Extract a media URL from a Fal result payload (video/image variants). */
const extractMediaUrl = (data) => {
    if (!data) return '';
    return data?.video?.url
        || data?.videos?.[0]?.url
        || data?.image?.url
        || data?.images?.[0]?.url
        || (typeof data?.video === 'string' ? data.video : '')
        || (typeof data?.image === 'string' ? data.image : '')
        || '';
};

module.exports = { falKeys, falQueueRun, extractMediaUrl };
