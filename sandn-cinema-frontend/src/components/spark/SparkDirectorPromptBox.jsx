import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { sparkToast } from './SparkToast';

// ==========================================
// ✨ SNEVIO SPARK — Phase 5B Cinema Master Director Prompt Box
// Crafts a 15s cinema-grade multi-shot prompt (FREE on Eco), edits it,
// copies a full production pack, and triggers the optional Pro
// single-shot cinema render (FAL_CINEMA_MODELS).
// ==========================================

const GOLD = '#D4AF37';
const FILM_LOOKS = ['35mm Film', 'Anamorphic Cinema', 'Commercial 4K', 'Handheld Natural'];
const DURATIONS = [10, 15];
const LANGUAGES = ['Hinglish (Indian)', 'Hindi', 'Indian English', 'American English'];

const SparkDirectorPromptBox = ({ project, sparkBase, getToken, locked, onChanged, setActiveJob }) => {
    const [cfg, setCfg] = useState({ durationSec: 15, filmLook: '35mm Film', languageAccent: 'Hinglish (Indian)' });
    const [prompt, setPrompt] = useState('');
    const [busy, setBusy] = useState(''); // 'craft' | 'save' | 'cinema' | ''
    const [job, setJob] = useState(null);  // cinemaVideoJob snapshot
    const [blueprints, setBlueprints] = useState([]);
    const [errMsg, setErrMsg] = useState(''); // Sprint 1 — visible inline error, never silent
    const pollRef = useRef(null);
    const promptDirty = useRef(false); // unsaved textarea edits — never wiped by background refreshes
    const isPro = project?.tier === 'PRO_PAID';

    // Sync local state ONLY when the underlying saved values actually change (primitive deps —
    // object identities churn on every project refresh and used to wipe in-progress edits).
    useEffect(() => {
        setCfg({
            durationSec: Number(project?.cinemaConfig?.durationSec) || 15,
            filmLook: project?.cinemaConfig?.filmLook || '35mm Film',
            languageAccent: project?.cinemaConfig?.languageAccent || 'Hinglish (Indian)'
        });
        if (!promptDirty.current) setPrompt(project?.masterDirectorPrompt || '');
        setJob(project?.cinemaVideoJob || null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        project?._id,
        project?.masterDirectorPrompt,
        project?.cinemaConfig?.durationSec,
        project?.cinemaConfig?.filmLook,
        project?.cinemaConfig?.languageAccent,
        project?.cinemaVideoJob?.status,
        project?.cinemaVideoJob?.videoUrl,
        project?.cinemaVideoJob?.errorMessage,
        project?.cinemaVideoJob?.updatedAt
    ]);

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });

    // Blueprint inputs signature — refetch only when prompts/cast actually change,
    // NOT on every asset poll during render-all (kills the GET storm).
    const bpSig = (project?.sceneQueue || [])
        .map(s => `${s.visualPrompt}|${s.motionPrompt}|${s.voiceover}|${(s.characterKeys || []).join(',')}`)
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

    // Phase 5C — never leak the cinema job lock if this panel unmounts mid-render.
    useEffect(() => () => {
        clearInterval(pollRef.current);
        setActiveJob?.(prev => (prev?.type === 'cinema' ? null : prev));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const saveConfig = async (next) => {
        setCfg(next);
        try {
            await axios.put(`${sparkBase}/projects/${project._id}/director-prompt`, { cinemaConfig: next }, { headers: auth() });
            await onChanged?.();
        } catch (e) { setErrMsg(e.response?.data?.message || 'Config save failed'); sparkToast(e.response?.data?.message || 'Config save failed', 'error'); }
    };

    const craft = async () => {
        setBusy('craft'); setErrMsg('');
        promptDirty.current = false; // Sprint 1 — fresh craft always wins over local draft
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/director-prompt`, { cinemaConfig: cfg }, { headers: auth() });
            // Populate the textarea DIRECTLY from the response — never rely on a parent refetch.
            const crafted = res.data?.masterDirectorPrompt || res.data?.data?.masterDirectorPrompt || res.data?.project?.masterDirectorPrompt || '';
            if (res.data?.success && crafted.trim()) {
                setPrompt(crafted);
                promptDirty.current = false;
                sparkToast('✨ Director prompt crafted (Free)', 'success');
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

    const savePrompt = async () => {
        setBusy('save'); setErrMsg('');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/director-prompt`, { masterDirectorPrompt: prompt, cinemaConfig: cfg }, { headers: auth() });
            if (res.data.success) { sparkToast('💾 Director prompt saved', 'success'); promptDirty.current = false; await onChanged?.(); }
            else { setErrMsg(res.data.message || 'Save failed'); sparkToast(res.data.message || 'Save failed', 'error'); }
        } catch (e) { setErrMsg(e.response?.data?.message || 'Save failed'); sparkToast(e.response?.data?.message || 'Save failed', 'error'); }
        finally { setBusy(''); }
    };

    const copyMaster = async () => {
        try { await navigator.clipboard.writeText(prompt || ''); sparkToast('📋 Master prompt copied', 'success'); }
        catch { sparkToast('Copy failed', 'error'); }
    };

    const copyProductionPack = async () => {
        const chars = (project?.characters || []).map(c => `- ${c.name || c.key} (${c.role || 'SUPPORTING'}): ${c.appearanceDesc || 'consistent look'}${c.faceMode === 'MANUAL' && c.refImageUrl ? ` [face ref: ${c.refImageUrl}]` : ' [AI Auto]'}`).join('\n') || '- No locked cast';
        const bps = blueprints.length ? blueprints : (project?.sceneBlueprints || []);
        const scenes = (project?.sceneQueue || []).map((s, i) => {
            const bp = bps[i] || {};
            return `SCENE ${s.sceneNumber || i + 1} (${s.durationSec || 5}s)\nVisual: ${s.visualPrompt || ''}\nImage Prompt: ${bp.sameFaceImagePrompt || bp.finalImagePrompt || ''}\nVideo Prompt: ${bp.videoMotionPrompt || s.motionPrompt || ''}\nVoiceover: "${s.voiceover || ''}"`;
        }).join('\n\n');
        const pack = `🎬 SNEVIO SPARK — PRODUCTION PACK\nTitle: ${project?.title || ''}\nTier: ${project?.tier || ''}\nLanguage: ${project?.projectBible?.language || ''}\n\n═══ CAST ═══\n${chars}\n\n═══ ${cfg.durationSec}s MASTER DIRECTOR PROMPT (${cfg.filmLook} · ${cfg.languageAccent}) ═══\n${prompt || '(not crafted yet)'}\n\n═══ SCENES ═══\n${scenes || '(no scenes)'}`;
        try { await navigator.clipboard.writeText(pack); sparkToast('📦 Full production pack copied', 'success'); }
        catch { sparkToast('Copy failed', 'error'); }
    };

    const renderCinema = async () => {
        if (!isPro) return;
        setBusy('cinema');
        setActiveJob?.({ type: 'cinema', label: '🎬 Rendering 15s cinema video (Pro)…', cancelFn: null });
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

    return (
        <div className="spark-cinema-card" style={{ marginTop: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                <div>
                    <h4 style={{ color: GOLD, margin: 0, fontSize: '14px' }}>🎬 Cinema Master Director — {cfg.durationSec}s {cfg.filmLook}</h4>
                    <p style={{ color: '#999', fontSize: '10.5px', margin: '3px 0 0' }}>One continuous cinema-grade prompt across all scenes • Crafting is <b className="spark-hl-eco">Free (Eco ₹0)</b> • Pro render optional.</p>
                </div>
                {castDrift && (
                    <button onClick={craft} disabled={locked || !!busy} className="spark-cast-drift" title="Cast changed since this prompt was crafted — refresh to sync faces">
                        🔄 Cast changed — Refresh Director Prompt
                    </button>
                )}
            </div>

            {/* Config selectors */}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                    Film Look
                    <select value={cfg.filmLook} onChange={e => saveConfig({ ...cfg, filmLook: e.target.value })} disabled={locked} style={selStyle}>
                        {FILM_LOOKS.map(f => <option key={f} value={f}>{f}</option>)}
                    </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                    Duration
                    <select value={cfg.durationSec} onChange={e => saveConfig({ ...cfg, durationSec: Number(e.target.value) })} disabled={locked} style={selStyle}>
                        {DURATIONS.map(d => <option key={d} value={d}>{d}s</option>)}
                    </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#aaa', fontSize: '10.5px', fontWeight: 'bold' }}>
                    Language
                    <select value={cfg.languageAccent} onChange={e => saveConfig({ ...cfg, languageAccent: e.target.value })} disabled={locked} style={selStyle}>
                        {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                </label>
            </div>

            {/* Sprint 1 — visible inline error banner (never fail silently) */}
            {errMsg && (
                <div style={{ marginTop: '8px', padding: '8px 11px', background: 'rgba(255,107,107,0.09)', border: '1px solid rgba(255,107,107,0.4)', borderRadius: '8px', color: '#ff9d9d', fontSize: '11px', fontWeight: 'bold', lineHeight: 1.5 }}>
                    ⚠ {errMsg}
                </div>
            )}

            {/* Editable master prompt */}
            <textarea
                value={prompt}
                onChange={e => { promptDirty.current = true; setPrompt(e.target.value); }}
                disabled={locked}
                placeholder='Click "✨ Craft / Refresh Prompt" to generate a cinema-grade director prompt…'
                style={{ width: '100%', minHeight: '110px', resize: 'vertical', padding: '10px 12px', borderRadius: '9px', border: '1px solid rgba(212,175,55,0.3)', background: '#0B0B0E', color: '#f0e6c8', fontSize: '11.5px', lineHeight: 1.55, boxSizing: 'border-box', fontFamily: 'inherit' }}
            />

            {/* Action bar */}
            <div style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', marginTop: '8px', alignItems: 'center' }}>
                <button onClick={craft} disabled={locked || !!busy} style={{ ...btn, color: GOLD, borderColor: 'rgba(212,175,55,0.6)', fontWeight: 'bold' }} title="Generate a fresh cinema-grade director prompt — 100% Free on Eco">
                    {busy === 'craft' ? '⏳ Crafting…' : '✨ Craft / Refresh Prompt (Free)'}
                </button>
                <button onClick={copyMaster} disabled={locked || !prompt} style={btn} title="Copy the master director prompt">📋 Copy Master Prompt</button>
                <button onClick={copyProductionPack} disabled={locked} style={btn} title="Copy title + cast + master prompt + every scene's prompts & voiceover">📦 Copy Full Production Pack</button>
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

            {/* Cinema render result */}
            {job?.status === 'READY' && job.videoUrl && (
                <div style={{ marginTop: '10px' }}>
                    <div style={{ fontSize: '10.5px', color: '#7ee2a8', fontWeight: 'bold', marginBottom: '5px' }}>✓ Cinema video ready{job.providerUsed ? ` — ${job.providerUsed}` : ''}</div>
                    <video controls playsInline src={job.videoUrl} style={{ width: 'min(220px, 60vw)', aspectRatio: '9/16', borderRadius: '10px', border: '1px solid rgba(212,175,55,0.4)', background: '#000', display: 'block' }} />
                    <a href={job.videoUrl} download={`spark-cinema-${project?._id}.mp4`} style={{ ...btn, display: 'inline-block', marginTop: '6px', textDecoration: 'none' }}>⬇ Download MP4</a>
                </div>
            )}
            {job?.status === 'FAILED' && job.errorMessage && (
                <div style={{ marginTop: '8px', color: '#ff9d9d', fontSize: '10.5px' }}>⚠ Cinema render failed: {job.errorMessage}</div>
            )}
        </div>
    );
};

export default React.memo(SparkDirectorPromptBox);
