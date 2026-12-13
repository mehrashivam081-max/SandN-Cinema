const axios = require('axios');

// ==========================================
// ✨ SNEVIO SPARK — Pluggable AI Provider Registry
// Eco tier:  Gemini 2.5 Flash (→2.0 fallback) + Groq Llama 3.3 70B (→3.1 8B fallback)
// Pro tier:  OpenAI (optional — falls back to Eco gracefully)
// Add new providers here ONLY — routes/AI logic never change.
// ==========================================

const PROVIDERS = {
    gemini: {
        name: 'Google Gemini 2.5 Flash',
        envKey: 'GEMINI_API_KEY',
        tier: 'ECO_FREE',
        isConfigured: () => !!process.env.GEMINI_API_KEY
    },
    groq: {
        name: 'Groq Llama 3.3 70B',
        envKey: 'GROQ_API_KEY',
        tier: 'ECO_FREE',
        isConfigured: () => !!process.env.GROQ_API_KEY
    },
    openai: {
        name: 'OpenAI GPT-4o-mini',
        envKey: 'OPENAI_API_KEY',
        tier: 'PRO_PAID',
        isConfigured: () => !!process.env.OPENAI_API_KEY
    }
};

// Ordered preference per tier — first configured provider wins
const TIER_ORDER = {
    ECO_FREE: ['gemini', 'groq'],
    PRO_PAID: ['openai', 'gemini', 'groq']
};

const getProviderStatus = () => {
    const status = {};
    for (const [key, p] of Object.entries(PROVIDERS)) {
        status[key] = { name: p.name, tier: p.tier, configured: p.isConfigured() };
    }
    status.ecoReady = !!(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);
    status.proReady = !!(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);
    return status;
};

const pickProvider = (tier) => {
    const order = TIER_ORDER[tier] || TIER_ORDER.ECO_FREE;
    for (const key of order) {
        if (PROVIDERS[key].isConfigured()) return key;
    }
    return null;
};

// ---------- Low-level callers (all return parsed JSON object) ----------

const isModelUnavailableError = (err) => {
    const status = err?.response?.status;
    const raw = JSON.stringify(err?.response?.data || {}).toLowerCase();
    return status === 404 || raw.includes('model_not_found') || raw.includes('not found') || raw.includes('no such model') || raw.includes('does not exist');
};

const enrichProviderError = (providerKey, err) => {
    if (err?.sparkEnriched) return err;
    const provider = PROVIDERS[providerKey] || { name: providerKey };
    const status = err?.response?.status;
    const data = err?.response?.data;
    const detail = data?.error?.message || data?.error?.status || data?.error?.code || data?.message || (typeof data === 'string' ? data : '');
    const detailText = detail || (data ? JSON.stringify(data).slice(0, 300) : '') || err?.message || 'unknown error';
    const enriched = new Error(`${provider.name} failed${status ? ` (HTTP ${status})` : ''}: ${detailText}`);
    enriched.sparkEnriched = true;
    enriched.provider = providerKey;
    enriched.status = status;
    enriched.originalError = err;
    return enriched;
};

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

const callGemini = async (systemPrompt, userPrompt) => {
    let lastErr = null;
    for (const model of GEMINI_MODELS) {
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
            const res = await axios.post(url, {
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ parts: [{ text: userPrompt }] }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.8 }
            }, { timeout: 60000 });
            const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
            return JSON.parse(text);
        } catch (e) {
            lastErr = e;
            if (!isModelUnavailableError(e)) throw enrichProviderError('gemini', e);
        }
    }
    throw enrichProviderError('gemini', lastErr);
};

const callGroq = async (systemPrompt, userPrompt) => {
    let lastErr = null;
    for (const model of GROQ_MODELS) {
        try {
            const res = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
                model,
                response_format: { type: 'json_object' },
                temperature: 0.8,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ]
            }, {
                headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
                timeout: 60000
            });
            return JSON.parse(res.data?.choices?.[0]?.message?.content || '{}');
        } catch (e) {
            lastErr = e;
            if (!isModelUnavailableError(e)) throw enrichProviderError('groq', e);
        }
    }
    throw enrichProviderError('groq', lastErr);
};

const callOpenAI = async (systemPrompt, userPrompt) => {
    try {
        const res = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            response_format: { type: 'json_object' },
            temperature: 0.8,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt }
            ]
        }, {
            headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
            timeout: 60000
        });
        return JSON.parse(res.data?.choices?.[0]?.message?.content || '{}');
    } catch (e) {
        throw enrichProviderError('openai', e);
    }
};

const CALLERS = { gemini: callGemini, groq: callGroq, openai: callOpenAI };

/**
 * Run a JSON-mode chat completion on the best configured provider for a tier.
 * Falls back across providers automatically if one errors.
 * Returns { data, provider } or throws a user-friendly Error.
 */
const chatJSON = async (tier, systemPrompt, userPrompt) => {
    const order = TIER_ORDER[tier] || TIER_ORDER.ECO_FREE;
    const usable = order.filter(k => PROVIDERS[k].isConfigured());
    if (usable.length === 0) {
        const err = new Error('No AI provider is configured yet. Ask the admin to add GEMINI_API_KEY or GROQ_API_KEY to the server environment.');
        err.friendly = true;
        throw err;
    }
    let lastErr = null;
    for (const key of usable) {
        try {
            const data = await CALLERS[key](systemPrompt, userPrompt);
            return { data, provider: key };
        } catch (e) {
            lastErr = enrichProviderError(key, e);
            console.warn(`⚠️ Spark provider ${lastErr.provider || key} failed:`, lastErr.message);
        }
    }
    const err = new Error(`All AI providers failed. Last error: ${lastErr?.message || 'unknown'}`);
    err.friendly = true;
    throw err;
};

module.exports = { PROVIDERS, TIER_ORDER, getProviderStatus, pickProvider, chatJSON };
