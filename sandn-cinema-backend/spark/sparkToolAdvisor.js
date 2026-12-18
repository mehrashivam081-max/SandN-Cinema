const { buildVisualPrompt, sceneCast } = require('./sparkMedia');

// ==========================================
// ✨ SNEVIO SPARK — Phase 6B Tool Advisor
// Deterministic (₹0, zero-LLM) per-scene blueprint compiler:
// dynamic-duration timeline, tool-adaptive keyframe/video prompts,
// shot-spec weaving, continuity anchor, and hybrid engine routing.
// ==========================================

const UI_SCENE_RE = /phone|screen|app\b|qr|dashboard|interface|\bui\b|notification|whatsapp|instagram/i;
const HERO_SCENE_RE = /hero|dialogue|emotional|reaction|close.?up|speech|interview|proposal|dance|celebrat/i;
const SHOT_SPEC_KEYS = ['framing', 'angle', 'movement', 'lens', 'lighting', 'microAction', 'mood'];

const clean = (v, max = 300) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

// ---------- Phase 6B: dynamic duration estimation ----------
// Real audio duration wins; otherwise estimate from voiceover word count.
const estimateSceneDurationSec = (scene = {}) => {
    const audio = Number(scene.audioDurationSec) || 0;
    if (audio > 0) return Math.max(3, round1(audio));
    const words = clean(scene.voiceover || scene.onScreenText || '').split(' ').filter(Boolean).length;
    if (words > 0) return Math.max(4, Math.min(12, Math.round(words / 2.4)));
    const declared = Number(scene.durationSec) || 0;
    return declared > 0 ? declared : 5;
};

// Contiguous [startSec, endSec] timeline across the whole scene queue.
const computeReelDuration = (scenes = []) => {
    const list = Array.isArray(scenes) ? scenes : [];
    const perSceneSecs = list.map(estimateSceneDurationSec);
    const timeline = [];
    let cursor = 0;
    perSceneSecs.forEach((d, i) => {
        timeline.push({ sceneNumber: list[i]?.sceneNumber || i + 1, startSec: round1(cursor), endSec: round1(cursor + d), durationSec: d });
        cursor += d;
    });
    return { totalSec: round1(cursor), perSceneSecs, timeline };
};

// Resolve the scene's tagged cast members (same logic the image engine uses).
const taggedCharacters = (project, scene = {}) => {
    const { tagged } = sceneCast(project, scene);
    return tagged.map(c => ({
        key: c.key, name: c.name, role: c.role, faceMode: c.faceMode || 'AUTO',
        refImageUrl: c.refImageUrl || '', appearanceDesc: c.appearanceDesc || ''
    }));
};

// Phase 6B — normalize a scene.shotSpec object (all-optional strings).
const normShotSpec = (s = {}) => Object.fromEntries(SHOT_SPEC_KEYS.map(k => [k, clean(s?.[k] ?? s?.shotSpec?.[k], 220)]));

// ---------- Smart recommendation — deterministic rules, ordered by priority. ----------
// Returns category/tone/label/tools/reason + Phase 6B effectiveEngine hint.
const recommendTool = (project, scene = {}, chars = []) => {
    const visual = `${scene.visualPrompt || ''} ${scene.onScreenText || ''}`;
    const manualFaces = chars.filter(c => c.faceMode === 'MANUAL' && c.refImageUrl);
    const isPro = project?.tier === 'PRO_PAID';
    if (UI_SCENE_RE.test(visual)) {
        return {
            category: 'ui-screen', tone: 'warn',
            label: '🎬 Real clip / graphic',
            bestInApp: 'Real Screen Recording (🎬 Clip)',
            bestExternal: ['Screen Recorder', 'Canva', 'Ideogram v3'],
            reason: 'AI image models garble phone screens & UI text — a real clip or graphic gives crisp results.',
            effectiveEngine: 'EXTERNAL'
        };
    }
    if (manualFaces.length > 0) {
        return {
            category: 'same-face', tone: 'cast',
            label: '🔒 Same-face reference AI',
            bestInApp: 'Snevio Pro (FLUX Kontext)',
            bestExternal: ['Google Whisk', 'Nano Banana', 'Fal Kontext', 'Kling Ref'],
            reason: 'Exact face matching requires reference-based AI (Eco text-to-image cannot copy a specific face).',
            effectiveEngine: isPro ? 'PRO' : 'EXTERNAL'
        };
    }
    if (HERO_SCENE_RE.test(visual) || (scene.motionPrompt || '').length > 30) {
        return {
            category: 'hero-motion', tone: 'pro',
            label: '✨ Motion / video model',
            bestInApp: 'Snevio Pro (Wan / Kling I2V)',
            bestExternal: ['Google Flow (Veo 3.1)', 'Kling', 'Seedance', 'Fal Wan I2V'],
            reason: 'Timecoded micro-actions and realistic expressions work best in native motion/video models.',
            effectiveEngine: isPro ? 'PRO' : 'ECO'
        };
    }
    return {
        category: 'broll', tone: 'eco',
        label: '🌱 Free AI visual',
        bestInApp: 'Snevio Free (Eco — Cloudflare AI)',
        bestExternal: ['Real Studio B-Roll', 'Cloudflare AI'],
        reason: '₹0 Cloudflare AI delivers strong lighting and mood here — save Pro credits for hero shots.',
        effectiveEngine: 'ECO' // B-roll stays Eco even on Pro — never waste credits
    };
};

// ---------- Phase 6B: shot-spec aware prompt builders ----------

const shotSpecLine = (spec = {}) => {
    const parts = [
        spec.framing && `framing: ${spec.framing}`,
        spec.angle && `camera angle: ${spec.angle}`,
        spec.lens && `lens: ${spec.lens}`,
        spec.lighting && `lighting: ${spec.lighting}`,
        spec.mood && `mood: ${spec.mood}`,
        spec.microAction && `micro-action: ${spec.microAction}`,
        spec.movement && `camera move: ${spec.movement}`
    ].filter(Boolean);
    return parts.length ? ` Shot direction — ${parts.join('; ')}.` : '';
};

// Dedicated prompt for external face-reference tools — tool-adaptive: weaves
// shotSpec + continuityAnchor + identity-preservation instructions.
const buildSameFacePrompt = (project, scene = {}, chars = [], spec = {}) => {
    const finalImagePrompt = buildVisualPrompt(project, scene);
    const anchor = clean(project?.cinemaConfig?.continuityAnchor, 400);
    const shot = shotSpecLine(spec);
    const cont = anchor ? ` Continuity: ${anchor}.` : '';
    if (!chars.length) {
        return { sameFaceImagePrompt: `${finalImagePrompt}${shot}${cont}`, hasFaceRef: false };
    }
    const names = chars.map(c => `${c.name || 'character'} (${String(c.appearanceDesc || 'consistent look').slice(0, 120)})`).join(' and ');
    const setting = String(scene.visualPrompt || scene.onScreenText || 'cinematic moment').replace(/\s+/g, ' ').trim().slice(0, 300);
    const manual = chars.some(c => c.faceMode === 'MANUAL' && c.refImageUrl);
    const identity = manual
        ? `Use the attached reference photo(s) to preserve the exact facial identity, eyes, jawline, expression, and natural skin tone of ${names}. `
        : `Keep ${names} visually consistent with their described look across the whole reel. `;
    const sameFaceImagePrompt =
        identity +
        `Depict: ${setting}.${shot}${cont} Maintain 9:16 vertical framing, single-frame composition, no text/UI, realistic cinematic lighting, photorealistic, no collage.`;
    return { sameFaceImagePrompt, hasFaceRef: manual };
};

// UI/graphic scenes get a layout/typography-tuned keyframe prompt instead.
const buildUiImagePrompt = (project, scene = {}, spec = {}) => {
    const base = buildVisualPrompt(project, scene);
    const shot = shotSpecLine(spec);
    const anchor = clean(project?.cinemaConfig?.continuityAnchor, 400);
    const cont = anchor ? ` Continuity: ${anchor}.` : '';
    return `${base}${shot}${cont} Compose for crisp screen/UI readability: clean layout, balanced negative space, realistic device bezel, no garbled glyphs, 9:16 vertical.`;
};

// Phase 6B — dynamic-duration video clip prompt: real scene durationSec split into
// natural beats (~3s each), incorporating movement + microAction + dialogue cue + sound.
const buildVideoMotionPrompt = (scene = {}, spec = {}) => {
    const dur = Math.max(3, Number(scene.durationSec) || estimateSceneDurationSec(scene));
    const motion = String(spec.movement || scene.motionPrompt || 'subtle natural motion, gentle camera push-in').replace(/\s+/g, ' ').trim();
    const micro = clean(spec.microAction, 160);
    const dialogue = String(scene.voiceover || scene.onScreenText || '').replace(/\s+/g, ' ').trim();
    const mood = clean(spec.mood, 80);
    const tone = dialogue ? ` Dialogue tone: warm, natural, conversational${/[!?]/.test(dialogue) ? ' with emphasis' : ''}${mood ? `, mood: ${mood}` : ''}.` : (mood ? ` Mood: ${mood}.` : '');

    // Natural beats: ~3s each, capped at 4 beats; last beat absorbs remainder.
    const beats = [];
    const n = Math.min(4, Math.max(2, Math.ceil(dur / 3)));
    const step = dur / n;
    for (let i = 0; i < n; i++) {
        const a = Math.round(i * step * 10) / 10;
        const b = i === n - 1 ? Math.round(dur * 10) / 10 : Math.round((i + 1) * step * 10) / 10;
        beats.push(`[${a}–${b}s]`);
    }
    const mid = beats[Math.floor(beats.length / 2)] || beats[0];
    const last = beats[beats.length - 1];
    const first = beats[0];

    const actionText = micro ? `${motion}; ${micro}` : motion;
    return `${first} Opening beat — ${actionText}.${tone} ${mid} Mid beat — subject continues naturally, ${micro ? `${micro}; ` : ''}subtle parallax/bokeh shift, eyes engage lens. ${last} Closing beat — reaction lands, gentle settle, hold the emotion. Sound: soft room tone, gentle foley, cinematic whoosh on camera move.`;
};

// ---------- Full per-scene blueprint ----------
const buildSceneBlueprint = (project, scene = {}, timing = {}) => {
    const chars = taggedCharacters(project, scene);
    const spec = normShotSpec(scene?.shotSpec || {});
    const rec = recommendTool(project, scene, chars);
    // Per-scene enginePref overrides the blueprint's automatic recommendation.
    const pref = ['AUTO', 'ECO', 'PRO', 'EXTERNAL'].includes(scene?.enginePref) ? scene.enginePref : 'AUTO';
    const effectiveEngine = pref === 'AUTO' ? rec.effectiveEngine : pref;
    const isUi = rec.category === 'ui-screen';
    const { sameFaceImagePrompt, hasFaceRef } = isUi
        ? { sameFaceImagePrompt: buildUiImagePrompt(project, scene, spec), hasFaceRef: false }
        : buildSameFacePrompt(project, scene, chars, spec);
    const dur = timing.durationSec || estimateSceneDurationSec(scene);
    return {
        sceneNumber: scene.sceneNumber || 0,
        taggedCharacters: chars,
        shotSpec: spec,
        enginePref: pref,
        effectiveEngine,
        durationSec: dur,
        startSec: timing.startSec ?? null,
        endSec: timing.endSec ?? null,
        finalImagePrompt: buildVisualPrompt(project, scene),
        sameFaceImagePrompt,
        hasFaceRef,
        // Beats must match the SAME resolved duration shown in the blueprint/timeline.
        videoMotionPrompt: buildVideoMotionPrompt({ ...scene, durationSec: dur }, spec),
        voiceover: String(scene.voiceover || ''),
        audioUrl: scene.audioUrl || '',
        recommendation: rec
    };
};

// Build blueprints for the whole queue with a shared contiguous timeline.
const buildSceneBlueprints = (project) => {
    const plain = typeof project?.toObject === 'function' ? project.toObject() : (project || {});
    const { timeline } = computeReelDuration(plain.sceneQueue || []);
    return (plain.sceneQueue || []).map((s, i) => buildSceneBlueprint(plain, s, timeline[i] || {}));
};

// Attach computed blueprints to a project object (lean .lean() docs).
const attachBlueprints = (project) => {
    if (!project) return project;
    const plain = typeof project.toObject === 'function' ? project.toObject() : project;
    plain.sceneBlueprints = buildSceneBlueprints(plain);
    return plain;
};

module.exports = {
    buildSceneBlueprint, buildSceneBlueprints, attachBlueprints, taggedCharacters,
    buildSameFacePrompt, buildUiImagePrompt, buildVideoMotionPrompt,
    recommendTool, estimateSceneDurationSec, computeReelDuration, normShotSpec, SHOT_SPEC_KEYS
};
