import React, { useEffect, useRef, useState } from 'react';
import { sparkToast } from './SparkToast';
import { downloadSparkAsset } from './sparkDownload';

// ==========================================
// ✨ SNEVIO SPARK — Phase 5B/2C Per-Scene 3rd-Party Guided Mode
// Compact card strip (tool pill + external badge) opens ONE shared
// right slide-over drawer with the 4-part workflow:
// Face Ref → Image Prompt → Video & Voice → Bring Back.
// Deterministic ₹0 prompts from project.sceneBlueprints.
// ==========================================

const PARTS = ['1. Face Ref', '2. Image Prompt', '3. Video & Voice', '4. Bring Back'];
const TONE_CLS = { eco: 'spark-hl-eco', cast: 'spark-hl-cast', pro: 'spark-hl-pro', warn: 'spark-hl-warn' };
const GOLD = '#D4AF37';

const copyText = async (text, label) => {
    try {
        await navigator.clipboard.writeText(text || '');
        sparkToast(`📋 ${label} copied`, 'success');
    } catch {
        sparkToast('Copy failed — select & copy manually', 'error');
    }
};

// Sprint 1 defensive reads — blueprint may be missing/partial while loading.
const normBp = (blueprint) => {
    const bp = (blueprint && typeof blueprint === 'object') ? blueprint : {};
    const rec = (bp.recommendation && typeof bp.recommendation === 'object') ? bp.recommendation : {};
    return {
        chars: Array.isArray(bp.taggedCharacters) ? bp.taggedCharacters : [],
        bestExternal: Array.isArray(rec.bestExternal) ? rec.bestExternal : [],
        rec,
        shotSpec: (bp.shotSpec && typeof bp.shotSpec === 'object') ? bp.shotSpec : {},
        durationSec: Number(bp.durationSec) || 0,
        startSec: bp.startSec, endSec: bp.endSec,
        enginePref: String(bp.enginePref || 'AUTO'),
        effectiveEngine: String(bp.effectiveEngine || ''),
        imagePrompt: String(bp.sameFaceImagePrompt || bp.finalImagePrompt || ''),
        videoPrompt: String(bp.videoMotionPrompt || ''),
        voiceover: String(bp.voiceover || ''),
        audioUrl: String(bp.audioUrl || '')
    };
};

// ---------- Compact always-visible card strip ----------
const SparkSceneExternalGuide = ({ scene, blueprint, locked, onOpen, showButton = true }) => {
    if (!scene) return null;
    const { rec } = normBp(blueprint);
    const toneCls = TONE_CLS[rec.tone] || 'spark-hl-pro';
    return (
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
                className={`spark-tool-pill ${toneCls}`}
                title={rec.reason || 'Recommended tool for this scene'}
                style={{ border: 'none', cursor: 'help' }}
            >
                🎯 {rec.label || 'AI tool'}
            </button>
            {scene.externalAssetSource && <span className="spark-external-badge" title="This asset was created in an external AI tool and brought back">✓ External Asset</span>}
            {showButton && (
            <button
                onClick={onOpen}
                disabled={locked}
                className="spark-hl-cast"
                style={btnStyle}
                title="Open the guided 3rd-party workflow drawer: face refs → prompts → bring-back upload"
            >
                🔗 3rd-Party
            </button>
            )}
        </div>
    );
};

// ---------- Shared right slide-over drawer ----------
const SparkExternalGuideDrawer = ({ scene, sceneIndex, totalScenes, blueprint, locked, onClose, onPrev, onNext, onUploadExternalImage, onUploadExternalClip, sparkBase, getToken }) => {
    const [part, setPart] = useState(0);
    const [done, setDone] = useState({});
    const [confirmed, setConfirmed] = useState(false);
    const imgRef = useRef(null);
    const clipRef = useRef(null);

    // Reset per-step state whenever the drawer steps to a different scene.
    useEffect(() => { setPart(0); setDone({}); setConfirmed(false); }, [sceneIndex]);

    // Esc closes the drawer.
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    if (!scene) return null;
    const bp = normBp(blueprint);
    const { chars, bestExternal, rec } = bp;
    const imagePrompt = bp.imagePrompt || String(scene.visualPrompt || 'No prompt available.');
    const videoPrompt = bp.videoPrompt || String(scene.motionPrompt || 'No motion prompt available.');
    const sceneTitle = String(scene.onScreenText || '').slice(0, 42) || `Scene #${sceneIndex + 1}`;
    const thumb = scene.imageUrl || scene.videoClipUrl || scene.assetUrl || '';

    // Phase 6B — compact shot-spec chip row kept in sync with the Shot Director tab.
    const specEntries = [
        ['🎥', bp.shotSpec.framing], ['📐', bp.shotSpec.angle], ['🎬', bp.shotSpec.movement],
        ['💡', bp.shotSpec.lighting], ['✨', bp.shotSpec.microAction], ['🎭', bp.shotSpec.mood],
        ['⏱', bp.durationSec ? `${bp.durationSec}s${bp.startSec != null && bp.endSec != null ? ` · ${bp.startSec}–${bp.endSec}s` : ''}` : '']
    ].filter(([, v]) => v);
    const ShotChips = () => specEntries.length ? (
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            {specEntries.map(([icon, v], i) => (
                <span key={i} style={{ fontSize: '9px', fontWeight: 'bold', color: '#cfe3ff', background: 'rgba(120,160,255,0.1)', border: '1px solid rgba(120,160,255,0.28)', borderRadius: '999px', padding: '2px 8px' }}>{icon} {v}</span>
            ))}
        </div>
    ) : null;

    const markDone = () => {
        const next = { ...done, [part]: true };
        setDone(next);
        if (part < 3) setPart(part + 1);
    };
    const jumpTo = (p) => { if (!locked) setPart(p); };

    const downloadFace = async (c) => {
        if (!c?.refImageUrl) return;
        await downloadSparkAsset(c.refImageUrl, `spark-face-${c.key || 'ref'}.jpg`, { sparkBase, getToken });
        sparkToast(`⬇ Face ref downloaded: ${c.name}`, 'success');
    };

    const handleUpload = (kind, file) => {
        if (!file) return;
        if (kind === 'image') onUploadExternalImage?.(sceneIndex, file);
        else onUploadExternalClip?.(sceneIndex, file);
        setConfirmed(true);
    };

    return (
        <div className="spark-drawer-backdrop" onClick={onClose}>
            <div className="spark-drawer-panel" onClick={e => e.stopPropagation()} role="dialog" aria-label={`3rd-party guide — scene ${sceneIndex + 1}`}>
                {/* ===== Drawer header ===== */}
                <div className="spark-drawer-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        {thumb ? (
                            scene.videoClipUrl
                                ? <video src={thumb} muted playsInline style={{ width: '38px', height: '68px', objectFit: 'cover', borderRadius: '7px', background: '#000', flexShrink: 0 }} />
                                : <img src={thumb} alt="" style={{ width: '38px', height: '68px', objectFit: 'cover', borderRadius: '7px', background: '#111', flexShrink: 0 }} />
                        ) : (
                            <div style={{ width: '38px', height: '68px', borderRadius: '7px', background: '#15151a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', flexShrink: 0 }}>🎬</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                            <div style={{ color: GOLD, fontWeight: 'bold', fontSize: '13px' }}>Scene #{scene.sceneNumber || sceneIndex + 1} · {sceneTitle}</div>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '3px', flexWrap: 'wrap' }}>
                                <button className={`spark-tool-pill ${TONE_CLS[rec.tone] || 'spark-hl-pro'}`} title={rec.reason || 'Recommended tool for this scene'} style={{ cursor: 'help', border: 'none' }}>🎯 {rec.label || 'AI tool'}</button>
                                {scene.externalAssetSource && <span className="spark-external-badge">✓ External Asset</span>}
                            </div>
                        </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
                        <button onClick={onPrev} disabled={sceneIndex <= 0} style={{ ...btnStyle, padding: '5px 9px' }} title="Previous scene">← Prev Scene</button>
                        <span style={{ color: '#666', fontSize: '10px', fontWeight: 'bold' }}>{sceneIndex + 1}/{totalScenes || '?'}</span>
                        <button onClick={onNext} disabled={sceneIndex >= (totalScenes || 1) - 1} style={{ ...btnStyle, padding: '5px 9px' }} title="Next scene">Next Scene →</button>
                        <button onClick={onClose} style={{ ...btnStyle, padding: '5px 10px', color: '#ff9d9d', borderColor: 'rgba(255,107,107,0.4)' }} title="Close (Esc)">✕</button>
                    </div>
                </div>

                {/* ===== 4-step strip — one active step at a time ===== */}
                <div className="spark-guide-steps">
                    {PARTS.map((label, p) => (
                        <button key={p} onClick={() => jumpTo(p)} className={`spark-guide-step ${p === part ? 'spark-guide-active' : ''} ${done[p] ? 'spark-guide-done' : ''}`}>
                            {done[p] ? '✓ ' : ''}{label}
                        </button>
                    ))}
                </div>

                <div className="spark-drawer-body">
                    {/* PART 1 — Face Reference */}
                    {part === 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <div style={{ fontSize: '12px', color: '#c9a7ff', fontWeight: 'bold' }}>👤 Step 1 — Face Reference Ready</div>
                            {chars.length ? (
                                <>
                                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                                        {chars.map(c => (
                                            <div key={c.key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', padding: '8px', minWidth: '96px' }}>
                                                {c.refImageUrl ? (
                                                    <img src={c.refImageUrl} alt={c.name} style={{ width: '60px', height: '60px', objectFit: 'cover', borderRadius: '8px' }} />
                                                ) : (
                                                    <div style={{ width: '60px', height: '60px', borderRadius: '8px', background: '#15151a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>🎲</div>
                                                )}
                                                <span style={{ fontSize: '10px', color: '#ddd', fontWeight: 'bold' }}>{c.name || c.key}</span>
                                                {c.faceMode === 'MANUAL' && c.refImageUrl ? (
                                                    <button onClick={() => downloadFace(c)} disabled={locked} style={miniBtn} title="Download this face photo to attach in external tools">⬇ Download Face</button>
                                                ) : (
                                                    <span style={{ fontSize: '9px', color: '#888' }}>AI Auto face</span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                    <p style={{ color: '#aaa', fontSize: '11px', margin: 0 }}>Attach this face photo in the <b>Subject / Face Reference</b> slot of Whisk, Nano Banana, Fal, or Kling.</p>
                                </>
                            ) : (
                                <p style={{ color: '#aaa', fontSize: '11px', margin: 0 }}>No tagged cast on this scene — proceed directly to Step 2, or upload a face in Step 2: Cast &amp; Faces.</p>
                            )}
                        </div>
                    )}

                    {/* PART 2 — Same-Face Image Prompt */}
                    {part === 1 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <ShotChips />
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                                <span style={{ fontSize: '12px', color: '#f5d97a', fontWeight: 'bold' }}>🖼️ Step 2 — Same-Face Image Prompt</span>
                                <span className="spark-tool-chip">9:16 Vertical</span>
                            </div>
                            <div className="spark-prompt-block">{imagePrompt}</div>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <button onClick={() => copyText(bp.imagePrompt || scene.visualPrompt, 'Image Prompt')} disabled={locked} style={{ ...btnStyle, color: GOLD }}>📋 Copy Image Prompt</button>
                                {bestExternal.map(t => <span key={t} className="spark-tool-chip">{t}</span>)}
                            </div>
                            {rec.reason && <p style={{ color: '#999', fontSize: '10.5px', margin: 0 }}>{rec.reason}</p>}
                        </div>
                    )}

                    {/* PART 3 — Video & Voice */}
                    {part === 2 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <ShotChips />
                            <span style={{ fontSize: '12px', color: '#7ec8ff', fontWeight: 'bold' }}>🎬 Step 3 — Dynamic-Duration Motion / Video Prompt & Voice (Optional)</span>
                            <div className="spark-prompt-block">{videoPrompt}</div>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                <button onClick={() => copyText(bp.videoPrompt || scene.motionPrompt, 'Video Prompt')} disabled={locked} style={{ ...btnStyle, color: '#7ec8ff' }}>📋 Copy Video Prompt</button>
                                {(scene.audioUrl || bp.audioUrl) && (
                                    <button onClick={() => downloadSparkAsset(scene.audioUrl || bp.audioUrl, `spark-voiceover-${(scene.sceneNumber || sceneIndex + 1)}.mp3`, { sparkBase, getToken })} style={btnStyle} title="Download voiceover MP3 via secure proxy">⬇ Download Voice MP3</button>
                                )}
                            </div>
                            {(scene.voiceover || bp.voiceover) && (
                                <div>
                                    <div style={{ fontSize: '10px', color: '#7ec8ff', fontWeight: 'bold', marginBottom: '4px' }}>🗣️ Voiceover dialogue</div>
                                    <div className="spark-voiceover-text">{scene.voiceover || bp.voiceover}</div>
                                </div>
                            )}
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <span style={{ fontSize: '9.5px', color: '#888' }}>Video tools:</span>
                                {['Google Flow (Veo 3.1)', 'Kling', 'Seedance', 'Fal H3 Max'].map(t => <span key={t} className="spark-tool-chip">{t}</span>)}
                            </div>
                        </div>
                    )}

                    {/* PART 4 — Bring Back */}
                    {part === 3 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <span style={{ fontSize: '12px', color: '#7ee2a8', fontWeight: 'bold' }}>📥 Step 4 — Bring Back to Snevio</span>
                            <p style={{ color: '#aaa', fontSize: '11px', margin: 0 }}>Generate in your external tool, download the file, then upload it here — it will be badged as an <b className="spark-hl-cast">✓ External Asset</b> and stitched into the Final MP4.</p>
                            <input ref={imgRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { handleUpload('image', e.target.files?.[0]); e.target.value = ''; }} />
                            <input ref={clipRef} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" style={{ display: 'none' }} onChange={e => { handleUpload('clip', e.target.files?.[0]); e.target.value = ''; }} />
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <button onClick={() => imgRef.current?.click()} disabled={locked} style={{ ...btnStyle, color: '#c9a7ff', borderColor: 'rgba(201,167,255,0.45)' }} title="Upload an image generated in Whisk / Nano Banana / Fal / Kling">⬆ Upload Image from Tool</button>
                                <button onClick={() => clipRef.current?.click()} disabled={locked} style={{ ...btnStyle, color: '#7ec8ff', borderColor: 'rgba(126,200,255,0.45)' }} title="Upload a video clip generated in Veo / Kling / Seedance">🎬 Upload Video Clip from Tool</button>
                            </div>
                            {confirmed && <div className="spark-guide-confirm">✓ Asset linked — ready for Final MP4 Stitch in Step 4!</div>}
                        </div>
                    )}
                </div>

                {/* Prev / Done nav */}
                <div className="spark-drawer-footer">
                    <button onClick={() => jumpTo(Math.max(0, part - 1))} disabled={part === 0 || locked} style={{ ...btnStyle, opacity: part === 0 ? 0.4 : 1 }}>← Prev</button>
                    <span style={{ fontSize: '10px', color: '#666' }}>Part {part + 1} of 4</span>
                    <button onClick={markDone} disabled={locked} style={{ ...btnStyle, color: '#0B0B0E', background: 'linear-gradient(135deg,#7ee2a8,#5cb87e)', border: 'none', fontWeight: 'bold' }}>
                        {part === 3 ? '✓ Done' : '✓ Done → Next Part'}
                    </button>
                </div>
            </div>
        </div>
    );
};

const btnStyle = {
    padding: '6px 11px', border: `1px solid rgba(212,175,55,0.35)`, borderRadius: '8px',
    background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px', fontWeight: 'bold',
    cursor: 'pointer', whiteSpace: 'nowrap'
};
const miniBtn = {
    padding: '4px 9px', border: `1px solid rgba(212,175,55,0.35)`, borderRadius: '7px',
    background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '10px', fontWeight: 'bold', cursor: 'pointer'
};

export { SparkExternalGuideDrawer, normBp };
export default React.memo(SparkSceneExternalGuide);
