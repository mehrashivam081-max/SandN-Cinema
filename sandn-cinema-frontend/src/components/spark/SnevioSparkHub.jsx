import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import SparkSimpleView from './SparkSimpleView';
import SparkAdvancedView from './SparkAdvancedView';
import SparkErrorBoundary from './SparkErrorBoundary';
import { getProjectReadiness } from './sparkReadiness';
import SparkLaunchKit from './SparkLaunchKit';
import SparkSceneAssets from './SparkSceneAssets';
import SparkTranslatorView from './SparkTranslatorView';
import SparkToast, { sparkToast } from './SparkToast';
import './sparkUi.css';

// ==========================================
// ✨ SNEVIO SPARK — Autonomous AI Growth & Video Studio Hub
// Black & Gold VIP aesthetic. Isolated under components/spark/.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';
const MODE_LABEL = { MARKETING_REEL: 'Reels', STORY_STUDIO: 'Story', VIDEO_TRANSLATOR: 'Translator' };
const MODE_FILTERS = [['ALL', 'All'], ['MARKETING_REEL', '🎬 Reels'], ['STORY_STUDIO', '📖 Story'], ['VIDEO_TRANSLATOR', '🌐 Translator']];

const SparkHub = ({ apiBase, getToken }) => {
    const sparkBase = `${apiBase.replace(/\/auth\/?$/, '')}/spark`;
    const [viewMode, setViewMode] = useState('simple'); // simple | advanced
    const [tier, setTier] = useState('ECO_FREE');       // ECO_FREE | PRO_PAID
    const [providers, setProviders] = useState(null);
    const [projects, setProjects] = useState([]);
    const [selected, setSelected] = useState(null);
    const [busy, setBusy] = useState('');
    const [renderBusy, setRenderBusy] = useState(false); // scene rendering in progress → locks Approve
    const [genById, setGenById] = useState({});          // projectId -> { active, stage }
    const aborters = useRef({});                          // projectId -> AbortController
    const stageTimers = useRef({});                       // projectId -> [timeoutIds]
    const [search, setSearch] = useState('');
    const [modeFilter, setModeFilter] = useState('ALL');
    const [collapsed, setCollapsed] = useState(false);
    const [apiOpen, setApiOpen] = useState(false);          // Sprint 2 — slim Bar 1 API status pill details
    const [modal, setModal] = useState(null);             // { type: 'edit'|'delete', project }
    const [editForm, setEditForm] = useState(null);
    // Phase 4.5B — project layout: 'step' (guided 4-step) | 'all' (all-in-one), persisted
    const [layoutMode, setLayoutMode] = useState(() => { try { return localStorage.getItem('spark_view_mode') || 'step'; } catch { return 'step'; } });
    const [step, setStep] = useState(0);
    const [exportBusy, setExportBusy] = useState(false);   // MP4 export running → locks project controls
    // Phase 5A — single source of truth for the open project's active job.
    const [activeJob, setActiveJob] = useState(null);      // { type, label, sceneIndex?, cancelFn? }
    const jobActive = !!activeJob || renderBusy || exportBusy || !!busy || Object.values(genById).some(g => g?.active);

    const headers = useCallback(() => ({ Authorization: `Bearer ${getToken()}` }), [getToken]);

    const loadProviders = useCallback(async () => {
        try {
            const res = await axios.get(`${sparkBase}/providers/status`, { headers: headers() });
            if (res.data.success) setProviders(res.data.data);
        } catch (e) { /* status badges optional */ }
    }, [sparkBase, headers]);

    const loadProjects = useCallback(async () => {
        try {
            const res = await axios.get(`${sparkBase}/projects`, { headers: headers() });
            if (res.data.success) {
                const list = res.data.data || [];
                setProjects(list);
                setSelected(prev => {
                    if (prev) {
                        const fresh = list.find(p => p._id === prev._id);
                        return fresh || list[0] || null; // deleted/missing → fall back to first project
                    }
                    return list[0] || null;
                });
            }
        } catch (e) { sparkToast(e.response?.data?.message || 'Failed to load Spark projects', 'error'); }
    }, [sparkBase, headers]);

    useEffect(() => { loadProviders(); loadProjects(); }, [loadProviders, loadProjects]);
    useEffect(() => { setStep(0); setActiveJob(null); setBusy(''); }, [selected?._id]); // Phase 5A — never leak a job banner/busy flag across projects

    const setLayout = (m) => { setLayoutMode(m); try { localStorage.setItem('spark_view_mode', m); } catch { /* private mode */ } };

    // Phase 5A — unified cancel: delegates to whichever job registered a cancelFn.
    const cancelActiveJob = () => {
        if (activeJob?.cancelFn) { try { activeJob.cancelFn(); } catch { /* noop */ } }
        else sparkToast('This job cannot be cancelled mid-flight — it will finish shortly.', 'info');
    };

    // Project-level tier switch — preserves all scenes/assets (atomic PUT).
    const switchProjectTier = async (t) => {
        if (!selected || t === selected.tier) return;
        if (jobActive) { sparkToast('⏳ Wait for the current job to finish before switching tier', 'error'); return; }
        const updated = await updateProject(selected, { tier: t });
        if (updated) sparkToast(`Switched to ${t === 'PRO_PAID' ? '💎 Paid (Pro)' : '🌱 Free (Eco)'}`, 'success');
    };

    const clearGenTimers = (id) => {
        (stageTimers.current[id] || []).forEach(clearTimeout);
        delete stageTimers.current[id];
    };
    const setGenStage = (id, stage) => setGenById(prev => prev[id] ? { ...prev, [id]: { ...prev[id], stage } } : prev);

    // ---------- Actions ----------
    const createProject = useCallback(async (payload) => {
        setBusy('create');
        try {
            const res = await axios.post(`${sparkBase}/projects`, { ...payload, tier }, { headers: headers() });
            if (res.data.success) {
                sparkToast('✨ Project created!', 'success');
                await loadProjects();
                const created = res.data.data;
                setSelected(created);
                return created;
            }
            sparkToast(res.data.message || 'Create failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Create failed', 'error'); }
        finally { setBusy(''); } // 🔥 FIX: success path used to return early — busy stayed 'create' forever, locking Generate with AI
        return null;
    }, [sparkBase, tier, headers, loadProjects]);

    // Per-project generation with AbortController — only THIS project shows loading.
    const generate = useCallback(async (project) => {
        const id = project._id;
        if (genById[id]?.active) return;
        const ctrl = new AbortController();
        aborters.current[id] = ctrl;
        setGenById(prev => ({ ...prev, [id]: { active: true, stage: 'Drafting script…' } }));
        stageTimers.current[id] = [
            setTimeout(() => setGenStage(id, 'Critic reviewing…'), 12000),
            setTimeout(() => setGenStage(id, 'Saving options…'), 30000)
        ];
        try {
            const res = await axios.post(`${sparkBase}/projects/${id}/generate`, {}, { headers: headers(), signal: ctrl.signal });
            if (res.data.success) {
                sparkToast('🎬 AI Director + Critic finished!', 'success');
                // Only update the viewed project if it's still the one being viewed.
                setSelected(prev => (prev?._id === id ? res.data.data : prev));
                await loadProjects();
            } else sparkToast(res.data.message || 'Generation failed', 'error');
        } catch (e) {
            const canceled = axios.isCancel?.(e) || e.name === 'CanceledError' || e.code === 'ERR_CANCELED';
            if (!canceled) sparkToast(e.response?.data?.message || 'Generation failed', 'error');
        } finally {
            clearGenTimers(id);
            delete aborters.current[id];
            setGenById(prev => { const n = { ...prev }; delete n[id]; return n; });
        }
    }, [sparkBase, headers, loadProjects]);

    const cancelGenerate = useCallback((project) => {
        aborters.current[project._id]?.abort();
    }, []);

    const approve = useCallback(async (project, approvedOptionId, editedOptions, editedQueue, continuitySummary) => {
        setBusy('approve');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/approve`, {
                approvedOptionId, options: editedOptions, sceneQueue: editedQueue, continuitySummary
            }, { headers: headers() });
            if (res.data.success) {
                sparkToast(res.data.message || 'Approved!', 'success');
                setSelected(prev => (prev?._id === project._id ? res.data.data : prev));
                await loadProjects();
                return res.data.data;
            }
            sparkToast(res.data.message || 'Approve failed', 'error');
            return null;
        } catch (e) {
            sparkToast(e.response?.data?.message || 'Approve failed', 'error');
            return null;
        } finally {
            setBusy('');
        }
    }, [sparkBase, headers, loadProjects]);

    const saveBible = useCallback(async (project, bible) => {
        setBusy('bible');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/bible`, { projectBible: bible }, { headers: headers() });
            if (res.data.success) { sparkToast('🧠 Project Bible saved', 'success'); setSelected(res.data.data); await loadProjects(); }
            else sparkToast(res.data.message || 'Save failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Save failed', 'error'); }
        finally { setBusy(''); }
    }, [sparkBase, headers, loadProjects]);

    // Atomic project patch (title/brief/language/tier/bible/sceneQueue) — used by edit modal + scene queue ops.
    const updateProject = useCallback(async (project, body) => {
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}`, body, { headers: headers() });
            if (res.data?.success) {
                setSelected(prev => (prev?._id === project._id ? res.data.data : prev));
                await loadProjects();
                return res.data.data;
            }
            sparkToast(res.data?.message || 'Update failed', 'error');
            return null;
        } catch (e) {
            // CORS-safe fallback to PUT (same handler server-side)
            try {
                const res = await axios.put(`${sparkBase}/projects/${project._id}`, body, { headers: headers() });
                if (res.data?.success) {
                    setSelected(prev => (prev?._id === project._id ? res.data.data : prev));
                    await loadProjects();
                    return res.data.data;
                }
            } catch (e2) { /* fall through */ }
            sparkToast(e.response?.data?.message || 'Update failed', 'error');
            return null;
        }
    }, [sparkBase, headers, loadProjects]);

    const saveSceneQueue = useCallback((project, queue) => updateProject(project, { sceneQueue: queue }), [updateProject]);

    const setStatus = useCallback(async (project, status) => {
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/status`, { status }, { headers: headers() });
            if (res.data.success) { sparkToast(`Project ${status.toLowerCase()}`, 'success'); await loadProjects(); if (status !== 'ACTIVE') setSelected(null); }
            else sparkToast(res.data.message || 'Status update failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Status update failed', 'error'); }
    }, [sparkBase, headers, loadProjects]);

    // ---------- Project management: edit / duplicate / delete ----------
    const openEdit = useCallback((project, e) => {
        e?.stopPropagation?.();
        setEditForm({
            title: project.title || '',
            inputText: project.inputText || '',
            language: project.projectBible?.language || 'hinglish',
            tier: project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE'
        });
        setModal({ type: 'edit', project });
    }, []);

    const handleNewProject = useCallback(() => setSelected(null), []);

    const saveEdit = async () => {
        if (!editForm || !modal?.project) return;
        const updated = await updateProject(modal.project, {
            title: editForm.title,
            inputText: editForm.inputText,
            tier: editForm.tier,
            projectBible: { language: editForm.language }
        });
        if (updated) { sparkToast('💾 Project saved', 'success'); setModal(null); setEditForm(null); }
    };

    const duplicateProject = async (project, e) => {
        e?.stopPropagation?.();
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/duplicate`, {}, { headers: headers() });
            if (res.data.success) {
                sparkToast('📋 Project duplicated', 'success');
                await loadProjects();
                if (res.data.data) setSelected(res.data.data);
            } else sparkToast(res.data.message || 'Duplicate failed', 'error');
        } catch (err) { sparkToast(err.response?.data?.message || 'Duplicate failed', 'error'); }
    };

    const deleteProject = async () => {
        const project = modal?.project;
        if (!project) return;
        try {
            const res = await axios.delete(`${sparkBase}/projects/${project._id}`, { headers: headers() });
            if (res.data.success) {
                sparkToast('🗑️ Project deleted', 'info');
                setModal(null);
                setSelected(null); // loadProjects auto-selects the next available project
                await loadProjects();
            } else sparkToast(res.data.message || 'Delete failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Delete failed', 'error'); }
    };

    // ---------- Sidebar filtering ----------
    const filteredProjects = projects.filter(p => {
        if (modeFilter !== 'ALL' && p.mode !== modeFilter) return false;
        if (search.trim()) {
            const q = search.trim().toLowerCase();
            return (p.title || '').toLowerCase().includes(q) || (p.inputText || '').toLowerCase().includes(q);
        }
        return true;
    });

    // Sprint 1 — exact readiness: READY = visual AND audio (no more false "4/4").
    const sceneStats = (p) => getProjectReadiness(p.sceneQueue || []);

    // ---------- Render ----------
    const providerBadge = (key) => {
        if (!providers) return null;
        const p = providers[key];
        if (!p) return null;
        return (
            <span key={key} style={{
                fontSize: '10px', padding: '3px 9px', borderRadius: '20px', fontWeight: 'bold',
                background: p.configured ? 'rgba(212,175,55,0.15)' : 'rgba(255,255,255,0.06)',
                color: p.configured ? GOLD : '#666', border: `1px solid ${p.configured ? BORDER : 'rgba(255,255,255,0.1)'}`
            }} title={p.name}>
                {p.configured ? '●' : '○'} {key.toUpperCase()}
            </span>
        );
    };

    const inputStyle = { width: '100%', padding: '10px 12px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '13px', boxSizing: 'border-box' };
    const labelStyle = { display: 'block', color: '#bbb', fontSize: '11px', fontWeight: 'bold', margin: '10px 0 4px', letterSpacing: '0.5px' };
    const iconBtn = { padding: '3px 7px', border: `1px solid ${BORDER}`, borderRadius: '6px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#bbb', fontSize: '11px', lineHeight: 1 };

    return (
        <SparkErrorBoundary>
        <div className="sparkScope" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* ===== Phase 5A: ONE unified sticky job bar — every view, every job ===== */}
            {activeJob && (
                <div style={{ position: 'sticky', top: '8px', zIndex: 10000, display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 16px', background: 'rgba(10,14,30,0.98)', border: '1px solid rgba(52,152,219,0.55)', borderRadius: '12px', boxShadow: '0 8px 30px rgba(0,0,0,0.5)' }}>
                    <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: '#7ec8ff', animation: 'sparkPulse 1s infinite alternate', flexShrink: 0 }} />
                    <span style={{ color: '#cfe8ff', fontSize: '12.5px', fontWeight: 'bold', flex: 1 }}>⏳ {activeJob.label || 'Working…'}</span>
                    <span style={{ color: '#7ec8ff', fontSize: '10px' }}>all controls locked</span>
                    {activeJob.cancelFn && (
                        <button onClick={cancelActiveJob} style={{ padding: '6px 14px', border: '1px solid rgba(255,107,107,0.55)', borderRadius: '8px', cursor: 'pointer', background: 'rgba(255,107,107,0.14)', color: '#ff9d9d', fontSize: '11.5px', fontWeight: 'bold' }}>✖ Cancel</button>
                    )}
                </div>
            )}

            {/* ===== Header ===== */}
            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '16px 20px', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                    <h2 style={{ margin: 0, color: GOLD, fontSize: '22px', fontWeight: 'bold', letterSpacing: '1px' }}>✨ Snevio Spark</h2>
                    <p style={{ margin: '2px 0 0', color: '#999', fontSize: '12px' }}>Autonomous AI Growth & Video Studio Engine — AI Video & Growth Studio</p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                    <div style={{ display: 'flex', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
                        {[['simple', '🎬 Simple Mode'], ['advanced', '🛠️ Advanced Studio']].map(([k, label]) => (
                            <button key={k} onClick={() => { if (jobActive) { sparkToast('⏳ Wait for the current job to finish or cancel it first', 'error'); return; } setViewMode(k); }} disabled={jobActive} title={jobActive ? 'Wait or Cancel active job first' : ''} style={{
                                padding: '8px 14px', border: 'none', cursor: jobActive ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 'bold',
                                opacity: jobActive ? 0.45 : 1,
                                background: viewMode === k ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : 'transparent',
                                color: viewMode === k ? '#0B0B0E' : '#ccc'
                            }}>{label}</button>
                        ))}
                    </div>
                    {/* Phase 6A — split API pill: Eco and Pro readiness shown separately */}
                    {(() => {
                        const entries = providers ? Object.entries(providers).filter(([k]) => !['ecoReady', 'proReady'].includes(k)) : [];
                        const eco = entries.filter(([, p]) => p?.tier === 'ECO_FREE');
                        const pro = entries.filter(([, p]) => p?.tier === 'PRO_PAID');
                        const ecoOk = eco.filter(([, p]) => p?.configured).length;
                        const proOk = pro.filter(([, p]) => p?.configured).length;
                        const allOk = entries.length > 0 && ecoOk + proOk === entries.length;
                        const someOk = ecoOk + proOk > 0;
                        const pillColor = allOk ? '#7ee2a8' : someOk ? '#f1c40f' : '#888';
                        const pillBg = allOk ? 'rgba(126,226,168,0.08)' : someOk ? 'rgba(241,196,15,0.08)' : 'rgba(255,255,255,0.04)';
                        const pillBorder = allOk ? 'rgba(126,226,168,0.4)' : someOk ? 'rgba(241,196,15,0.4)' : 'rgba(255,255,255,0.15)';
                        return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end', position: 'relative' }}>
                                <button onClick={() => setApiOpen(o => !o)} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '20px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold',
                                    border: `1px solid ${pillBorder}`, background: pillBg, color: pillColor
                                }} title="AI provider status — click for Eco/Pro details">
                                    <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: pillColor }} />
                                    {providers ? `🌱 Eco ${ecoOk}/${eco.length} · 💎 Pro ${proOk}/${pro.length}` : 'API …'} {apiOpen ? '▴' : '▾'}
                                </button>
                                {apiOpen && (
                                    <div style={{ position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 500, background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '10px 12px', minWidth: '210px', boxShadow: '0 12px 40px rgba(0,0,0,0.6)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        {[['🌱 Eco (Free)', eco], ['💎 Pro (Paid)', pro]].map(([label, list]) => (
                                            <div key={label}>
                                                <div style={{ color: '#999', fontSize: '10px', fontWeight: 'bold', marginBottom: '4px' }}>{label}</div>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                    {list.map(([k, p]) => (
                                                        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '10.5px' }}>
                                                            <span style={{ color: p?.configured ? '#ddd' : '#666' }}>{p?.name || k}</span>
                                                            <span style={{ color: p?.configured ? '#7ee2a8' : '#ff9d9d', fontWeight: 'bold' }}>{p?.configured ? '● ready' : '○ missing key'}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })()}
                </div>
            </div>

            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                {/* ===== Sidebar ===== */}
                {collapsed ? (
                    <button onClick={() => setCollapsed(false)} style={{ ...iconBtn, padding: '14px 8px', alignSelf: 'stretch', writingMode: 'vertical-rl' }} title="Expand projects sidebar">📁 Projects »</button>
                ) : (
                    <div style={{ flex: '0 0 280px', minWidth: '240px', background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '14px', alignSelf: 'flex-start', position: 'sticky', top: '14px', maxHeight: 'calc(100vh - 28px)', display: 'flex', flexDirection: 'column' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px' }}>
                            <h3 style={{ color: GOLD, fontSize: '14px', margin: 0 }}>📁 Spark Projects</h3>
                            <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                                <button onClick={() => { if (jobActive) { sparkToast('⏳ Wait for the current job to finish or cancel it first', 'error'); return; } handleNewProject(); }} disabled={jobActive} style={{ ...iconBtn, padding: '4px 9px', fontSize: '10.5px', fontWeight: 'bold', color: '#0B0B0E', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', border: 'none', opacity: jobActive ? 0.5 : 1 }} title={jobActive ? 'Wait or Cancel active job first' : 'Create a new Spark project'}>＋ New</button>
                                <button onClick={() => setCollapsed(true)} style={iconBtn} title="Collapse sidebar">«</button>
                            </div>
                        </div>

                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 Search title / brief…" style={{ ...inputStyle, padding: '8px 10px', fontSize: '12px', marginBottom: '8px' }} />

                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '10px' }}>
                            {MODE_FILTERS.map(([k, label]) => (
                                <button key={k} onClick={() => setModeFilter(k)} style={{
                                    padding: '4px 9px', borderRadius: '14px', cursor: 'pointer', fontSize: '10.5px', fontWeight: 'bold',
                                    border: `1px solid ${modeFilter === k ? GOLD : BORDER}`,
                                    background: modeFilter === k ? 'rgba(212,175,55,0.18)' : 'transparent',
                                    color: modeFilter === k ? GOLD : '#999'
                                }}>{label}</button>
                            ))}
                        </div>

                        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, paddingRight: '2px' }}>
                        {filteredProjects.length === 0 && <p style={{ color: '#777', fontSize: '12px' }}>{projects.length ? 'No projects match your filters.' : 'No projects yet — create one to begin.'}</p>}
                        {filteredProjects.map(p => {
                            const stats = sceneStats(p);
                            const gen = genById[p._id];
                            return (
                                <div key={p._id} onClick={() => { if (jobActive) { sparkToast('⏳ Wait for the current job to finish or cancel it first', 'error'); return; } setSelected(p); }} title={jobActive ? 'Wait or Cancel active job first' : ''} style={{
                                    padding: '10px 12px', borderRadius: '10px', cursor: jobActive ? 'not-allowed' : 'pointer', marginBottom: '8px', position: 'relative', opacity: jobActive ? 0.55 : 1,
                                    background: selected?._id === p._id ? 'rgba(212,175,55,0.12)' : '#0B0B0E',
                                    border: `1px solid ${selected?._id === p._id ? BORDER : 'rgba(255,255,255,0.07)'}`
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                                        <div style={{ color: '#fff', fontSize: '13px', fontWeight: 'bold', paddingRight: '58px' }}>{p.title}</div>
                                        <div style={{ display: 'flex', gap: '3px', position: 'absolute', top: '8px', right: '8px' }}>
                                            <button onClick={(e) => openEdit(p, e)} disabled={jobActive} style={{ ...iconBtn, opacity: jobActive ? 0.4 : 1 }} title={jobActive ? 'Wait or Cancel active job first' : 'Edit project'}>✏️</button>
                                            <button onClick={(e) => duplicateProject(p, e)} disabled={jobActive} style={{ ...iconBtn, opacity: jobActive ? 0.4 : 1 }} title={jobActive ? 'Wait or Cancel active job first' : 'Duplicate project'}>📋</button>
                                            <button onClick={(e) => { e.stopPropagation(); if (jobActive) { sparkToast('⏳ Wait for the current job to finish or cancel it first', 'error'); return; } setModal({ type: 'delete', project: p }); }} disabled={jobActive} style={{ ...iconBtn, color: '#ff9d9d', opacity: jobActive ? 0.4 : 1 }} title={jobActive ? 'Wait or Cancel active job first' : 'Delete project'}>🗑️</button>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '5px', alignItems: 'center' }}>
                                        <span style={{ fontSize: '9.5px', padding: '2px 7px', borderRadius: '10px', background: 'rgba(255,255,255,0.07)', color: '#bbb' }}>{MODE_LABEL[p.mode] || p.mode}</span>
                                        <span style={{ fontSize: '9.5px', padding: '2px 7px', borderRadius: '10px', background: p.tier === 'PRO_PAID' ? 'rgba(212,175,55,0.15)' : 'rgba(255,255,255,0.05)', color: p.tier === 'PRO_PAID' ? GOLD : '#888' }}>{p.tier === 'PRO_PAID' ? '💎 Pro' : '🌱 Eco'}</span>
                                        {gen?.active ? (
                                            <span style={{ fontSize: '9.5px', padding: '2px 7px', borderRadius: '10px', background: 'rgba(52,152,219,0.18)', color: '#7ec8ff', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: '#7ec8ff', animation: 'sparkPulse 1s infinite alternate' }} />
                                                {gen.stage || 'Writing…'}
                                                <button onClick={(e) => { e.stopPropagation(); cancelGenerate(p); }} style={{ ...iconBtn, padding: '0 5px', fontSize: '9px', marginLeft: '2px' }} title="Cancel generation">✕</button>
                                            </span>
                                        ) : stats.total > 0 ? (
                                            <span
                                                title={`${stats.readyCount}/${stats.total} fully ready · ${stats.visualCount} visuals · ${stats.audioCount} audio — green only when EVERY scene has both`}
                                                style={{ fontSize: '9.5px', padding: '2px 7px', borderRadius: '10px', fontWeight: 'bold', background: stats.allReady ? 'rgba(126,226,168,0.15)' : 'rgba(241,196,15,0.12)', color: stats.allReady ? '#7ee2a8' : '#f1c40f' }}
                                            >
                                                {stats.readyCount}/{stats.total} Ready
                                            </span>
                                        ) : (
                                            <span style={{ fontSize: '9.5px', padding: '2px 7px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', color: '#888' }}>{p.status}</span>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                        </div>
                    </div>
                )}

                {/* ===== Main content ===== */}
                <div style={{ flex: '1 1 520px', minWidth: '300px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {selected && (
                        <>
                            {/* ===== Phase 4.5B: Project tier bar + view switcher ===== */}
                            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '14px', padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
                                    <span style={{ color: '#fff', fontWeight: 'bold', fontSize: '13px', maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={selected.title}>{selected.title}</span>
                                    <span style={{ color: '#555', fontSize: '12px' }}>•</span>
                                    {selected.tier === 'PRO_PAID' ? (
                                        <span style={{ fontSize: '12px', fontWeight: 'bold', color: GOLD, background: 'rgba(212,175,55,0.15)', border: `1px solid ${BORDER}`, padding: '5px 12px', borderRadius: '20px' }}>💎 Running on Paid (Pro)</span>
                                    ) : (
                                        <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#7ee2a8', background: 'rgba(126,226,168,0.1)', border: '1px solid rgba(126,226,168,0.3)', padding: '5px 12px', borderRadius: '20px' }}>🌱 Running on Free (Eco — ₹0)</span>
                                    )}
                                    <button onClick={() => switchProjectTier(selected.tier === 'PRO_PAID' ? 'ECO_FREE' : 'PRO_PAID')} disabled={jobActive} style={{ ...iconBtn, padding: '6px 12px', fontSize: '11px', fontWeight: 'bold', color: GOLD, opacity: jobActive ? 0.5 : 1 }} title="Switch engine tier — all scenes & assets are preserved">
                                        ⇄ {selected.tier === 'PRO_PAID' ? 'Switch to Eco' : 'Switch to Pro'}
                                    </button>
                                    <span style={{ fontSize: '10px', color: '#777' }}>Per-scene pills show which engine actually made each asset</span>
                                </div>
                                {selected.mode !== 'VIDEO_TRANSLATOR' && (
                                    <div style={{ display: 'flex', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
                                        {[['step', '🧭 Step-by-Step'], ['all', '⚡ All-in-One']].map(([k, label]) => (
                                            <button key={k} onClick={() => { if (jobActive) { sparkToast('⏳ Wait for the current job to finish or cancel it first', 'error'); return; } setLayout(k); }} disabled={jobActive} title={jobActive ? 'Wait or Cancel active job first' : ''} style={{
                                                padding: '7px 13px', border: 'none', cursor: jobActive ? 'not-allowed' : 'pointer', fontSize: '11.5px', fontWeight: 'bold',
                                                opacity: jobActive ? 0.45 : 1,
                                                background: layoutMode === k ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : 'transparent',
                                                color: layoutMode === k ? '#0B0B0E' : '#ccc'
                                            }}>{label}</button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* ===== Step progress bar (step mode only) ===== */}
                            {layoutMode === 'step' && selected.mode !== 'VIDEO_TRANSLATOR' && (
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    {['1. Script & Brief', '2. Cast & Faces', '3. Scenes & Voice', '4. Export & Launch Kit'].map((label, i) => {
                                        const done = i === 0 ? !!(selected.options?.length || selected.sceneQueue?.length)
                                            : i === 1 ? !!selected.castReviewed
                                            : i === 2 ? (selected.sceneQueue || []).length > 0 && (selected.sceneQueue || []).every(s => s.imageUrl || s.videoClipUrl)
                                            : selected.exportJob?.status === 'READY';
                                        const active = step === i;
                                        return (
                                            <button key={i} onClick={() => setStep(i)} style={{
                                                flex: '1 1 140px', padding: '8px 10px', borderRadius: '10px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold', textAlign: 'center',
                                                border: `1px solid ${active ? GOLD : done ? 'rgba(126,226,168,0.4)' : BORDER}`,
                                                background: active ? 'rgba(212,175,55,0.14)' : done ? 'rgba(126,226,168,0.07)' : 'rgba(255,255,255,0.03)',
                                                color: active ? GOLD : done ? '#7ee2a8' : '#999'
                                            }}>
                                                {done && !active ? '✓ ' : ''}{label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </>
                    )}

                    {(() => {
                        const isTranslator = selected?.mode === 'VIDEO_TRANSLATOR';
                        const stepFocus = ['script', 'cast', 'scenes', 'export'][Math.min(step, 3)];
                        const showStep = (k) => layoutMode === 'all' || stepFocus === k;
                        const scenes = selected?.sceneQueue || [];
                        const hasScenes = scenes.length > 0;
                        const animating = scenes.some(s => s.videoStatus === 'GENERATING');
                        const exportPolling = selected?.exportJob?.status === 'RENDERING';
                        // Phase 5C perf: keep SceneAssets mounted on step 1 ONLY while a job/poll needs it alive.
                        const keepAlive = !!(activeJob || renderBusy || exportBusy || exportPolling || animating);
                        const showSceneAssets = !isTranslator && hasScenes &&
                            (layoutMode === 'all' || stepFocus !== 'script' || keepAlive);
                        const sceneFocus = layoutMode === 'all' ? 'all' : (stepFocus === 'script' ? 'none' : stepFocus); // 'none'|'cast'|'scenes'|'export'|'all'
                        // Phase 5C: clean helper card instead of a blank area on steps 2-4 before a script exists.
                        const emptyStepCard = !isTranslator && layoutMode === 'step' && stepFocus !== 'script' && !hasScenes && selected ? (
                            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '40px 24px', textAlign: 'center' }}>
                                <div style={{ fontSize: '34px', marginBottom: '10px' }}>🎬</div>
                                <div style={{ color: '#fff', fontSize: '15px', fontWeight: 'bold', marginBottom: '6px' }}>Nothing here yet</div>
                                <p style={{ color: '#999', fontSize: '12.5px', lineHeight: 1.6, maxWidth: '440px', margin: '0 auto 16px' }}>
                                    Generate and approve a script in <b style={{ color: GOLD }}>Step 1</b> first — Cast, Scenes &amp; Voice, and Export will unlock here automatically.
                                </p>
                                <button onClick={() => setStep(0)} style={{ padding: '10px 22px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12.5px' }}>← Go to Step 1: Script &amp; Brief</button>
                            </div>
                        ) : null;
                        return (<>
                            {showStep('script') && (viewMode === 'simple' ? (
                                isTranslator ? (
                                    <SparkTranslatorView project={selected} sparkBase={sparkBase} getToken={getToken} onChanged={loadProjects} tier={tier} activeJob={activeJob} setActiveJob={setActiveJob} />
                                ) : (
                                    <SparkSimpleView
                                        project={selected}
                                        tier={tier}
                                        busy={busy}
                                        genActive={!!genById[selected?._id]?.active}
                                        genStage={genById[selected?._id]?.stage}
                                        onCancelGenerate={cancelGenerate}
                                        onCreate={createProject}
                                        onGenerate={generate}
                                        onApprove={approve}
                                        onStatus={setStatus}
                                        onNewProject={handleNewProject}
                                        sparkBase={sparkBase}
                                        getToken={getToken}
                                        renderBusy={renderBusy || exportBusy}
                                        actionsLocked={jobActive}
                                        onEditProject={openEdit}
                                    />
                                )
                            ) : (
                                <SparkAdvancedView
                                    project={selected}
                                    busy={busy}
                                    onSaveBible={saveBible}
                                    onApprove={approve}
                                    onStatus={setStatus}
                                    sparkBase={sparkBase}
                                    getToken={getToken}
                                    renderBusy={renderBusy || exportBusy}
                                    actionsLocked={jobActive}
                                    onUpdateQueue={saveSceneQueue}
                                    onEditProject={openEdit}
                                />
                            ))}

                            {emptyStepCard}

                            {/* ===== Scene assets — cast / scenes+voice / export focus ===== */}
                            {showSceneAssets && (
                                <SparkSceneAssets project={selected} sparkBase={sparkBase} getToken={getToken} onChanged={loadProjects} onBusyChange={setRenderBusy} onExportBusy={setExportBusy} exportBusy={exportBusy} focus={sceneFocus} jobLocked={jobActive} activeJob={activeJob} setActiveJob={setActiveJob} onGoToStep4={() => setStep(3)} />
                            )}

                            {/* ===== Launch Kit (step 4 / all-in-one) ===== */}
                            {showStep('export') && !isTranslator && selected?.options?.length > 0 && <SparkLaunchKit options={selected.options} approvedOptionId={selected.approvedOptionId} />}
                        </>);
                    })()}

                    {/* ===== Step navigation ===== */}
                    {layoutMode === 'step' && selected && selected.mode !== 'VIDEO_TRANSLATOR' && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                            <button onClick={() => setStep(s => Math.max(0, s - 1))} disabled={step === 0 || jobActive} style={{ ...iconBtn, padding: '9px 18px', fontSize: '12px', fontWeight: 'bold', color: (step === 0 || jobActive) ? '#555' : GOLD, cursor: (step === 0 || jobActive) ? 'not-allowed' : 'pointer' }} title={jobActive ? 'Wait or Cancel active job first' : ''}>← Back</button>
                            {step >= 3 ? (
                                <button onClick={handleNewProject} disabled={jobActive} style={{ ...iconBtn, padding: '9px 18px', fontSize: '12px', fontWeight: 'bold', color: jobActive ? '#555' : '#7ee2a8', borderColor: 'rgba(126,226,168,0.45)', cursor: jobActive ? 'not-allowed' : 'pointer' }} title={jobActive ? 'Wait or Cancel active job first' : 'Return to the project list — your work is saved'}>✓ Done — Back to Projects</button>
                            ) : (
                                <button onClick={() => setStep(s => Math.min(3, s + 1))} disabled={jobActive} style={{ ...iconBtn, padding: '9px 18px', fontSize: '12px', fontWeight: 'bold', color: jobActive ? '#555' : GOLD, cursor: jobActive ? 'not-allowed' : 'pointer' }} title={jobActive ? 'Wait or Cancel active job first' : ''}>Next Step →</button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* ===== Edit Project Modal ===== */}
            {modal?.type === 'edit' && editForm && (
                <div onClick={() => setModal(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 9998, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                    <div onClick={e => e.stopPropagation()} style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '20px', width: 'min(480px, 94vw)', maxHeight: '88vh', overflowY: 'auto' }}>
                        <h3 style={{ color: GOLD, margin: '0 0 4px', fontSize: '16px' }}>✏️ Edit Project</h3>
                        <p style={{ color: '#888', fontSize: '11px', margin: '0 0 8px' }}>{modal.project?.title}</p>
                        <label style={labelStyle}>PROJECT TITLE</label>
                        <input style={inputStyle} value={editForm.title} onChange={e => setEditForm({ ...editForm, title: e.target.value })} />
                        <label style={labelStyle}>BRIEF / STORY PROMPT</label>
                        <textarea style={{ ...inputStyle, minHeight: '90px', resize: 'vertical' }} value={editForm.inputText} onChange={e => setEditForm({ ...editForm, inputText: e.target.value })} placeholder="What should this video be about?" />
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <div>
                                <label style={labelStyle}>LANGUAGE</label>
                                <select style={inputStyle} value={editForm.language} onChange={e => setEditForm({ ...editForm, language: e.target.value })}>
                                    <option value="hinglish">Hinglish</option><option value="hindi">Hindi</option><option value="english">English</option>
                                    <option value="marathi">Marathi</option><option value="gujarati">Gujarati</option>
                                    <option value="tamil">Tamil</option><option value="telugu">Telugu</option>
                                    <option value="punjabi">Punjabi</option><option value="spanish">Spanish</option>
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>ENGINE TIER</label>
                                <select style={inputStyle} value={editForm.tier} onChange={e => setEditForm({ ...editForm, tier: e.target.value })}>
                                    <option value="ECO_FREE">🌱 Eco (Free)</option>
                                    <option value="PRO_PAID">💎 Pro (Paid)</option>
                                </select>
                            </div>
                        </div>
                        <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
                            <button onClick={saveEdit} style={{ flex: 1, padding: '11px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '13px' }}>💾 Save Changes</button>
                            <button onClick={() => setModal(null)} style={{ padding: '11px 18px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ccc', fontSize: '13px' }}>Cancel</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ===== Delete Confirmation Modal ===== */}
            {modal?.type === 'delete' && (
                <div onClick={() => setModal(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', zIndex: 9998, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                    <div onClick={e => e.stopPropagation()} style={{ background: CARD, border: '1px solid rgba(255,107,107,0.4)', borderRadius: '16px', padding: '22px', width: 'min(420px, 92vw)', textAlign: 'center' }}>
                        <div style={{ fontSize: '34px' }}>🗑️</div>
                        <h3 style={{ color: '#fff', margin: '10px 0 6px', fontSize: '16px' }}>Delete this project?</h3>
                        <p style={{ color: '#999', fontSize: '12.5px', lineHeight: 1.6, margin: '0 0 4px' }}><b style={{ color: GOLD }}>{modal.project?.title}</b> and its scene queue will be permanently removed. Rendered cloud assets are kept but unlinked.</p>
                        <p style={{ color: '#666', fontSize: '11px', margin: '0 0 16px' }}>This cannot be undone.</p>
                        <div style={{ display: 'flex', gap: '10px' }}>
                            <button onClick={deleteProject} style={{ flex: 1, padding: '11px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#ff6b6b,#c0392b)', color: '#fff', fontWeight: 'bold', fontSize: '13px' }}>Yes, Delete</button>
                            <button onClick={() => setModal(null)} style={{ flex: 1, padding: '11px', border: `1px solid ${BORDER}`, borderRadius: '10px', cursor: 'pointer', background: 'transparent', color: '#ccc', fontSize: '13px' }}>Cancel</button>
                        </div>
                    </div>
                </div>
            )}

            <style>{`@keyframes sparkPulse { from { opacity: .4 } to { opacity: 1 } } @keyframes sparkSpin { to { transform: rotate(360deg) } }`}</style>
            <SparkToast />
        </div>
        </SparkErrorBoundary>
    );
};

export default SparkHub;
