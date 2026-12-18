const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const axios = require('axios');
const AWS = require('aws-sdk');
const ffmpeg = require('fluent-ffmpeg');

try {
    ffmpeg.setFfmpegPath(require('@ffmpeg-installer/ffmpeg').path);
} catch (e) { /* ffmpeg path optional */ }

const { keyPool, cfAccounts, isCooling, markCooldown, withKeyRotation, isCooldownWorthy, httpStatus, errorDetail } = require('./sparkFailover');
const { falKeys, falQueueRun, extractMediaUrl } = require('./sparkFal');
// ==========================================
// ✨ SNEVIO SPARK — Phase 2 Media Engine
// Isolated storage / transcription / TTS / image helpers.
// S3 first (AWS_S3_BUCKET env), local /uploads/spark fallback.
// ==========================================

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'spark');
const ensureDir = (dir) => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
};

const hasS3 = () => !!(process.env.AWS_S3_BUCKET && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
let s3Client = null;
const getS3 = () => {
    if (!s3Client) {
        AWS.config.update({
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            region: process.env.AWS_REGION || 'us-east-1'
        });
        s3Client = new AWS.S3({ signatureVersion: 'v4' });
    }
    return s3Client;
};

const publicBaseUrl = (req) =>
    process.env.PUBLIC_API_URL || process.env.SERVER_URL || process.env.RENDER_EXTERNAL_URL ||
    (req ? `${req.protocol}://${req.get('host')}` : '');

const sanitize = (v, max = 80) => String(v || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, max);
const extFromMime = (mime = '', filename = '') => {
    const m = String(mime).toLowerCase();
    if (m.includes('png')) return 'png';
    if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
    if (m.includes('webp')) return 'webp';
    if (m.includes('gif')) return 'gif';
    if (m.includes('mp4')) return 'mp4';
    if (m.includes('webm')) return 'webm';
    if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
    if (m.includes('wav')) return 'wav';
    if (m.includes('m4a') || m.includes('mp4a') || m.includes('aac')) return 'm4a';
    if (m.includes('quicktime') || m.includes('mov')) return 'mov';
    const ext = path.extname(filename || '').replace('.', '').toLowerCase();
    return /^[a-z0-9]{2,5}$/.test(ext) ? ext : 'bin';
};

const uploadToS3 = async (buffer, key, contentType) => {
    const s3 = getS3();
    const base = { Bucket: process.env.AWS_S3_BUCKET, Key: key, Body: buffer, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' };
    try {
        await s3.upload({ ...base, ACL: 'public-read' }).promise();
    } catch (e) {
        if (!/AccessControlListNotSupported|ACL| acl /i.test(`${e.code || ''} ${e.message || ''}`)) throw e;
        await s3.upload(base).promise();
    }
    const region = process.env.AWS_REGION || 'us-east-1';
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    return `https://${process.env.AWS_S3_BUCKET}.s3.${region}.amazonaws.com/${encodedKey}`;
};

/**
 * Save a Buffer to S3 (spark/<folder>/...) or local uploads/spark fallback.
 * Returns { url, provider, key }.
 */
const saveBuffer = async (buffer, { folder = 'media', ext = 'bin', contentType = 'application/octet-stream', req, filename = '' } = {}) => {
    const safeFolder = sanitize(folder, 60).replace(/\.\./g, '') || 'media';
    const safeExt = sanitize(ext, 8).replace(/^\./, '') || 'bin';
    const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${filename ? '-' + sanitize(path.parse(filename).name, 40) : ''}.${safeExt}`;
    const key = `spark/${safeFolder}/${name}`;

    if (hasS3()) {
        const url = await uploadToS3(buffer, key, contentType);
        return { url, provider: 'AWS_S3', key };
    }

    const dir = ensureDir(path.join(UPLOAD_DIR, safeFolder));
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, buffer);
    const base = publicBaseUrl(req);
    return { url: `${base}/uploads/spark/${safeFolder}/${name}`, provider: 'LOCAL', key: `uploads/spark/${safeFolder}/${name}` };
};

// ---------- Groq Whisper transcription ----------

const transcribeAudio = async (audioBuffer, mimeType = 'audio/webm', filename = 'audio.webm') => {
    const groqKeys = () => keyPool('GROQ_API_KEYS', 'GROQ_API_KEY');
    if (!groqKeys().length) {
        const err = new Error('Voice transcription needs GROQ_API_KEY (or GROQ_API_KEYS pool) on the server.');
        err.friendly = true;
        throw err;
    }
    const ext = extFromMime(mimeType, filename);
    const safeName = filename || `audio.${ext}`;
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: mimeType || `audio/${ext}` }), safeName);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');

    return withKeyRotation('groq-whisper', groqKeys, async (apiKey) => {
        const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(`Groq Whisper failed (HTTP ${res.status}): ${data?.error?.message || data?.message || 'unknown error'}`);
            err.status = res.status;
            err.response = { status: res.status, data };
            throw err;
        }
        const segments = (Array.isArray(data.segments) ? data.segments : [])
            .map(s => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() }))
            .filter(s => s.text);
        const transcript = String(data.text || segments.map(s => s.text).join(' ')).trim();
        return { transcript, segments };
    });
};

const extractAudioFromVideo = (videoBuffer, mimeType = '', filename = 'video.mp4') => new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spark-vid-'));
    const inExt = extFromMime(mimeType, filename);
    const inPath = path.join(tmp, `input.${inExt}`);
    const outPath = path.join(tmp, 'audio.mp3');
    try {
        fs.writeFileSync(inPath, videoBuffer);
        ffmpeg(inPath)
            .noVideo()
            .audioCodec('libmp3lame')
            .audioBitrate('128k')
            .format('mp3')
            .on('end', () => {
                try { resolve(fs.readFileSync(outPath)); }
                catch (e) { reject(e); }
                finally { fs.rmSync(tmp, { recursive: true, force: true }); }
            })
            .on('error', (e) => {
                fs.rmSync(tmp, { recursive: true, force: true });
                reject(e);
            })
            .save(outPath);
    } catch (e) {
        fs.rmSync(tmp, { recursive: true, force: true });
        reject(e);
    }
});

// ---------- Neural Text-to-Speech ----------
// Eco: Microsoft Edge Neural TTS (free, studio-quality Indian voices, no key).
// Pro: OpenAI TTS when OPENAI_API_KEY exists. Google TTS = absolute last resort.

const NEURAL_VOICES = [
    { voice: 'hi-IN-MadhurNeural',  label: 'Hindi/Hinglish — Male (Deep & Warm)',   language: 'hindi',    gender: 'male',   default: true },
    { voice: 'hi-IN-SwaraNeural',   label: 'Hindi/Hinglish — Female (Expressive)',  language: 'hindi',    gender: 'female' },
    { voice: 'en-IN-PrabhatNeural', label: 'Indian English — Male',                language: 'english',  gender: 'male' },
    { voice: 'en-IN-NeerjaNeural',  label: 'Indian English — Female',              language: 'english',  gender: 'female' },
    { voice: 'mr-IN-ManoharNeural', label: 'Marathi — Male',                       language: 'marathi',  gender: 'male' },
    { voice: 'mr-IN-AarohiNeural',  label: 'Marathi — Female',                     language: 'marathi',  gender: 'female' },
    { voice: 'gu-IN-NiranjanNeural',label: 'Gujarati — Male',                      language: 'gujarati', gender: 'male' },
    { voice: 'gu-IN-DhwaniNeural',  label: 'Gujarati — Female',                    language: 'gujarati', gender: 'female' },
    { voice: 'ta-IN-ValluvarNeural',label: 'Tamil — Male',                         language: 'tamil',    gender: 'male' },
    { voice: 'ta-IN-PallaviNeural', label: 'Tamil — Female',                       language: 'tamil',    gender: 'female' },
    { voice: 'te-IN-MohanNeural',   label: 'Telugu — Male',                        language: 'telugu',   gender: 'male' },
    { voice: 'te-IN-ShrutiNeural',  label: 'Telugu — Female',                      language: 'telugu',   gender: 'female' },
    { voice: 'hi-IN-MadhurNeural',  label: 'Punjabi — Male (Hindi neural voice)',  language: 'punjabi',  gender: 'male' },
    { voice: 'hi-IN-SwaraNeural',   label: 'Punjabi — Female (Hindi neural voice)',language: 'punjabi',  gender: 'female' },
    { voice: 'es-ES-AlvaroNeural',  label: 'Spanish — Male',                       language: 'spanish',  gender: 'male' },
    { voice: 'es-ES-ElviraNeural',  label: 'Spanish — Female',                     language: 'spanish',  gender: 'female' }
];
const VOICE_MAP = Object.fromEntries(NEURAL_VOICES.map(v => [v.voice, v]));
const DEFAULT_VOICE = 'hi-IN-MadhurNeural';

const normLanguage = (language = 'hinglish') => {
    const l = String(language || 'hinglish').toLowerCase();
    if (l.includes('hinglish') || l.includes('hindi') || l === 'hi') return 'hindi';
    if (l.includes('english') || l === 'en') return 'english';
    for (const k of ['marathi', 'gujarati', 'tamil', 'telugu', 'punjabi', 'spanish']) {
        if (l.includes(k)) return k;
    }
    return 'hindi';
};

const resolveVoice = (voice, language) => {
    if (voice && VOICE_MAP[voice]) return voice;
    const lang = normLanguage(language);
    const match = NEURAL_VOICES.find(v => v.language === lang && v.gender === 'male')
        || NEURAL_VOICES.find(v => v.language === lang)
        || VOICE_MAP[DEFAULT_VOICE];
    return match.voice;
};

// rate: percent integer (-50..+50), 0/empty = default. Accepts SSML strings too.
const normRate = (rate) => {
    if (rate === undefined || rate === null || rate === '' || Number(rate) === 0) return 'default';
    if (typeof rate === 'string' && /%|st|Hz/.test(rate)) return rate.slice(0, 12);
    const n = Math.max(-60, Math.min(60, Math.round(Number(rate) || 0)));
    return n === 0 ? 'default' : `${n > 0 ? '+' : ''}${n}%`;
};

// pitch: semitone integer (-6..+6), 0/empty = default. Accepts SSML strings too.
const normPitch = (pitch) => {
    if (pitch === undefined || pitch === null || pitch === '' || Number(pitch) === 0) return 'default';
    if (typeof pitch === 'string' && /%|st|Hz/.test(pitch)) return pitch.slice(0, 12);
    const n = Math.max(-8, Math.min(8, Math.round(Number(pitch) || 0)));
    return n === 0 ? 'default' : `${n > 0 ? '+' : ''}${n}st`;
};

const chunkText = (text, size = 160) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= size) return clean ? [clean] : [];
    const chunks = [];
    let rest = clean;
    while (rest.length > size) {
        let cut = rest.lastIndexOf(' ', size);
        if (cut < size * 0.5) cut = size;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
    return chunks.filter(Boolean);
};

const openAiTts = async (text, language, gender = '') => {
    // Map neural gender -> closest OpenAI voice so Pro mode still sounds right.
    const voice = gender === 'female' ? 'nova' : gender === 'male' ? 'onyx' : 'alloy';
    const openaiKeys = () => keyPool('OPENAI_API_KEYS', 'OPENAI_API_KEY');
    return withKeyRotation('openai-tts', openaiKeys, async (apiKey) => {
        const res = await axios.post('https://api.openai.com/v1/audio/speech', {
            model: 'tts-1',
            voice,
            input: String(text || '').slice(0, 4000),
            response_format: 'mp3'
        }, {
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            responseType: 'arraybuffer',
            timeout: 90000
        });
        return Buffer.from(res.data);
    });
};

const ttsLanguageCode = (language = 'hinglish') => {
    const l = String(language || 'hinglish').toLowerCase();
    if (l.includes('hinglish') || l.includes('hindi') || l === 'hi') return 'hi';
    if (l.includes('english') || l === 'en') return 'en';
    const map = { marathi: 'mr', gujarati: 'gu', tamil: 'ta', telugu: 'te', punjabi: 'pa', spanish: 'es' };
    return map[l] || 'en';
};

const googleTts = async (text, language) => {
    const tl = ttsLanguageCode(language);
    const chunks = chunkText(text, 160);
    if (!chunks.length) throw new Error('Empty text for TTS');
    const parts = [];
    for (const chunk of chunks.slice(0, 12)) {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${tl}&q=${encodeURIComponent(chunk)}`;
        const res = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 30000,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
        });
        if (res.status !== 200 || !res.data || !res.data.length) throw new Error(`Google TTS HTTP ${res.status}`);
        parts.push(Buffer.from(res.data));
    }
    return Buffer.concat(parts);
};

// Microsoft Edge Neural TTS — free studio-quality voices, no API key.
const edgeNeuralTts = async (text, voice, rate, pitch) => {
    let MsEdgeTTS, OUTPUT_FORMAT;
    try {
        ({ MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts'));
    } catch (e) {
        throw new Error('msedge-tts package is not installed on the server');
    }
    const chunks = chunkText(text, 800);
    if (!chunks.length) throw new Error('Empty text for TTS');
    const parts = [];
    for (const chunk of chunks.slice(0, 20)) {
        const tts = new MsEdgeTTS();
        try {
            await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
            const { audioStream } = tts.toStream(chunk, { rate: normRate(rate), pitch: normPitch(pitch) });
            const buf = await Promise.race([
                (async () => {
                    const collected = [];
                    for await (const c of audioStream) collected.push(Buffer.from(c));
                    return Buffer.concat(collected);
                })(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('Edge TTS timed out')), 60000))
            ]);
            if (!buf.length) throw new Error('Edge TTS returned empty audio');
            parts.push(buf);
        } finally {
            try { tts.close(); } catch (e) { /* ignore */ }
        }
    }
    return Buffer.concat(parts);
};

/**
 * Generate an MP3 voiceover buffer.
 * Pro tier prefers OpenAI TTS; all tiers use Edge Neural voices (free);
 * Google Translate TTS is the absolute last-resort fallback.
 * Returns { buffer, provider, voice }.
 */
const textToSpeech = async (text, { language = 'hinglish', tier = 'ECO_FREE', voice = '', rate = 0, pitch = 0 } = {}) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) throw new Error('Voiceover text is empty.');
    const resolvedVoice = resolveVoice(voice, language);

    if (tier === 'PRO_PAID' && keyPool('OPENAI_API_KEYS', 'OPENAI_API_KEY').length) {
        try {
            const gender = VOICE_MAP[resolvedVoice]?.gender || '';
            return { buffer: await openAiTts(clean, language, gender), provider: 'openai-tts', voice: `openai-${gender === 'female' ? 'nova' : gender === 'male' ? 'onyx' : 'alloy'}` };
        }
        catch (e) { console.warn('⚠️ Spark OpenAI TTS failed, using Edge neural voice:', e.response?.data?.error?.message || e.message); }
    }
    try { return { buffer: await edgeNeuralTts(clean, resolvedVoice, rate, pitch), provider: 'edge-neural-tts', voice: resolvedVoice }; }
    catch (e) { console.warn(`⚠️ Spark Edge TTS (${resolvedVoice}) failed, using Google TTS last resort:`, e.message); }
    try { return { buffer: await googleTts(clean, language), provider: 'google-tts-legacy', voice: resolvedVoice }; }
    catch (e) { throw new Error(`Text-to-speech failed: ${e.message}`); }
};

// ---------- Scene visual generation ----------

// Enforced on EVERY image provider so free models never drift into glamour/collage outputs.
const IMAGE_STYLE_SUFFIX = 'single full-bleed 9:16 vertical cinematic photo, authentic modern Indian studio or festive attire, bright cinematic warm lighting, natural candid expression, sharp focus, photorealistic, no collage, no split screen, no text, no watermark, no readable words, letters, logos, app screens or UI anywhere in frame';

// ---------- Phase 4.5 — cast resolution ----------
// Resolve which cast members appear in a scene. Falls back to the legacy
// single characterRefUrl as one implicit MAIN manual character.
const sceneCast = (project, scene = {}) => {
    const chars = Array.isArray(project.characters) ? project.characters : [];
    const keys = Array.isArray(scene.characterKeys) ? scene.characterKeys : [];
    const byKey = new Map(chars.map(c => [c.key, c]));
    let tagged = keys.map(k => byKey.get(k)).filter(Boolean);
    // Phase 5A — NO blind MAIN fallback: when a cast list exists, ONLY explicitly
    // tagged characters appear. Untagged scenes stay people-free instead of
    // bleeding the protagonist into every frame.
    // Legacy fallback: characterRefUrl ONLY when the project has no cast array at all.
    if (!tagged.length && !chars.length && project.characterRefUrl) {
        tagged = [{ key: 'main', name: project.characterName || 'Main Character', role: 'MAIN', appearanceDesc: '', faceMode: 'MANUAL', refImageUrl: project.characterRefUrl }];
    }
    const manualFaces = tagged.filter(c => c.faceMode === 'MANUAL' && c.refImageUrl).slice(0, 2);
    return { tagged: tagged.slice(0, 4), manualFaces };
};

// Short & sharp prompt (~50-75 words): scene visualPrompt leads, cast anchors keep
// faces/outfits coherent, style guard is concise. We do NOT dump the whole Bible.
const buildVisualPrompt = (project, scene = {}) => {
    const b = project.projectBible || {};
    const subject = String(scene.visualPrompt || scene.onScreenText || scene.voiceover || 'cinematic b-roll').replace(/\s+/g, ' ').trim();
    const style = String(b.visualStyle || 'premium editorial photography').replace(/\s+/g, ' ').trim();
    const { tagged } = sceneCast(project, scene);
    const anchors = tagged
        .map(c => `${c.name || 'character'}: ${String(c.appearanceDesc || '').replace(/\s+/g, ' ').trim()}`.trim())
        .filter(a => a.length > 3)
        .join('; ');
    const character = anchors ? `characters — ${anchors}` : (b.characterName ? `featuring ${String(b.characterName).replace(/\s+/g, ' ').trim()}` : '');
    const setting = b.familySafeRomanticMode === false ? 'Indian premium setting' : 'warm Indian family-safe setting';
    // Phase 5A — de-garble guardrail: never ask the image model for readable screens/UI.
    const safeSubject = /phone|screen|app|qr|dashboard|interface|ui\b/i.test(subject)
        ? `${subject} — shown as soft blurred background bokeh, over-the-shoulder natural reaction framing, screen contents unreadable`
        : subject;
    const core = `${safeSubject}. ${style}, ${character}, ${setting}, cinematic lighting, shallow depth of field, 9:16 vertical reel frame`.replace(/\s+/g, ' ').replace(/,\s*,/g, ',').trim();
    return `${core.slice(0, 520)}, ${IMAGE_STYLE_SUFFIX}`;
};

const openAiImage = async (prompt) => {
    const openaiKeys = () => keyPool('OPENAI_API_KEYS', 'OPENAI_API_KEY');
    return withKeyRotation('openai-image', openaiKeys, async (apiKey) => {
        const res = await axios.post('https://api.openai.com/v1/images/generations', {
            model: 'gpt-image-1',
            prompt,
            size: '1024x1536',
            quality: 'medium'
        }, {
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            timeout: 120000
        });
        const b64 = res.data?.data?.[0]?.b64_json;
        if (!b64) throw new Error('OpenAI image returned no b64_json');
        return Buffer.from(b64, 'base64');
    });
};

// Discover image-capable Gemini models once (cached) so we never hard-fail on a renamed model.
let geminiImageModelsCache = null;
const geminiKeys = () => keyPool('GEMINI_API_KEYS', 'GEMINI_API_KEY');
const geminiImageCandidates = async () => {
    if (geminiImageModelsCache) return geminiImageModelsCache;
    const fallback = ['gemini-2.5-flash-image', 'gemini-2.0-flash-image', 'gemini-2.0-flash-preview-image-generation'];
    if (!geminiKeys().length) {
        geminiImageModelsCache = [];
        return [];
    }
    try {
        const res = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKeys()[0]}&pageSize=200`, { timeout: 30000 });
        const names = (res.data?.models || [])
            .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
            .map(m => String(m.name || '').replace(/^models\//, ''))
            .filter(n => /image/i.test(n));
        names.sort((a, b) => Number(b.includes('flash')) - Number(a.includes('flash')) || a.localeCompare(b));
        geminiImageModelsCache = names.length ? names.slice(0, 6) : fallback;
        console.log(`🎨 Spark Gemini image candidates: ${geminiImageModelsCache.join(', ')}`);
    } catch (e) {
        console.warn('⚠️ Spark Gemini image model discovery failed:', e.response?.status || e.message);
        geminiImageModelsCache = fallback;
    }
    return geminiImageModelsCache;
};

// Try every Gemini key in the pool (cooldown-aware) x every image model candidate.
const geminiImage = async (prompt) => {
    const candidates = await geminiImageCandidates();
    if (!candidates.length || !geminiKeys().length) throw new Error('GEMINI_API_KEY(S) not configured');
    const keys = geminiKeys().filter(k => !isCooling('gemini', k));
    const tryKeys = keys.length ? keys : geminiKeys().slice(0, 1); // all cooling -> one fresh probe
    let lastErr = null;
    for (const apiKey of tryKeys) {
        for (const model of candidates) {
            try {
                const res = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { responseModalities: ['IMAGE'], temperature: 0.7 }
                }, { timeout: 90000 });
                const parts = res.data?.candidates?.[0]?.content?.parts || [];
                const inline = parts.find(p => p.inlineData || p.inline_data);
                const data = inline?.inlineData || inline?.inline_data;
                if (!data?.data) throw new Error('Gemini image returned no inlineData');
                return Buffer.from(data.data, 'base64');
            } catch (e) {
                lastErr = e;
                const detail = errorDetail(e);
                if (isCooldownWorthy(httpStatus(e), detail)) markCooldown('gemini', apiKey, detail);
                console.warn(`⚠️ Spark Gemini image "${model}" (key …${String(apiKey).slice(-4)}) failed:`, detail);
            }
        }
    }
    throw lastErr || new Error('Gemini image generation failed');
};

const imagenImage = async (prompt, apiKey) => {
    const res = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${apiKey}`, {
        instances: [{ prompt }],
        parameters: { sampleCount: 1, aspectRatio: '9:16', personGeneration: 'ALLOW_ADULT' }
    }, { timeout: 90000 });
    const pred = res.data?.predictions?.[0];
    const b64 = pred?.bytesBase64Encoded || pred?.image?.bytesBase64Encoded;
    if (!b64) throw new Error('Imagen returned no image');
    return Buffer.from(b64, 'base64');
};

// Hugging Face Inference — FLUX.1-schnell only (SDXL deprecated/removed).
// Rotates through HF_TOKEN(S) pool with 15-min cooldown on 402/429/403/quota.
const HF_IMAGE_MODEL = 'black-forest-labs/FLUX.1-schnell';
const hfImage = async (prompt) => {
    const hfKeys = () => keyPool('HF_TOKENS', 'HF_TOKEN');
    if (!hfKeys().length) {
        const err = new Error('HF_TOKEN(S) not set');
        err.code = 'HF_NO_TOKEN';
        throw err;
    }
    const inputs = String(prompt || '').slice(0, 1900);
    return withKeyRotation('hf', hfKeys, async (apiKey) => {
        const res = await axios.post(`https://router.huggingface.co/hf-inference/models/${HF_IMAGE_MODEL}`,
            { inputs, parameters: { width: 768, height: 1344 } },
            {
                headers: { Authorization: `Bearer ${apiKey}` },
                responseType: 'arraybuffer',
                timeout: 120000,
                validateStatus: s => s < 500
            });
        const contentType = String(res.headers['content-type'] || '');
        if (!contentType.startsWith('image/')) {
            let detail = `HTTP ${res.status}`;
            try { detail = JSON.parse(Buffer.from(res.data).toString('utf8'))?.error || detail; } catch (e) { /* non-JSON error body */ }
            const err = new Error(`HF ${HF_IMAGE_MODEL}: ${detail}`);
            err.status = res.status;
            err.response = { status: res.status, data: res.data };
            throw err;
        }
        const buf = Buffer.from(res.data);
        if (buf.length < 5000) throw new Error(`HF ${HF_IMAGE_MODEL}: image failed validation (${buf.length} bytes)`);
        return { buffer: buf, contentType: contentType.split(';')[0] };
    });
};

// Cloudflare Workers AI — free tier. flux-1-schnell does NOT accept width/height
// (400 schema error), so it gets { prompt, steps } only; SDXL variants get dimensions.
// Rotates CF_ACCOUNTS="id:token,..." pairs with per-account cooldown.
const CF_IMAGE_MODELS = [
    { model: '@cf/black-forest-labs/flux-1-schnell', body: (p) => ({ prompt: p, steps: 4 }) },
    { model: '@cf/bytedance/stable-diffusion-xl-lightning', body: (p) => ({ prompt: p, num_steps: 6, width: 768, height: 1024 }) },
    { model: '@cf/stabilityai/stable-diffusion-xl-base-1.0', body: (p) => ({ prompt: p, num_steps: 20, width: 768, height: 1024 }) }
];

const cfImage = async (prompt) => {
    const accounts = cfAccounts().filter(a => !isCooling('cf', a.accountId));
    const tryAccounts = accounts.length ? accounts : cfAccounts().slice(0, 1); // all cooling -> one fresh probe
    if (!tryAccounts.length) {
        const err = new Error('CF_ACCOUNT_ID/CF_API_TOKEN or CF_ACCOUNTS not set');
        err.code = 'CF_NO_ACCOUNT';
        throw err;
    }
    const cleanPrompt = String(prompt || '').slice(0, 1900);
    let lastErr = null;
    for (const { accountId, apiToken } of tryAccounts) {
        for (const { model, body } of CF_IMAGE_MODELS) {
            try {
                const res = await axios.post(
                    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
                    body(cleanPrompt),
                    {
                        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
                        responseType: 'arraybuffer',
                        timeout: 120000,
                        validateStatus: s => s < 500
                    });
                const contentType = String(res.headers['content-type'] || '');
                let buffer = null;
                let outType = 'image/png';
                if (contentType.includes('application/json')) {
                    const json = JSON.parse(Buffer.from(res.data).toString('utf8'));
                    if (json?.success === false || (Array.isArray(json?.errors) && json.errors.length)) {
                        const msg = json?.errors?.[0]?.message || json?.messages?.[0]?.message || 'unknown CF error';
                        throw new Error(`CF ${model}: HTTP ${res.status} — ${msg}`);
                    }
                    const b64 = json?.result?.image || (typeof json?.result === 'string' ? json.result : null);
                    if (!b64) throw new Error(`CF ${model}: no image in result (${JSON.stringify(json).slice(0, 160)})`);
                    buffer = Buffer.from(b64, 'base64');
                } else if (contentType.startsWith('image/')) {
                    buffer = Buffer.from(res.data);
                    outType = contentType.split(';')[0];
                } else {
                    throw new Error(`CF ${model}: unexpected content-type ${contentType || 'unknown'} (HTTP ${res.status})`);
                }
                if (buffer.length < 5000) throw new Error(`CF ${model}: image failed validation (${buffer.length} bytes)`);
                return { buffer, contentType: outType };
            } catch (e) {
                lastErr = e;
                const detail = errorDetail(e);
                const status = httpStatus(e);
                console.warn(`⚠️ Spark CF image ${model} (acct …${String(accountId).slice(-4)}, HTTP ${status || 'n/a'}) failed:`, detail);
                // Cool down the ACCOUNT only on quota/billing-class failures; model-level
                // 400/404 errors just move to the next CF model on the same account.
                if (isCooldownWorthy(status, detail) && (status === 402 || status === 429 || /quota|billing|payment/i.test(detail))) {
                    markCooldown('cf', accountId, detail);
                    break; // account is done — try next account
                }
            }
        }
    }
    throw lastErr || new Error('Cloudflare Workers AI image generation failed');
};

// ---------- Pexels free HD vertical stock fallback ----------
const PEXELS_STOPWORDS = new Set(('a an the and or of in on at to for with by from as is are was were be been it its this that these those shot photo image picture cinematic scene reel video premium luxury black gold family safe romantic moment'.split(' ')));
const pexelsKeywords = (prompt) => {
    const words = String(prompt || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
        .filter(w => w.length > 2 && !PEXELS_STOPWORDS.has(w));
    return words.slice(0, 5).join(' ') || 'cinematic photography';
};

const pexelsImage = async (prompt, sceneIndex = 0) => {
    const pexelsKeys = () => keyPool('PEXELS_API_KEYS', 'PEXELS_API_KEY');
    const query = pexelsKeywords(prompt);
    return withKeyRotation('pexels', pexelsKeys, async (apiKey) => {
        const search = await axios.get('https://api.pexels.com/v1/search', {
            params: { query, orientation: 'portrait', per_page: 8, size: 'large' },
            headers: { Authorization: apiKey },
            timeout: 30000
        });
        const photos = Array.isArray(search.data?.photos) ? search.data.photos : [];
        if (!photos.length) throw new Error(`Pexels: no photos for "${query}"`);
        // Deterministic offset per scene so scenes don't all pick the same stock photo.
        const photo = photos[(Number(sceneIndex) * 3 + 1) % photos.length];
        const src = photo?.src || {};
        const imageUrl = src.large2x || src.portrait || src.large || src.original || '';
        if (!imageUrl) throw new Error('Pexels: photo has no usable image URL');
        const img = await axios.get(imageUrl, {
            responseType: 'arraybuffer',
            timeout: 60000,
            maxContentLength: 40 * 1024 * 1024,
            validateStatus: s => s < 400
        });
        const buf = Buffer.from(img.data || []);
        if (buf.length < 12000) throw new Error(`Pexels image failed validation (${buf.length} bytes)`);
        const contentType = String(img.headers['content-type'] || 'image/jpeg').split(';')[0];
        return { buffer: buf, contentType };
    });
};

const pollinationsUrl = (prompt, seed = 1) => {
    const token = process.env.POLLINATIONS_API_KEY ? `&token=${encodeURIComponent(process.env.POLLINATIONS_API_KEY)}` : '';
    // Guarantee the safety suffix survives the 1400-char URL budget: strip it, trim core, re-append.
    const marker = ', family-safe';
    const idx = prompt.lastIndexOf(marker);
    const core = (idx > 0 ? prompt.slice(0, idx) : prompt).slice(0, 1150);
    const full = `${core}, ${IMAGE_STYLE_SUFFIX}`.slice(0, 1400);
    return `https://image.pollinations.ai/prompt/${encodeURIComponent(full)}?width=720&height=1280&seed=${seed}&nologo=true&model=flux&enhance=false${token}`;
};

// Download Pollinations output as real bytes, validate it's a genuine image
// (not the rate-limit "bee" placeholder), retry with backoff, then persist to S3.
const IMAGE_MAGIC = [
    [0x89, 0x50, 0x4e, 0x47], // PNG
    [0xff, 0xd8, 0xff],       // JPEG
    [0x47, 0x49, 0x46, 0x38], // GIF
    [0x52, 0x49, 0x46, 0x46]  // RIFF/WEBP
];
const fetchPollinationsImage = async (prompt, seed) => {
    const url = pollinationsUrl(prompt, seed);
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: 90000,
                maxContentLength: 40 * 1024 * 1024,
                validateStatus: s => s < 500
            });
            const contentType = String(res.headers['content-type'] || '');
            const buf = Buffer.from(res.data || []);
            if (res.status === 429 || res.status >= 500) throw new Error(`Pollinations HTTP ${res.status}`);
            if (!contentType.startsWith('image/')) throw new Error(`Pollinations returned non-image (${contentType || 'unknown'}, HTTP ${res.status})`);
            const magicOk = IMAGE_MAGIC.some(sig => buf.length >= sig.length && sig.every((b, i) => buf[i] === b));
            if (!magicOk || buf.length < 12000) {
                throw new Error(`Pollinations image failed validation (${buf.length} bytes, ${contentType}) — possible rate-limit placeholder`);
            }
            return { buffer: buf, contentType };
        } catch (e) {
            lastErr = e;
            console.warn(`⚠️ Spark Pollinations attempt ${attempt + 1}/3 failed:`, e.message);
            await new Promise(r => setTimeout(r, 1600 * (attempt + 1)));
        }
    }
    throw lastErr || new Error('Pollinations image fetch failed');
};

/**
 * Generate a 9:16 scene visual and ALWAYS persist it (S3 spark/scenes or local).
 *
 * STRICT tier separation:
 *  - ECO_FREE: NEVER touches paid keys. Chain: Cloudflare -> HuggingFace -> Gemini -> Imagen -> Pexels -> Pollinations(keyed only).
 *  - PRO_PAID: OpenAI gpt-image-1 first; falls back to the full Eco chain if paid keys are missing/exhausted.
 *
 * opts: { seed } — deterministic per-scene seed for rate-limit-safe batches.
 */
const generateSceneImage = async (project, scene = {}, req, opts = {}) => {
    const prompt = buildVisualPrompt(project, scene);
    // Phase 6B — hybrid engine override wins over project tier: 'ECO' forces the
    // free chain (B-roll must never burn Pro credits), 'PRO' forces the paid chain.
    const tier = opts.forceEco ? 'ECO_FREE' : (opts.forcePro ? 'PRO_PAID' : (project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE'));
    const seed = Number(opts.seed) || ((Number(scene.sceneNumber) || 1) * 7919 + (Date.now() % 997));
    const saveImage = async (buffer, contentType = 'image/png', providerUsed = '') => {
        const saved = await saveBuffer(buffer, { folder: 'spark/scenes', ext: extFromMime(contentType, ''), contentType, req, filename: `scene-${scene.sceneNumber || 'x'}` });
        // Phase 6A — surface a visible notice when paid Fal was skipped on auth/billing.
        const notice = falFatal ? `Fal.ai skipped (${falFatal.message}) — Eco engine used` : '';
        return { imageUrl: saved.url, providerUsed, storage: saved.provider, notice };
    };

    // Collect EVERY provider's exact failure so the scene error is fully diagnosable.
    const providerErrors = [];
    const note = (name, e) => {
        const detail = e?.message || String(e);
        providerErrors.push(`${name}: ${detail}`);
        console.warn(`⚠️ Spark image ${name} failed:`, detail);
    };
    const hasKeys = (names) => names.some(n => keyPool(n).length);

    if (!cfAccounts().length) providerErrors.push('CF: CF_ACCOUNT_ID/CF_API_TOKEN or CF_ACCOUNTS not set');
    if (!hasKeys(['HF_TOKENS', 'HF_TOKEN'])) providerErrors.push('HF: HF_TOKEN(S) not set');
    if (!hasKeys(['GEMINI_API_KEYS', 'GEMINI_API_KEY'])) providerErrors.push('Gemini: GEMINI_API_KEY(S) not set');
    if (!hasKeys(['PEXELS_API_KEYS', 'PEXELS_API_KEY'])) providerErrors.push('Pexels: PEXELS_API_KEY not set');
    if (!process.env.POLLINATIONS_API_KEY) providerErrors.push('Pollinations: POLLINATIONS_API_KEY not set (skipped — free endpoint is rate-limited)');

    // ---- PRO ONLY: paid providers first. ECO tier can NEVER reach this block. ----
    let falFatal = null; // Phase 6A — 401/403 kills the whole Fal chain, Eco still runs
    if (tier === 'PRO_PAID') {
        // 1) Fal.ai Kontext — face-locked character consistency (up to 2 manual faces/scene).
        const { manualFaces } = sceneCast(project, scene);
        if (manualFaces.length && falKeys().length) {
            const downloadKontext = async (data, providerUsed) => {
                const imgUrl = extractMediaUrl(data);
                if (!imgUrl) throw new Error('no image URL in response');
                const imgRes = await axios.get(imgUrl, { responseType: 'arraybuffer', timeout: 90000, maxContentLength: 40 * 1024 * 1024 });
                const buf = Buffer.from(imgRes.data || []);
                if (buf.length < 5000) throw new Error(`image failed validation (${buf.length} bytes)`);
                const ct = String(imgRes.headers['content-type'] || 'image/png').split(';')[0];
                return saveImage(buf, ct, providerUsed);
            };
            const kontextModels = [process.env.FAL_CHARACTER_MODEL || 'fal-ai/flux-pro/kontext', 'fal-ai/flux-kontext/dev'];
            const singleBody = (face, extra = '') => ({
                image_url: face.refImageUrl,
                prompt: `${prompt} — keep the exact same person, face and identity as the reference image (this is ${face.name || 'the main character'}), new pose and scene.${extra}`.slice(0, 900),
                aspect_ratio: '9:16'
            });

            if (manualFaces.length >= 2) {
                // Case C — dual-face multi-reference Kontext.
                const [c1, c2] = manualFaces;
                const multiModel = process.env.FAL_MULTI_CHARACTER_MODEL || 'fal-ai/flux-pro/kontext/max/multi';
                try {
                    const data = await falQueueRun(multiModel, {
                        image_urls: [c1.refImageUrl, c2.refImageUrl],
                        prompt: `${prompt} — The person in the first reference image is ${c1.name || 'character 1'}; the person in the second reference image is ${c2.name || 'character 2'}. Preserve both exact faces and identities, new pose and scene.`.slice(0, 900),
                        aspect_ratio: '9:16'
                    }, { timeoutMs: 120000, pollMs: 3000 });
                    return await downloadKontext(data, 'fal-kontext-multi');
                } catch (e) { note('FalKontextMulti', e); if (e.fatal) falFatal = e; }
                // Graceful fallback: single-reference Kontext on the primary face.
                for (const modelId of falFatal ? [] : kontextModels) {
                    try {
                        const data = await falQueueRun(modelId, singleBody(c1), { timeoutMs: 120000, pollMs: 3000 });
                        return await downloadKontext(data, 'fal-kontext');
                    } catch (e) { note('FalKontext', e); if (e.fatal) falFatal = e; }
                }
            } else {
                // Case B — single manual face (also covers legacy characterRefUrl).
                for (const modelId of falFatal ? [] : kontextModels) {
                    try {
                        const data = await falQueueRun(modelId, singleBody(manualFaces[0]), { timeoutMs: 120000, pollMs: 3000 });
                        return await downloadKontext(data, 'fal-kontext');
                    } catch (e) { note('FalKontext', e); if (e.fatal) falFatal = e; }
                }
            }
        }
        // 2) OpenAI gpt-image-1
        if (hasKeys(['OPENAI_API_KEYS', 'OPENAI_API_KEY'])) {
            try {
                const buffer = await openAiImage(prompt);
                return await saveImage(buffer, 'image/png', 'openai-image');
            } catch (e) { note('OpenAI', e); }
        } else {
            providerErrors.push('OpenAI: OPENAI_API_KEY(S) not set (Pro fell back to Eco)');
        }
    }

    // ---- ECO chain (also the Pro fallback): CF -> HF -> Gemini -> Imagen -> Pexels -> Pollinations(keyed) ----
    if (cfAccounts().length) {
        try {
            const img = await cfImage(prompt);
            return await saveImage(img.buffer, img.contentType || 'image/png', 'cloudflare-flux');
        } catch (e) { note('CF', e); }
    }

    if (hasKeys(['HF_TOKENS', 'HF_TOKEN'])) {
        try {
            const img = await hfImage(prompt);
            return await saveImage(img.buffer, img.contentType || 'image/jpeg', 'huggingface-flux');
        } catch (e) { note('HF', e); }
    }

    if (hasKeys(['GEMINI_API_KEYS', 'GEMINI_API_KEY'])) {
        try {
            const buffer = await geminiImage(prompt);
            return await saveImage(buffer, 'image/png', 'gemini-image');
        } catch (e) {
            note('Gemini', e);
            const usableGeminiKeys = geminiKeys().filter(k => !isCooling('gemini', k));
            const imagenKey = (usableGeminiKeys[0] || geminiKeys()[0] || '');
            if (imagenKey) {
                try {
                    const buffer = await imagenImage(prompt, imagenKey);
                    return await saveImage(buffer, 'image/png', 'imagen');
                } catch (e2) { note('Imagen', e2); }
            }
        }
    }

    if (hasKeys(['PEXELS_API_KEYS', 'PEXELS_API_KEY'])) {
        try {
            const img = await pexelsImage(prompt, Number(scene.sceneNumber) || scene._idx || 0);
            return await saveImage(img.buffer, img.contentType || 'image/jpeg', 'pexels-stock');
        } catch (e) { note('Pexels', e); }
    }

    // Pollinations — ONLY when explicitly keyed; never hammer the free endpoint from datacenter IPs.
    if (process.env.POLLINATIONS_API_KEY) {
        try {
            const img = await fetchPollinationsImage(prompt, seed);
            return await saveImage(img.buffer, img.contentType || 'image/jpeg', 'pollinations');
        } catch (e) { note('Pollinations', e); }
    }

    throw new Error(`All image providers failed: ${providerErrors.filter(Boolean).join(' | ') || 'no providers configured'}`);
};

/**
 * Generate (or return) a scene voiceover MP3.
 * opts/scene may carry { voice, rate, pitch } for the neural voice engine.
 */
const generateSceneAudio = async (project, scene = {}, req, opts = {}) => {
    const text = scene.voiceover || scene.onScreenText || '';
    const language = project.projectBible?.language || 'hinglish';
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
    const voice = opts.voice || scene.voice || '';
    const rate = opts.rate || scene.rate || 0;
    const pitch = opts.pitch || scene.pitch || 0;
    const { buffer, provider, voice: usedVoice } = await textToSpeech(text, { language, tier, voice, rate, pitch });
    const saved = await saveBuffer(buffer, { folder: 'spark/audio', ext: 'mp3', contentType: 'audio/mpeg', req, filename: `voiceover-${scene.sceneNumber || 'x'}` });
    // Edge Neural MP3 ≈ 48 kbit/s mono (~6 KB/s); OpenAI tts-1 ≈ similar ballpark.
    // Good enough for an honest "⏱️ ~Ns" chip — export probes the real duration anyway.
    const durationSec = Math.max(1, Math.round((buffer.length / 6000) * 10) / 10);
    return { audioUrl: saved.url, providerUsed: `${provider}:${usedVoice || resolveVoice(voice, language)}`, storage: saved.provider, durationSec };
};

// ---------- Phase 4.5B: voice preview (2-3s Edge Neural sample, cached) ----------
const VOICE_PREVIEW_TEXT = {
    hindi: 'Namaste! Ye hai aapki neural voice ka chhota sa sample.',
    english: 'Hello! This is a short sample of your neural voice.',
    marathi: 'Namaskar! Ho tumchya neural voice cha_sample aahe.',
    gujarati: 'Namaste! Aapni neural voice no chhoto sample.',
    tamil: 'Vanakkam! ULLadhu ungal pudiya voice oda ssample.',
    telugu: 'Namaskaram! Idi nuvvu voice sampel.',
    punjabi: 'Sat Sri Akal! Eh tussi di voice di sample hai.',
    spanish: 'Hola! Esta es una muestra de tu voz neuronal.',
    hinglish: 'Hey! Ye hai aapki neural voice ka chhota sa sample — sunke dekhiye.'
};
const voicePreviewCache = new Map(); // key -> { url, at }
const VOICE_PREVIEW_TTL = 6 * 60 * 60 * 1000;

const voicePreview = async ({ voice = '', rate = 0, pitch = 0, language = 'hinglish' } = {}, req) => {
    const resolved = resolveVoice(voice, language);
    const key = `${resolved}|${Number(rate) || 0}|${Number(pitch) || 0}`;
    const hit = voicePreviewCache.get(key);
    if (hit && Date.now() - hit.at < VOICE_PREVIEW_TTL) return { url: hit.url, voice: resolved };
    const lang = normLanguage(language);
    const text = VOICE_PREVIEW_TEXT[lang] || VOICE_PREVIEW_TEXT.hinglish;
    const buffer = await edgeNeuralTts(text, resolved, rate, pitch);
    const saved = await saveBuffer(buffer, { folder: 'spark/preview', ext: 'mp3', contentType: 'audio/mpeg', req, filename: `voice-preview-${resolved}` });
    voicePreviewCache.set(key, { url: saved.url, at: Date.now() });
    return { url: saved.url, voice: resolved };
};

module.exports = {
    saveBuffer,
    transcribeAudio,
    extractAudioFromVideo,
    textToSpeech,
    generateSceneImage,
    generateSceneAudio,
    voicePreview,
    buildVisualPrompt,
    sceneCast,
    hasS3,
    NEURAL_VOICES,
    resolveVoice,
    normRate,
    normPitch
};
