const axios = require('axios');
const SparkProject = require('./sparkModels');
const { saveBuffer } = require('./sparkMedia');
const { falKeys, falQueueRun, extractMediaUrl } = require('./sparkFal');

// ==========================================
// ✨ SNEVIO SPARK — Phase 4 Realistic AI Video (Fal.ai I2V)
// PRO tier only. Image-to-video with auto-failover model chain.
// All scene updates are atomic findByIdAndUpdate — zero VersionError.
// ==========================================

const DEFAULT_I2V_MODELS = [
    'fal-ai/wan-i2v',
    'fal-ai/kling-video/v2.1/standard/image-to-video',
    'fal-ai/minimax/hailuo-02/standard/image-to-video'
];
const i2vModels = () => {
    const env = String(process.env.FAL_I2V_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
    return env.length ? env : DEFAULT_I2V_MODELS;
};

// Per-model request body shape differs slightly — keep payloads minimal & compatible.
const modelBody = (modelId, { imageUrl, prompt }) => {
    const p = String(prompt || '').slice(0, 500);
    if (modelId.includes('wan-i2v')) return { image_url: imageUrl, prompt: p, aspect_ratio: '9:16' };
    if (modelId.includes('kling')) return { image_url: imageUrl, prompt: p, duration: '5', aspect_ratio: '9:16' };
    return { image_url: imageUrl, prompt: p }; // hailuo & generic
};

const persistSceneVideo = (projectId, idx, fields) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { [`sceneQueue.${idx}.videoClipUrl`]: fields.videoClipUrl ?? '', [`sceneQueue.${idx}.videoProviderUsed`]: fields.videoProviderUsed || '', [`sceneQueue.${idx}.videoStatus`]: fields.videoStatus, [`sceneQueue.${idx}.videoErrorMessage`]: fields.videoErrorMessage || '' } });

const setVideoStatus = (projectId, idx, status, extra = {}) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { [`sceneQueue.${idx}.videoStatus`]: status, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [`sceneQueue.${idx}.${k}`, v])) } });

/**
 * Animate one scene: imageUrl -> realistic 5s MP4 via Fal I2V failover chain.
 * Updates sceneQueue[idx] atomically. Never throws — failures land in videoStatus/videoErrorMessage.
 */
const animateScene = async (projectId, sceneIndex, req) => {
    const project = await SparkProject.findById(projectId);
    if (!project) return { ok: false, error: 'Project not found' };
    const idx = Number(sceneIndex);
    const scene = project.sceneQueue?.[idx];
    if (!scene) return { ok: false, error: 'Scene not found' };
    if (!scene.imageUrl) return { ok: false, error: 'Scene has no keyframe image to animate.' };

    const prompt = String(scene.motionPrompt || scene.visualPrompt || scene.onScreenText || 'subtle cinematic motion, photorealistic').slice(0, 500);
    const models = i2vModels();
    const errors = [];

    for (const modelId of models) {
        try {
            const data = await falQueueRun(modelId, modelBody(modelId, { imageUrl: scene.imageUrl, prompt }), { timeoutMs: 180000, pollMs: 3000 });
            const videoUrl = extractMediaUrl(data);
            if (!videoUrl) throw new Error(`${modelId}: no video URL in response`);

            // Download MP4 bytes -> permanent S3 spark/clips/
            const res = await axios.get(videoUrl, { responseType: 'arraybuffer', timeout: 180000, maxContentLength: 200 * 1024 * 1024 });
            const buf = Buffer.from(res.data || []);
            if (buf.length < 10000) throw new Error(`${modelId}: downloaded clip failed validation (${buf.length} bytes)`);
            const saved = await saveBuffer(buf, { folder: 'spark/clips', ext: 'mp4', contentType: 'video/mp4', req, filename: `i2v-${projectId}-s${idx + 1}` });

            await persistSceneVideo(projectId, idx, {
                videoClipUrl: saved.url,
                videoProviderUsed: modelId,
                videoStatus: 'READY',
                videoErrorMessage: ''
            });
            console.log(`🎬 Spark I2V READY — scene ${idx + 1} via ${modelId}`);
            return { ok: true, videoClipUrl: saved.url, providerUsed: modelId };
        } catch (e) {
            errors.push(`${modelId}: ${e.message}`);
            console.warn(`⚠️ Spark I2V ${modelId} failed:`, e.message);
            // Phase 6A — 401/403 auth/billing is fatal for the whole Fal provider:
            // stop burning time on the remaining fallback models.
            if (e.fatal || e.status === 401 || e.status === 403) break;
        }
    }

    await persistSceneVideo(projectId, idx, {
        videoClipUrl: scene.videoClipUrl || '',
        videoProviderUsed: scene.videoProviderUsed || '',
        videoStatus: 'FAILED',
        videoErrorMessage: errors.join(' | ').slice(0, 800)
    });
    return { ok: false, error: errors.join(' | ') };
};

/**
 * Animate all eligible scenes sequentially (skips scenes that already have
 * videoClipUrl unless force=true). Runs in background — never blocks the request.
 */
const animateAllScenes = async (projectId, { force = false } = {}, req) => {
    const project = await SparkProject.findById(projectId);
    if (!project) return;
    const queue = project.sceneQueue || [];
    for (let i = 0; i < queue.length; i++) {
        const s = queue[i];
        if (!s?.imageUrl) continue;
        if (s.videoClipUrl && !force) continue;
        try {
            await setVideoStatus(projectId, i, 'GENERATING');
            await animateScene(projectId, i, req);
        } catch (e) {
            console.warn(`⚠️ Spark animate-all scene ${i + 1} error:`, e.message);
        }
        await new Promise(r => setTimeout(r, 1200)); // polite delay between paid generations
    }
};

const cinemaModels = () => {
    const env = String(process.env.FAL_CINEMA_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
    return env.length ? env : ['fal-ai/kling-video/v2.1/master/text-to-video'];
};

/**
 * Phase 5B — 15-second cinema master render (PRO_PAID + FAL_KEY only).
 * Text-to-video from project.masterDirectorPrompt; saves MP4 to S3
 * spark/cinema/ and atomically updates project.cinemaVideoJob.
 * Never throws — failures land in cinemaVideoJob.errorMessage.
 */
const generateCinemaScene = async (projectId, req) => {
    const setJob = (fields) =>
        SparkProject.findByIdAndUpdate(projectId, { $set: { 'cinemaVideoJob.status': fields.status, 'cinemaVideoJob.videoUrl': fields.videoUrl ?? '', 'cinemaVideoJob.providerUsed': fields.providerUsed || '', 'cinemaVideoJob.errorMessage': fields.errorMessage || '', 'cinemaVideoJob.updatedAt': new Date() } });

    const project = await SparkProject.findById(projectId);
    if (!project) return { ok: false, error: 'Project not found' };
    const prompt = String(project.masterDirectorPrompt || '').trim();
    if (!prompt) {
        await setJob({ status: 'FAILED', errorMessage: 'No master director prompt — craft one first.' });
        return { ok: false, error: 'No master director prompt' };
    }
    const cfg = project.cinemaConfig || {};
    const duration = Math.min(30, Math.max(5, Number(cfg.durationSec) || 15));

    await setJob({ status: 'RENDERING' });
    const errors = [];
    for (const modelId of cinemaModels()) {
        try {
            const body = { prompt: prompt.slice(0, 2500), duration: String(duration), aspect_ratio: '9:16' };
            const data = await falQueueRun(modelId, body, { timeoutMs: 600000, pollMs: 5000 });
            const videoUrl = extractMediaUrl(data);
            if (!videoUrl) throw new Error(`${modelId}: no video URL in response`);
            const res = await axios.get(videoUrl, { responseType: 'arraybuffer', timeout: 300000, maxContentLength: 300 * 1024 * 1024 });
            const buf = Buffer.from(res.data || []);
            if (buf.length < 20000) throw new Error(`${modelId}: downloaded video failed validation (${buf.length} bytes)`);
            const saved = await saveBuffer(buf, { folder: 'spark/cinema', ext: 'mp4', contentType: 'video/mp4', req, filename: `cinema-${projectId}` });
            await setJob({ status: 'READY', videoUrl: saved.url, providerUsed: modelId });
            console.log(`🎬 Spark CINEMA READY — ${projectId} via ${modelId}`);
            return { ok: true, videoUrl: saved.url, providerUsed: modelId };
        } catch (e) {
            errors.push(`${modelId}: ${e.message}`);
            console.warn(`⚠️ Spark cinema ${modelId} failed:`, e.message);
            if (e.fatal || e.status === 401 || e.status === 403) break; // Phase 6A fast-fail
        }
    }
    await setJob({ status: 'FAILED', errorMessage: errors.join(' | ').slice(0, 800) });
    return { ok: false, error: errors.join(' | ') };
};

module.exports = { animateScene, animateAllScenes, generateCinemaScene, i2vModels, cinemaModels };
