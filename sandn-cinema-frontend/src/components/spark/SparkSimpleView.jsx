import React, { useState, useEffect } from 'react';
import SparkMediaControls from './SparkMediaControls';

// ==========================================
// ✨ SNEVIO SPARK — Simple Mode (default clean UI)
// 3 mode cards → create → generate → Option A/B inline edit → approve
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const MODES = [
    {
        key: 'MARKETING_REEL',
        icon: '🎬',
        title: 'Marketing Reel Mode',
        desc: 'Auto-analyzes Snevio\u2019s real features and writes 2 scroll-stopping reel scripts (Studio B2B + Guest B2C).',
        cta: 'Create Reel Project'
    },
    {
        key: 'STORY_STUDIO',
        icon: '📖',
        title: 'Story & Voice Studio',
        desc: 'Paste a long story (or attach a character face photo URL) and auto-split it into a 5–8 sec scene queue.',
        cta: 'Create Story Project'
    },
    {
        key: 'VIDEO_TRANSLATOR',
        icon: '🌐',
        title: 'AI Video Translator',
        desc: 'Upload a video or audio — Whisper transcript, AI translation, SRT/VTT subtitles + dubbed MP3.',
        cta: 'Create Translator Project'
    }
];

const SparkSimpleView = ({ project, tier, busy, genActive, genStage, onCancelGenerate, onCreate, onGenerate, onApprove, onStatus, onNewProject, sparkBase, getToken, renderBusy, onEditProject, actionsLocked = false }) => {
    const [showCreate, setShowCreate] = useState(null); // mode key being configured
    const [form, setForm] = useState({ title: '', targetAudience: '', language: 'hinglish', tone: 'premium emotional', characterFaceUrl: '', inputText: '', targetLanguage: '' });
    const [edited, setEdited] = useState({}); // optionId -> {hookLine, fullScript} drafts
    const [editingId, setEditingId] = useState(null);

    useEffect(() => {
        setEdited({});
        setEditingId(null);
        setShowCreate(null); // Phase 5C — sidebar project click must never stack the create form over the project panel
    }, [project?._id]);

    const openCreate = (mode) => {
        setShowCreate(mode);
        setForm({
            title: mode === 'MARKETING_REEL' ? 'Snevio Marketing Reel' : mode === 'STORY_STUDIO' ? 'My Story Video' : 'Video Translation',
            targetAudience: 'Photography clients & event guests', language: 'hinglish',
            tone: 'premium emotional', characterFaceUrl: '', inputText: '', targetLanguage: 'hindi'
        });
    };

    const submitCreate = async () => {
        if (busy === 'create') return; // double-submit guard
        const payload = {
            title: form.title,
            mode: showCreate,
            projectBible: {
                targetAudience: form.targetAudience, language: form.language, tone: form.tone,
                characterFaceUrl: form.characterFaceUrl, familySafeRomanticMode: true
            },
            inputText: form.inputText,
            inputMeta: showCreate === 'VIDEO_TRANSLATOR' ? { targetLanguage: form.targetLanguage } : {}
        };
        const created = await onCreate(payload);
        if (created) setShowCreate(null);
    };

    const handleTranscript = (text) => {
        if (!text) return;
        setForm(f => ({ ...f, inputText: f.inputText ? `${f.inputText}\n\n${text}` : text }));
    };

    const startEdit = (opt) => {
        setEdited(prev => ({ ...prev, [opt.id]: prev[opt.id] || { hookLine: opt.hookLine, fullScript: opt.fullScript } }));
        setEditingId(opt.id);
    };

    const stopEdit = () => setEditingId(null);

    const handleApprove = async (optId) => {
        const editedOptions = (project.options || []).map(o => edited[o.id] ? { ...o, ...edited[o.id] } : o);
        const result = await onApprove(project, optId, editedOptions, null, '');
        if (result) {
            setEdited({});
            setEditingId(null);
        }
    };

    const inputStyle = { width: '100%', padding: '10px 12px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '13px', boxSizing: 'border-box' };
    const labelStyle = { display: 'block', color: '#bbb', fontSize: '11px', fontWeight: 'bold', margin: '10px 0 4px', letterSpacing: '0.5px' };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* ===== 3 Mode Cards ===== */}
            {!project && !showCreate && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: '14px' }}>
                    {MODES.map(m => (
                        <div key={m.key} style={{ background: CARD, border: `1px solid ${BORDER}`, borderTop: `3px solid ${GOLD}`, borderRadius: '16px', padding: '20px' }}>
                            <div style={{ fontSize: '30px' }}>{m.icon}</div>
                            <h3 style={{ color: '#fff', fontSize: '16px', margin: '10px 0 6px' }}>{m.title}</h3>
                            <p style={{ color: '#999', fontSize: '12px', lineHeight: 1.6, minHeight: '54px' }}>{m.desc}</p>
                            <button onClick={() => openCreate(m.key)} style={{
                                marginTop: '10px', width: '100%', padding: '11px', border: 'none', borderRadius: '10px', cursor: 'pointer',
                                background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '13px'
                            }}>{m.cta}</button>
                        </div>
                    ))}
                </div>
            )}

            {/* ===== Create form ===== */}
            {showCreate && (
                <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '20px' }}>
                    <h3 style={{ color: GOLD, margin: '0 0 4px' }}>✨ New {MODES.find(m => m.key === showCreate)?.title}</h3>
                    <p style={{ color: '#888', fontSize: '12px', margin: '0 0 6px' }}>Engine: {tier === 'PRO_PAID' ? '💎 Pro (OpenAI → Eco fallback)' : '🌱 Eco (Gemini → Groq)'}</p>

                    <label style={labelStyle}>PROJECT TITLE</label>
                    <input style={inputStyle} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                        <div>
                            <label style={labelStyle}>TARGET AUDIENCE</label>
                            <input style={inputStyle} value={form.targetAudience} onChange={e => setForm({ ...form, targetAudience: e.target.value })} />
                        </div>
                        <div>
                            <label style={labelStyle}>LANGUAGE</label>
                            <select style={inputStyle} value={form.language} onChange={e => setForm({ ...form, language: e.target.value })}>
                                <option value="hinglish">Hinglish (Roman)</option>
                                <option value="hindi">Hindi</option>
                                <option value="english">English</option>
                            </select>
                        </div>
                    </div>

                    <label style={labelStyle}>TONE</label>
                    <input style={inputStyle} value={form.tone} onChange={e => setForm({ ...form, tone: e.target.value })} placeholder="e.g. premium emotional, fun, luxury" />

                    {showCreate === 'STORY_STUDIO' && (
                        <>
                            <label style={labelStyle}>CHARACTER FACE (upload or URL)</label>
                            <SparkMediaControls
                                sparkBase={sparkBase}
                                getToken={getToken}
                                faceUrl={form.characterFaceUrl}
                                onFaceUrl={(url) => setForm(f => ({ ...f, characterFaceUrl: url }))}
                                onTranscript={handleTranscript}
                                showVoice
                                compact
                            />
                            <input style={{ ...inputStyle, marginTop: '8px' }} value={form.characterFaceUrl} onChange={e => setForm({ ...form, characterFaceUrl: e.target.value })} placeholder="https://... (optional — locks the character's face across scenes)" />
                            <label style={labelStyle}>LONG STORY / SCRIPT (paste text or use 🎙️ Record/Upload above)</label>
                            <textarea style={{ ...inputStyle, minHeight: '120px', resize: 'vertical' }} value={form.inputText} onChange={e => setForm({ ...form, inputText: e.target.value })} placeholder="Paste the full story here — Spark will auto-split it into 5–8 sec scenes…" />
                        </>
                    )}

                    {showCreate === 'VIDEO_TRANSLATOR' && (
                        <>
                            <label style={labelStyle}>TARGET LANGUAGE</label>
                            <select style={inputStyle} value={form.targetLanguage} onChange={e => setForm({ ...form, targetLanguage: e.target.value })}>
                                {['hindi', 'hinglish', 'english', 'marathi', 'gujarati', 'tamil', 'telugu', 'punjabi', 'spanish'].map(l => (
                                    <option key={l} value={l}>{l[0].toUpperCase() + l.slice(1)}</option>
                                ))}
                            </select>
                            <p style={{ color: '#777', fontSize: '11px' }}>After creating, upload your video/audio in the Translator panel to get subtitles + a dubbed MP3.</p>
                        </>
                    )}

                    {showCreate === 'MARKETING_REEL' && (
                        <p style={{ color: '#999', fontSize: '12px', marginTop: '12px', lineHeight: 1.6 }}>
                            💡 Spark will audit Snevio's real features (Mini-Website, QR Card, Face Scan, Live Events, Smart Albums, Coins) and write 2 original reel concepts — zero fake claims, family-safe.
                        </p>
                    )}

                    <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
                        <button onClick={submitCreate} disabled={busy === 'create'} style={{ flex: 1, padding: '12px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold' }}>
                            {busy === 'create' ? 'Creating…' : '✨ Create Project'}
                        </button>
                        <button onClick={() => setShowCreate(null)} style={{ padding: '12px 18px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ccc' }}>Cancel</button>
                    </div>
                </div>
            )}

            {/* ===== Selected project: generate + options ===== */}
            {project && (
                <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                        <div>
                            <h3 style={{ color: '#fff', margin: 0, fontSize: '17px' }}>{project.title}</h3>
                            <p style={{ color: '#888', fontSize: '12px', margin: '4px 0 0' }}>
                                {project.mode} • {project.tier === 'PRO_PAID' ? '💎 Pro' : '🌱 Eco'} • Status: {project.status}
                                {project.lastProviders?.writer && ` • Writer: ${project.lastProviders.writer}${project.lastProviders.critic && project.lastProviders.critic !== 'skipped' ? ` + Critic: ${project.lastProviders.critic}` : ''}`}
                            </p>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {onEditProject && (
                                <button onClick={() => onEditProject(project)} disabled={actionsLocked} style={{ padding: '10px 14px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: actionsLocked ? 'not-allowed' : 'pointer', background: 'transparent', color: '#ccc', fontSize: '12px', fontWeight: 'bold', opacity: actionsLocked ? 0.5 : 1 }} title={actionsLocked ? 'Wait or Cancel active job first' : ''}>✏️ Edit</button>
                            )}
                            {onNewProject && (
                                <button onClick={onNewProject} disabled={actionsLocked} style={{ padding: '10px 14px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: actionsLocked ? 'not-allowed' : 'pointer', background: 'transparent', color: GOLD, fontSize: '12px', fontWeight: 'bold', opacity: actionsLocked ? 0.5 : 1 }} title={actionsLocked ? 'Wait or Cancel active job first' : ''}>＋ New Project</button>
                            )}
                            <button onClick={() => onGenerate(project)} disabled={genActive || actionsLocked} style={{ padding: '10px 16px', border: 'none', borderRadius: '10px', cursor: (genActive || actionsLocked) ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', opacity: (genActive || actionsLocked) ? 0.7 : 1, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                {genActive ? (
                                    <>
                                        <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', border: '2px solid #0B0B0E', borderTopColor: 'transparent', animation: 'sparkSpin 0.8s linear infinite' }} />
                                        {genStage || 'AI Writing…'}
                                    </>
                                ) : (project.options?.length ? '🔄 Regenerate' : '✨ Generate with AI')}
                            </button>
                            {genActive && onCancelGenerate && (
                                <button onClick={() => onCancelGenerate(project)} style={{ padding: '10px 14px', border: '1px solid #ff6b6b', borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ff6b6b', fontSize: '12px', fontWeight: 'bold' }}>✕ Cancel</button>
                            )}
                            {project.status === 'ACTIVE' && (
                                <>
                                    <button onClick={() => onStatus(project, 'COMPLETED')} style={{ padding: '10px 14px', border: `1px solid #7ee2a8`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#7ee2a8', fontSize: '12px' }}>✅ Complete</button>
                                    <button onClick={() => onStatus(project, 'DELETED')} style={{ padding: '10px 14px', border: `1px solid #ff6b6b`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ff6b6b', fontSize: '12px' }}>🗑️ Delete</button>
                                </>
                            )}
                        </div>
                    </div>

                    {project.auditSummary && (
                        <div style={{ marginTop: '12px', padding: '12px 14px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                            <div style={{ color: GOLD, fontSize: '11px', fontWeight: 'bold', letterSpacing: '1px' }}>📋 PLATFORM AUDIT</div>
                            <p style={{ color: '#ccc', fontSize: '13px', margin: '6px 0 0', lineHeight: 1.6 }}>{project.auditSummary}</p>
                        </div>
                    )}

                    {/* ===== Option A & B side-by-side ===== */}
                    {project.options?.length > 0 && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: '14px', marginTop: '14px' }}>
                            {project.options.map(opt => {
                                const draft = edited[opt.id];
                                const isEditing = editingId === opt.id;
                                const hook = draft?.hookLine ?? opt.hookLine;
                                const script = draft?.fullScript ?? opt.fullScript;
                                const isApproved = project.approvedOptionId === opt.id;
                                return (
                                    <div key={opt.id} style={{ background: '#0B0B0E', border: `1px solid ${isApproved ? '#7ee2a8' : BORDER}`, borderRadius: '14px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <div>
                                                <span style={{ color: GOLD, fontWeight: 'bold', fontSize: '13px' }}>OPTION {opt.id}</span>
                                                <span style={{ color: '#888', fontSize: '11px', marginLeft: '8px' }}>{opt.label}</span>
                                            </div>
                                            <span style={{ fontSize: '11px', fontWeight: 'bold', color: opt.qualityScore >= 8 ? '#7ee2a8' : '#ffb4b4' }}>⭐ {opt.qualityScore}/10</span>
                                        </div>
                                        <div style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold' }}>{opt.concept}</div>
                                        <div style={{ color: '#999', fontSize: '12px', lineHeight: 1.5 }}>{opt.whyItWorks}</div>

                                        <label style={{ color: GOLD, fontSize: '10px', fontWeight: 'bold', letterSpacing: '1px' }}>🎣 HOOK LINE (3-sec)</label>
                                        {isEditing ? (
                                            <input style={inputStyle} value={hook} onChange={e => setEdited(prev => ({ ...prev, [opt.id]: { ...prev[opt.id], hookLine: e.target.value } }))} />
                                        ) : (
                                            <div style={{ color: '#fff', fontSize: '13px', fontStyle: 'italic' }}>"{hook}"{draft && <span style={{ color: GOLD, fontSize: '10px', marginLeft: '8px' }}>✏️ draft</span>}</div>
                                        )}

                                        <label style={{ color: GOLD, fontSize: '10px', fontWeight: 'bold', letterSpacing: '1px' }}>📝 FULL SCRIPT</label>
                                        {isEditing ? (
                                            <textarea style={{ ...inputStyle, minHeight: '140px', resize: 'vertical' }} value={script} onChange={e => setEdited(prev => ({ ...prev, [opt.id]: { ...prev[opt.id], fullScript: e.target.value } }))} />
                                        ) : (
                                            <p style={{ color: '#bbb', fontSize: '12px', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: '160px', overflowY: 'auto' }}>{script}</p>
                                        )}

                                        {opt.scenes?.length > 0 && (
                                            <div style={{ color: '#888', fontSize: '11px' }}>🎞️ {opt.scenes.length} scenes auto-generated • see Advanced Studio tab for queue editing</div>
                                        )}
                                        {opt.criticNotes && <div style={{ color: '#777', fontSize: '11px', fontStyle: 'italic' }}>Critic: {opt.criticNotes}</div>}

                                        <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
                                            {!isEditing && project.status === 'ACTIVE' && (
                                                <button onClick={() => startEdit(opt)} style={{ flex: 1, padding: '10px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>✏️ Edit Script</button>
                                            )}
                                            {isEditing && (
                                                <>
                                                    <button onClick={stopEdit} style={{ flex: 1, padding: '10px', border: `1px solid #7ee2a8`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: '#7ee2a8', fontSize: '12px', fontWeight: 'bold' }}>💾 Done Editing</button>
                                                    <button onClick={() => { setEdited(prev => { const n = { ...prev }; delete n[opt.id]; return n; }); stopEdit(); }} style={{ padding: '10px 12px', border: `1px solid #ff6b6b`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: '#ff6b6b', fontSize: '12px', fontWeight: 'bold' }}>Discard</button>
                                                </>
                                            )}
                                            {project.status === 'ACTIVE' && !isApproved && (
                                                <button onClick={() => handleApprove(opt.id)} disabled={busy === 'approve' || renderBusy || actionsLocked} style={{ flex: 1, padding: '10px', border: 'none', borderRadius: '8px', cursor: (busy === 'approve' || renderBusy || actionsLocked) ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontSize: '12px', fontWeight: 'bold', opacity: (busy === 'approve' || renderBusy || actionsLocked) ? 0.6 : 1 }}>
                                                    {busy === 'approve' ? 'Queueing…' : renderBusy ? '⏳ Rendering…' : '✅ Approve & Queue Scenes'}
                                                </button>
                                            )}
                                            {isApproved && <span style={{ flex: 1, textAlign: 'center', color: '#7ee2a8', fontSize: '12px', fontWeight: 'bold', padding: '10px' }}>✓ APPROVED</span>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {project.sceneQueue?.length > 0 && (
                        <div style={{ marginTop: '14px', padding: '10px 14px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                            <span className="spark-pill spark-pill-eco" style={{ fontSize: '11px' }}>🎞️ {project.sceneQueue.length} scene{project.sceneQueue.length > 1 ? 's' : ''} queued</span>
                            <span style={{ color: '#888', fontSize: '11.5px' }}>Manage cast & scenes in <b style={{ color: GOLD }}>Step 2 → Step 3</b> below — visuals, voiceovers & face locks live there.</span>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default React.memo(SparkSimpleView);
