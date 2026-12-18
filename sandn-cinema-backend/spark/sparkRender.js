const { generateSceneImage, generateSceneAudio } = require('./sparkMedia');
const SparkProject = require('./sparkModels');

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 Scene Render Pipeline
// Combines Project Bible + scene prompt -> 9:16 image + MP3 voiceover.
// Phase 4.5B: batch cancellation + per-scene engine origin metadata.
// ==========================================

// ---------- Phase 4.5B: batch render cancellation registry ----------
const renderCancelFlags = new Map(); // projectId -> { cancelled }
const getRenderJob = (projectId) => {
    const key = String(projectId);
    if (!renderCancelFlags.has(key)) renderCancelFlags.set(key, { cancelled: false });
    return renderCancelFlags.get(key);
};
const cancelRender = (projectId) => { getRenderJob(projectId).cancelled = true; return true; };
const isRenderCancelled = (projectId) => !!getRenderJob(projectId).cancelled;
const clearRenderCancel = (projectId) => renderCancelFlags.delete(String(projectId));

const persistScene = (projectId, idx, scene) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { [`sceneQueue.${idx}`]: typeof scene.toObject === 'function' ? scene.toObject() : JSON.parse(JSON.stringify(scene)) } });

// ---------- Phase 6A: live batch-render progress (polled via GET /render-status) ----------
const setRenderJob = (projectId, fields = {}) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { renderJob: { kind: '', total: 0, done: 0, currentIdx: -1, ...fields, updatedAt: new Date() } } }).catch(() => {});
const clearRenderJob = (projectId) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { renderJob: { kind: '', total: 0, done: 0, currentIdx: -1, updatedAt: null } } }).catch(() => {});

// Derive which engine tier actually produced an asset (survives later tier switches).
const visualTierFor = (providerUsed = '') => {
    const p = String(providerUsed || '');
    if (/^fal/i.test(p)) return 'PRO_PAID';
    if (/openai/i.test(p)) return 'PRO_PAID';
    if (/custom-upload|brand-asset|video-clip-upload/.test(p)) return 'MANUAL';
    return 'ECO_FREE';
};
const audioTierFor = (providerUsed = '') => (/openai-tts/i.test(providerUsed) ? 'PRO_PAID' : 'ECO_FREE');

const renderSceneAssets = async (project, scene = {}, req, opts = {}) => {
    const errors = [];
    let imageUrl = scene.imageUrl || '';
    let audioUrl = scene.audioUrl || '';
    let imageProvider = scene.providerUsed ? String(scene.providerUsed).split('+')[0] : '';
    let audioProvider = '';
    let audioDurationSec = Number(scene.audioDurationSec) || 0;
    let imageRendered = false; // Phase 5A — only stamp syncedCastVersion on a FRESH visual
    let imageNotice = '';      // Phase 6A — e.g. "Fal.ai skipped (HTTP 403) — Eco engine used"

    // Phase 6B — enginePref routing: 'ECO' forces the free engine, 'PRO' routes
    // through Fal/Pro first (with 6A fast-fail), 'EXTERNAL' never touches the visual.
    const imgOpts = { seed: opts.seed };
    if (opts.engineTier === 'ECO_FREE') imgOpts.forceEco = true;
    else if (opts.engineTier === 'PRO_PAID') imgOpts.forcePro = true;

    // forceImage regenerates even when scene.imageUrl exists; on AI failure the old image is preserved.
    // opts.skipVisual protects EXTERNAL/3rd-party assets — voice still regenerates below.
    if (!opts.skipVisual && (!imageUrl || opts.forceImage)) {
        const previousImageUrl = imageUrl;
        try {
            const img = await generateSceneImage(project, scene, req, imgOpts);
            imageUrl = img.imageUrl || previousImageUrl || '';
            imageProvider = img.providerUsed || imageProvider;
            if (img.notice) imageNotice = img.notice;
            if (img.imageUrl) imageRendered = true;
        } catch (e) {
            errors.push(`image: ${e.message}`);
            imageUrl = previousImageUrl || imageUrl;
        }
    }

    // forceAudio (explicit Re-render) always regenerates fresh TTS — never reuses cached audio.
    if (!audioUrl || opts.forceAudio) {
        try {
            const aud = await generateSceneAudio(project, scene, req, { voice: opts.voice, rate: opts.rate, pitch: opts.pitch });
            audioUrl = aud.audioUrl || audioUrl;
            audioProvider = aud.providerUsed || '';
            audioDurationSec = Number(aud.durationSec) || audioDurationSec;
        } catch (e) {
            errors.push(`audio: ${e.message}`);
        }
    }

    const hadImage = !!scene.imageUrl;
    const hadAudio = !!scene.audioUrl;
    const providerUsed = [
        imageProvider || (hadImage ? 'cached-image' : ''),
        audioProvider || (hadAudio ? 'cached-audio' : '')
    ].filter(Boolean).join('+');
    return {
        imageUrl,
        audioUrl,
        providerUsed,
        visualTier: visualTierFor(imageProvider || scene.providerUsed),
        audioTier: audioTierFor(audioProvider || ''),
        audioProviderUsed: audioProvider || '',
        audioDurationSec,
        syncedCastVersion: imageRendered ? (Number(project.castVersion) || 1) : (Number(scene.syncedCastVersion) || 0),
        notice: imageNotice,
        errorMessage: errors.join(' | ').slice(0, 1000),
        ok: !!(imageUrl || audioUrl)
    };
};

/**
 * Phase 4.5B — audio-only batch re-render: fresh TTS for every scene that has
 * voiceover/onScreenText, NEVER touching imageUrl/videoClipUrl. Respects the
 * shared render-cancel flag; preserves everything rendered before cancel.
 */
const renderVoicesAll = async (project, { voice = '', rate = 0, pitch = 0 } = {}, req) => {
    const queue = project.sceneQueue || [];
    let completedCount = 0;
    setRenderJob(project._id, { kind: 'render-voices', total: queue.length, done: 0 });
    try {
    for (let i = 0; i < queue.length; i++) {
        if (isRenderCancelled(project._id)) return { cancelled: true, completedCount };
        const scene = queue[i];
        const text = scene.voiceover || scene.onScreenText || '';
        if (!text.trim()) continue;
        try {
            scene.voice = voice || scene.voice || '';
            scene.rate = Number(rate) || scene.rate || 0;
            scene.pitch = Number(pitch) || scene.pitch || 0;
            const aud = await generateSceneAudio(project, scene, req, { voice: scene.voice, rate: scene.rate, pitch: scene.pitch });
            scene.audioUrl = aud.audioUrl || scene.audioUrl || '';
            scene.audioProviderUsed = aud.providerUsed || '';
            scene.audioTier = audioTierFor(aud.providerUsed || '');
            scene.audioDurationSec = Number(aud.durationSec) || 0;
            scene.errorMessage = String(scene.errorMessage || '').replace(/audio:[^|]*/g, '').replace(/\s*\|\s*(?=\||$)/g, '').trim();
            await persistScene(project._id, i, scene);
            completedCount++;
        } catch (e) {
            console.warn(`⚠️ Spark render-voices scene ${i + 1} failed:`, e.message);
        }
        setRenderJob(project._id, { kind: 'render-voices', total: queue.length, done: i + 1, currentIdx: i }); // Phase 6A — live progress per scene
        await new Promise(r => setTimeout(r, 900)); // polite delay between TTS calls
    }
    return { cancelled: false, completedCount };
    } finally { clearRenderJob(project._id); }
};

module.exports = { renderSceneAssets, renderVoicesAll, cancelRender, isRenderCancelled, clearRenderCancel, setRenderJob, clearRenderJob, visualTierFor, audioTierFor, persistScene };
