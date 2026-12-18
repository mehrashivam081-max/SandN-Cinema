import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import SparkVoicePicker from './SparkVoicePicker';
import SparkBrandAssetsModal from './SparkBrandAssetsModal';
import SparkCastPanel from './SparkCastPanel';
import SparkExportPanel from './SparkExportPanel';
import SparkSceneExternalGuide, { SparkExternalGuideDrawer } from './SparkSceneExternalGuide';
import SparkDirectorPromptBox from './SparkDirectorPromptBox';
import SparkErrorBoundary from './SparkErrorBoundary';
import { getProjectReadiness, readinessLabel } from './sparkReadiness';
import { sparkToast } from './SparkToast';
import { downloadSparkAsset } from './sparkDownload';

// ==========================================
// ✨ SNEVIO SPARK — Scene Assets + Queue Editor + Storyboard Preview
// 9:16 keyframes, MP3 voiceovers, inline scene editing, reorder/add/delete, preview player.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';
// Phase 6B — mirror of backend estimateSceneDurationSec for the mini-timeline.
const estimateSec = (s = {}) => {
    const audio = Number(s.audioDurationSec) || 0;
    if (audio > 0) return Math.max(3, Math.round(audio * 10) / 10);
    const words = String(s.voiceover || s.onScreenText || '').split(' ').filter(Boolean).length;
    if (words > 0) return Math.max(4, Math.min(12, Math.round(words / 2.4)));
    const declared = Number(s.durationSec) || 0;
    return declared > 0 ? declared : 5;
};
const ENGINE_LABEL = { AUTO: 'Auto', ECO: 'Eco ₹0', PRO: 'Pro', EXTERNAL: '3rd-Party' };
const ENGINE_TONE = { AUTO: '#9aa', ECO: '#7ee2a8', PRO: '#f5d97a', EXTERNAL: '#b79cff' };
const blankScene = (n) => ({
    sceneNumber: n, durationSec: 6, visualType: 'CINEMATIC_BROLL',
    onScreenText: '', voiceover: '', visualPrompt: '', motionPrompt: '', status: 'pending',
    assetUrl: '', imageUrl: '', videoClipUrl: '', videoProviderUsed: '', videoStatus: 'IDLE', videoErrorMessage: '',
    characterKeys: [],
    audioUrl: '', errorMessage: '', providerUsed: '', voice: '', rate: 0, pitch: 0
});

const SparkSceneAssets = ({ project, sparkBase, getToken, onChanged, onBusyChange, onExportBusy, exportBusy = false, focus = 'all', jobLocked = false, activeJob = null, setActiveJob, onGoToStep4 }) => {
    const [busy, setBusy] = useState({});
    const [message, setMessage] = useState('');
    const [voiceOpts, setVoiceOpts] = useState({ voice: '', rate: 0, pitch: 0 });
    const [uploadIdx, setUploadIdx] = useState(null);
    const [clipIdx, setClipIdx] = useState(null);
    const [overwriteImages, setOverwriteImages] = useState(false);
    const [brandModal, setBrandModal] = useState(null);   // sceneIndex number | 'library' | null
    const [castModal, setCastModal] = useState(false);    // pre-render cast review modal
    const [lockPick, setLockPick] = useState(null);       // sceneIdx whose "lock face" picker is open
    const [animSet, setAnimSet] = useState({});           // sceneIdx -> true while AI video generating
    const [animateAllBusy, setAnimateAllBusy] = useState(false);
    const [voicePreviewBusy, setVoicePreviewBusy] = useState(false);
    const [cardMenu, setCardMenu] = useState(null);       // `${idx}:replace` | `${idx}:more` popover
    const [guideIdx, setGuideIdx] = useState(null);       // Sprint 2 — shared 3rd-party slide-over drawer scene
    const [errOpen, setErrOpen] = useState({});           // sceneIdx -> bool (Details ▾ toggle)
    const [i2vDismissed, setI2vDismissed] = useState({}); // Phase 6A — sceneIdx -> bool (dismissed amber I2V chip)
    const [flashIdx, setFlashIdx] = useState(null);      // Phase 6B — mini-timeline click highlight
    const [engineBusy, setEngineBusy] = useState({});    // Phase 6B — sceneIdx -> true while enginePref PUT in flight
    const [voiceOpen, setVoiceOpen] = useState(false);    // Phase 6A — collapsible Neural Voice section
    const [directorOpen, setDirectorOpen] = useState(false); // Phase 6A — collapsible Cinema Director section
    const [editingIdx, setEditingIdx] = useState(null);
    const [draft, setDraft] = useState(null);
    const [previewIdx, setPreviewIdx] = useState(null); // null = player closed
    const [playing, setPlaying] = useState(false);
    const [blueprints, setBlueprints] = useState([]);   // Phase 5B — computed per-scene prompts/tools
    const imageInputRef = useRef(null);
    const clipInputRef = useRef(null);
    const audioRef = useRef(null);
    const timerRef = useRef(null);
    const busyCount = useRef(0);
    const scenes = project?.sceneQueue || [];
    const isPro = project?.tier === 'PRO_PAID';
    const castChars = Array.isArray(project?.characters) ? project.characters : [];
    const charByKey = Object.fromEntries(castChars.map(c => [c.key, c]));
    // NOTE: `if (!scenes.length) return null` must stay BELOW all hooks (Phase 5C hooks-order fix).

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });
    const flash = (msg, isErr = false) => { setMessage(msg); setTimeout(() => setMessage(''), 5000); };
    const anyBusy = Object.keys(busy).length > 0 || !!exportBusy;
    const locked = anyBusy || !!jobLocked || !!activeJob; // Phase 5A — global lock: ANY job anywhere locks everything

    // focus='cast' | 'scenes' | 'export' | 'all' — step-by-step vs all-in-one layouts
    const showCast = focus === 'all' || focus === 'cast';
    const showScenes = focus === 'all' || focus === 'scenes';
    const showExport = focus === 'all' || focus === 'export';

    // ---------- busy wrapper (reports render activity to hub) ----------
    const withBusy = async (key, value, fn) => {
        busyCount.current += 1;
        onBusyChange?.(true);
        setBusy(prev => ({ ...prev, [key]: value }));
        try { await fn(); }
        finally {
            setBusy(prev => { const n = { ...prev }; delete n[key]; return n; });
            busyCount.current -= 1;
            if (busyCount.current <= 0) { busyCount.current = 0; onBusyChange?.(false); }
        }
    };

    // ---------- render / upload ----------
    const renderScene = (idx) => withBusy(idx, 'scene', async () => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/render`, voiceOpts, { headers: auth() });
            if (res.data.success) { flash(`✅ Scene ${idx + 1} ready`); sparkToast(`Scene ${idx + 1} rendered`, 'success'); await onChanged?.(); }
            else flash(res.data.message || 'Scene render failed', true);
        } catch (e) { flash(e.response?.data?.message || 'Scene render failed', true); }
    });

    // Real batch cancel — backend stops the loop after the current scene.
    const cancelBatch = async () => {
        try {
            await axios.post(`${sparkBase}/projects/${project._id}/render-cancel`, {}, { headers: auth() });
            sparkToast('🛑 Cancel sent — finishing current scene, rest preserved', 'info');
        } catch (e) { sparkToast(e.response?.data?.message || 'Cancel failed', 'error'); }
    };

    const doRenderAll = () => withBusy('all', 'all', async () => {
        setActiveJob?.({ type: 'render-all', label: `Rendering scenes… (0/${scenes.length} done)`, cancelFn: cancelBatch });
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/render-all`, { ...voiceOpts, forceImages: overwriteImages }, { headers: auth() });
            flash(res.data.message || 'Render all finished');
            sparkToast(res.data.cancelled ? '🛑 Render cancelled — finished scenes kept' : '🎞️ Render all finished', res.data.cancelled ? 'info' : 'success');
            await onChanged?.();
        } catch (e) { flash(e.response?.data?.message || 'Render all failed', true); }
        finally { setActiveJob?.(null); }
    });

    // Audio-only batch re-render — never touches imageUrl/videoClipUrl.
    const renderVoicesAll = () => withBusy('voices', 'voices', async () => {
        setActiveJob?.({ type: 'render-voices', label: 'Re-rendering all voiceovers…', cancelFn: cancelBatch });
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/render-voices`, voiceOpts, { headers: auth() });
            flash(res.data.message || 'Voices refreshed');
            sparkToast(res.data.cancelled ? '🛑 Voice render cancelled' : '🔊 All voiceovers refreshed — images untouched', res.data.cancelled ? 'info' : 'success');
            await onChanged?.();
        } catch (e) { flash(e.response?.data?.message || 'Voice re-render failed', true); }
        finally { setActiveJob?.(null); }
    });

    // 2–3s neural voice sample for the current picker settings.
    const previewVoice = async () => {
        setVoicePreviewBusy(true);
        try {
            const res = await axios.post(`${sparkBase}/voice-preview`, { ...voiceOpts, language: project?.projectBible?.language || 'hinglish' }, { headers: auth() });
            const url = res.data?.data?.url;
            if (url) { const a = new Audio(url); a.play().catch(() => {}); sparkToast(`🔊 Preview: ${res.data.data.voice || voiceOpts.voice || 'default voice'}`, 'success'); }
            else sparkToast('Voice preview unavailable', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Voice preview failed', 'error'); }
        finally { setVoicePreviewBusy(false); }
    };

    // Phase 4.5 — pre-render cast check: first bulk render opens the cast review modal.
    const renderAll = () => {
        if (!project?.castReviewed) { setCastModal(true); return; }
        doRenderAll();
    };

    // Lock this scene's generated face onto a cast member (Pro Kontext identity reuse).
    const lockSceneFace = async (sceneIdx, charKey) => {
        const scene = scenes[sceneIdx];
        if (!scene?.imageUrl || !charKey) return;
        setLockPick(null);
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/characters/${encodeURIComponent(charKey)}/upload-face`, { refImageUrl: scene.imageUrl }, { headers: auth() });
            if (res.data.success) { sparkToast(`🔒 Scene ${sceneIdx + 1} face locked to cast`, 'success'); await onChanged?.(); }
            else sparkToast(res.data.message || 'Face lock failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Face lock failed', 'error'); }
    };

    // Voice-only re-render: fresh TTS, keeps existing image/clip untouched.
    const renderVoiceOnly = (idx) => withBusy(`vo-${idx}`, 'voice', async () => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/render`, { ...voiceOpts, forceImage: false, forceAudio: true }, { headers: auth() });
            if (res.data.success) { flash(`✅ Scene ${idx + 1} voiceover refreshed`); sparkToast(`🔊 Scene ${idx + 1} voice refreshed`, 'success'); await onChanged?.(); }
            else flash(res.data.message || 'Voice render failed', true);
        } catch (e) { flash(e.response?.data?.message || 'Voice render failed', true); }
    });

    const uploadSceneClip = (idx, file, external = false) => {
        if (!file) return;
        withBusy(`clip-${idx}`, 'clip', async () => {
            try {
                const fd = new FormData();
                fd.append('file', file);
                if (external) fd.append('externalSource', 'true');
                const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/upload-clip`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
                if (res.data.success) { flash(`✅ Scene ${idx + 1} video clip uploaded`); sparkToast('🎬 Scene clip uploaded', 'success'); await onChanged?.(); }
                else flash(res.data.message || 'Clip upload failed', true);
            } catch (e) { flash(e.response?.data?.message || 'Clip upload failed', true); }
        });
    };

    const uploadSceneImage = (idx, file, external = false) => {
        if (!file) return;
        withBusy(`up-${idx}`, 'upload', async () => {
            try {
                const fd = new FormData();
                fd.append('file', file);
                if (external) fd.append('externalSource', 'true');
                const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/upload-image`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
                if (res.data.success) { flash(`✅ Scene ${idx + 1} image uploaded`); sparkToast('🖼️ Scene image uploaded', 'success'); await onChanged?.(); }
                else flash(res.data.message || 'Image upload failed', true);
            } catch (e) { flash(e.response?.data?.message || 'Image upload failed', true); }
        });
    };

    // ---------- queue editing (atomic PATCH, PUT fallback for CORS) ----------
    const apiUpdate = async (body) => axios.put(`${sparkBase}/projects/${project._id}`, body, { headers: auth() });

    const saveQueue = async (queue) => {
        const renumbered = queue.map((s, i) => ({ ...s, sceneNumber: i + 1 }));
        try {
            const res = await apiUpdate({ sceneQueue: renumbered });
            if (res.data?.success) { await onChanged?.(); return true; }
            flash(res.data?.message || 'Scene save failed', true);
        } catch (e) { flash(e.response?.data?.message || 'Scene save failed', true); }
        return false;
    };

    const moveScene = async (i, dir) => {
        const j = i + dir;
        if (j < 0 || j >= scenes.length || anyBusy) return;
        const q = [...scenes]; [q[i], q[j]] = [q[j], q[i]];
        await saveQueue(q);
    };

    const deleteScene = async (i) => {
        if (anyBusy) return;
        const q = scenes.filter((_, idx) => idx !== i);
        if (await saveQueue(q)) sparkToast(`🗑️ Scene ${i + 1} deleted`, 'info');
    };

    const addScene = async () => {
        if (anyBusy) return;
        if (await saveQueue([...scenes, blankScene(scenes.length + 1)])) sparkToast('➕ Scene added', 'success');
    };

    const startEdit = (i) => { setEditingIdx(i); setDraft({ ...scenes[i] }); };
    const cancelEdit = () => { setEditingIdx(null); setDraft(null); };
    const saveEdit = async () => {
        if (!draft) return;
        const q = scenes.map((s, idx) => idx === editingIdx ? { ...s, ...draft, sceneNumber: idx + 1 } : s);
        if (await saveQueue(q)) { cancelEdit(); sparkToast('💾 Scene saved', 'success'); }
    };

    // ---------- Phase 4: Fal.ai I2V animation ----------
    const animateScene = async (idx) => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/animate`, {}, { headers: auth() });
            if (res.data.success) {
                sparkToast(`✨ Animating scene ${idx + 1}… (Pro credits)`, 'success');
                setAnimSet(prev => ({ ...prev, [idx]: true }));
            } else sparkToast(res.data.message || 'Animate failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Animate failed', 'error'); }
    };

    const animateAll = async () => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/animate-all`, {}, { headers: auth() });
            if (res.data.success) {
                sparkToast('✨ Animating all scenes — this can take several minutes', 'success');
                setAnimateAllBusy(true);
            } else sparkToast(res.data.message || 'Animate all failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Animate all failed', 'error'); }
    };

    // Phase 5B — fetch computed scene blueprints (₹0, deterministic).
    // Phase 5C — keyed on a content signature so render-all asset polls don't fire a GET per scene.
    const bpSig = scenes.map(s => `${s.visualPrompt}|${s.motionPrompt}|${s.voiceover}|${(s.characterKeys || []).join(',')}|${JSON.stringify(s.shotSpec || {})}|${s.enginePref || ''}`).join('~');
    useEffect(() => {
        if (!project?._id || !scenes.length) { setBlueprints([]); return; }
        let alive = true;
        axios.get(`${sparkBase}/projects/${project._id}`, { headers: { Authorization: `Bearer ${getToken()}` } })
            .then(res => { if (alive && res.data?.data?.sceneBlueprints) setBlueprints(res.data.data.sceneBlueprints); })
            .catch(() => {});
        return () => { alive = false; }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project?._id, project?.castVersion, bpSig, scenes.length]);

    // Poll project while any animation is in flight; settle statuses as they land.
    useEffect(() => {
        if (!Object.keys(animSet).length && !animateAllBusy) return;
        const t = setInterval(() => { onChanged?.(); }, 3500);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [animSet, animateAllBusy, project?._id]);

    useEffect(() => {
        const q = project?.sceneQueue || [];
        setAnimSet(prev => {
            const keys = Object.keys(prev);
            if (!keys.length) return prev;
            const next = { ...prev };
            let changed = false;
            keys.forEach(k => {
                const s = q[Number(k)];
                if (s && s.videoStatus && s.videoStatus !== 'GENERATING') {
                    if (s.videoStatus === 'READY') sparkToast(`🎬 Scene ${Number(k) + 1} AI video ready!`, 'success');
                    else if (s.videoStatus === 'FAILED') sparkToast(`Scene ${Number(k) + 1} animation failed — ${s.videoErrorMessage || 'see details'}`, 'error');
                    delete next[k]; changed = true;
                }
            });
            return changed ? next : prev;
        });
        if (animateAllBusy && !q.some(s => s.videoStatus === 'GENERATING')) {
            setAnimateAllBusy(false);
            sparkToast('🎬 Animate-all finished', 'success');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project]);

    const revertToImage = async (i) => {
        const q = scenes.map((s, idx) => idx === i ? { ...s, videoClipUrl: '', videoProviderUsed: '', videoStatus: 'IDLE', videoErrorMessage: '' } : s);
        if (await saveQueue(q)) sparkToast(`↩️ Scene ${i + 1} reverted to static image`, 'info');
    };

    // ---------- storyboard preview player ----------
    const playableIdx = scenes.map((s, i) => (s.imageUrl || s.audioUrl) ? i : -1).filter(i => i >= 0);
    const previewScene = previewIdx !== null ? scenes[previewIdx] : null;

    const advance = (dir) => {
        if (previewIdx === null) return;
        const pos = playableIdx.indexOf(previewIdx);
        const nextPos = pos + dir;
        if (nextPos < 0 || nextPos >= playableIdx.length) { closePreview(); return; }
        setPreviewIdx(playableIdx[nextPos]);
    };

    const closePreview = () => {
        clearTimeout(timerRef.current);
        audioRef.current?.pause();
        setPreviewIdx(null);
        setPlaying(false);
    };

    const openPreview = () => {
        if (!playableIdx.length) return;
        setPreviewIdx(playableIdx[0]);
        setPlaying(true);
    };

    const togglePlay = () => {
        if (previewIdx === null) return;
        if (playing) { audioRef.current?.pause(); clearTimeout(timerRef.current); setPlaying(false); }
        else setPlaying(true);
    };

    useEffect(() => {
        if (previewIdx === null || previewScene === undefined) { if (previewIdx !== null && previewScene === undefined) closePreview(); return; }
        clearTimeout(timerRef.current);
        const audio = audioRef.current;
        if (audio) { audio.pause(); audio.currentTime = 0; }
        if (!playing) return;
        if (previewScene?.audioUrl && audio) {
            audio.play().catch(() => { /* autoplay restrictions — user pressed play */ });
        } else {
            timerRef.current = setTimeout(() => advance(1), Math.max(1, Number(previewScene?.durationSec) || 6) * 1000);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewIdx, playing]);

    useEffect(() => () => { clearTimeout(timerRef.current); }, []);

    // Sprint 2 — close card popovers on outside click / Esc.
    useEffect(() => {
        if (!cardMenu) return;
        const onDown = (e) => { if (!e.target?.closest?.('.spark-popover, [data-spark-menu]')) setCardMenu(null); };
        const onKey = (e) => { if (e.key === 'Escape') setCardMenu(null); };
        document.addEventListener('mousedown', onDown);
        window.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
    }, [cardMenu]);

    // Phase 6A — live batch-render progress: poll render-status every 2.5s so the
    // sticky bar shows "Rendering scenes — 2/4 done · Scene 3" and cards refresh.
    useEffect(() => {
        const kind = busy.all ? 'render-all' : busy.voices ? 'render-voices' : null;
        if (!kind || !project?._id || !setActiveJob) return;
        let tick = 0;
        const t = setInterval(async () => {
            try {
                const res = await axios.get(`${sparkBase}/projects/${project._id}/render-status`, { headers: auth() });
                const d = res.data?.data;
                if (d) {
                    setActiveJob(prev => (prev && (prev.type === 'render-all' || prev.type === 'render-voices'))
                        ? { ...prev, label: `${kind === 'render-all' ? 'Rendering scenes' : 'Re-voicing'} — ${d.done}/${d.total} done${d.generatingIdx != null ? ` · Scene ${d.generatingIdx + 1}` : ''}` }
                        : prev);
                }
                tick += 1;
                if (tick % 2 === 0) onChanged?.(); // ~5s full refresh so finished cards pop in
            } catch (e) { /* keep polling */ }
        }, 2500);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [busy.all, busy.voices, project?._id]);

    // Keep the drawer index valid if scenes are deleted/reordered while open.
    useEffect(() => {
        if (guideIdx !== null && guideIdx >= scenes.length) setGuideIdx(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scenes.length, guideIdx]);

    // Sprint 1 — exact readiness: READY requires BOTH visual and audio.
    const readiness = getProjectReadiness(scenes);
    const inputStyle = { width: '100%', padding: '7px 9px', borderRadius: '7px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '12px', boxSizing: 'border-box' };
    const miniBtn = { padding: '6px 9px', border: `1px solid ${BORDER}`, borderRadius: '7px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px', fontWeight: 'bold' };
    const menuItem = { display: 'block', width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', borderRadius: '6px', cursor: 'pointer', background: 'transparent', color: '#ddd', fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap' };

    // Honest asset badge: READY / AUDIO ONLY / IMAGE ONLY / FAILED / PENDING
    const badgeFor = (s) => {
        const hasVis = !!(s.imageUrl || s.videoClipUrl), hasAud = !!s.audioUrl;
        if (hasVis && hasAud) return { t: 'READY', c: '#7ee2a8' };
        if (hasAud) return { t: 'AUDIO ONLY', c: '#f1c40f' };
        if (hasVis) return { t: 'IMAGE ONLY', c: '#f1c40f' };
        if (s.status === 'failed' || s.errorMessage) return { t: 'FAILED', c: '#ff6b6b' };
        return { t: 'PENDING', c: '#888' };
    };
    const errorSummary = (s) => {
        const msg = s.errorMessage || '';
        const vidMsg = s.videoErrorMessage || '';
        if (!msg && !vidMsg) return '';
        // Honest empty-voiceover copy instead of generic "unavailable".
        if (/audio:/i.test(msg) && !(s.voiceover || '').trim() && !(s.onScreenText || '').trim()) {
            return 'Add voiceover text via ✏️ to generate audio';
        }
        const missing = [!s.imageUrl && !s.videoClipUrl && 'image', !s.audioUrl && 'audio'].filter(Boolean).join(' & ');
        return `${missing ? missing[0].toUpperCase() + missing.slice(1) : 'Asset'} unavailable — Re-render, pick Brand Asset, or Upload`;
    };

    // Phase 5C — stable callbacks so memoized children don't re-render on unrelated state.
    const uploadExternalImage = useCallback((idx, file) => uploadSceneImage(idx, file, true), [project?._id, sparkBase, getToken]); // eslint-disable-line react-hooks/exhaustive-deps
    const uploadExternalClip = useCallback((idx, file) => uploadSceneClip(idx, file, true), [project?._id, sparkBase, getToken]); // eslint-disable-line react-hooks/exhaustive-deps
    const confirmCastAndRender = useCallback(async () => { setCastModal(false); doRenderAll(); }, [project?._id]); // eslint-disable-line react-hooks/exhaustive-deps

    // Empty queue → render nothing (guard placed after ALL hooks to avoid hook-count crashes).
    if (!scenes.length) return null;

    // focus='none' keeps the export poll + global job lock alive while hidden (step 1).
    if (focus === 'none') {
        return (
            <div style={{ display: 'none' }}>
                <SparkExportPanel project={project} sparkBase={sparkBase} getToken={getToken} disabled={anyBusy} onChanged={onChanged} onExportBusy={onExportBusy} isTranslator={false} activeJob={activeJob} setActiveJob={setActiveJob} />
            </div>
        );
    }

    // ---------- Phase 4.5B: engine origin pills (which tier/engine made each asset) ----------
    const visualPill = (s) => {
        // Phase 5A — never show a stale engine pill on a scene with NO visual.
        if (!s.imageUrl && !s.videoClipUrl) return { t: '⬜ No visual yet', c: '#888', cls: 'spark-pill-neutral' };
        const prov = String(s.providerUsed || '');
        if (s.videoClipUrl) {
            return /fal/i.test(s.videoProviderUsed || '') ? { t: '💎 Pro · Fal Video', c: '#f5d97a', cls: 'spark-pill-pro' } : { t: '🎬 Custom Clip', c: '#9adcff', cls: '' };
        }
        if (prov === 'custom-upload') return { t: '📁 Manual Upload', c: '#9adcff', cls: '' };
        if (prov === 'brand-asset') return { t: '🗂️ Brand Asset', c: '#9adcff', cls: '' };
        if (/fal-kontext/i.test(prov)) return { t: '💎 Pro · Fal Kontext', c: '#f5d97a', cls: 'spark-pill-pro' };
        if (s.visualTier === 'PRO_PAID') return { t: '💎 Pro · AI Image', c: '#f5d97a', cls: 'spark-pill-pro' };
        return { t: '🌱 Eco · Cloudflare AI', c: '#7ee2a8', cls: 'spark-pill-eco' };
    };
    // Phase 5A — cast drift: visual rendered before the latest cast change.
    const castDrift = (s) => (s.imageUrl || s.videoClipUrl) && (s.characterKeys || []).length > 0
        && Number(s.syncedCastVersion || 0) < (Number(project?.castVersion) || 1);
    const voicePill = (s) => {
        const prov = String(s.audioProviderUsed || '');
        const tier = s.audioTier || (/openai|eleven/i.test(prov) ? 'PRO_PAID' : 'ECO_FREE');
        const engine = /openai/i.test(prov) ? 'OpenAI TTS' : (/edge|neural/i.test(prov) ? 'Edge Neural' : (prov || 'Edge Neural'));
        const dur = s.audioDurationSec ? ` · ⏱️ ${Math.round(s.audioDurationSec)}s` : '';
        return tier === 'PRO_PAID' ? { t: `💎 Pro · ${engine}${dur}`, c: '#f5d97a' } : { t: `🌱 Eco · ${engine}${dur}`, c: '#7ee2a8' };
    };
    const pillStyle = (c) => ({ fontSize: '9px', fontWeight: 'bold', padding: '2px 7px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', color: c, border: '1px solid rgba(255,255,255,0.12)', whiteSpace: 'nowrap' });

    // Phase 6B — per-scene hybrid engine pill: cycles AUTO → ECO → PRO → EXTERNAL.
    const ENGINE_CYCLE = ['AUTO', 'ECO', 'PRO', 'EXTERNAL'];
    const cycleEnginePref = async (i) => {
        if (locked || engineBusy[i]) return;
        const cur = scenes[i]?.enginePref || 'AUTO';
        const next = ENGINE_CYCLE[(ENGINE_CYCLE.indexOf(cur) + 1) % ENGINE_CYCLE.length];
        setEngineBusy(prev => ({ ...prev, [i]: true }));
        try {
            await axios.put(`${sparkBase}/projects/${project._id}/scenes/${i}/shot-spec`, { enginePref: next }, { headers: auth() });
            sparkToast(`⚙️ Scene ${i + 1} engine → ${ENGINE_LABEL[next]}`, 'success');
            await onChanged?.();
        } catch (e) {
            sparkToast(e.response?.data?.message || 'Engine pref save failed', 'error');
        } finally { setEngineBusy(prev => { const n = { ...prev }; delete n[i]; return n; }); }
    };
    const enginePillFor = (s, i) => {
        const bp = blueprints[i] || {};
        const pref = s.enginePref || 'AUTO';
        const eff = bp.effectiveEngine || (pref === 'AUTO' ? 'ECO' : pref);
        const label = pref === 'AUTO' ? `Auto (${ENGINE_LABEL[eff] || 'Auto'})` : ENGINE_LABEL[pref];
        return { label, tone: ENGINE_TONE[pref === 'AUTO' ? eff : pref] || '#9aa', eff };
    };

    // Phase 6B — hybrid breakdown chip next to Render All.
    const hybridBreakdown = (() => {
        let eco = 0, pro = 0, ext = 0;
        scenes.forEach((s, i) => {
            const eff = (blueprints[i] || {}).effectiveEngine || 'ECO';
            if (eff === 'PRO') pro++; else if (eff === 'EXTERNAL') ext++; else eco++;
        });
        const parts = [];
        if (eco) parts.push(`${eco} Eco (₹0)`);
        if (pro) parts.push(`${pro} Pro`);
        if (ext) parts.push(`${ext} 3rd-Party kept`);
        return parts.join(' · ');
    })();

    // Phase 6B — mini-timeline: contiguous blocks with readiness dots; click scrolls + flashes the card.
    const reelDur = scenes.reduce((a, s) => a + (blueprints[scenes.indexOf(s)]?.durationSec || estimateSec(s)), 0);
    const scrollToScene = (i) => {
        const el = document.getElementById(`spark-scene-card-${i}`);
        if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setFlashIdx(i); setTimeout(() => setFlashIdx(f => (f === i ? null : f)), 1600); }
    };

    // Highlight "Re-render All Voices" when picker settings drifted from rendered audio.
    const voicesStale = scenes.some(s => {
        if (!s.audioUrl) return !!(s.voiceover || s.onScreenText);
        return (s.voice && voiceOpts.voice && s.voice !== voiceOpts.voice) || (voiceOpts.voice && !s.voice);
    });

    return (
        <div className="spark-card" style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
            {/* ===== Scenes header (hidden in cast/export-focused step views) ===== */}
            {showScenes && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                    <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>🎞️ Scene Assets — {readinessLabel(readiness)}</h3>
                    <p style={{ color: '#888', fontSize: '11px', margin: '4px 0 0' }}>9:16 keyframes + MP3 voiceovers • HF FLUX → Gemini → Pollinations • Edge Neural voices.</p>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button onClick={openPreview} disabled={!playableIdx.length || locked} style={{ padding: '10px 14px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: playableIdx.length && !locked ? 'pointer' : 'not-allowed', background: 'rgba(212,175,55,0.08)', color: GOLD, fontWeight: 'bold', fontSize: '12px', opacity: (playableIdx.length && !locked) ? 1 : 0.5 }}>
                        ▶ Preview Storyboard
                    </button>
                    <button onClick={() => setBrandModal('library')} disabled={locked} style={{ padding: '10px 14px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: locked ? 'not-allowed' : 'pointer', background: 'rgba(255,255,255,0.04)', color: '#ccc', fontWeight: 'bold', fontSize: '12px', opacity: locked ? 0.5 : 1 }}>🗂️ Brand Library</button>
                    <button onClick={addScene} disabled={locked} style={{ ...miniBtn, fontSize: '12px' }} title="Add a new scene to the queue">＋ Add Scene</button>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#bbb', fontSize: '11px', fontWeight: 'bold', cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.5 : 1 }} title="Regenerate AI images for every scene (overwrites custom uploads too)">
                        <input type="checkbox" checked={overwriteImages} onChange={e => setOverwriteImages(e.target.checked)} disabled={locked} /> Overwrite images
                    </label>
                    {isPro && (
                        <button onClick={animateAll} disabled={locked || animateAllBusy} style={{ padding: '10px 14px', border: '1px solid rgba(212,175,55,0.5)', borderRadius: '10px', cursor: (locked || animateAllBusy) ? 'not-allowed' : 'pointer', background: 'rgba(212,175,55,0.08)', color: GOLD, fontWeight: 'bold', fontSize: '12px', opacity: (locked || animateAllBusy) ? 0.6 : 1 }} title="Animate every rendered scene into realistic AI video (uses Pro credits)">
                            {animateAllBusy ? '⏳ Animating all…' : '✨ Animate All (Pro)'}
                        </button>
                    )}
                    <button onClick={renderAll} disabled={locked} style={{ padding: '10px 16px', border: 'none', borderRadius: '10px', cursor: locked ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', opacity: locked ? 0.6 : 1 }}>
                        {busy.all ? '⏳ Rendering all…' : '✨ Render All Scenes'}
                    </button>
                    {hybridBreakdown && (
                        <span title="Per-scene hybrid engine plan — EXTERNAL scenes keep your 3rd-party assets untouched" style={{ alignSelf: 'center', fontSize: '10px', fontWeight: 'bold', color: '#cfe3ff', background: 'rgba(120,160,255,0.1)', border: '1px solid rgba(120,160,255,0.3)', borderRadius: '999px', padding: '5px 11px', whiteSpace: 'nowrap' }}>
                            ⚡ {hybridBreakdown}
                        </span>
                    )}
                </div>
            </div>
            )}
            {showScenes && <>
            <input ref={imageInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { uploadSceneImage(uploadIdx, e.target.files?.[0]); setUploadIdx(null); e.target.value = ''; }} />
            <input ref={clipInputRef} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" style={{ display: 'none' }} onChange={e => { uploadSceneClip(clipIdx, e.target.files?.[0]); setClipIdx(null); e.target.value = ''; }} />
            </>}

            {/* ===== Phase 4.5: Cast & Character Faces ===== */}
            {showCast && (
                <div style={showScenes ? {} : { marginTop: '4px' }}>
                    <fieldset disabled={locked} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
                        <SparkCastPanel project={project} sparkBase={sparkBase} getToken={getToken} onChanged={onChanged} />
                    </fieldset>
                </div>
            )}

            {/* ===== Phase 6A: collapsible Neural Voice controls (slim summary by default) ===== */}
            {showScenes && (
            <div style={{ marginTop: '12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
                <button onClick={() => setVoiceOpen(v => !v)} disabled={locked} style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '9px 12px', border: 'none', background: 'rgba(212,175,55,0.05)', cursor: locked ? 'not-allowed' : 'pointer', textAlign: 'left' }} title="Expand neural voice controls">
                    <span style={{ color: GOLD, fontSize: '11.5px', fontWeight: 'bold' }}>🎙️ Neural Voice Controls {voiceOpen ? '▾' : '▸'}</span>
                    <span style={{ color: '#999', fontSize: '10.5px' }}>{voiceOpts.voice || 'Default voice'}{voiceOpts.rate ? ` · ${voiceOpts.rate > 0 ? '+' : ''}${voiceOpts.rate} rate` : ''}{voiceOpts.pitch ? ` · pitch ${voiceOpts.pitch}` : ''}</span>
                </button>
                {voiceOpen && (
                <div style={{ padding: '10px 12px' }}>
                <fieldset disabled={locked} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
                    <SparkVoicePicker value={voiceOpts} onChange={setVoiceOpts} sparkBase={sparkBase} getToken={getToken} compact />
                </fieldset>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px', alignItems: 'center' }}>
                    <button onClick={previewVoice} disabled={voicePreviewBusy || locked} style={{ ...miniBtn, color: GOLD }} title="Play a 2-3s sample of the selected neural voice">
                        {voicePreviewBusy ? '⏳' : '▶ Preview Voice'}
                    </button>
                    <button onClick={renderVoicesAll} disabled={locked || !scenes.some(s => s.voiceover || s.onScreenText)} style={{ ...miniBtn, color: voicesStale ? '#f1c40f' : '#ccc', borderColor: voicesStale ? 'rgba(241,196,15,0.5)' : BORDER, fontWeight: 'bold' }} title="Re-render ALL voiceovers with current voice/speed/pitch — images & clips stay untouched">
                        {busy.voices ? '⏳ Re-voicing…' : '🔄 Re-render All Voices'}
                    </button>
                    {voicesStale && !locked && <span style={{ fontSize: '10px', color: '#f1c40f', fontWeight: 'bold' }}>Voice settings changed — voices may be stale</span>}
                </div>
                <p style={{ color: '#777', fontSize: '10px', margin: '6px 0 0' }}>Voice settings apply to newly rendered voiceovers (Edge Neural voices — free & studio-quality).</p>
                </div>
                )}
            </div>
            )}

            {/* ===== Phase 6A: collapsible Cinema Master Director prompt box ===== */}
            {showScenes && (
            <div style={{ marginTop: '10px' }}>
                <button onClick={() => setDirectorOpen(v => !v)} disabled={locked} style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '9px 12px', border: `1px solid ${BORDER}`, borderRadius: '10px', background: 'rgba(212,175,55,0.05)', cursor: locked ? 'not-allowed' : 'pointer', textAlign: 'left' }} title="Expand Cinema Master Director prompt tools">
                    <span style={{ color: GOLD, fontSize: '11.5px', fontWeight: 'bold' }}>🎬 Cinema Master Director {directorOpen ? '▾' : '▸'}</span>
                    <span style={{ color: '#999', fontSize: '10.5px' }}>{project?.masterDirectorPrompt ? 'Prompt saved — ready for render' : '15s master prompt + cinema render (Pro)'}</span>
                </button>
                {directorOpen && (
                <SparkErrorBoundary>
                    <SparkDirectorPromptBox project={project} sparkBase={sparkBase} getToken={getToken} locked={locked} onChanged={onChanged} setActiveJob={setActiveJob} onOpenGuide={setGuideIdx} />
                </SparkErrorBoundary>
                )}
            </div>
            )}
            {showScenes && message && <div style={{ marginTop: '10px', color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>{message}</div>}

            {/* ===== Phase 6B: Step 3 mini-timeline filmstrip ===== */}
            {showScenes && scenes.length > 1 && (
                <div style={{ marginTop: '12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', padding: '8px 10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px', overflowX: 'auto' }}>
                        {scenes.map((s, i) => {
                            const dur = blueprints[i]?.durationSec || estimateSec(s);
                            const pct = reelDur > 0 ? Math.max(6, (dur / reelDur) * 100) : 100 / scenes.length;
                            const b = badgeFor(s);
                            const dot = s.externalAssetSource ? '#b79cff' : (b.c === '#7ee2a8' ? '#7ee2a8' : b.c === '#f1c40f' ? '#f1c40f' : '#666');
                            return (
                                <button key={i} onClick={() => scrollToScene(i)} disabled={locked}
                                    style={{ flex: `0 0 ${pct}%`, minWidth: '52px', padding: '5px 6px', border: 'none', borderRadius: '7px', cursor: locked ? 'not-allowed' : 'pointer',
                                        background: flashIdx === i ? 'rgba(212,175,55,0.22)' : 'rgba(255,255,255,0.04)',
                                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', transition: 'background 0.3s' }}
                                    title={`Scene #${s.sceneNumber || i + 1} · ${dur}s · ${b.t} — click to jump`}>
                                    <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: dot }} />
                                    <span style={{ fontSize: '9px', fontWeight: 'bold', color: '#ccc', whiteSpace: 'nowrap' }}>#{s.sceneNumber || i + 1} · {dur}s</span>
                                </button>
                            );
                        })}
                        <span style={{ marginLeft: 'auto', flexShrink: 0, fontSize: '10px', fontWeight: 'bold', color: GOLD, whiteSpace: 'nowrap', paddingLeft: '8px' }}>⏱ Total: {Math.round(reelDur * 10) / 10}s</span>
                    </div>
                </div>
            )}

            {/* ===== Scene cards grid ===== */}
            {showScenes && (
            <div className="spark-scene-grid">
                {scenes.map((s, i) => (
                    <div key={i} id={`spark-scene-card-${i}`} style={{ background: '#0B0B0E', border: `1px solid ${flashIdx === i ? GOLD : BORDER}`, borderRadius: '12px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', position: 'relative', transition: 'border-color 0.4s, box-shadow 0.4s', boxShadow: flashIdx === i ? '0 0 0 2px rgba(212,175,55,0.35)' : 'none' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ color: GOLD, fontWeight: 'bold', fontSize: '12px' }}>#{s.sceneNumber || i + 1}</span>
                            <span style={{ fontSize: '10px', fontWeight: 'bold', color: badgeFor(s).c }}>{badgeFor(s).t}</span>
                            {s.videoStatus === 'GENERATING' && (
                                <span style={{ fontSize: '9px', fontWeight: 'bold', color: '#7ec8ff', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: '#7ec8ff', animation: 'sparkPulse 1s infinite alternate' }} />AI VIDEO…
                                </span>
                            )}
                            {/* Phase 6A — optional I2V failure never masks a valid static visual */}
                            {s.videoStatus === 'FAILED' && (s.imageUrl || s.videoClipUrl) && !i2vDismissed[i] && (
                                <span style={{ fontSize: '9px', fontWeight: 'bold', color: '#f1c40f', background: 'rgba(241,196,15,0.1)', border: '1px solid rgba(241,196,15,0.35)', borderRadius: '10px', padding: '2px 7px', whiteSpace: 'nowrap' }} title={s.videoErrorMessage || 'AI animation skipped'}>
                                    ⚠ I2V skipped{ /403|401|credit|billing|auth/i.test(s.videoErrorMessage || '') ? ' (Fal 403)' : '' } — static image intact
                                    <button onClick={() => setI2vDismissed(prev => ({ ...prev, [i]: true }))} style={{ border: 'none', background: 'transparent', color: '#f1c40f', cursor: 'pointer', fontSize: '10px', padding: '0 0 0 4px' }} title="Dismiss">✕</button>
                                </span>
                            )}
                        </div>

                        {/* Phase 4.5 — cast chips for this scene */}
                        {(s.characterKeys || []).length > 0 && (
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                {s.characterKeys.map(k => {
                                    const c = charByKey[k];
                                    if (!c) return null;
                                    const locked = c.faceMode === 'MANUAL' && c.refImageUrl;
                                    return (
                                        <span key={k} title={c.appearanceDesc || c.name} style={{ fontSize: '9px', fontWeight: 'bold', padding: '2px 7px', borderRadius: '10px', background: locked ? 'rgba(126,226,168,0.12)' : 'rgba(255,255,255,0.06)', color: locked ? '#7ee2a8' : '#bbb', border: `1px solid ${locked ? 'rgba(126,226,168,0.35)' : 'rgba(255,255,255,0.12)'}` }}>
                                            👤 {c.name || k}{locked ? ' 🔒' : ' 🎲'}
                                        </span>
                                    );
                                })}
                            </div>
                        )}

                        {editingIdx === i && draft ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    <input type="number" min="1" max="15" value={draft.durationSec} onChange={e => setDraft({ ...draft, durationSec: e.target.value })} style={{ ...inputStyle, width: '64px' }} title="Duration (sec)" />
                                    <input value={draft.onScreenText || ''} onChange={e => setDraft({ ...draft, onScreenText: e.target.value })} style={inputStyle} placeholder="On-screen text" />
                                </div>
                                <input value={draft.voiceover || ''} onChange={e => setDraft({ ...draft, voiceover: e.target.value })} className="spark-voiceover-text" style={inputStyle} placeholder="Voiceover (dialogue — spoken audio)" />
                                <textarea value={draft.visualPrompt || ''} onChange={e => setDraft({ ...draft, visualPrompt: e.target.value })} style={{ ...inputStyle, minHeight: '56px', resize: 'vertical' }} placeholder="Visual prompt" />
                                <input value={draft.motionPrompt || ''} onChange={e => setDraft({ ...draft, motionPrompt: e.target.value })} style={inputStyle} placeholder="Motion prompt (camera + action for AI video, 10-18 words)" />
                                {castChars.length > 0 && (
                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                                        <span style={{ fontSize: '9.5px', color: '#888' }}>Cast:</span>
                                        {castChars.map(c => {
                                            const on = (draft.characterKeys || []).includes(c.key);
                                            return (
                                                <button key={c.key} type="button" onClick={() => {
                                                    const cur = draft.characterKeys || [];
                                                    setDraft({ ...draft, characterKeys: on ? cur.filter(k => k !== c.key) : [...cur, c.key] });
                                                }} style={{ ...miniBtn, padding: '2px 7px', fontSize: '9.5px', color: on ? GOLD : '#999', borderColor: on ? 'rgba(212,175,55,0.5)' : BORDER, background: on ? 'rgba(212,175,55,0.1)' : 'rgba(255,255,255,0.04)' }}>
                                                    👤 {c.name || c.key}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    <button onClick={saveEdit} style={{ ...miniBtn, color: '#7ee2a8', borderColor: 'rgba(126,226,168,0.4)', flex: 1 }}>💾 Save</button>
                                    <button onClick={cancelEdit} style={{ ...miniBtn, flex: 1 }}>Cancel</button>
                                </div>
                            </div>
                        ) : (
                            <>
                                {s.videoClipUrl ? (
                                    <div style={{ width: '100%', maxWidth: '230px', margin: '0 auto' }}>
                                        <video controls muted loop playsInline src={s.videoClipUrl} style={{ width: '100%', aspectRatio: '9/16', objectFit: 'cover', borderRadius: '8px', background: '#000', display: 'block' }} />
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                                            <span style={{ fontSize: '9px', fontWeight: 'bold', color: GOLD }}>{String(s.videoProviderUsed || '').startsWith('fal') ? '🎬 AI Video' : '🎬 Custom Clip'}</span>
                                            <button onClick={() => revertToImage(i)} disabled={anyBusy} style={{ ...miniBtn, padding: '2px 7px', fontSize: '9.5px' }} title="Revert to static image">↩️ image</button>
                                        </div>
                                    </div>
                                ) : s.imageUrl ? (
                                    <div style={{ width: '100%', maxWidth: '230px', margin: '0 auto' }}>
                                        <a href={s.imageUrl} target="_blank" rel="noreferrer" style={{ display: 'block' }}>
                                            <img src={s.imageUrl} alt={`scene ${i + 1}`} style={{ width: '100%', aspectRatio: '9/16', objectFit: 'cover', borderRadius: '8px', background: '#111', display: 'block' }} />
                                        </a>
                                    </div>
                                ) : (
                                    <div style={{ width: '100%', maxWidth: '230px', margin: '0 auto', aspectRatio: '9/16', borderRadius: '8px', background: '#15151a', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: '11px' }}>No visual yet</div>
                                )}
                                {/* Engine origin pills — which tier/engine produced each asset */}
                                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                                    <span className={visualPill(s).cls || ''} style={pillStyle(visualPill(s).c)} title="Visual engine that created this scene's image/clip">{visualPill(s).t}</span>
                                    {s.audioUrl && <span className="spark-pill-voice" style={pillStyle(voicePill(s).c)} title="Voice engine + duration">{voicePill(s).t}</span>}
                                    {/* Phase 6B — hybrid engine pref: click to cycle AUTO → ECO → PRO → 3rd-Party */}
                                    <button onClick={() => cycleEnginePref(i)} disabled={locked || engineBusy[i]}
                                        title={`Render engine for this scene — currently ${enginePillFor(s, i).label}. Click to cycle. EXTERNAL keeps 3rd-party assets safe.`}
                                        style={{ ...pillStyle(enginePillFor(s, i).tone), border: 'none', cursor: locked || engineBusy[i] ? 'not-allowed' : 'pointer', opacity: engineBusy[i] ? 0.6 : 1 }}>
                                        ⚙️ {engineBusy[i] ? '…' : enginePillFor(s, i).label}
                                    </button>
                                    {castDrift(s) && (
                                        <button onClick={() => renderScene(i)} disabled={locked} className="spark-cast-drift" title="Cast changed since this visual was rendered — click to re-render and sync faces" style={{ border: 'none', cursor: locked ? 'not-allowed' : 'pointer' }}>
                                            🔄 Cast updated — Re-render to sync
                                        </button>
                                    )}
                                    {/phone|screen|app|qr|dashboard|interface|\bui\b/i.test(s.visualPrompt || '') && (
                                        <span className="spark-pill spark-pill-warn" title="This scene asks for screen/UI content — AI images garble text; a real clip renders cleaner">⚠ UI/Screen scene — Real 🎬 Clip recommended</span>
                                    )}
                                </div>

                                {/* ===== Phase 5B/2C: compact tool pill + external badge — 🔗 opens the shared slide-over drawer ===== */}
                                <SparkErrorBoundary>
                                <SparkSceneExternalGuide
                                    key={`${i}-${s.sceneNumber ?? i}`}
                                    scene={s}
                                    blueprint={blueprints[i]}
                                    locked={locked}
                                    showButton={false}
                                    onOpen={() => setGuideIdx(i)}
                                />
                                </SparkErrorBoundary>
                                {s.providerNotice && <div style={{ fontSize: '10px', color: '#f1c40f', fontWeight: 'bold' }}>⚠ {s.providerNotice}</div>}
                                {s.onScreenText && <div style={{ color: '#bbb', fontSize: '11px', lineHeight: 1.4, maxHeight: '42px', overflow: 'hidden' }}>{s.onScreenText}</div>}
                                {(s.errorMessage || s.videoErrorMessage) && (
                                    <div>
                                        <div style={{ color: '#ffb4b4', fontSize: '10px', lineHeight: 1.4 }}>{errorSummary(s)}</div>
                                        <button onClick={() => setErrOpen(prev => ({ ...prev, [i]: !prev[i] }))} style={{ ...miniBtn, marginTop: '4px', padding: '2px 8px', fontSize: '10px' }}>
                                            {errOpen[i] ? 'Details ▴' : 'Details ▾'}
                                        </button>
                                        {errOpen[i] && (
                                            <div style={{ marginTop: '4px', maxHeight: '90px', overflowY: 'auto', background: '#0B0B0E', border: '1px solid rgba(255,107,107,0.25)', borderRadius: '6px', padding: '6px 8px', color: '#ff9d9d', fontSize: '9.5px', lineHeight: 1.5, wordBreak: 'break-word' }}>
                                                {[s.errorMessage, s.videoErrorMessage && `AI video: ${s.videoErrorMessage}`].filter(Boolean).join('\n')}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {/* ===== Zone 1 — Visual controls: primary regen + Replace ▾ popover ===== */}
                                <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', borderTop: `1px solid rgba(255,255,255,0.06)`, paddingTop: '7px' }}>
                                    <button onClick={() => renderScene(i)} disabled={!!busy[i] || locked} style={{ ...miniBtn, flex: 1, minWidth: '110px', color: GOLD, borderColor: 'rgba(212,175,55,0.4)', fontWeight: 'bold' }} title="Re-render AI image + voiceover">
                                        {busy[i] === 'scene' ? '⏳' : '↻ AI Regen'}
                                    </button>
                                    <div style={{ position: 'relative' }}>
                                        <button data-spark-menu onClick={() => setCardMenu(cardMenu === `${i}:replace` ? null : `${i}:replace`)} disabled={locked} style={miniBtn} title="Replace visual — upload, library, clip, or AI animation">⬆ Replace ▾</button>
                                        {cardMenu === `${i}:replace` && (
                                            <div className="spark-popover">
                                                <button onClick={() => { setCardMenu(null); setUploadIdx(i); imageInputRef.current?.click(); }} style={menuItem} disabled={locked}>⬆ Upload Image</button>
                                                <button onClick={() => { setCardMenu(null); setBrandModal(i); }} style={menuItem} disabled={locked}>🗂️ From Library</button>
                                                <button onClick={() => { setCardMenu(null); setClipIdx(i); clipInputRef.current?.click(); }} style={menuItem} disabled={locked}>{busy[`clip-${i}`] === 'clip' ? '⏳ Uploading…' : '🎬 Upload Clip'}</button>
                                                <button onClick={() => { setCardMenu(null); animateScene(i); }} style={{ ...menuItem, color: GOLD }} disabled={!isPro || !s.imageUrl || locked || !!animSet[i] || s.videoStatus === 'GENERATING'} title={!isPro ? 'Realistic AI Video requires Paid (Pro) mode' : !s.imageUrl ? 'Render a keyframe image first' : 'Animate into realistic AI video (Pro credits)'}>
                                                    {animSet[i] || s.videoStatus === 'GENERATING' ? '⏳ Animating…' : '✨ Animate I2V (Pro)'}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* ===== Zone 2 — Full-width audio row ===== */}
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                    {s.audioUrl && <audio controls src={s.audioUrl} style={{ flex: 1, minWidth: '0', height: '32px' }} />}
                                    <button onClick={() => renderVoiceOnly(i)} disabled={locked} style={{ ...miniBtn, color: '#7ec8ff', whiteSpace: 'nowrap' }} title="Re-render voiceover only — keeps current image/clip">
                                        {busy[`vo-${i}`] === 'voice' ? '⏳' : '🎙️ Redo Voice'}
                                    </button>
                                    {s.audioUrl && <button onClick={() => downloadSparkAsset(s.audioUrl, `spark-voiceover-${i + 1}.mp3`, { sparkBase, getToken })} style={{ ...miniBtn, whiteSpace: 'nowrap' }} title="Download MP3 via secure proxy">⬇ MP3</button>}
                                </div>

                                {/* ===== Zone 3 — Footer strip: Edit · 3rd-Party · ⋯ More ▾ ===== */}
                                <div style={{ display: 'flex', gap: '4px', borderTop: `1px solid rgba(255,255,255,0.06)`, paddingTop: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                                    <button onClick={() => startEdit(i)} disabled={locked} style={miniBtn} title="Edit scene text">✏️ Edit</button>
                                    <button onClick={() => setGuideIdx(i)} disabled={locked} className="spark-hl-cast" style={miniBtn} title="Open the guided 3rd-party workflow drawer">🔗 3rd-Party</button>
                                    <div style={{ position: 'relative', marginLeft: 'auto' }}>
                                        <button data-spark-menu onClick={() => setCardMenu(cardMenu === `${i}:more` ? null : `${i}:more`)} disabled={locked} style={miniBtn} title="More scene tools">⋯ More ▾</button>
                                        {cardMenu === `${i}:more` && (
                                            <div className="spark-popover">
                                                {s.imageUrl && castChars.length > 0 && (
                                                    <button onClick={() => { setCardMenu(null); setLockPick(lockPick === i ? null : i); }} style={menuItem} disabled={locked}>🔒 Lock Face</button>
                                                )}
                                                <button onClick={() => { setCardMenu(null); moveScene(i, -1); }} style={menuItem} disabled={i === 0 || locked}>↑ Move Up</button>
                                                <button onClick={() => { setCardMenu(null); moveScene(i, 1); }} style={menuItem} disabled={i === scenes.length - 1 || locked}>↓ Move Down</button>
                                                {s.imageUrl && <button onClick={() => { setCardMenu(null); downloadSparkAsset(s.imageUrl, `spark-scene-${i + 1}.png`, { sparkBase, getToken }); }} style={menuItem}>⬇ Download Visual</button>}
                                                {s.videoClipUrl && <button onClick={() => { setCardMenu(null); downloadSparkAsset(s.videoClipUrl, `spark-clip-${i + 1}.mp4`, { sparkBase, getToken }); }} style={menuItem}>⬇ Download Clip</button>}
                                                <button onClick={() => { setCardMenu(null); deleteScene(i); }} style={{ ...menuItem, color: '#ff9d9d' }} disabled={locked}>🗑 Delete Scene</button>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Phase 4.5 — "use this AI face as character ref" picker */}
                                {lockPick === i && castChars.length > 0 && (
                                    <div style={{ background: '#0B0B0E', border: `1px solid rgba(126,226,168,0.35)`, borderRadius: '8px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '5px', position: 'relative' }}>
                                        <div style={{ fontSize: '10px', color: '#7ee2a8', fontWeight: 'bold' }}>🔒 Lock this face to:</div>
                                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                            {castChars.map(c => (
                                                <button key={c.key} onClick={() => lockSceneFace(i, c.key)} style={{ ...miniBtn, padding: '3px 8px', fontSize: '10px', color: c.faceMode === 'MANUAL' ? '#f1c40f' : GOLD }}>
                                                    👤 {c.name || c.key}{c.faceMode === 'MANUAL' ? ' (replace)' : ''}
                                                </button>
                                            ))}
                                        </div>
                                        <div style={{ fontSize: '9px', color: '#888' }}>Pro mode will reuse this exact face via Fal Kontext in scenes tagged with this character.</div>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                ))}
            </div>
            )}

            {/* ===== Storyboard Preview Player (9:16 modal) ===== */}
            {showScenes && previewIdx !== null && previewScene && (
                <div onClick={closePreview} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                    <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                        <div style={{ position: 'relative', width: 'min(78vw, 340px)', aspectRatio: '9/16', maxHeight: '78vh', borderRadius: '14px', overflow: 'hidden', border: `2px solid ${GOLD}`, background: '#000', boxShadow: '0 20px 60px rgba(0,0,0,0.7)' }}>
                            {previewScene.imageUrl ? (
                                <img src={previewScene.imageUrl} alt={`scene ${previewIdx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                            ) : (
                                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#555', fontSize: '12px' }}>No visual</div>
                            )}
                            {previewScene.onScreenText && (
                                <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '26px 14px 12px', background: 'linear-gradient(transparent, rgba(0,0,0,0.85))', color: '#fff', fontSize: '14px', fontWeight: 'bold', textAlign: 'center', lineHeight: 1.4 }}>
                                    {previewScene.onScreenText}
                                </div>
                            )}
                            <audio ref={audioRef} src={previewScene.audioUrl || ''} onEnded={() => advance(1)} style={{ display: 'none' }} />
                            <div style={{ position: 'absolute', top: '8px', right: '8px', background: 'rgba(0,0,0,0.6)', color: GOLD, fontSize: '10px', fontWeight: 'bold', padding: '3px 8px', borderRadius: '10px' }}>
                                {previewIdx + 1} / {scenes.length}
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <button onClick={() => advance(-1)} style={miniBtn}>⏮ Prev</button>
                            <button onClick={togglePlay} style={{ ...miniBtn, padding: '9px 18px', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E' }}>{playing ? '⏸ Pause' : '▶ Play'}</button>
                            <button onClick={() => advance(1)} style={miniBtn}>Next ⏭</button>
                            <button onClick={closePreview} style={{ ...miniBtn, color: '#ff9d9d' }}>✕ Close</button>
                        </div>
                        {onGoToStep4 && (
                            <button onClick={() => { closePreview(); onGoToStep4(); }} style={{ padding: '10px 20px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#7ee2a8,#5cb87e)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12.5px' }}>
                                🎬 Approve &amp; Go to Step 4: Export →
                            </button>
                        )}
                        <div style={{ color: '#888', fontSize: '11px' }}>Scene {previewIdx + 1} / {scenes.length} — review pacing, voice & visuals before MP4 export</div>
                    </div>
                </div>
            )}

            {/* ===== Phase 3: MP4 Export Studio — always mounted (hidden in other steps) so the job poll + global lock survive step switches ===== */}
            <div style={{ marginTop: showExport ? '16px' : 0, display: showExport ? 'block' : 'none' }}>
                <SparkExportPanel project={project} sparkBase={sparkBase} getToken={getToken} disabled={anyBusy} onChanged={onChanged} onExportBusy={onExportBusy} isTranslator={false} activeJob={activeJob} setActiveJob={setActiveJob} />
            </div>

            {/* ===== Phase 4.5: Pre-Render Cast Review modal ===== */}
            {castModal && (
                <div onClick={() => setCastModal(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                    <div onClick={e => e.stopPropagation()} style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px', width: 'min(760px, 95vw)', maxHeight: '88vh', overflowY: 'auto' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <div>
                                <h3 style={{ color: GOLD, margin: 0, fontSize: '15px' }}>🎭 Review Cast Before Rendering</h3>
                                <p style={{ color: '#888', fontSize: '11px', margin: '3px 0 0' }}>Confirm characters & faces — Pro locks exact identities, Eco uses look descriptions. Rendering starts after you confirm.</p>
                            </div>
                            <button onClick={() => setCastModal(false)} style={miniBtn}>✕ Close</button>
                        </div>
                        <SparkCastPanel
                            project={project}
                            sparkBase={sparkBase}
                            getToken={getToken}
                            onChanged={onChanged}
                            onConfirmCast={confirmCastAndRender}
                        />
                    </div>
                </div>
            )}

            {/* ===== Sprint 2: shared 3rd-party slide-over drawer (one instance, scene navigation inside) ===== */}
            {guideIdx !== null && scenes[guideIdx] && (
                <SparkErrorBoundary>
                    <SparkExternalGuideDrawer
                        scene={scenes[guideIdx]}
                        sceneIndex={guideIdx}
                        totalScenes={scenes.length}
                        blueprint={blueprints[guideIdx]}
                        locked={locked}
                        onClose={() => setGuideIdx(null)}
                        onPrev={() => setGuideIdx(i => Math.max(0, i - 1))}
                        onNext={() => setGuideIdx(i => Math.min(scenes.length - 1, i + 1))}
                        onUploadExternalImage={uploadExternalImage}
                        onUploadExternalClip={uploadExternalClip}
                        sparkBase={sparkBase}
                        getToken={getToken}
                    />
                </SparkErrorBoundary>
            )}

            {/* ===== Brand Asset Library modal ===== */}
            {brandModal !== null && (
                <SparkBrandAssetsModal
                    project={project}
                    sceneIndex={brandModal === 'library' ? null : brandModal}
                    sparkBase={sparkBase}
                    getToken={getToken}
                    onClose={() => setBrandModal(null)}
                    onApplied={onChanged}
                />
            )}
        </div>
    );
};

export default React.memo(SparkSceneAssets);
