import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import SparkSimpleView from './SparkSimpleView';
import SparkAdvancedView from './SparkAdvancedView';
import SparkLaunchKit from './SparkLaunchKit';
import SparkSceneAssets from './SparkSceneAssets';
import SparkTranslatorView from './SparkTranslatorView';

// ==========================================
// ✨ SNEVIO SPARK — Autonomous AI Growth & Video Studio Hub (Phase 1)
// Black & Gold VIP aesthetic. Isolated under components/spark/.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const SparkHub = ({ apiBase, getToken }) => {
    const sparkBase = `${apiBase.replace(/\/auth\/?$/, '')}/spark`;
    const [viewMode, setViewMode] = useState('simple'); // simple | advanced
    const [tier, setTier] = useState('ECO_FREE');       // ECO_FREE | PRO_PAID
    const [providers, setProviders] = useState(null);
    const [projects, setProjects] = useState([]);
    const [selected, setSelected] = useState(null);
    const [busy, setBusy] = useState('');
    const [renderBusy, setRenderBusy] = useState(false); // scene rendering in progress → locks Approve
    const [toast, setToast] = useState('');

    const headers = useCallback(() => ({ Authorization: `Bearer ${getToken()}` }), [getToken]);

    const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 3500); };

    const loadProviders = async () => {
        try {
            const res = await axios.get(`${sparkBase}/providers/status`, { headers: headers() });
            if (res.data.success) setProviders(res.data.data);
        } catch (e) { /* status badges optional */ }
    };

    const loadProjects = async () => {
        try {
            const res = await axios.get(`${sparkBase}/projects`, { headers: headers() });
            if (res.data.success) {
                setProjects(res.data.data || []);
                setSelected(prev => {
                    if (prev) {
                        const fresh = (res.data.data || []).find(p => p._id === prev._id);
                        return fresh || prev;
                    }
                    return (res.data.data || [])[0] || null;
                });
            }
        } catch (e) { showToast(e.response?.data?.message || 'Failed to load Spark projects'); }
    };

    useEffect(() => { loadProviders(); loadProjects(); }, []);

    // ---------- Actions ----------
    const createProject = async (payload) => {
        setBusy('create');
        try {
            const res = await axios.post(`${sparkBase}/projects`, { ...payload, tier }, { headers: headers() });
            if (res.data.success) {
                showToast('✨ Project created!');
                await loadProjects();
                const created = res.data.data;
                setSelected(created);
                return created;
            }
            showToast(res.data.message || 'Create failed');
        } catch (e) { showToast(e.response?.data?.message || 'Create failed'); }
        setBusy('');
        return null;
    };

    const generate = async (project) => {
        setBusy('generate');
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/generate`, {}, { headers: headers() });
            if (res.data.success) {
                showToast('🎬 AI Director + Critic finished!');
                setSelected(res.data.data);
                await loadProjects();
            } else showToast(res.data.message || 'Generation failed');
        } catch (e) { showToast(e.response?.data?.message || 'Generation failed'); }
        setBusy('');
    };

    const approve = async (project, approvedOptionId, editedOptions, editedQueue, continuitySummary) => {
        setBusy('approve');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/approve`, {
                approvedOptionId, options: editedOptions, sceneQueue: editedQueue, continuitySummary
            }, { headers: headers() });
            if (res.data.success) {
                showToast(res.data.message || 'Approved!');
                setSelected(res.data.data);
                await loadProjects();
                return res.data.data;
            }
            showToast(res.data.message || 'Approve failed');
            return null;
        } catch (e) {
            showToast(e.response?.data?.message || 'Approve failed');
            return null;
        } finally {
            setBusy('');
        }
    };

    const saveBible = async (project, bible) => {
        setBusy('bible');
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/bible`, { projectBible: bible }, { headers: headers() });
            if (res.data.success) { showToast('🧠 Project Bible saved'); setSelected(res.data.data); await loadProjects(); }
            else showToast(res.data.message || 'Save failed');
        } catch (e) { showToast(e.response?.data?.message || 'Save failed'); }
        setBusy('');
    };

    const setStatus = async (project, status) => {
        try {
            const res = await axios.put(`${sparkBase}/projects/${project._id}/status`, { status }, { headers: headers() });
            if (res.data.success) { showToast(`Project ${status.toLowerCase()}`); await loadProjects(); if (status !== 'ACTIVE') setSelected(null); }
            else showToast(res.data.message || 'Status update failed');
        } catch (e) { showToast(e.response?.data?.message || 'Status update failed'); }
    };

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

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* ===== Header ===== */}
            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '16px 20px', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                    <h2 style={{ margin: 0, color: GOLD, fontSize: '22px', fontWeight: 'bold', letterSpacing: '1px' }}>✨ Snevio Spark</h2>
                    <p style={{ margin: '2px 0 0', color: '#999', fontSize: '12px' }}>Autonomous AI Growth & Video Studio Engine — AI Video & Growth Studio</p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                    {/* Simple / Advanced toggle */}
                    <div style={{ display: 'flex', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
                        {[['simple', '🎬 Simple Mode'], ['advanced', '🛠️ Advanced Studio']].map(([k, label]) => (
                            <button key={k} onClick={() => setViewMode(k)} style={{
                                padding: '8px 14px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold',
                                background: viewMode === k ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : 'transparent',
                                color: viewMode === k ? '#0B0B0E' : '#ccc'
                            }}>{label}</button>
                        ))}
                    </div>
                    {/* Eco / Pro engine switch */}
                    <div style={{ display: 'flex', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
                        {[['ECO_FREE', '🌱 Free (Eco)'], ['PRO_PAID', '💎 Paid (Pro)']].map(([k, label]) => (
                            <button key={k} onClick={() => setTier(k)} style={{
                                padding: '8px 14px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold',
                                background: tier === k ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : 'transparent',
                                color: tier === k ? '#0B0B0E' : '#ccc'
                            }}>{label}</button>
                        ))}
                    </div>
                    {/* Provider badges */}
                    <div style={{ display: 'flex', gap: '6px' }}>
                        {providerBadge('gemini')}{providerBadge('groq')}{providerBadge('openai')}
                    </div>
                </div>
            </div>

            {toast && (
                <div style={{ background: 'rgba(212,175,55,0.12)', border: `1px solid ${BORDER}`, color: GOLD, padding: '10px 16px', borderRadius: '10px', fontSize: '13px', fontWeight: 'bold' }}>
                    {toast}
                </div>
            )}

            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                {/* ===== Sidebar: project history ===== */}
                <div style={{ flex: '0 0 260px', minWidth: '220px', background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '14px', alignSelf: 'flex-start' }}>
                    <h3 style={{ color: GOLD, fontSize: '14px', margin: '0 0 10px' }}>📁 Spark Projects</h3>
                    {projects.length === 0 && <p style={{ color: '#777', fontSize: '12px' }}>No projects yet — create one to begin.</p>}
                    {projects.map(p => (
                        <div key={p._id} onClick={() => setSelected(p)} style={{
                            padding: '10px 12px', borderRadius: '10px', cursor: 'pointer', marginBottom: '8px',
                            background: selected?._id === p._id ? 'rgba(212,175,55,0.12)' : '#0B0B0E',
                            border: `1px solid ${selected?._id === p._id ? BORDER : 'rgba(255,255,255,0.07)'}`
                        }}>
                            <div style={{ color: '#fff', fontSize: '13px', fontWeight: 'bold' }}>{p.title}</div>
                            <div style={{ color: '#888', fontSize: '11px', marginTop: '3px' }}>
                                {p.mode} • {p.tier === 'PRO_PAID' ? '💎 Pro' : '🌱 Eco'} • {p.status}
                            </div>
                        </div>
                    ))}
                </div>

                {/* ===== Main content ===== */}
                <div style={{ flex: '1 1 520px', minWidth: '300px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {viewMode === 'simple' ? (
                        selected?.mode === 'VIDEO_TRANSLATOR' ? (
                            <SparkTranslatorView project={selected} sparkBase={sparkBase} getToken={getToken} onChanged={loadProjects} tier={tier} />
                        ) : (
                            <SparkSimpleView
                                project={selected}
                                tier={tier}
                                busy={busy}
                                onCreate={createProject}
                                onGenerate={generate}
                                onApprove={approve}
                                onStatus={setStatus}
                                onNewProject={() => setSelected(null)}
                                sparkBase={sparkBase}
                                getToken={getToken}
                                renderBusy={renderBusy}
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
                            renderBusy={renderBusy}
                        />
                    )}

                    {/* ===== Phase 2 scene assets (Simple + Advanced preview) ===== */}
                    {selected?.mode !== 'VIDEO_TRANSLATOR' && selected?.sceneQueue?.length > 0 && (
                        <SparkSceneAssets project={selected} sparkBase={sparkBase} getToken={getToken} onChanged={loadProjects} onBusyChange={setRenderBusy} />
                    )}

                    {/* ===== Launch Kit (when options exist) ===== */}
                    {selected?.mode !== 'VIDEO_TRANSLATOR' && selected?.options?.length > 0 && <SparkLaunchKit options={selected.options} />}
                </div>
            </div>
        </div>
    );
};

export default SparkHub;
