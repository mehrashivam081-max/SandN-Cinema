// ==========================================
// ✨ SNEVIO SPARK — Sprint 1 Readiness State Machine
// Single source of truth for "is this scene/project actually ready?"
// READY = visual (image OR clip) AND audio. Fixes false "4/4 Ready" badges.
// ==========================================

export const hasVisual = (scene) => Boolean(scene?.imageUrl || scene?.videoClipUrl);
export const hasAudio = (scene) => Boolean(scene?.audioUrl);
export const isSceneReady = (scene) => hasVisual(scene) && hasAudio(scene);

/**
 * @param {Array} scenes - project.sceneQueue
 * @returns {{ total, readyCount, visualCount, audioCount, missingVisualScenes, missingAudioScenes, allReady }}
 */
export const getProjectReadiness = (scenes = []) => {
    const list = Array.isArray(scenes) ? scenes : [];
    let readyCount = 0, visualCount = 0, audioCount = 0;
    const missingVisualScenes = [];
    const missingAudioScenes = [];
    list.forEach((s, i) => {
        const num = s?.sceneNumber || i + 1;
        const v = hasVisual(s), a = hasAudio(s);
        if (v) visualCount++; else missingVisualScenes.push(num);
        if (a) audioCount++; else missingAudioScenes.push(num);
        if (v && a) readyCount++;
    });
    return {
        total: list.length,
        readyCount,
        visualCount,
        audioCount,
        missingVisualScenes,
        missingAudioScenes,
        allReady: list.length > 0 && readyCount === list.length
    };
};

/** Short label for badges, e.g. "2/4 Ready · 3 Visuals · 4 Audio" */
export const readinessLabel = (r) => {
    if (!r || !r.total) return '0 scenes';
    return `${r.readyCount}/${r.total} Ready · ${r.visualCount} Visual${r.visualCount === 1 ? '' : 's'} · ${r.audioCount} Audio`;
};
