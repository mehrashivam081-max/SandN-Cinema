import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { sparkToast } from './SparkToast';
import { getProjectReadiness, hasVisual } from './sparkReadiness';
import { downloadSparkAsset } from './sparkDownload';

// ==========================================
// ✨ SNEVIO SPARK — Phase 3 Export Studio
// FFmpeg MP4 reel / dubbed-video export with live progress polling.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const SparkExportPanel = ({ project, sparkBase, getToken, disabled, onChanged, onExportBusy, isTranslator, activeJob, setActiveJob }) => {
    const [settings, setSettings] = useState({
        resolution: '720p', // Phase 6A — explicit Quality pick: '720p' fast draft | '1080p' HD final
        kenBurns: true,
        transitions: true,
        captions: true,
        captionPosition: 'bottom',
        captionSource: 'VOICEOVER', // Sprint 2 — 'VOICEOVER' subtitles (default) | 'TITLE' scene headlines
        bgmUrl: '',
        bgmVolume: 0.15,
        // Phase 6B — Brand Polish
        brandWatermark: false,
        brandLogoUrl: '',
        outroEnabled: false,
        outroTitle: '',
        outroSubtitle: ''
    });
    const [brandAssets, setBrandAssets] = useState([]); // Phase 6B — Brand Assets Library for logo pick
    const [job, setJob] = useState(project?.exportJob || null);
    const [bgmName, setBgmName] = useState('');
    const [bgmBusy, setBgmBusy] = useState(false);
    const [starting, setStarting] = useState(false);
    const pollRef = useRef(null);
    const fileRef = useRef(null);
    const wasRendering = useRef(false);
    const cancellingRef = useRef(false); // Sprint 1 — optimistic cancel guard

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });
    const scenes = project?.sceneQueue || [];
    // Sprint 1 — shared readiness state machine (visual AND audio = ready).
    const readiness = getProjectReadiness(scenes);
    const renderable = readiness.visualCount;
    const aiClips = scenes.filter(s => s.videoClipUrl).length;
    const kenBurnsScenes = scenes.filter(s => s.imageUrl && !s.videoClipUrl).length;
    const missingImages = scenes.filter((s, i) => !hasVisual(s) && (s.audioUrl || s.voiceover || s.onScreenText));
    const canExport = isTranslator
        ? !!(project?.translation?.dubbedAudioUrl && (project?.inputMeta?.sourceVideoUrl || project?.inputMeta?.videoUrl))
        : renderable > 0 && missingImages.length === 0;

    // Phase 6B — load Brand Assets Library once for the corner-logo picker.
    useEffect(() => {
        if (isTranslator || !project?._id) return;
        axios.get(`${sparkBase}/brand-assets`, { headers: auth() })
            .then(res => setBrandAssets(Array.isArray(res.data?.data) ? res.data.data : []))
            .catch(() => {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project?._id]);

    // Sync job state when project refreshes
    useEffect(() => { setJob(project?.exportJob || null); }, [project?._id, project?.exportJob?.status, project?.exportJob?.updatedAt]);

    // Report export activity upward so scene controls lock during FFmpeg render.
    useEffect(() => { onExportBusy?.(job?.status === 'RENDERING'); }, [job?.status, onExportBusy]);
    // Phase 5C — never leak the global job lock if this panel unmounts mid-export.
    useEffect(() => () => {
        onExportBusy?.(false);
        setActiveJob?.(prev => (prev?.type === 'export' ? null : prev));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Phase 5A — register the FFmpeg export in the hub's unified job bar (with real cancel).
    useEffect(() => {
        if (!setActiveJob) return;
        if (job?.status === 'RENDERING') {
            setActiveJob({ type: 'export', label: `Exporting Final MP4 — ${Math.max(0, Math.min(100, Number(job.progress) || 0))}%${job.stage ? ` · ${job.stage}` : ''}`, cancelFn: cancelExportJob });
        } else if (activeJob?.type === 'export') {
            setActiveJob(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [job?.status, job?.progress, job?.stage]);

    // Poll export-status every 2.5s while rendering
    useEffect(() => {
        if (job?.status !== 'RENDERING' || !project?._id) {
            if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
            return;
        }
        wasRendering.current = true;
        pollRef.current = setInterval(async () => {
            if (cancellingRef.current) return; // Sprint 1 — ignore in-flight polls during cancel
            try {
                const res = await axios.get(`${sparkBase}/projects/${project._id}/export-status`, { headers: auth() });
                if (cancellingRef.current) return; // resolved mid-cancel — never resurrect
                const j = res.data?.data?.exportJob;
                if (j) {
                    setJob(j);
                    if (j.status === 'READY') {
                        sparkToast('🎬 MP4 export ready!', 'success');
                        clearInterval(pollRef.current); pollRef.current = null;
                        onChanged?.();
                    } else if (j.status === 'FAILED') {
                        sparkToast(`Export failed: ${j.errorMessage || 'unknown'}`, 'error');
                        clearInterval(pollRef.current); pollRef.current = null;
                        onChanged?.();
                    } else if (j.status === 'CANCELLED') {
                        sparkToast('🛑 Export cancelled', 'info');
                        clearInterval(pollRef.current); pollRef.current = null;
                        onChanged?.();
                    }
                }
            } catch (e) { /* keep polling */ }
        }, 2500);
        return () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [job?.status, project?._id]);

    const startExport = async () => {
        setStarting(true);
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/export`, settings, { headers: auth() });
            if (res.data.success) {
                sparkToast('🎬 Export started — rendering in background', 'success');
                setJob(res.data.data?.exportJob || { status: 'RENDERING', progress: 0, stage: 'Starting…' });
                onChanged?.();
            } else sparkToast(res.data.message || 'Export failed to start', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Export failed to start', 'error'); }
        setStarting(false);
    };

    // Real FFmpeg cancellation — SIGTERM → SIGKILL server-side.
    // Sprint 1 — fully optimistic: kill the poll FIRST so a late tick can never
    // flip CANCELLED back to RENDERING, then persist + refresh + unlock.
    const cancelExportJob = async () => {
        if (cancellingRef.current) return;
        cancellingRef.current = true;
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        setJob(j => ({ ...(j || {}), status: 'CANCELLED', stage: 'Cancelling export…', progress: 0 }));
        onExportBusy?.(false);
        setActiveJob?.(prev => (prev?.type === 'export' ? { ...prev, label: 'Cancelling export…' } : prev));
        try {
            await axios.post(`${sparkBase}/projects/${project._id}/export/cancel`, {}, { headers: auth() });
            sparkToast('🛑 Export cancelled', 'info');
        } catch (e) {
            sparkToast(e.response?.data?.message || 'Cancel failed', 'error');
        } finally {
            setJob(j => ({ ...(j || {}), status: 'CANCELLED', stage: 'Export cancelled', progress: 0, errorMessage: '' }));
            setActiveJob?.(prev => (prev?.type === 'export' ? null : prev));
            cancellingRef.current = false;
            await onChanged?.(); // one clean refresh — server already persisted CANCELLED
        }
    };

    const uploadBgm = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setBgmBusy(true);
        try {
            const fd = new FormData();
            fd.append('file', file);
            const res = await axios.post(`${sparkBase}/projects/${project._id}/upload-bgm`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
            if (res.data.success) {
                setSettings(s => ({ ...s, bgmUrl: res.data.data.bgmUrl }));
                setBgmName(res.data.data.filename || 'BGM');
                sparkToast('🎵 BGM attached', 'success');
            } else sparkToast(res.data.message || 'BGM upload failed', 'error');
        } catch (err) { sparkToast(err.response?.data?.message || 'BGM upload failed', 'error'); }
        setBgmBusy(false);
    };

    const toggle = (key) => setSettings(s => ({ ...s, [key]: !s[key] }));
    const selectStyle = { padding: '7px 10px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '12px' };
    const lab = { color: '#bbb', fontSize: '11px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' };
    const isRendering = job?.status === 'RENDERING';
    const pct = Math.max(0, Math.min(100, Number(job?.progress) || 0));

    return (
        <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                    <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>{isTranslator ? '🎬 Export Dubbed MP4' : '🎬 Export Reel MP4'}</h3>
                    <p style={{ color: '#888', fontSize: '11px', margin: '4px 0 0' }}>
                        {isTranslator
                            ? 'Mux original video + translated neural dub → permanent MP4 + SRT.'
                            : `FFmpeg stitch • Ken Burns • captions • BGM • ${renderable}/${scenes.length} scenes ready${aiClips ? ` • ${aiClips} AI/Video clip${aiClips > 1 ? 's' : ''} · ${kenBurnsScenes} Ken Burns` : ''}`}
                    </p>
                </div>
                <button onClick={startExport} disabled={!canExport || disabled || isRendering || starting} style={{ padding: '11px 20px', border: 'none', borderRadius: '10px', cursor: (!canExport || disabled || isRendering || starting) ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '13px', opacity: (!canExport || disabled || isRendering || starting) ? 0.55 : 1 }} title={!canExport ? (isTranslator ? 'Needs source video + dubbed audio' : `${missingImages.length} scene(s) missing images`) : ''}>
                    {isRendering ? '⏳ Rendering…' : starting ? 'Starting…' : '🎬 Render Final MP4'}
                </button>
            </div>

            {!canExport && !isRendering && (
                <div style={{ marginTop: '10px', padding: '8px 12px', background: 'rgba(241,196,15,0.08)', border: '1px solid rgba(241,196,15,0.3)', borderRadius: '8px', color: '#f1c40f', fontSize: '11.5px' }}>
                    {isTranslator
                        ? 'Run the translation pipeline first — you need the source video and a generated dubbed audio track.'
                        : missingImages.length
                            ? `⚠ Missing visuals on Scene #${missingImages.map((s, i) => s.sceneNumber || readiness.missingVisualScenes[i] || '?').join(', #')} — generate or upload before exporting.`
                            : 'Render at least one scene before exporting.'}
                </div>
            )}

            {/* Settings — locked while FFmpeg is rendering */}
            {!isTranslator && (
                <fieldset disabled={isRendering} style={{ border: 'none', padding: 0, margin: '12px 0 0', minWidth: 0, opacity: isRendering ? 0.55 : 1 }}>
                <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <label style={lab}><input type="checkbox" checked={settings.kenBurns} onChange={() => toggle('kenBurns')} /> Ken Burns Motion</label>
                    <label style={lab} title="Subtle 0.25s fade in/out on each scene clip"><input type="checkbox" checked={settings.transitions} onChange={() => toggle('transitions')} /> Scene Transitions</label>
                    <label style={lab}><input type="checkbox" checked={settings.captions} onChange={() => toggle('captions')} /> Burned Captions</label>
                    {settings.captions && (
                        <select value={settings.captionPosition} onChange={e => setSettings(s => ({ ...s, captionPosition: e.target.value }))} style={selectStyle}>
                            <option value="bottom">Bottom</option>
                            <option value="center">Center</option>
                        </select>
                    )}
                    {settings.captions && (
                        <div style={{ display: 'inline-flex', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '8px', overflow: 'hidden' }} title="What text gets burned into the MP4 as captions">
                            {[['VOICEOVER', '🎙️ Voiceover Subtitles'], ['TITLE', '🏷️ Scene Titles']].map(([k, label]) => (
                                <button key={k} onClick={() => setSettings(s => ({ ...s, captionSource: k }))} style={{
                                    padding: '7px 11px', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap',
                                    background: settings.captionSource === k ? 'rgba(212,175,55,0.18)' : 'transparent',
                                    color: settings.captionSource === k ? GOLD : '#999'
                                }}>{label}</button>
                            ))}
                        </div>
                    )}
                    <select value={settings.resolution} onChange={e => setSettings(s => ({ ...s, resolution: e.target.value }))} style={selectStyle} title="Render quality — 720p is much faster for drafts">
                        <option value="720p">⚡ 720p Fast (Draft)</option>
                        <option value="1080p">💎 1080p HD (Final)</option>
                    </select>
                </div>
                </fieldset>
            )}
            {!isTranslator && (
                <fieldset disabled={isRendering} style={{ border: 'none', padding: 0, margin: '12px 0 0', minWidth: 0, opacity: isRendering ? 0.55 : 1 }}>
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '12px', alignItems: 'center' }}>
                    <input ref={fileRef} type="file" accept="audio/*" style={{ display: 'none' }} onChange={uploadBgm} />
                    <button onClick={() => fileRef.current?.click()} disabled={bgmBusy} style={{ padding: '7px 12px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px', fontWeight: 'bold' }}>
                        {bgmBusy ? '⏳ Uploading…' : '🎵 Add BGM'}
                    </button>
                    {bgmName && <span style={{ color: '#7ee2a8', fontSize: '11px' }}>🎵 {bgmName}</span>}
                    {settings.bgmUrl && (
                        <>
                            <span style={{ color: '#888', fontSize: '11px' }}>Vol</span>
                            <input type="range" min="5" max="35" value={Math.round(settings.bgmVolume * 100)} onChange={e => setSettings(s => ({ ...s, bgmVolume: Number(e.target.value) / 100 }))} style={{ width: '110px' }} />
                            <span style={{ color: '#bbb', fontSize: '11px' }}>{Math.round(settings.bgmVolume * 100)}%</span>
                            <button onClick={() => setSettings(s => ({ ...s, bgmUrl: '' }))} style={{ padding: '4px 8px', border: '1px solid rgba(255,107,107,0.4)', borderRadius: '6px', cursor: 'pointer', background: 'transparent', color: '#ff9d9d', fontSize: '10px' }}>✕ Remove</button>
                        </>
                    )}
                </div>
                </fieldset>
            )}

            {/* ===== Phase 6B: Brand Polish — corner watermark + 2s luxury outro ===== */}
            {!isTranslator && (
                <fieldset disabled={isRendering} style={{ border: 'none', padding: 0, margin: '12px 0 0', minWidth: 0, opacity: isRendering ? 0.55 : 1 }}>
                <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: `1px solid rgba(255,255,255,0.08)` }}>
                    <div style={{ fontSize: '11px', fontWeight: 'bold', color: GOLD, marginBottom: '8px' }}>🏷️ Brand Polish</div>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <label style={lab} title="Overlay your logo at the top-right corner of every frame (13% width, subtle opacity)">
                            <input type="checkbox" checked={settings.brandWatermark} onChange={() => toggle('brandWatermark')} /> Corner Brand Logo
                        </label>
                        {settings.brandWatermark && (
                            <select value={settings.brandLogoUrl} onChange={e => setSettings(s => ({ ...s, brandLogoUrl: e.target.value }))} style={selectStyle} title="Pick a logo from your Brand Assets Library">
                                <option value="">— pick logo —</option>
                                {brandAssets.filter(a => a.url).map(a => (
                                    <option key={a._id || a.url} value={a.url}>{a.label || a.category || 'Brand asset'}</option>
                                ))}
                            </select>
                        )}
                        <label style={lab} title="Append a crisp 2-second dark-luxury end card with your headline + CTA">
                            <input type="checkbox" checked={settings.outroEnabled} onChange={() => toggle('outroEnabled')} /> ✨ 2s Brand Outro Card
                        </label>
                    </div>
                    {settings.outroEnabled && (
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' }}>
                            <input value={settings.outroTitle} onChange={e => setSettings(s => ({ ...s, outroTitle: e.target.value }))} placeholder={`Headline (default: ${project?.title || 'project title'})`} maxLength={120}
                                style={{ ...selectStyle, flex: '1 1 200px' }} />
                            <input value={settings.outroSubtitle} onChange={e => setSettings(s => ({ ...s, outroSubtitle: e.target.value }))} placeholder="CTA / Website (e.g. snevio.com)" maxLength={160}
                                style={{ ...selectStyle, flex: '1 1 160px' }} />
                        </div>
                    )}
                </div>
                </fieldset>
            )}

            {/* Progress */}
            {isRendering && (
                <div style={{ marginTop: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#bbb', fontSize: '11px', marginBottom: '5px' }}>
                        <span>{job?.stage || 'Rendering…'}</span>
                        <span style={{ color: GOLD, fontWeight: 'bold' }}>{pct}%</span>
                    </div>
                    <div style={{ height: '8px', borderRadius: '6px', background: '#0B0B0E', border: `1px solid ${BORDER}`, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg,#D4AF37,#f5d97a)', transition: 'width 0.6s ease', borderRadius: '6px' }} />
                    </div>
                    <button onClick={cancelExportJob} style={{ marginTop: '8px', padding: '6px 14px', border: '1px solid rgba(255,107,107,0.5)', borderRadius: '8px', cursor: 'pointer', background: 'rgba(255,107,107,0.1)', color: '#ff9d9d', fontSize: '11px', fontWeight: 'bold' }}>
                        ✖ Cancel Export
                    </button>
                </div>
            )}

            {job?.status === 'CANCELLED' && (
                <div style={{ marginTop: '12px', padding: '8px 12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: '8px', color: '#999', fontSize: '11.5px' }}>
                    🛑 Export cancelled — partial files cleaned up. You can re-render anytime.
                </div>
            )}

            {job?.status === 'FAILED' && job?.errorMessage && (
                <div style={{ marginTop: '12px', padding: '9px 12px', background: 'rgba(255,107,107,0.08)', border: '1px solid rgba(255,107,107,0.35)', borderRadius: '8px', color: '#ffb4b4', fontSize: '11.5px', lineHeight: 1.5 }}>
                    {job.errorMessage}
                </div>
            )}

            {/* Result player */}
            {job?.status === 'READY' && job?.videoUrl && (
                <div style={{ marginTop: '14px', display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <video controls playsInline src={job.videoUrl} style={{ width: 'min(240px, 60vw)', aspectRatio: '9/16', borderRadius: '12px', border: `1px solid ${BORDER}`, background: '#000' }} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ color: '#7ee2a8', fontSize: '12px', fontWeight: 'bold' }}>✅ Export ready{job.durationSec ? ` • ${Math.floor(job.durationSec / 60)}:${String(job.durationSec % 60).padStart(2, '0')}` : ''}</div>
                        {/* Caption burn confirmation — honest backend-reported status */}
                        {job.captionsBurned ? (
                            <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#7ee2a8' }}>✓ Captions burned into MP4</div>
                        ) : (
                            <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#f1c40f' }}>⚠ Captions SRT only{job.captionsNote ? ` — ${job.captionsNote}` : ''}</div>
                        )}
                        <button onClick={() => downloadSparkAsset(job.videoUrl, `spark-reel-${project?._id || 'export'}.mp4`, { sparkBase, getToken })} style={{ padding: '9px 14px', border: 'none', borderRadius: '8px', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', textAlign: 'center' }}>⬇️ Download MP4</button>
                        {job.srtUrl && <button onClick={() => downloadSparkAsset(job.srtUrl, `spark-reel-${project?._id || 'export'}.srt`, { sparkBase, getToken })} style={{ padding: '9px 14px', border: `1px solid ${BORDER}`, borderRadius: '8px', background: 'transparent', color: '#ccc', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', textAlign: 'center' }}>⬇️ Download SRT</button>}
                        <button onClick={startExport} disabled={disabled || isRendering || starting} style={{ padding: '9px 14px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: GOLD, fontWeight: 'bold', fontSize: '12px' }}>🔄 Re-render MP4</button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default React.memo(SparkExportPanel);
