const axios = require('axios');
const { keyPool, withKeyRotation } = require('./sparkFailover');

// Key pools — supports GEMINI_API_KEYS="k1,k2" or single GEMINI_API_KEY (same for GROQ/OPENAI).
const geminiKeys = () => keyPool('GEMINI_API_KEYS', 'GEMINI_API_KEY');
const groqKeys = () => keyPool('GROQ_API_KEYS', 'GROQ_API_KEY');
const openaiKeys = () => keyPool('OPENAI_API_KEYS', 'OPENAI_API_KEY');

// ==========================================
// ✨ SNEVIO SPARK — Pluggable AI Provider Registry
// Eco tier:  Gemini Flash (auto-resolved) + Groq chat model (auto-resolved)
// Pro tier:  OpenAI (optional — falls back to Eco gracefully)
// Add new providers here ONLY — routes/AI logic never change.
// ==========================================

const PROVIDERS = {
    gemini: {
        name: 'Google Gemini Flash',
        envKey: 'GEMINI_API_KEY(S)',
        tier: 'ECO_FREE',
        isConfigured: () => geminiKeys().length > 0
    },
    groq: {
        name: 'Groq Chat Model',
        envKey: 'GROQ_API_KEY(S)',
        tier: 'ECO_FREE',
        isConfigured: () => groqKeys().length > 0
    },
    openai: {
        name: 'OpenAI GPT-4o-mini',
        envKey: 'OPENAI_API_KEY(S)',
        tier: 'PRO_PAID',
        isConfigured: () => openaiKeys().length > 0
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
    status.ecoReady = geminiKeys().length > 0 || groqKeys().length > 0;
    status.proReady = openaiKeys().length > 0 || geminiKeys().length > 0 || groqKeys().length > 0;
    return status;
};

const pickProvider = (tier) => {
    const order = TIER_ORDER[tier] || TIER_ORDER.ECO_FREE;
    for (const key of order) {
        if (PROVIDERS[key].isConfigured()) return key;
    }
    return null;
};

// ---------- Error helpers ----------

const isModelUnavailableError = (err) => {
    const status = err?.response?.status || err?.status;
    const data = err?.response?.data || err?.cause?.response?.data;
    const raw = JSON.stringify(data || {}).toLowerCase();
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

// ---------- Dynamic model resolvers (in-memory cached) ----------

const MODEL_CACHE = { gemini: null, groq: null }; // null = not fetched yet, [] = fetched but none usable

const GEMINI_EXCLUDED = /embedding|aqa|image|tts|native-audio|live|robotics|computer-use|imagen/i;
const geminiVersionScore = (name) => {
    const m = name.match(/gemini-(\d+)\.(\d+)/);
    return m ? (Number(m[1]) * 100) + Number(m[2]) : 0;
};

const resolveGeminiModels = async (apiKey) => {
    if (MODEL_CACHE.gemini) return MODEL_CACHE.gemini;
    const res = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, { timeout: 30000 });
    const models = Array.isArray(res.data?.models) ? res.data.models : [];
    const usable = models.filter(m => {
        const name = String(m?.name || '').replace(/^models\//, '');
        if (!name.startsWith('gemini') || GEMINI_EXCLUDED.test(name)) return false;
        const methods = m?.supportedGenerationMethods;
        return Array.isArray(methods) ? methods.includes('generateContent') : true;
    }).map(m => String(m.name).replace(/^models\//, ''));

    usable.sort((a, b) => {
        const av = geminiVersionScore(a);
        const bv = geminiVersionScore(b);
        if (av !== bv) return bv - av;
        const aFlash = a.includes('flash') ? 1 : 0;
        const bFlash = b.includes('flash') ? 1 : 0;
        if (aFlash !== bFlash) return bFlash - aFlash;
        return a.localeCompare(b);
    });

    MODEL_CACHE.gemini = usable.slice(0, 8);
    return MODEL_CACHE.gemini;
};

const GROQ_EXCLUDED = /whisper|guard|safeguard|prompt-guard|tts|orpheus|playai|embed/i;
const groqModelId = (m) => (typeof m === 'string' ? m : m?.id);
const groqModelScore = (id) => {
    let score = 0;
    if (id === 'llama-3.3-70b-versatile') score += 1000;
    if (id.includes('llama-4')) score += 900;
    if (id.includes('llama-3.3')) score += 800;
    if (id.includes('qwen')) score += 700;
    if (id.includes('llama')) score += 600;
    if (id.includes('mixtral') || id.includes('gemma')) score += 500;
    if (id.includes('70b')) score += 60;
    else if (id.includes('32b') || id.includes('30b')) score += 40;
    else if (id.includes('8b') || id.includes('mini')) score += 10;
    return score;
};

const resolveGroqModels = async (apiKey) => {
    if (MODEL_CACHE.groq) return MODEL_CACHE.groq;
    const res = await axios.get('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: 30000
    });
    const raw = Array.isArray(res.data?.data) ? res.data.data : (Array.isArray(res.data) ? res.data : []);
    const usable = raw
        .filter(m => {
            const id = groqModelId(m);
            const active = typeof m === 'object' ? m.active !== false : true;
            return id && active && !GROQ_EXCLUDED.test(id);
        })
        .map(groqModelId);

    usable.sort((a, b) => groqModelScore(b) - groqModelScore(a) || a.localeCompare(b));
    MODEL_CACHE.groq = usable.slice(0, 8);
    return MODEL_CACHE.groq;
};

// ---------- Generic model-fallback caller ----------

const callWithModelFallback = async ({ providerKey, preferredModels, lastResortModels, resolveModels, request }) => {
    const queue = [...preferredModels];
    const tried = new Set();
    let lastErr = null;
    let didResolve = false;

    while (queue.length) {
        const model = queue.shift();
        if (tried.has(model)) continue;
        tried.add(model);
        try {
            return await request(model);
        } catch (e) {
            lastErr = e;
            if (!isModelUnavailableError(e)) throw enrichProviderError(providerKey, e);

            if (!didResolve) {
                didResolve = true;
                try {
                    const dynamicModels = await resolveModels();
                    for (const m of dynamicModels) {
                        if (m && !tried.has(m) && !queue.includes(m)) queue.push(m);
                    }
                } catch (resolveErr) {
                    lastErr = resolveErr;
                    console.warn(`⚠️ Spark ${providerKey} model discovery failed:`, enrichProviderError(providerKey, resolveErr).message);
                }
            }
            for (const m of lastResortModels) {
                if (m && !tried.has(m) && !queue.includes(m)) queue.push(m);
            }
        }
    }
    throw enrichProviderError(providerKey, lastErr);
};

// ---------- Provider request helpers ----------

const requestGemini = async (model, systemPrompt, userPrompt, apiKey) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const res = await axios.post(url, {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.8 }
    }, { timeout: 60000 });
    const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return JSON.parse(text);
};

const requestGroq = async (model, systemPrompt, userPrompt, apiKey) => {
    const res = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
        model,
        response_format: { type: 'json_object' },
        temperature: 0.8,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
        ]
    }, {
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        timeout: 60000
    });
    return JSON.parse(res.data?.choices?.[0]?.message?.content || '{}');
};

// Each provider rotates through its key pool (15-min cooldown on 402/429/403/quota).
const callGemini = (systemPrompt, userPrompt) => withKeyRotation('gemini', geminiKeys, (apiKey) => callWithModelFallback({
    providerKey: 'gemini',
    preferredModels: ['gemini-2.5-flash'],
    lastResortModels: ['gemini-2.0-flash'],
    resolveModels: () => resolveGeminiModels(apiKey),
    request: (model) => requestGemini(model, systemPrompt, userPrompt, apiKey)
}));

const callGroq = (systemPrompt, userPrompt) => withKeyRotation('groq', groqKeys, (apiKey) => callWithModelFallback({
    providerKey: 'groq',
    preferredModels: ['llama-3.3-70b-versatile'],
    lastResortModels: ['llama-3.1-8b-instant'],
    resolveModels: () => resolveGroqModels(apiKey),
    request: (model) => requestGroq(model, systemPrompt, userPrompt, apiKey)
}));

const callOpenAI = async (systemPrompt, userPrompt) => withKeyRotation('openai', openaiKeys, async (apiKey) => {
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
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            timeout: 60000
        });
        return JSON.parse(res.data?.choices?.[0]?.message?.content || '{}');
    } catch (e) {
        throw enrichProviderError('openai', e);
    }
});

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

    const providerErrors = [];
    for (const key of usable) {
        try {
            const data = await CALLERS[key](systemPrompt, userPrompt);
            return { data, provider: key };
        } catch (e) {
            const enriched = enrichProviderError(key, e);
            providerErrors.push(enriched.message);
            console.warn(`⚠️ Spark provider ${enriched.provider || key} failed:`, enriched.message);
        }
    }

    const err = new Error(`All AI providers failed: ${providerErrors.join(' | ') || 'unknown'}`);
    err.friendly = true;
    err.providerErrors = providerErrors;
    throw err;
};

module.exports = { PROVIDERS, TIER_ORDER, getProviderStatus, pickProvider, chatJSON };
