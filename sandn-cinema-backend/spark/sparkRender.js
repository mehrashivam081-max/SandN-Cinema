const { generateSceneImage, generateSceneAudio } = require('./sparkMedia');

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 Scene Render Pipeline
// Combines Project Bible + scene prompt -> 9:16 image + MP3 voiceover.
// ==========================================

const renderSceneAssets = async (project, scene = {}, req, opts = {}) => {
    const errors = [];
    let imageUrl = scene.imageUrl || '';
    let audioUrl = scene.audioUrl || '';
    let imageProvider = scene.providerUsed ? String(scene.providerUsed).split('+')[0] : '';
    let audioProvider = '';

    // forceImage regenerates even when scene.imageUrl exists; on AI failure the old image is preserved.
    if (!imageUrl || opts.forceImage) {
        const previousImageUrl = imageUrl;
        try {
            const img = await generateSceneImage(project, scene, req, { seed: opts.seed });
            imageUrl = img.imageUrl || previousImageUrl || '';
            imageProvider = img.providerUsed || imageProvider;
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
        errorMessage: errors.join(' | ').slice(0, 1000),
        ok: !!(imageUrl || audioUrl)
    };
};

module.exports = { renderSceneAssets };
