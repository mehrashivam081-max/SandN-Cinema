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
    if (!process.env.GROQ_API_KEY) {
        const err = new Error('Voice transcription needs GROQ_API_KEY on the server.');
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

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
        body: form
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(`Groq Whisper failed (HTTP ${res.status}): ${data?.error?.message || data?.message || 'unknown error'}`);
    }
    const segments = (Array.isArray(data.segments) ? data.segments : [])
        .map(s => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() }))
        .filter(s => s.text);
    const transcript = String(data.text || segments.map(s => s.text).join(' ')).trim();
    return { transcript, segments };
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

// ---------- Text-to-Speech ----------

const ttsLanguageCode = (language = 'hinglish') => {
    const l = String(language || 'hinglish').toLowerCase();
    if (l.includes('hinglish') || l.includes('hindi') || l === 'hi') return 'hi';
    if (l.includes('english') || l === 'en') return 'en';
    const map = { marathi: 'mr', gujarati: 'gu', tamil: 'ta', telugu: 'te', punjabi: 'pa', spanish: 'es' };
    return map[l] || 'en';
};

const streamVoiceFor = (language = 'hinglish') => {
    const l = String(language || 'hinglish').toLowerCase();
    if (l.includes('spanish') || l === 'es') return 'es-ES-ElviraNeural';
    if (l.includes('tamil') || l === 'ta') return 'ta-IN-PallaviNeural';
    if (l.includes('telugu') || l === 'te') return 'te-IN-ShrutiNeural';
    if (l.includes('gujarati') || l === 'gu') return 'gu-IN-DhwaniNeural';
    if (l.includes('punjabi') || l === 'pa') return 'pa-IN-VaaniNeural';
    if (l.includes('marathi') || l === 'mr') return 'mr-IN-AaravNeural';
    if (l.includes('english') || l === 'en') return 'en-US-JennyNeural';
    return 'hi-IN-AaravNeural'; // hindi + hinglish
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

const openAiTts = async (text, language) => {
    const res = await axios.post('https://api.openai.com/v1/audio/speech', {
        model: 'tts-1',
        voice: 'alloy',
        input: String(text || '').slice(0, 4000),
        response_format: 'mp3'
    }, {
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        responseType: 'arraybuffer',
        timeout: 90000
    });
    return Buffer.from(res.data);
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

const streamElementsTts = async (text, language) => {
    const voice = streamVoiceFor(language);
    const res = await axios.get(`https://api.streamelements.com/kappa/v2/speech?voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(String(text || '').slice(0, 3000))}`, {
        responseType: 'arraybuffer',
        timeout: 45000
    });
    if (res.status !== 200 || !res.data || !res.data.length) throw new Error(`StreamElements TTS HTTP ${res.status}`);
    return Buffer.from(res.data);
};

/**
 * Generate an MP3 voiceover buffer.
 * Pro tier prefers OpenAI TTS, then falls back to free Eco TTS.
 */
const textToSpeech = async (text, { language = 'hinglish', tier = 'ECO_FREE' } = {}) => {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) throw new Error('Voiceover text is empty.');
    if (tier === 'PRO_PAID' && process.env.OPENAI_API_KEY) {
        try { return { buffer: await openAiTts(clean, language), provider: 'openai-tts' }; }
        catch (e) { console.warn('⚠️ Spark OpenAI TTS failed, using Eco TTS:', e.response?.data?.error?.message || e.message); }
    }
    try { return { buffer: await googleTts(clean, language), provider: 'google-tts' }; }
    catch (e) { console.warn('⚠️ Spark Google TTS failed, trying StreamElements:', e.message); }
    try { return { buffer: await streamElementsTts(clean, language), provider: 'streamelements-tts' }; }
    catch (e) { throw new Error(`Text-to-speech failed: ${e.message}`); }
};

// ---------- Scene visual generation ----------

const buildVisualPrompt = (project, scene = {}) => {
    const b = project.projectBible || {};
    const parts = [
        b.visualStyle || 'Luxury Black & Gold cinematic photography',
        b.characterName ? `Consistent character: ${b.characterName}` : '',
        b.characterFaceUrl ? `Character face reference: ${b.characterFaceUrl}` : '',
        b.continuitySummary ? `Continuity memory: ${b.continuitySummary}` : '',
        b.familySafeRomanticMode === false ? '' : 'Family-safe PG romantic emotion, tasteful cinematic moment, no explicit content',
        `Scene ${scene.sceneNumber || ''}: ${scene.visualPrompt || scene.onScreenText || scene.voiceover || 'cinematic b-roll'}`,
        'Vertical 9:16 reel composition, photorealistic, premium event photography, no watermark, no embedded text'
    ];
    return parts.filter(Boolean).join('. ').replace(/\s+/g, ' ').trim().slice(0, 1800);
};

const openAiImage = async (prompt) => {
    const res = await axios.post('https://api.openai.com/v1/images/generations', {
        model: 'gpt-image-1',
        prompt,
        size: '1024x1536',
        quality: 'medium'
    }, {
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        timeout: 120000
    });
    const b64 = res.data?.data?.[0]?.b64_json;
    if (!b64) throw new Error('OpenAI image returned no b64_json');
    return Buffer.from(b64, 'base64');
};

const geminiImage = async (prompt) => {
    const models = ['gemini-2.5-flash-image', 'gemini-2.0-flash-image'];
    let lastErr = null;
    for (const model of models) {
        try {
            const res = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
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
            if (!/404|not found|model/i.test(`${e.response?.status || ''} ${e.message || ''}`)) break;
        }
    }
    throw lastErr || new Error('Gemini image generation failed');
};

const imagenImage = async (prompt) => {
    const res = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${process.env.GEMINI_API_KEY}`, {
        instances: [{ prompt }],
        parameters: { sampleCount: 1, aspectRatio: '9:16', personGeneration: 'ALLOW_ADULT' }
    }, { timeout: 90000 });
    const pred = res.data?.predictions?.[0];
    const b64 = pred?.bytesBase64Encoded || pred?.image?.bytesBase64Encoded;
    if (!b64) throw new Error('Imagen returned no image');
    return Buffer.from(b64, 'base64');
};

const pollinationsUrl = (prompt, seed = 1) =>
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 1200))}?width=720&height=1280&seed=${seed}&nologo=true&model=flux&enhance=false`;

/**
 * Generate (or return) a 9:16 scene visual.
 * Pro: OpenAI gpt-image-1 -> Eco fallback. Eco: Gemini image -> Imagen -> Pollinations URL.
 */
const generateSceneImage = async (project, scene = {}, req) => {
    const prompt = buildVisualPrompt(project, scene);
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
    const seed = (Number(scene.sceneNumber) || 1) * 7919 + Date.now() % 1000;

    if (tier === 'PRO_PAID' && process.env.OPENAI_API_KEY) {
        try {
            const buffer = await openAiImage(prompt);
            const saved = await saveBuffer(buffer, { folder: 'spark/images', ext: 'png', contentType: 'image/png', req, filename: `scene-${scene.sceneNumber || 'x'}` });
            return { imageUrl: saved.url, providerUsed: 'openai-image', storage: saved.provider };
        } catch (e) {
            console.warn('⚠️ Spark OpenAI image failed, using Eco image:', e.response?.data?.error?.message || e.message);
        }
    }

    if (process.env.GEMINI_API_KEY) {
        try {
            const buffer = await geminiImage(prompt);
            const saved = await saveBuffer(buffer, { folder: 'spark/images', ext: 'png', contentType: 'image/png', req, filename: `scene-${scene.sceneNumber || 'x'}` });
            return { imageUrl: saved.url, providerUsed: 'gemini-image', storage: saved.provider };
        } catch (e) {
            console.warn('⚠️ Spark Gemini image failed, trying Imagen:', e.response?.data?.error?.message || e.message);
            try {
                const buffer = await imagenImage(prompt);
                const saved = await saveBuffer(buffer, { folder: 'spark/images', ext: 'png', contentType: 'image/png', req, filename: `scene-${scene.sceneNumber || 'x'}` });
                return { imageUrl: saved.url, providerUsed: 'imagen', storage: saved.provider };
            } catch (e2) {
                console.warn('⚠️ Spark Imagen failed, using Pollinations:', e2.response?.data?.error?.message || e2.message);
            }
        }
    }

    return { imageUrl: pollinationsUrl(prompt, seed), providerUsed: 'pollinations', storage: 'REMOTE_URL' };
};

/**
 * Generate (or return) a scene voiceover MP3.
 */
const generateSceneAudio = async (project, scene = {}, req) => {
    const text = scene.voiceover || scene.onScreenText || '';
    const language = project.projectBible?.language || 'hinglish';
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
    const { buffer, provider } = await textToSpeech(text, { language, tier });
    const saved = await saveBuffer(buffer, { folder: 'spark/audio', ext: 'mp3', contentType: 'audio/mpeg', req, filename: `voiceover-${scene.sceneNumber || 'x'}` });
    return { audioUrl: saved.url, providerUsed: provider, storage: saved.provider };
};

module.exports = {
    saveBuffer,
    transcribeAudio,
    extractAudioFromVideo,
    textToSpeech,
    generateSceneImage,
    generateSceneAudio,
    buildVisualPrompt,
    hasS3
};
