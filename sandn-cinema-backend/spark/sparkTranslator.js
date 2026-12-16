const axios = require('axios');
const { chatJSON } = require('./sparkProviders');
const { transcribeAudio, extractAudioFromVideo, textToSpeech, saveBuffer } = require('./sparkMedia');

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 AI Video Translator
// Upload/video -> Whisper transcript -> AI translate -> SRT/VTT -> dubbed MP3.
// ==========================================

const TARGET_LANGUAGES = ['hindi', 'english', 'hinglish', 'marathi', 'gujarati', 'tamil', 'telugu', 'punjabi', 'spanish'];

const parseJsonSafe = (raw) => {
    if (raw && typeof raw === 'object') return raw;
    let text = String(raw || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/g, '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('AI returned non-JSON output');
    return JSON.parse(text.slice(start, end + 1));
};

const isVideoLike = (mime = '', filename = '') => {
    const m = String(mime).toLowerCase();
    const f = String(filename).toLowerCase();
    return m.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f);
};

const resolveAudioBuffer = async ({ file, mediaUrl }) => {
    if (file?.buffer) {
        if (isVideoLike(file.mimetype, file.originalname)) {
            return { buffer: await extractAudioFromVideo(file.buffer, file.mimetype, file.originalname), mimeType: 'audio/mpeg', filename: 'extracted-audio.mp3', wasVideo: true };
        }
        return { buffer: file.buffer, mimeType: file.mimetype || 'audio/webm', filename: file.originalname || 'audio.webm', wasVideo: false };
    }
    const url = mediaUrl || file?.url;
    if (!url) throw new Error('Upload a video/audio file or provide a media URL.');
    const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 120000, maxContentLength: 200 * 1024 * 1024 });
    const mimeType = res.headers['content-type'] || '';
    const filename = String(url).split('/').pop().split('?')[0] || 'media';
    if (isVideoLike(mimeType, filename)) {
        return { buffer: await extractAudioFromVideo(Buffer.from(res.data), mimeType, filename), mimeType: 'audio/mpeg', filename: 'extracted-audio.mp3', wasVideo: true };
    }
    return { buffer: Buffer.from(res.data), mimeType: mimeType || 'audio/mpeg', filename, wasVideo: false };
};

const pad = (n) => String(n).padStart(2, '0');
const srtTime = (sec) => {
    const ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
    const h = Math.floor(ms / 3600000); const m = Math.floor((ms % 3600000) / 60000); const s = Math.floor((ms % 60000) / 1000); const r = ms % 1000;
    return `${pad(h)}:${pad(m)}:${pad(s)},${String(r).padStart(3, '0')}`;
};
const vttTime = (sec) => srtTime(sec).replace(',', '.');

const ensureTimedSegments = (segments, fallbackText) => {
    const clean = (Array.isArray(segments) ? segments : []).map(s => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() })).filter(s => s.text);
    if (clean.length) return clean;
    const sentences = String(fallbackText || '').match(/[^.!?\n]+[.!?]?/g) || [String(fallbackText || '').trim()].filter(Boolean);
    let cursor = 0;
    return sentences.slice(0, 80).map((text, i) => {
        const words = text.trim().split(/\s+/).length || 1;
        const dur = Math.min(8, Math.max(1.2, words / 2.4));
        const start = cursor; cursor += dur;
        return { start, end: cursor, text: text.trim() };
    });
};

const buildSubtitles = (segments) => {
    const srt = segments.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(Math.max(s.end, s.start + 0.6))}\n${s.text}\n`).join('\n');
    const vtt = `WEBVTT\n\n${segments.map((s, i) => `${i + 1}\n${vttTime(s.start)} --> ${vttTime(Math.max(s.end, s.start + 0.6))}\n${s.text}\n`).join('\n')}`;
    return { srt, vtt };
};

const translateSegmentsWithAI = async (segments, targetLanguage, tier) => {
    const items = segments.map((s, i) => ({ i, text: s.text }));
    const system = 'You are a professional video translator. Translate subtitle segments naturally, preserving timing order and tone. Family-safe. Return STRICT JSON only.';
    const user = `Translate every segment into ${targetLanguage}. Keep each translation concise enough for subtitles. Preserve meaning, emotion, and speaker tone. Do not add commentary.
Return JSON shape: {"items":[{"i":0,"text":"translated text"}]}
SEGMENTS:
${JSON.stringify(items).slice(0, 24000)}`;
    const res = await chatJSON(tier, system, user);
    const parsed = parseJsonSafe(res.data);
    const list = Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed?.segments) ? parsed.segments : []);
    const byIndex = {};
    list.forEach(it => { const idx = Number(it.i ?? it.index); if (Number.isInteger(idx)) byIndex[idx] = String(it.text || '').trim(); });
    return segments.map((s, i) => ({ ...s, text: byIndex[i] || byIndex[s.i] || '' }));
};

const translateWholeWithAI = async (text, targetLanguage, tier) => {
    const res = await chatJSON(tier,
        'You are a professional video translator. Translate naturally into the target language. Family-safe. Return STRICT JSON only.',
        `Translate this transcript into ${targetLanguage}. Return JSON shape {"text":"translated transcript"}.\nTRANSCRIPT:\n${String(text).slice(0, 12000)}`);
    const parsed = parseJsonSafe(res.data);
    return String(parsed?.text || parsed?.translation || '').trim();
};

const localizedKitPrompt = async (translatedText, targetLanguage, tier) => {
    try {
        const res = await chatJSON(tier,
            'You are a social media copywriter. Return STRICT JSON only.',
            `Create a launch kit in ${targetLanguage} for this translated video transcript. Return JSON shape {"instagramReels":{"hook":"","caption":"","hashtags":["#tag"],"pinnedComment":"","cta":""},"youtubeShorts":{"titles":["","",""],"description":"","tags":["tag"]},"whatsappBroadcast":{"message":""},"facebookLinkedIn":{"post":""},"thumbnail":{"headline":"","subtext":""}}.\nTRANSCRIPT:\n${String(translatedText).slice(0, 6000)}`);
        const parsed = parseJsonSafe(res.data);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
        const hook = String(translatedText || '').slice(0, 120);
        return {
            instagramReels: { hook, caption: String(translatedText || '').slice(0, 800), hashtags: ['#snevio'], pinnedComment: '', cta: 'Visit snevio.com' },
            youtubeShorts: { titles: [hook, hook, hook], description: String(translatedText || '').slice(0, 1000), tags: ['snevio', 'reels', 'shorts'] },
            whatsappBroadcast: { message: `${hook}\n\n${String(translatedText || '').slice(0, 700)}\n\nVisit snevio.com` },
            facebookLinkedIn: { post: `${hook}\n\n${String(translatedText || '').slice(0, 900)}\n\nVisit snevio.com` },
            thumbnail: { headline: hook.slice(0, 80), subtext: 'Visit snevio.com' }
        };
    }
};

/**
 * Run the full translate-video pipeline and persist results on project.translation.
 */
const translateSparkVideo = async (project, { file, mediaUrl, targetLanguage, voiceOpts = {}, req }) => {
    const target = TARGET_LANGUAGES.includes(String(targetLanguage || '').toLowerCase()) ? String(targetLanguage).toLowerCase() : 'hindi';
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';

    project.translation = { ...(project.translation?.toObject?.() || project.translation || {}), targetLanguage: target, errorMessage: '', createdAt: new Date() };

    // 1) Resolve audio/video -> audio buffer
    const media = await resolveAudioBuffer({ file, mediaUrl });
    if (media.wasVideo) project.inputMeta = { ...(project.inputMeta || {}), sourceType: 'video' };

    // 1b) Persist the SOURCE VIDEO url — required later by the Phase 3 dubbed-MP4 export.
    try {
        if (file?.buffer && isVideoLike(file.mimetype, file.originalname)) {
            const vidExt = /webm/i.test(file.mimetype || '') ? 'webm' : /quicktime|mov/i.test(file.mimetype || '') ? 'mov' : 'mp4';
            const saved = await saveBuffer(file.buffer, { folder: 'spark/sources', ext: vidExt, contentType: file.mimetype || 'video/mp4', req, filename: file.originalname });
            project.inputMeta = { ...(project.inputMeta || {}), sourceVideoUrl: saved.url };
        } else if (mediaUrl) {
            const cleanUrl = String(mediaUrl).split('?')[0];
            if (isVideoLike('', cleanUrl)) project.inputMeta = { ...(project.inputMeta || {}), sourceVideoUrl: mediaUrl };
        }
    } catch (e) {
        console.warn('⚠️ Spark source video persist failed (dubbed MP4 export may be unavailable):', e.message);
    }

    // 2) Whisper transcription with timestamps
    const whisper = await transcribeAudio(media.buffer, media.mimeType, media.filename);
    const originalSegments = ensureTimedSegments(whisper.segments, whisper.transcript);
    project.translation.originalTranscript = whisper.transcript;
    project.translation.originalSegments = originalSegments;
    project.translation.sourceLanguage = project.inputMeta?.sourceLanguage || project.projectBible?.language || 'auto';

    // 3) AI translation preserving timing
    let translatedSegments = [];
    let translatedTranscript = '';
    try {
        translatedSegments = await translateSegmentsWithAI(originalSegments, target, tier);
        translatedSegments = translatedSegments.map(s => ({ ...s, text: String(s.text || '').trim() })).filter(s => s.text);
        translatedTranscript = translatedSegments.map(s => s.text).join(' ');
    } catch (e) {
        console.warn('⚠️ Spark segment translation failed, using whole-transcript fallback:', e.message);
        translatedTranscript = await translateWholeWithAI(whisper.transcript, target, tier);
        translatedSegments = ensureTimedSegments(originalSegments, translatedTranscript).map((s, i) => ({ ...s, text: translatedTranscript || s.text }));
    }
    if (!translatedTranscript) translatedTranscript = translatedSegments.map(s => s.text).join(' ');
    project.translation.translatedTranscript = translatedTranscript;
    project.translation.translatedSegments = translatedSegments;

    // 4) Subtitles
    const { srt, vtt } = buildSubtitles(translatedSegments);
    project.translation.srt = srt;
    project.translation.vtt = vtt;

    // 5) Dubbed voiceover MP3 (best-effort so subtitles still save if TTS fails)
    try {
        const { buffer, provider, voice } = await textToSpeech(translatedTranscript, {
            language: target, tier,
            voice: voiceOpts.voice || '', rate: voiceOpts.rate || 0, pitch: voiceOpts.pitch || 0
        });
        const saved = await saveBuffer(buffer, { folder: 'spark/dubs', ext: 'mp3', contentType: 'audio/mpeg', req, filename: `dub-${project._id}` });
        project.translation.dubbedAudioUrl = saved.url;
        project.translation.dubbedAudioProvider = `${provider}:${voice || ''}`;
    } catch (e) {
        project.translation.dubbedAudioUrl = '';
        project.translation.errorMessage = `Dubbed audio failed: ${e.message}`;
    }

    // 6) Localized launch kit
    project.translation.socialKit = await localizedKitPrompt(translatedTranscript, target, tier);

    await project.save();
    return project;
};

module.exports = { translateSparkVideo, TARGET_LANGUAGES };
