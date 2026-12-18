import React, { useState, useEffect } from 'react';
import SparkMediaControls from './SparkMediaControls';

// ==========================================
// ✨ SNEVIO SPARK — Advanced Studio (Pro controls)
// Full Project Bible editor + Scene-by-Scene Queue Manager
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const SparkAdvancedView = ({ project, busy, onSaveBible, onApprove, onStatus, sparkBase, getToken, renderBusy, onUpdateQueue, onEditProject }) => {
    const [bible, setBible] = useState(null);
    const [queue, setQueue] = useState([]);

    useEffect(() => {
        if (project?.projectBible) setBible({ ...project.projectBible });
        if (project?.sceneQueue) setQueue(project.sceneQueue.map(s => ({ ...s })));
    }, [project?._id, project?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!project) {
        return (
            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '30px', textAlign: 'center', color: '#888' }}>
                <div style={{ fontSize: '34px' }}>🛠️</div>
                <p style={{ marginTop: '10px' }}>Select or create a Spark project in <b>Simple Mode</b> first — the Advanced Studio edits its Project Bible & scene queue.</p>
            </div>
        );
    }

    const inputStyle = { width: '100%', padding: '10px 12px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '13px', boxSizing: 'border-box' };
    const labelStyle = { display: 'block', color: '#bbb', fontSize: '11px', fontWeight: 'bold', margin: '10px 0 4px', letterSpacing: '0.5px' };

    const updateScene = (i, field, value) => {
        setQueue(prev => prev.map((s, idx) => idx === i ? { ...s, [field]: value } : s));
    };

    const statusColor = { pending: '#f1c40f', processing: '#3498db', generating: '#3498db', done: '#7ee2a8', ready: '#7ee2a8', failed: '#ff6b6b' };

    // Queue ops — persist atomically via PATCH /projects/:id (onUpdateQueue), disabled while rendering.
    const queueLocked = !!renderBusy || busy === 'approve';
    const persistQueue = async (q) => {
        const renumbered = q.map((s, i) => ({ ...s, sceneNumber: i + 1 }));
        setQueue(renumbered);
        if (onUpdateQueue) await onUpdateQueue(project, renumbered);
    };
    const moveScene = async (i, dir) => {
        const j = i + dir;
        if (j < 0 || j >= queue.length || queueLocked) return;
        const q = [...queue]; [q[i], q[j]] = [q[j], q[i]];
        await persistQueue(q);
    };
    const deleteScene = async (i) => {
        if (queueLocked) return;
        await persistQueue(queue.filter((_, idx) => idx !== i));
    };
    const addScene = async () => {
        if (queueLocked) return;
        await persistQueue([...queue, {
            sceneNumber: queue.length + 1, durationSec: 6, visualType: 'CINEMATIC_BROLL',
            onScreenText: '', voiceover: '', visualPrompt: '', motionPrompt: '', status: 'pending',
            assetUrl: '', imageUrl: '', videoClipUrl: '', videoProviderUsed: '', videoStatus: 'IDLE', videoErrorMessage: '',
            audioUrl: '', errorMessage: '', providerUsed: '', voice: '', rate: 0, pitch: 0
        }]);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* ===== Project Bible Editor ===== */}
            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>🧠 Project Bible — persistent memory</h3>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        {onEditProject && <button onClick={() => onEditProject(project)} style={{ padding: '9px 14px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: '#ccc', fontWeight: 'bold', fontSize: '12px' }}>✏️ Edit Project</button>}
                        <button onClick={() => onSaveBible(project, bible)} disabled={busy === 'bible' || !bible} style={{ padding: '9px 18px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px' }}>
                            {busy === 'bible' ? 'Saving…' : '💾 Save Bible'}
                        </button>
                    </div>
                </div>
                <p style={{ color: '#888', fontSize: '11px', margin: '6px 0 0' }}>This memory persists across every generation until the project is marked Completed or Deleted — clips never lose consistency.</p>

                {bible && (
                    <div style={{ marginTop: '12px' }}>
                        {/* Character Face Lock */}
                        <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap', padding: '12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                            <div style={{
                                width: '64px', height: '64px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
                                border: `2px solid ${GOLD}`, background: '#1a1a1f', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '26px'
                            }}>
                                {bible.characterFaceUrl ? <img src={bible.characterFaceUrl} alt="char" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '👤'}
                            </div>
                            <div style={{ flex: '1 1 220px' }}>
                                <SparkMediaControls
                                    sparkBase={sparkBase}
                                    getToken={getToken}
                                    faceUrl={bible.characterFaceUrl}
                                    onFaceUrl={(url) => setBible(prev => ({ ...prev, characterFaceUrl: url }))}
                                    showVoice={false}
                                    compact
                                />
                                <label style={labelStyle}>CHARACTER NAME</label>
                                <input style={inputStyle} value={bible.characterName || ''} onChange={e => setBible({ ...bible, characterName: e.target.value })} placeholder="e.g. Priya" />
                                <label style={labelStyle}>CHARACTER FACE URL (locks face across all scenes)</label>
                                <input style={inputStyle} value={bible.characterFaceUrl || ''} onChange={e => setBible({ ...bible, characterFaceUrl: e.target.value })} placeholder="https://..." />
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>TARGET AUDIENCE</label>
                                <input style={inputStyle} value={bible.targetAudience || ''} onChange={e => setBible({ ...bible, targetAudience: e.target.value })} />
                            </div>
                            <div>
                                <label style={labelStyle}>LANGUAGE</label>
                                <select style={inputStyle} value={bible.language || 'hinglish'} onChange={e => setBible({ ...bible, language: e.target.value })}>
                                    <option value="hinglish">Hinglish</option><option value="hindi">Hindi</option><option value="english">English</option>
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>TONE</label>
                                <input style={inputStyle} value={bible.tone || ''} onChange={e => setBible({ ...bible, tone: e.target.value })} />
                            </div>
                            <div>
                                <label style={labelStyle}>VISUAL STYLE</label>
                                <input style={inputStyle} value={bible.visualStyle || ''} onChange={e => setBible({ ...bible, visualStyle: e.target.value })} />
                            </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px', padding: '10px 12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                            <button
                                onClick={() => setBible({ ...bible, familySafeRomanticMode: !bible.familySafeRomanticMode })}
                                style={{
                                    padding: '8px 16px', borderRadius: '20px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px', border: 'none',
                                    background: bible.familySafeRomanticMode ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : '#333',
                                    color: bible.familySafeRomanticMode ? '#0B0B0E' : '#999'
                                }}
                            >
                                {bible.familySafeRomanticMode ? '❤️ Family-Safe Romantic: ON' : 'Family-Safe Romantic: OFF'}
                            </button>
                            <span style={{ color: '#888', fontSize: '11px' }}>Awkward content is transformed into tasteful cinematic moments — never refused.</span>
                        </div>

                        <label style={labelStyle}>CONTINUITY SUMMARY (story memory across clips)</label>
                        <textarea style={{ ...inputStyle, minHeight: '70px', resize: 'vertical' }} value={bible.continuitySummary || ''} onChange={e => setBible({ ...bible, continuitySummary: e.target.value })} placeholder="e.g. Scene 3 ended with them dancing at golden hour…" />
                    </div>
                )}
            </div>

            {/* ===== Scene Queue Manager ===== */}
            {queue.length > 0 && (
                <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                        <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>🎞️ Scene Queue — {queue.length} scenes</h3>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button onClick={addScene} disabled={queueLocked} style={{ padding: '9px 14px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: queueLocked ? 'not-allowed' : 'pointer', background: 'rgba(212,175,55,0.08)', color: GOLD, fontWeight: 'bold', fontSize: '12px', opacity: queueLocked ? 0.5 : 1 }}>＋ Add Scene</button>
                            <button onClick={() => onApprove(project, project.approvedOptionId || project.options?.[0]?.id, null, queue, bible?.continuitySummary || '')} disabled={busy === 'approve' || renderBusy} style={{ padding: '9px 18px', border: 'none', borderRadius: '8px', cursor: (busy === 'approve' || renderBusy) ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#7ee2a8,#4caf7d)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', opacity: (busy === 'approve' || renderBusy) ? 0.6 : 1 }}>
                                {busy === 'approve' ? 'Saving…' : renderBusy ? '⏳ Rendering…' : '✅ Save Queue & Lock'}
                            </button>
                        </div>
                    </div>
                    <p style={{ color: '#888', fontSize: '11px', margin: '6px 0 12px' }}>Edit each 5–8 sec scene's visual prompt, voiceover & on-screen text. Use the Scene Assets panel below to render 9:16 keyframes + MP3 voiceovers.</p>

                    {queue.map((s, i) => (
                        <div key={i} style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '14px', marginBottom: '10px' }}>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
                                <span style={{ color: GOLD, fontWeight: 'bold', fontSize: '13px' }}>#{s.sceneNumber || i + 1}</span>
                                <input type="number" min="1" max="15" value={s.durationSec} onChange={e => updateScene(i, 'durationSec', e.target.value)} style={{ ...inputStyle, width: '70px' }} title="Duration (sec)" />
                                <select value={s.visualType || 'CINEMATIC_BROLL'} onChange={e => updateScene(i, 'visualType', e.target.value)} style={{ ...inputStyle, width: 'auto' }}>
                                    {['CINEMATIC_BROLL', 'TEXT_CARD', 'FACE_SHOT', 'PRODUCT_SHOT'].map(t => <option key={t} value={t}>{t}</option>)}
                                </select>
                                <select value={s.status} onChange={e => updateScene(i, 'status', e.target.value)} style={{ ...inputStyle, width: 'auto', color: statusColor[s.status] || '#eee', fontWeight: 'bold' }}>
                                    {['pending', 'generating', 'ready', 'failed'].map(t => <option key={t} value={t}>{t.toUpperCase()}</option>)}
                                </select>
                                {s.assetUrl && <a href={s.assetUrl} target="_blank" rel="noreferrer" style={{ color: GOLD, fontSize: '11px' }}>🎬 asset ↗</a>}
                                <span style={{ marginLeft: 'auto', display: 'flex', gap: '4px' }}>
                                    <button onClick={() => moveScene(i, -1)} disabled={i === 0 || queueLocked} style={{ padding: '4px 8px', border: `1px solid ${BORDER}`, borderRadius: '6px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px' }} title="Move up">↑</button>
                                    <button onClick={() => moveScene(i, 1)} disabled={i === queue.length - 1 || queueLocked} style={{ padding: '4px 8px', border: `1px solid ${BORDER}`, borderRadius: '6px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px' }} title="Move down">↓</button>
                                    <button onClick={() => deleteScene(i)} disabled={queueLocked} style={{ padding: '4px 8px', border: '1px solid rgba(255,107,107,0.4)', borderRadius: '6px', cursor: 'pointer', background: 'rgba(255,107,107,0.08)', color: '#ff9d9d', fontSize: '11px' }} title="Delete scene">🗑️</button>
                                </span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                <div>
                                    <label style={labelStyle}>ON-SCREEN TEXT</label>
                                    <input style={inputStyle} value={s.onScreenText || ''} onChange={e => updateScene(i, 'onScreenText', e.target.value)} />
                                </div>
                                <div>
                                    <label style={labelStyle}>VOICEOVER</label>
                                    <input style={inputStyle} value={s.voiceover || ''} onChange={e => updateScene(i, 'voiceover', e.target.value)} />
                                </div>
                            </div>
                            <label style={labelStyle}>VISUAL PROMPT (image/video gen)</label>
                            <textarea style={{ ...inputStyle, minHeight: '56px', resize: 'vertical' }} value={s.visualPrompt || ''} onChange={e => updateScene(i, 'visualPrompt', e.target.value)} />
                        </div>
                    ))}
                </div>
            )}

            {project.status === 'ACTIVE' && (
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={() => onStatus(project, 'COMPLETED')} style={{ padding: '10px 16px', border: `1px solid #7ee2a8`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#7ee2a8', fontSize: '12px' }}>✅ Mark Completed</button>
                    <button onClick={() => onStatus(project, 'DELETED')} style={{ padding: '10px 16px', border: `1px solid #ff6b6b`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ff6b6b', fontSize: '12px' }}>🗑️ Delete Project</button>
                </div>
            )}
        </div>
    );
};

export default SparkAdvancedView;
