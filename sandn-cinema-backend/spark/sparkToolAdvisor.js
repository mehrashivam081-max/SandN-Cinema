const { buildVisualPrompt, sceneCast } = require('./sparkMedia');

// ==========================================
// ✨ SNEVIO SPARK — Phase 5B Tool Advisor
// Deterministic (₹0, zero-LLM) per-scene blueprint compiler:
// same-face image prompts, 5s timecoded video prompts, voice cues,
// and smart in-app vs 3rd-party tool recommendations.
// ==========================================

const UI_SCENE_RE = /phone|screen|app\b|qr|dashboard|interface|\bui\b|notification|whatsapp|instagram/i;
const HERO_SCENE_RE = /hero|dialogue|emotional|reaction|close.?up|speech|interview|proposal|dance|celebrat/i;

// Resolve the scene's tagged cast members (same logic the image engine uses).
const taggedCharacters = (project, scene = {}) => {
    const { tagged } = sceneCast(project, scene);
    return tagged.map(c => ({
        key: c.key, name: c.name, role: c.role, faceMode: c.faceMode || 'AUTO',
        refImageUrl: c.refImageUrl || '', appearanceDesc: c.appearanceDesc || ''
    }));
};

// Dedicated prompt for external face-reference tools (Whisk / Nano Banana / Fal Kontext / Kling Ref).
const buildSameFacePrompt = (project, scene = {}, chars = []) => {
    const finalImagePrompt = buildVisualPrompt(project, scene);
    if (!chars.length) return { sameFaceImagePrompt: finalImagePrompt, hasFaceRef: false };
    const names = chars.map(c => `${c.name || 'character'} (${String(c.appearanceDesc || 'consistent look').slice(0, 120)})`).join(' and ');
    const setting = String(scene.visualPrompt || scene.onScreenText || 'cinematic moment').replace(/\s+/g, ' ').trim().slice(0, 300);
    const sameFaceImagePrompt =
        `Use the attached reference photo(s) to preserve the exact facial identity, eyes, jawline, expression, and natural skin tone of ${names}. ` +
        `Depict: ${setting}. Maintain 9:16 vertical framing, single-frame composition, no text/UI, realistic cinematic lighting, photorealistic, no collage.`;
    return { sameFaceImagePrompt, hasFaceRef: chars.some(c => c.faceMode === 'MANUAL' && c.refImageUrl) };
};

// Clean 5-second timecoded video prompt from motionPrompt/visualPrompt + dialogue tone.
const buildVideoMotionPrompt = (scene = {}) => {
    const motion = String(scene.motionPrompt || scene.visualPrompt || 'subtle natural motion, gentle camera push-in').replace(/\s+/g, ' ').trim();
    const dialogue = String(scene.voiceover || scene.onScreenText || '').replace(/\s+/g, ' ').trim();
    const tone = dialogue ? ` Dialogue tone: warm, natural, conversational${/[!?]/.test(dialogue) ? ' with emphasis' : ''}.` : '';
    return `[0–2.5s] Opening beat — ${motion}.${tone} [2.5–5s] Reaction + camera move — subject reacts naturally, subtle parallax/bokeh shift, eyes engage lens. Sound: soft room tone, gentle foley, cinematic whoosh on camera move.`;
};

// Smart recommendation — deterministic rules, ordered by priority.
const recommendTool = (project, scene = {}, chars = []) => {
    const visual = `${scene.visualPrompt || ''} ${scene.onScreenText || ''}`;
    const manualFaces = chars.filter(c => c.faceMode === 'MANUAL' && c.refImageUrl);
    if (UI_SCENE_RE.test(visual)) {
        return {
            category: 'ui-screen', tone: 'warn',
            label: '🎬 Real clip / graphic',
            bestInApp: 'Real Screen Recording (🎬 Clip)',
            bestExternal: ['Screen Recorder', 'Canva', 'Ideogram'],
            reason: 'AI image models garble phone screens & UI text — a real clip or graphic gives crisp results.'
        };
    }
    if (manualFaces.length > 0) {
        return {
            category: 'same-face', tone: 'cast',
            label: '🔒 Same-face reference AI',
            bestInApp: 'Snevio Pro (FLUX Kontext)',
            bestExternal: ['Google Whisk', 'Nano Banana', 'Fal Kontext', 'Kling Ref'],
            reason: 'Exact face matching requires reference-based AI (Eco text-to-image cannot copy a specific face).'
        };
    }
    if (HERO_SCENE_RE.test(visual) || manualFaces.length || (scene.motionPrompt || '').length > 30) {
        return {
            category: 'hero-motion', tone: 'pro',
            label: '✨ Motion / video model',
            bestInApp: 'Snevio Pro (Wan / Kling I2V)',
            bestExternal: ['Google Flow (Veo 3.1)', 'Kling', 'Seedance', 'Fal Free H3 Max'],
            reason: 'Timecoded micro-actions and realistic expressions work best in native motion/video models.'
        };
    }
    return {
        category: 'broll', tone: 'eco',
        label: '🌱 Free AI visual',
        bestInApp: 'Snevio Free (Eco — Cloudflare AI)',
        bestExternal: ['Real Studio B-Roll', 'Cloudflare AI'],
        reason: '₹0 Cloudflare AI delivers strong lighting and mood here — save Pro credits for hero shots.'
    };
};

// Full per-scene blueprint — single source of truth for in-app + 3rd-party workflows.
const buildSceneBlueprint = (project, scene = {}) => {
    const chars = taggedCharacters(project, scene);
    const { sameFaceImagePrompt, hasFaceRef } = buildSameFacePrompt(project, scene, chars);
    return {
        sceneNumber: scene.sceneNumber || 0,
        taggedCharacters: chars,
        finalImagePrompt: buildVisualPrompt(project, scene),
        sameFaceImagePrompt,
        hasFaceRef,
        videoMotionPrompt: buildVideoMotionPrompt(scene),
        voiceover: String(scene.voiceover || ''),
        audioUrl: scene.audioUrl || '',
        recommendation: recommendTool(project, scene, chars)
    };
};

// Attach computed blueprints to a project object (lean .lean() docs).
const attachBlueprints = (project) => {
    if (!project) return project;
    const plain = typeof project.toObject === 'function' ? project.toObject() : project;
    plain.sceneBlueprints = (plain.sceneQueue || []).map(s => buildSceneBlueprint(plain, s));
    return plain;
};

module.exports = { buildSceneBlueprint, attachBlueprints, taggedCharacters, buildSameFacePrompt, buildVideoMotionPrompt, recommendTool };
