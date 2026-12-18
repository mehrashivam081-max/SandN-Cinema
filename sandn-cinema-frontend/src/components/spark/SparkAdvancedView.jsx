import React, { useState, useEffect, useRef } from 'react';
import SparkMediaControls from './SparkMediaControls';

// ==========================================
// ✨ SNEVIO SPARK — Advanced Studio (Pro controls)
// Full Project Bible editor + Scene-by-Scene Queue Manager
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const SparkAdvancedView = ({ project, busy, onSaveBible, onApprove, onStatus, sparkBase, getToken, renderBusy, onUpdateQueue, onEditProject, actionsLocked = false }) => {
    const [bible, setBible] = useState(null);
    const [queue, setQueue] = useState([]);
    // Phase 5C — dirty guards: background project refreshes (renders finishing, polls)
    // must never wipe unsaved Bible edits. Resync happens on project switch or after Save.
    const bibleDirty = useRef(false);

    useEffect(() => {
        bibleDirty.current = false;
        if (project?.projectBible) setBible({ ...project.projectBible });
        if (project?.sceneQueue) setQueue(project.sceneQueue.map(s => ({ ...s })));
    }, [project?._id]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (project?.projectBible && !bibleDirty.current) setBible({ ...project.projectBible });
        if (project?.sceneQueue) setQueue(project.sceneQueue.map(s => ({ ...s })));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project?.updatedAt]);

    const editBible = (updater) => { bibleDirty.current = true; setBible(updater); };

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
                        <button onClick={async () => { await onSaveBible(project, bible); bibleDirty.current = false; }} disabled={busy === 'bible' || !bible} style={{ padding: '9px 18px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px' }}>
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
                                    onFaceUrl={(url) => editBible(prev => ({ ...prev, characterFaceUrl: url }))}
                                    showVoice={false}
                                    compact
                                />
                                <label style={labelStyle}>CHARACTER NAME</label>
                                <input style={inputStyle} value={bible.characterName || ''} onChange={e => editBible({ ...bible, characterName: e.target.value })} placeholder="e.g. Priya" />
                                <label style={labelStyle}>CHARACTER FACE URL (locks face across all scenes)</label>
                                <input style={inputStyle} value={bible.characterFaceUrl || ''} onChange={e => editBible({ ...bible, characterFaceUrl: e.target.value })} placeholder="https://..." />
                            </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>TARGET AUDIENCE</label>
                                <input style={inputStyle} value={bible.targetAudience || ''} onChange={e => editBible({ ...bible, targetAudience: e.target.value })} />
                            </div>
                            <div>
                                <label style={labelStyle}>LANGUAGE</label>
                                <select style={inputStyle} value={bible.language || 'hinglish'} onChange={e => editBible({ ...bible, language: e.target.value })}>
                                    <option value="hinglish">Hinglish</option><option value="hindi">Hindi</option><option value="english">English</option>
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>TONE</label>
                                <input style={inputStyle} value={bible.tone || ''} onChange={e => editBible({ ...bible, tone: e.target.value })} />
                            </div>
                            <div>
                                <label style={labelStyle}>VISUAL STYLE</label>
                                <input style={inputStyle} value={bible.visualStyle || ''} onChange={e => editBible({ ...bible, visualStyle: e.target.value })} />
                            </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px', padding: '10px 12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                            <button
                                onClick={() => editBible({ ...bible, familySafeRomanticMode: !bible.familySafeRomanticMode })}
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
                        <textarea style={{ ...inputStyle, minHeight: '70px', resize: 'vertical' }} value={bible.continuitySummary || ''} onChange={e => editBible({ ...bible, continuitySummary: e.target.value })} placeholder="e.g. Scene 3 ended with them dancing at golden hour…" />
                    </div>
                )}
            </div>

            {/* ===== Phase 5A: compact scene-count pill — scenes are edited ONCE in Scene Assets ===== */}
            {queue.length > 0 && (
                <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <span className="spark-pill spark-pill-eco" style={{ fontSize: '11px', padding: '5px 12px' }}>🎞️ {queue.length} scene{queue.length > 1 ? 's' : ''} queued</span>
                        <span style={{ color: '#888', fontSize: '11px' }}>Edit visuals, voiceovers & characters in <b style={{ color: GOLD }}>Step 3 — Scenes & Voice</b> below — one place, no duplicates.</span>
                    </div>
                    <button onClick={() => onApprove(project, project.approvedOptionId || project.options?.[0]?.id, null, queue, bible?.continuitySummary || '')} disabled={busy === 'approve' || renderBusy || actionsLocked} style={{ padding: '9px 18px', border: 'none', borderRadius: '8px', cursor: (busy === 'approve' || renderBusy || actionsLocked) ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#7ee2a8,#4caf7d)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', opacity: (busy === 'approve' || renderBusy || actionsLocked) ? 0.6 : 1 }} title="Save the scene queue and lock this script option">
                        {busy === 'approve' ? 'Saving…' : renderBusy ? '⏳ Rendering…' : '✅ Save Queue & Lock'}
                    </button>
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

export default React.memo(SparkAdvancedView);
