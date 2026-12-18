import React, { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { sparkToast } from './SparkToast';
import { downloadSparkAsset } from './sparkDownload';

// ==========================================
// ✨ SNEVIO SPARK — Phase 6B Director Suite
// Tab 1 "Full Reel Master": dynamic-duration cinema prompt (AUTO sums real
// scene durations — no 15s cap — or CUSTOM seconds), film look, language,
// continuity anchor, free auto-direct + master craft + Pro cinema render.
// Tab 2 "Per-Scene Shot Director": per-scene framing/angle/movement/lens/
// lighting/microAction/mood + enginePref, tool-adaptive prompts, copy-ready.
// ==========================================

const GOLD = '#D4AF37';
const FILM_LOOKS = ['35mm Film', 'Anamorphic Cinema', 'Commercial 4K', 'Handheld Natural'];
const LANGUAGES = ['Hinglish (Indian)', 'Hindi', 'Indian English', 'American English'];
const ENGINE_PREFS = ['AUTO', 'ECO', 'PRO', 'EXTERNAL'];

// Mirror of backend estimateSceneDurationSec — keeps the Auto pill honest (₹0).
const estimateSec = (s = {}) => {
    const audio = Number(s.audioDurationSec) || 0;
    if (audio > 0) return Math.max(3, Math.round(audio * 10) / 10);
    const words = String(s.voiceover || s.onScreenText || '').split(' ').filter(Boolean).length;
    if (words > 0) return Math.max(4, Math.min(12, Math.round(words / 2.4)));
    const declared = Number(s.durationSec) || 0;
    return declared > 0 ? declared : 5;
};

const SHOT_FIELDS = [
    ['framing', 'Framing', 'MCU, wide, close-up, OTS…'],
    ['angle', 'Angle', 'Eye-level, low, high, Dutch…'],
    ['movement', 'Camera Move', 'Slow dolly-in, handheld, locked…'],
    ['lens', 'Lens', '35mm, 50mm portrait, 85mm…'],
    ['lighting', 'Lighting', 'Golden hour rim, soft key…'],
    ['microAction', 'Micro-Action', 'small smile, breath, eye-line…'],
    ['mood', 'Mood', 'warm, tense, celebratory…'],
];

const ENGINE_LABEL = { AUTO: 'Auto', ECO: 'Eco ₹0', PRO: 'Pro', EXTERNAL: '3rd-Party' };
const ENGINE_TONE = { AUTO: '#9aa', ECO: '#7ee2a8', PRO: '#f5d97a', EXTERNAL: '#b79cff' };

const SparkDirectorPromptBox = ({ project, sparkBase, getToken, locked, onChanged, setActiveJob, onOpenGuide }) => {
    const [cfg, setCfg] = useState({ durationMode: 'AUTO', durationSec: 0, filmLook: '35mm Film', languageAccent: 'Hinglish (Indian)', continuityAnchor: '' });
    const [prompt, setPrompt] = useState('');
    const [busy, setBusy] = useState(''); // 'craft' | 'save' | 'cinema' | 'autodirect' | ''
    const [job, setJob] = useState(null);
    const [blueprints, setBlueprints] = useState([]);
    const [errMsg, setErrMsg] = useState('');
    const [tab, setTab] = useState('master'); // 'master' | 'shots'
    const [selIdx, setSelIdx] = useState(0);   // per-scene shot director selection
    const [specDraft, setSpecDraft] = useState({}); // local unsaved spec edits
    const [specBusy, setSpecBusy] = useState(false);
    const pollRef = useRef(null);
    const promptDirty = useRef(false);
    const isPro = project?.tier === 'PRO_PAID';
    const scenes = project?.sceneQueue || [];

    // ---- Dynamic duration (AUTO = sum of real per-scene estimates) ----
    const autoSec = useMemo(() => Math.round(scenes.reduce((a, s) => a + estimateSec(s), 0) * 10) / 10, [scenes]);
    const effSec = cfg.durationMode === 'CUSTOM' && Number(cfg.durationSec) > 0 ? Number(cfg.durationSec) : autoSec;

    // Sync local state only when saved values actually change.
    useEffect(() => {
        setCfg({
            durationMode: project?.cinemaConfig?.durationMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO',
            durationSec: Number(project?.cinemaConfig?.durationSec) || 0,
            filmLook: project?.cinemaConfig?.filmLook || '35mm Film',
            languageAccent: project?.cinemaConfig?.languageAccent || 'Hinglish (Indian)',
            continuityAnchor: project?.cinemaConfig?.continuityAnchor || ''
        });
        if (!promptDirty.current) setPrompt(project?.masterDirectorPrompt || '');
        setJob(project?.cinemaVideoJob || null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        project?._id,
        project?.masterDirectorPrompt,
        project?.cinemaConfig?.durationMode,
        project?.cinemaConfig?.durationSec,
        project?.cinemaConfig?.filmLook,
        project?.cinemaConfig?.languageAccent,
        project?.cinemaConfig?.continuityAnchor,
        project?.cinemaVideoJob?.status,
        project?.cinemaVideoJob?.videoUrl,
        project?.cinemaVideoJob?.errorMessage,
        project?.cinemaVideoJob?.updatedAt
    ]);

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });

    const bpSig = scenes
        .map(s => `${s.visualPrompt}|${s.motionPrompt}|${s.voiceover}|${(s.characterKeys || []).join(',')}|${JSON.stringify(s.shotSpec || {})}|${s.enginePref || ''}`)
        .join('~');
    useEffect(() => {
        if (!project?._id) return;
        let alive = true;
        axios.get(`${sparkBase}/projects/${project._id}`, { headers: auth() })
            .then(res => { if (alive && res.data?.data?.sceneBlueprints) setBlueprints(res.data.data.sceneBlueprints); })
            .catch(() => {});
        return () => { alive = false; }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project?._id, project?.castVersion, bpSig]);

    const castDrift = Number(project?.directorPromptCastVersion || 0) > 0
        && Number(project?.directorPromptCastVersion || 0) < (Number(project?.castVersion) || 1);

    // Poll cinemaVideoJob while a Pro render is in flight.
    useEffect(() => {
        const status = project?.cinemaVideoJob?.status;
        if (status !== 'RENDERING') { clearInterval(pollRef.current); return; }
        pollRef.current = setInterval(async () => {
            try {
                const res = await axios.get(`${sparkBase}/projects/${project._id}`, { headers: auth() });
                const j = res.data?.data?.cinemaVideoJob;
                if (j) setJob(j);
                if (j && j.status !== 'RENDERING') {
                    clearInterval(pollRef.current);
                    setActiveJob?.(prev => (prev?.type === 'cinema' ? null : prev));
                    if (j.status === 'READY') sparkToast('🎬 Cinema video ready!', 'success');
                    else sparkToast(`Cinema render failed — ${j.errorMessage || 'unknown'}`, 'error');
                    await onChanged?.();
                }
            } catch { /* keep polling */ }
        }, 8000);
        return () => clearInterval(pollRef.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project?._id, project?.cinemaVideoJob?.status]);

    useEffect(() => () => {
        clearInterval(pollRef.current);
        setActiveJob?.(prev => (prev?.type === 'cinema' ? null : prev));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Clamp scene selection when the queue shrinks.
    useEffect(() => { if (selIdx >= scenes.length) setSelIdx(Math.max(0, scenes.length - 1)); }, [scenes.length, selIdx]);

    const saveConfig = async (next) => {
        setCfg(next);
        try {
            await axios.put(`${sparkBase}/projects/${project._id}/director-prompt`, { cinemaConfig: next }, { headers: auth() });
            await onChanged?.();
        } catch (e) { setErrMsg(e.response?.data?.message || 'Config save failed'); sparkToast(e.response?.data?.message || 'Config save failed', 'error'); }
    };

    const craft = async () => {
        setBusy('craft'); setErrMsg('');
        promptDirty.current = false;
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/director-prompt`, { cinemaConfig: cfg }, { headers: auth() });
            const crafted = res.data?.masterDirectorPrompt || res.data?.data?.masterDirectorPrompt || res.data?.project?.masterDirectorPrompt || '';
            if (res.data?.success && crafted.trim()) {
                setPrompt(crafted);
                promptDirty.current = false;
                sparkToast(`✨ Director prompt crafted — ${effSec}s (Free)`, 'success');
                await onChanged?.();
            } else {
                setErrMsg(res.data?.message || 'Director AI returned an empty prompt — try again.');
                sparkToast(res.data?.message || 'Craft failed', 'error');
            }
        } catch (e) {
            setErrMsg(e.response?.data?.message || e.message || 'Craft request failed');
            sparkToast(e.response?.data?.message || 'Craft failed', 'error');
        }
        finally { setBusy(''); }
    };

    // Phase 6B — one free LLM call generates shotSpec for EVERY scene + continuity anchor.
    const autoDirect = async () => {
        setBusy('autodirect'); setErrMsg('');
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/auto-direct`, {}, { headers: auth() });
            if (res.data?.success) {
                sparkToast(`🎯 Shot specs generated for ${scenes.length} scene(s) — Free`, 'success');
                setSpecDraft({});
                await onChanged?.();
            } else {
                setErrMsg(res.data?.message || 'Auto-direct failed');
                sparkToast(res.data?.message || 'Auto-direct failed', 'error');
            }
        } catch (e) {
            setErrMsg(e.response?.data?.message || 'Auto-direct failed');
            sparkToast(e.response?.data?.message || 'Auto-direct failed', 'error');
        }
        finally { setBusy(''); }
    };

    const savePrompt = async () => {
        setBusy('save'); setErrMsg('');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/director-prompt`, { masterDirectorPrompt: prompt, cinemaConfig: cfg }, { headers: auth() });
            if (res.data.success) { sparkToast('💾 Director prompt saved', 'success'); promptDirty.current = false; await onChanged?.(); }
            else { setErrMsg(res.data.message || 'Save failed'); sparkToast(res.data.message || 'Save failed', 'error'); }
        } catch (e) { setErrMsg(e.response?.data?.message || 'Save failed'); sparkToast(e.response?.data?.message || 'Save failed', 'error'); }
        finally { setBusy(''); }
    };

    // ---- Per-scene shot director ----
    const selScene = scenes[selIdx];
    const selBp = blueprints[selIdx] || project?.sceneBlueprints?.[selIdx] || {};
    const selSpec = { ...(selBp.shotSpec || selScene?.shotSpec || {}), ...(specDraft[selIdx] || {}) };

    const saveShotSpec = async (patch) => {
        if (!selScene) return;
        const nextDraft = { ...(specDraft[selIdx] || {}), ...patch };
        setSpecDraft(d => ({ ...d, [selIdx]: nextDraft }));
        const merged = { ...selSpec, ...patch };
        setSpecBusy(true); setErrMsg('');
        try {
            await axios.put(`${sparkBase}/projects/${project._id}/scenes/${selIdx}/shot-spec`, { shotSpec: merged }, { headers: auth() });
            setSpecDraft(d => { const c = { ...d }; delete c[selIdx]; return c; });
            sparkToast(`🎯 Scene #${selScene.sceneNumber || selIdx + 1} shot spec saved`, 'success');
            await onChanged?.();
        } catch (e) {
            setErrMsg(e.response?.data?.message || 'Shot spec save failed');
            sparkToast(e.response?.data?.message || 'Shot spec save failed', 'error');
        } finally { setSpecBusy(false); }
    };

    const saveEnginePref = async (enginePref) => {
        if (!selScene) return;
        setSpecBusy(true); setErrMsg('');
        try {
            await axios.put(`${sparkBase}/projects/${project._id}/scenes/${selIdx}/shot-spec`, { enginePref }, { headers: auth() });
            sparkToast(`⚙️ Scene #${selScene.sceneNumber || selIdx + 1} engine → ${ENGINE_LABEL[enginePref] || enginePref}`, 'success');
            await onChanged?.();
        } catch (e) {
            setErrMsg(e.response?.data?.message || 'Engine pref save failed');
            sparkToast(e.response?.data?.message || 'Engine pref save failed', 'error');
        } finally { setSpecBusy(false); }
    };

    const copyText = async (text, label) => {
        try { await navigator.clipboard.writeText(text || ''); sparkToast(`📋 ${label} copied`, 'success'); }
        catch { sparkToast('Copy failed', 'error'); }
    };

    const copyProductionPack = async () => {
        const chars = (project?.characters || []).map(c => `- ${c.name || c.key} (${c.role || 'SUPPORTING'}): ${c.appearanceDesc || 'consistent look'}${c.faceMode === 'MANUAL' && c.refImageUrl ? ` [face ref: ${c.refImageUrl}]` : ' [AI Auto]'}`).join('\n') || '- No locked cast';
        const bps = blueprints.length ? blueprints : (project?.sceneBlueprints || []);
        const packScenes = (project?.sceneQueue || []).map((s, i) => {
            const bp = bps[i] || {};
            const tl = bp.startSec != null ? `${bp.startSec}–${bp.endSec}s` : `${s.durationSec || estimateSec(s)}s`;
            const spec = Object.values(bp.shotSpec || {}).filter(Boolean).join(', ');
            return `SCENE ${s.sceneNumber || i + 1} (${tl})${spec ? ` [shot: ${spec}]` : ''} [engine: ${bp.effectiveEngine || 'AUTO'}]\nVisual: ${s.visualPrompt || ''}\nImage Prompt: ${bp.sameFaceImagePrompt || bp.finalImagePrompt || ''}\nVideo Prompt: ${bp.videoMotionPrompt || s.motionPrompt || ''}\nVoiceover: "${s.voiceover || ''}"`;
        }).join('\n\n');
        const pack = `🎬 SNEVIO SPARK — PRODUCTION PACK\nTitle: ${project?.title || ''}\nTier: ${project?.tier || ''}\nDuration: ${cfg.durationMode === 'CUSTOM' ? `${cfg.durationSec}s custom` : `Auto · ${autoSec}s`}\nContinuity: ${cfg.continuityAnchor || '(none)'}\n\n═══ CAST ═══\n${chars}\n\n═══ ${effSec}s MASTER DIRECTOR PROMPT (${cfg.filmLook} · ${cfg.languageAccent}) ═══\n${prompt || '(not crafted yet)'}\n\n═══ SCENES ═══\n${packScenes || '(no scenes)'}`;
        await copyText(pack, 'Full production pack');
    };

    const renderCinema = async () => {
        if (!isPro) return;
        setBusy('cinema');
        setActiveJob?.({ type: 'cinema', label: '🎬 Rendering cinema video (Pro)…', cancelFn: null });
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/generate-cinema`, {}, { headers: auth() });
            if (res.data.success) {
                sparkToast('🎬 Cinema render started — polling…', 'success');
                setErrMsg('');
                await onChanged?.();
            } else {
                setErrMsg(res.data.message || 'Cinema render failed to start');
                sparkToast(res.data.message || 'Cinema render failed to start', 'error');
                setActiveJob?.(prev => (prev?.type === 'cinema' ? null : prev));
            }
        } catch (e) {
            setErrMsg(e.response?.data?.message || 'Cinema render failed');
            sparkToast(e.response?.data?.message || 'Cinema render failed', 'error');
            setActiveJob?.(prev => (prev?.type === 'cinema' ? null : prev));
        } finally { setBusy(''); }
    };

    const selStyle = { padding: '6px 8px', borderRadius: '8px', border: '1px solid rgba(212,175,55,0.35)', background: '#0B0B0E', color: '#eee', fontSize: '11px', fontWeight: 'bold' };
    const btn = { padding: '7px 11px', border: '1px solid rgba(212,175,55,0.4)', borderRadius: '9px', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap' };
    const rendering = job?.status === 'RENDERING' || project?.cinemaVideoJob?.status === 'RENDERING';
    const rec = selBp.recommendation || {};
    const specBits = SHOT_FIELDS.map(([k]) => selSpec[k]).filter(Boolean);

    const tabBtn = (id, label) => (
        <button key={id} onClick={() => setTab(id)} disabled={locked}
            style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer',
                borderColor: tab === id ? 'rgba(212,175,55,0.7)' : 'rgba(255,255,255,0.15)',
                background: tab === id ? 'rgba(212,175,55,0.14)' : 'rgba(255,255,255,0.03)',
                color: tab === id ? GOLD : '#999' }}>
            {label}
        </button>
    );

    return (
        <div className="spark-cinema-card" style={{ marginTop: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                <div>
                    <h4 style={{ color: GOLD, margin: 0, fontSize: '14px' }}>
                        🎬 Director Suite — {cfg.durationMode === 'CUSTOM' ? `${cfg.durationSec || autoSec}s custom` : `Auto · ${autoSec}s`} {cfg.filmLook}
                    </h4>
                    <p style={{ color: '#999', fontSize: '10.5px', margin: '3px 0 0' }}>Dynamic-duration cinema prompts + per-scene shot direction • Crafting is <b className="spark-hl-eco">Free (Eco ₹0)</b> • Pro render optional.</p>
                </div>
                {castDrift && (
                    <button onClick={craft} disabled={locked || !!busy} className="spark-cast-drift" title="Cast changed since this prompt was crafted — refresh to sync faces">
                        🔄 Cast changed — Refresh Director Prompt
                    </button>
                )}
            </div>

            {/* 2-tab switch */}
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                {tabBtn('master', '🎬 Full Reel Master')}
                {tabBtn('shots', `🎯 Per-Scene Shot Director${scenes.length ? ` (${scenes.length})` : ''}`)}
            </div>

            {errMsg && (
                <div style={{ marginBottom: '8px', padding: '8px 11px', background: 'rgba(255,107,107,0.09)', border: '1px solid rgba(255,107,107,0.4)', borderRadius: '8px', color: '#ff9d9d', fontSize: '11px', fontWeight: 'bold', lineHeight: 1.5 }}>
                    ⚠ {errMsg}
                </div>
            )}

            {tab === 'master' && (<>
                {/* Config selectors — dynamic duration */}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                        Duration
                        <select value={cfg.durationMode} onChange={e => saveConfig({ ...cfg, durationMode: e.target.value })} disabled={locked} style={selStyle}>
                            <option value="AUTO">Auto (Match Script — {autoSec}s)</option>
                            <option value="CUSTOM">Custom (sec)</option>
                        </select>
                    </label>
                    {cfg.durationMode === 'CUSTOM' && (
                        <input type="number" min="3" max="600" step="1" value={cfg.durationSec || ''} placeholder={String(Math.round(autoSec))}
                            onChange={e => { const v = Math.min(600, Math.max(0, Math.round(Number(e.target.value) || 0))); setCfg(c => ({ ...c, durationSec: v })); }}
                            onBlur={() => saveConfig(cfg)} disabled={locked}
                            style={{ ...selStyle, width: '72px' }} title="Custom total duration in seconds (3–600)" />
                    )}
                    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                        Film Look
                        <select value={cfg.filmLook} onChange={e => saveConfig({ ...cfg, filmLook: e.target.value })} disabled={locked} style={selStyle}>
                            {FILM_LOOKS.map(f => <option key={f} value={f}>{f}</option>)}
                        </select>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                        Language
                        <select value={cfg.languageAccent} onChange={e => saveConfig({ ...cfg, languageAccent: e.target.value })} disabled={locked} style={selStyle}>
                            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                        </select>
                    </label>
                </div>

                {/* Continuity anchor strip */}
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ color: '#aaa', fontSize: '10.5px', fontWeight: 'bold', whiteSpace: 'nowrap' }}>🔗 Continuity Anchor</span>
                    <input
                        value={cfg.continuityAnchor}
                        onChange={e => setCfg(c => ({ ...c, continuityAnchor: e.target.value }))}
                        onBlur={() => cfg.continuityAnchor !== (project?.cinemaConfig?.continuityAnchor || '') && saveConfig(cfg)}
                        disabled={locked} placeholder="wardrobe, palette & lighting shared across all scenes…"
                        style={{ ...selStyle, flex: 1, minWidth: '180px', fontWeight: 'normal' }} />
                    <button onClick={autoDirect} disabled={locked || !!busy || !scenes.length}
                        style={{ ...btn, color: '#7ee2a8', borderColor: 'rgba(126,226,168,0.4)' }}
                        title="One free AI call writes tailored shot specs for every scene + fills the continuity anchor">
                        {busy === 'autodirect' ? '⏳ Directing…' : '✨ Auto-Direct All Scenes (Free)'}
                    </button>
                </div>

                {/* Editable master prompt */}
                <textarea
                    value={prompt}
                    onChange={e => { promptDirty.current = true; setPrompt(e.target.value); }}
                    disabled={locked}
                    placeholder='Click "✨ Craft Master Prompt" to generate a dynamic-duration cinema-grade director prompt…'
                    style={{ width: '100%', minHeight: '110px', resize: 'vertical', padding: '10px 12px', borderRadius: '9px', border: '1px solid rgba(212,175,55,0.3)', background: '#0B0B0E', color: '#f0e6c8', fontSize: '11.5px', lineHeight: 1.55, boxSizing: 'border-box', fontFamily: 'inherit' }}
                />

                <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', marginTop: '8px', alignItems: 'center' }}>
                    <button onClick={craft} disabled={locked || !!busy} style={{ ...btn, color: GOLD, borderColor: 'rgba(212,175,55,0.6)', fontWeight: 'bold' }} title="Generate a fresh dynamic-duration cinema prompt — 100% Free on Eco">
                        {busy === 'craft' ? '⏳ Crafting…' : `✨ Craft Master Prompt (Free · ${effSec}s)`}
                    </button>
                    <button onClick={() => copyText(prompt, 'Master prompt')} disabled={locked || !prompt} style={btn}>📋 Copy</button>
                    <button onClick={copyProductionPack} disabled={locked} style={btn} title="Copy title + cast + master prompt + every scene's prompts, shot specs & voiceover">📦 Copy Full Production Pack</button>
                    <button onClick={savePrompt} disabled={locked || !!busy || !prompt} style={{ ...btn, color: '#7ee2a8' }} title="Save manual edits (PUT)">💾 Save</button>
                    <button
                        onClick={renderCinema}
                        disabled={locked || !!busy || rendering || !isPro || !prompt}
                        style={{ ...btn, color: isPro ? '#f5d97a' : '#888', borderColor: isPro ? 'rgba(245,217,122,0.5)' : 'rgba(255,255,255,0.15)', marginLeft: 'auto' }}
                        title={!isPro ? 'Cinema video render requires Paid (Pro) mode' : !prompt ? 'Craft a master prompt first' : 'Render one continuous cinema video via Fal (Pro credits)'}
                    >
                        {rendering ? '⏳ Rendering…' : '🎬 Render Cinema Video (Pro)'}
                    </button>
                </div>
                {!isPro && <p style={{ color: '#777', fontSize: '9.5px', margin: '5px 0 0' }}>Pro render locked — switch the project tier pill above to 💎 Pro to unlock.</p>}

                {job?.status === 'READY' && job.videoUrl && (
                    <div style={{ marginTop: '10px' }}>
                        <div style={{ fontSize: '10.5px', color: '#7ee2a8', fontWeight: 'bold', marginBottom: '5px' }}>✓ Cinema video ready{job.providerUsed ? ` — ${job.providerUsed}` : ''}</div>
                        <video controls playsInline src={job.videoUrl} style={{ width: 'min(220px, 60vw)', aspectRatio: '9/16', borderRadius: '10px', border: '1px solid rgba(212,175,55,0.4)', background: '#000', display: 'block' }} />
                        <button onClick={() => downloadSparkAsset(job.videoUrl, `spark-cinema-${project?._id}.mp4`, { sparkBase, getToken })} style={{ ...btn, display: 'inline-block', marginTop: '6px' }}>⬇ Download MP4</button>
                    </div>
                )}
                {job?.status === 'FAILED' && job.errorMessage && (
                    <div style={{ marginTop: '8px', color: '#ff9d9d', fontSize: '10.5px' }}>⚠ Cinema render failed: {job.errorMessage}</div>
                )}
            </>)}

            {tab === 'shots' && (<>
                {!scenes.length ? (
                    <p style={{ color: '#888', fontSize: '11px' }}>No scenes yet — approve a script in Step 2 first.</p>
                ) : (<>
                    {/* Horizontal scene selector pills — real duration + engine tone */}
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                        {scenes.map((s, i) => {
                            const bp = blueprints[i] || {};
                            const dur = bp.durationSec || estimateSec(s);
                            const eng = bp.effectiveEngine || 'AUTO';
                            const active = i === selIdx;
                            return (
                                <button key={i} onClick={() => { setSelIdx(i); setSpecDraft(d => { const c = { ...d }; delete c[i]; return c; }); }} disabled={locked}
                                    style={{ padding: '5px 10px', borderRadius: '999px', border: '1px solid', fontSize: '10.5px', fontWeight: 'bold', cursor: 'pointer',
                                        borderColor: active ? GOLD : 'rgba(255,255,255,0.16)',
                                        background: active ? 'rgba(212,175,55,0.16)' : 'rgba(255,255,255,0.04)',
                                        color: active ? GOLD : '#bbb' }}
                                    title={`Scene #${s.sceneNumber || i + 1} · ${dur}s · ${ENGINE_LABEL[eng] || eng}`}>
                                    #{s.sceneNumber || i + 1} · {dur}s <span style={{ color: ENGINE_TONE[eng] || '#999' }}>●</span>
                                </button>
                            );
                        })}
                    </div>

                    {selScene && (<>
                        {/* Shot spec fields — autosave per field via PUT */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '7px', marginBottom: '10px' }}>
                            {SHOT_FIELDS.map(([k, label, ph]) => (
                                <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: '3px', color: '#999', fontSize: '9.5px', fontWeight: 'bold' }}>
                                    {label}
                                    <input
                                        value={selSpec[k] || ''}
                                        onChange={e => setSpecDraft(d => ({ ...d, [selIdx]: { ...(d[selIdx] || {}), [k]: e.target.value } }))}
                                        onBlur={() => { const draft = specDraft[selIdx] || {}; if (draft[k] !== undefined) saveShotSpec({ [k]: draft[k] }); }}
                                        onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
                                        disabled={locked || specBusy}
                                        placeholder={ph}
                                        style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid rgba(212,175,55,0.3)', background: '#0B0B0E', color: '#eee', fontSize: '11px' }} />
                                </label>
                            ))}
                        </div>

                        {/* Engine pref + tool recommendation */}
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '8px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                                ⚙️ Engine
                                <select value={selScene.enginePref || 'AUTO'} onChange={e => saveEnginePref(e.target.value)} disabled={locked || specBusy} style={selStyle}>
                                    {ENGINE_PREFS.map(p => <option key={p} value={p}>{ENGINE_LABEL[p]}{p === 'AUTO' ? ` (${ENGINE_LABEL[selBp.effectiveEngine] || 'Auto'})` : ''}</option>)}
                                </select>
                            </label>
                            <span style={{ fontSize: '10px', color: ENGINE_TONE[selBp.effectiveEngine] || '#999', fontWeight: 'bold' }}>
                                → resolves to {ENGINE_LABEL[selBp.effectiveEngine] || 'Auto'}
                            </span>
                            {onOpenGuide && (
                                <button onClick={() => onOpenGuide(selIdx)} disabled={locked} style={{ ...btn, color: '#b79cff', borderColor: 'rgba(183,156,255,0.4)', marginLeft: 'auto' }}
                                    title="Open this scene's 3rd-party tool guide drawer">
                                    🔗 Open in 3rd-Party Drawer
                                </button>
                            )}
                        </div>

                        {/* Best-tool recommendation card */}
                        {rec.label && (
                            <div style={{ padding: '9px 11px', borderRadius: '9px', border: '1px solid rgba(212,175,55,0.25)', background: 'rgba(212,175,55,0.05)', marginBottom: '8px' }}>
                                <div style={{ fontSize: '11px', fontWeight: 'bold', color: GOLD }}>🎯 Best Tool: {rec.label}</div>
                                {rec.reason && <div style={{ fontSize: '10px', color: '#bbb', marginTop: '3px', lineHeight: 1.5 }}>{rec.reason}</div>}
                                {rec.bestExternal?.length > 0 && (
                                    <div style={{ fontSize: '9.5px', color: '#999', marginTop: '4px' }}>External picks: {rec.bestExternal.join(' · ')}</div>
                                )}
                            </div>
                        )}

                        {/* Shot spec summary chips */}
                        {specBits.length > 0 && (
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '8px' }}>
                                {specBits.map((b, i) => (
                                    <span key={i} style={{ fontSize: '9.5px', fontWeight: 'bold', color: '#cfe3ff', background: 'rgba(120,160,255,0.12)', border: '1px solid rgba(120,160,255,0.3)', borderRadius: '999px', padding: '3px 9px' }}>{b}</span>
                                ))}
                            </div>
                        )}

                        {/* Copy-ready tool-tuned prompts */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                            <div style={{ padding: '8px 10px', borderRadius: '8px', background: '#0B0B0E', border: '1px solid rgba(255,255,255,0.1)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                    <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#9ecbff' }}>🖼️ Tool-Tuned Keyframe Image Prompt</span>
                                    <button onClick={() => copyText(selBp.sameFaceImagePrompt || selBp.finalImagePrompt, 'Image prompt')} disabled={locked} style={{ ...btn, padding: '3px 8px', fontSize: '9.5px' }}>📋 Copy</button>
                                </div>
                                <p style={{ margin: 0, fontSize: '10.5px', color: '#bbb', lineHeight: 1.55, maxHeight: '72px', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{selBp.sameFaceImagePrompt || selBp.finalImagePrompt || '(render scenes to generate)'}</p>
                            </div>
                            <div style={{ padding: '8px 10px', borderRadius: '8px', background: '#0B0B0E', border: '1px solid rgba(255,255,255,0.1)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                    <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#9ecbff' }}>🎥 Dynamic-Duration Video Clip Prompt{selBp.durationSec ? ` (${selBp.startSec ?? 0}–${selBp.endSec ?? '?'}s of reel)` : ''}</span>
                                    <button onClick={() => copyText(selBp.videoMotionPrompt || selScene?.motionPrompt, 'Video prompt')} disabled={locked} style={{ ...btn, padding: '3px 8px', fontSize: '9.5px' }}>📋 Copy</button>
                                </div>
                                <p style={{ margin: 0, fontSize: '10.5px', color: '#bbb', lineHeight: 1.55, maxHeight: '72px', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{selBp.videoMotionPrompt || selScene?.motionPrompt || '(render scenes to generate)'}</p>
                            </div>
                        </div>
                    </>)}
                </>)}
            </>)}
        </div>
    );
};

export default React.memo(SparkDirectorPromptBox);
