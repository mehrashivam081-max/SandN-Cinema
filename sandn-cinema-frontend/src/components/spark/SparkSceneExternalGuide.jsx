import React, { useEffect, useRef, useState } from 'react';
import { sparkToast } from './SparkToast';

// ==========================================
// ✨ SNEVIO SPARK — Phase 5B Per-Scene 4-Part Guided 3rd-Party Mode
// Shows ONE active part at a time: Face Ref → Image Prompt →
// Video & Voice → Bring Back. Deterministic ₹0 prompts from
// project.sceneBlueprints (computed server-side).
// ==========================================

const PARTS = ['1. Face Ref', '2. Image Prompt', '3. Video & Voice', '4. Bring Back'];
const TONE_CLS = { eco: 'spark-hl-eco', cast: 'spark-hl-cast', pro: 'spark-hl-pro', warn: 'spark-hl-warn' };

const copyText = async (text, label) => {
    try {
        await navigator.clipboard.writeText(text || '');
        sparkToast(`📋 ${label} copied`, 'success');
    } catch {
        sparkToast('Copy failed — select & copy manually', 'error');
    }
};

const SparkSceneExternalGuide = ({ scene, sceneIndex, blueprint, sparkBase, getToken, locked, onChanged, onUploadExternalImage, onUploadExternalClip }) => {
    const [open, setOpen] = useState(false);
    const [part, setPart] = useState(0);
    const [done, setDone] = useState({});
    const [confirmed, setConfirmed] = useState(false);
    const imgRef = useRef(null);
    const clipRef = useRef(null);

    // Reset the "asset linked" banner when this scene's assets actually change.
    useEffect(() => { setConfirmed(false); }, [scene?.imageUrl, scene?.videoClipUrl]);

    if (!scene) return null;
    // Sprint 1 — defensive reads: blueprint may be missing/partial while loading.
    const bp = (blueprint && typeof blueprint === 'object') ? blueprint : {};
    const chars = Array.isArray(bp.taggedCharacters) ? bp.taggedCharacters : [];
    const rec = (bp.recommendation && typeof bp.recommendation === 'object') ? bp.recommendation : {};
    const bestExternal = Array.isArray(rec.bestExternal) ? rec.bestExternal : [];
    const imagePrompt = String(bp.sameFaceImagePrompt || bp.finalImagePrompt || scene.visualPrompt || 'No prompt available.');
    const videoPrompt = String(bp.videoMotionPrompt || scene.motionPrompt || 'No motion prompt available.');
    const toneCls = TONE_CLS[rec.tone] || 'spark-hl-pro';

    const markDone = () => {
        const next = { ...done, [part]: true };
        setDone(next);
        if (part < 3) setPart(part + 1);
    };
    const jumpTo = (p) => { if (!locked) setPart(p); };

    const downloadFace = async (c) => {
        if (!c?.refImageUrl) return;
        try {
            const res = await fetch(c.refImageUrl);
            const blob = await res.blob();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `spark-face-${c.key || 'ref'}.jpg`;
            a.click();
            URL.revokeObjectURL(a.href);
            sparkToast(`⬇ Face ref downloaded: ${c.name}`, 'success');
        } catch { sparkToast('Face download failed', 'error'); }
    };

    const handleUpload = (kind, file) => {
        if (!file) return;
        if (kind === 'image') onUploadExternalImage?.(sceneIndex, file);
        else onUploadExternalClip?.(sceneIndex, file);
        setConfirmed(true);
    };

    const recPill = (
        <button
            className={`spark-tool-pill ${toneCls}`}
            onClick={() => setOpen(o => !o)}
            title={rec.reason || 'Recommended tool for this scene'}
            style={{ border: 'none', cursor: 'pointer' }}
        >
            🎯 {rec.label || 'AI tool'}
        </button>
    );

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {/* Compact always-visible strip: recommendation pill + guide toggle */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                {recPill}
                {scene.externalAssetSource && <span className="spark-external-badge" title="This asset was created in an external AI tool and brought back">✓ External Asset</span>}
                <button
                    onClick={() => setOpen(o => !o)}
                    disabled={locked}
                    className="spark-hl-cast"
                    style={{ ...btnStyle, marginLeft: 'auto' }}
                    title="Open the 4-part guided workflow: face refs → prompts → bring-back upload"
                >
                    {open ? '✕ Close Guide' : '🔗 3rd-Party Guide'}
                </button>
            </div>

            {open && (
                <div style={{ background: '#0B0B0E', border: '1px solid rgba(201,167,255,0.3)', borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {/* Step strip */}
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                        {PARTS.map((label, p) => (
                            <button key={p} onClick={() => jumpTo(p)} className={`spark-guide-step ${p === part ? 'spark-guide-active' : ''} ${done[p] ? 'spark-guide-done' : ''}`}>
                                {done[p] ? '✓ ' : ''}{label}
                            </button>
                        ))}
                    </div>

                    {/* PART 1 — Face Reference */}
                    {part === 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ fontSize: '11px', color: '#c9a7ff', fontWeight: 'bold' }}>👤 Step 1 — Face Reference Ready</div>
                            {chars.length ? (
                                <>
                                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                        {chars.map(c => (
                                            <div key={c.key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', padding: '7px', minWidth: '86px' }}>
                                                {c.refImageUrl ? (
                                                    <img src={c.refImageUrl} alt={c.name} style={{ width: '52px', height: '52px', objectFit: 'cover', borderRadius: '8px' }} />
                                                ) : (
                                                    <div style={{ width: '52px', height: '52px', borderRadius: '8px', background: '#15151a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px' }}>🎲</div>
                                                )}
                                                <span style={{ fontSize: '9.5px', color: '#ddd', fontWeight: 'bold' }}>{c.name || c.key}</span>
                                                {c.faceMode === 'MANUAL' && c.refImageUrl ? (
                                                    <button onClick={() => downloadFace(c)} disabled={locked} style={miniBtn} title="Download this face photo to attach in external tools">⬇ Download Face</button>
                                                ) : (
                                                    <span style={{ fontSize: '8.5px', color: '#888' }}>AI Auto face</span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                    <p style={{ color: '#aaa', fontSize: '10.5px', margin: 0 }}>Attach this face photo in the <b>Subject / Face Reference</b> slot of Whisk, Nano Banana, Fal, or Kling.</p>
                                </>
                            ) : (
                                <p style={{ color: '#aaa', fontSize: '10.5px', margin: 0 }}>No tagged cast on this scene — proceed directly to Step 2, or upload a face in Step 2: Cast.</p>
                            )}
                        </div>
                    )}

                    {/* PART 2 — Same-Face Image Prompt */}
                    {part === 1 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                                <span style={{ fontSize: '11px', color: '#f5d97a', fontWeight: 'bold' }}>🖼️ Step 2 — Same-Face Image Prompt</span>
                                <span className="spark-tool-chip">9:16 Vertical</span>
                            </div>
                            <div className="spark-prompt-block">{imagePrompt}</div>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <button onClick={() => copyText(bp.sameFaceImagePrompt || bp.finalImagePrompt || scene.visualPrompt, 'Image Prompt')} disabled={locked} style={{ ...btnStyle, color: GOLD }}>📋 Copy Image Prompt</button>
                                {bestExternal.map(t => <span key={t} className="spark-tool-chip">{t}</span>)}
                            </div>
                            {rec.reason && <p style={{ color: '#999', fontSize: '10px', margin: 0 }}>{rec.reason}</p>}
                        </div>
                    )}

                    {/* PART 3 — Video & Voice */}
                    {part === 2 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <span style={{ fontSize: '11px', color: '#7ec8ff', fontWeight: 'bold' }}>🎬 Step 3 — 5s Motion / Video Prompt & Voice (Optional)</span>
                            <div className="spark-prompt-block">{videoPrompt}</div>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                                <button onClick={() => copyText(bp.videoMotionPrompt || scene.motionPrompt, 'Video Prompt')} disabled={locked} style={{ ...btnStyle, color: '#7ec8ff' }}>📋 Copy Video Prompt</button>
                                {(scene.audioUrl || bp.audioUrl) && (
                                    <a href={scene.audioUrl || bp.audioUrl} download={`spark-voiceover-${(scene.sceneNumber || sceneIndex + 1)}.mp3`} style={{ ...btnStyle, textDecoration: 'none' }} title="Download voiceover MP3">⬇ Download Voice MP3</a>
                                )}
                            </div>
                            {(scene.voiceover || bp.voiceover) && (
                                <div>
                                    <div style={{ fontSize: '9.5px', color: '#7ec8ff', fontWeight: 'bold', marginBottom: '3px' }}>🗣️ Voiceover dialogue</div>
                                    <div className="spark-voiceover-text">{scene.voiceover || bp.voiceover}</div>
                                </div>
                            )}
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <span style={{ fontSize: '9.5px', color: '#888' }}>Video tools:</span>
                                {['Google Flow (Veo 3.1)', 'Kling', 'Seedance', 'Fal H3 Max'].map(t => <span key={t} className="spark-tool-chip">{t}</span>)}
                            </div>
                        </div>
                    )}

                    {/* PART 4 — Bring Back */}
                    {part === 3 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <span style={{ fontSize: '11px', color: '#7ee2a8', fontWeight: 'bold' }}>📥 Step 4 — Bring Back to Snevio</span>
                            <p style={{ color: '#aaa', fontSize: '10.5px', margin: 0 }}>Generate in your external tool, download the file, then upload it here — it will be badged as an <b className="spark-hl-cast">✓ External Asset</b> and stitched into the Final MP4.</p>
                            <input ref={imgRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { handleUpload('image', e.target.files?.[0]); e.target.value = ''; }} />
                            <input ref={clipRef} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" style={{ display: 'none' }} onChange={e => { handleUpload('clip', e.target.files?.[0]); e.target.value = ''; }} />
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                <button onClick={() => imgRef.current?.click()} disabled={locked} style={{ ...btnStyle, color: '#c9a7ff', borderColor: 'rgba(201,167,255,0.45)' }} title="Upload an image generated in Whisk / Nano Banana / Fal / Kling">⬆ Upload Image from Tool</button>
                                <button onClick={() => clipRef.current?.click()} disabled={locked} style={{ ...btnStyle, color: '#7ec8ff', borderColor: 'rgba(126,200,255,0.45)' }} title="Upload a video clip generated in Veo / Kling / Seedance">🎬 Upload Video Clip from Tool</button>
                            </div>
                            {confirmed && <div className="spark-guide-confirm">✓ Asset linked — ready for Final MP4 Stitch in Step 4!</div>}
                        </div>
                    )}

                    {/* Prev / Done nav */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.07)', paddingTop: '7px' }}>
                        <button onClick={() => jumpTo(Math.max(0, part - 1))} disabled={part === 0 || locked} style={{ ...btnStyle, opacity: part === 0 ? 0.4 : 1 }}>← Prev</button>
                        <span style={{ fontSize: '9.5px', color: '#666' }}>Part {part + 1} of 4</span>
                        <button onClick={markDone} disabled={locked} style={{ ...btnStyle, color: '#0B0B0E', background: 'linear-gradient(135deg,#7ee2a8,#5cb87e)', border: 'none', fontWeight: 'bold' }}>
                            {part === 3 ? '✓ Done' : '✓ Done → Next Part'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

const btnStyle = {
    padding: '6px 10px', border: '1px solid rgba(212,175,55,0.35)', borderRadius: '8px',
    background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '10.5px', fontWeight: 'bold',
    cursor: 'pointer', whiteSpace: 'nowrap'
};
const miniBtn = {
    padding: '3px 8px', border: '1px solid rgba(212,175,55,0.35)', borderRadius: '7px',
    background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '9.5px', fontWeight: 'bold', cursor: 'pointer'
};

export default React.memo(SparkSceneExternalGuide);
