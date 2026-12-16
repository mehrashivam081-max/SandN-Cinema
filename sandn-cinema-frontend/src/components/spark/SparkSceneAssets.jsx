import React, { useRef, useState } from 'react';
import axios from 'axios';
import SparkVoicePicker from './SparkVoicePicker';

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 Scene Assets
// 9:16 keyframe preview + MP3 voiceover + render/download controls.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';
const statusColor = { pending: '#f1c40f', processing: '#3498db', generating: '#3498db', done: '#7ee2a8', ready: '#7ee2a8', failed: '#ff6b6b' };

const SparkSceneAssets = ({ project, sparkBase, getToken, onChanged, onBusyChange }) => {
    const [busy, setBusy] = useState({}); // idx -> 'scene' | 'all'
    const [message, setMessage] = useState('');
    const [voiceOpts, setVoiceOpts] = useState({ voice: '', rate: 0, pitch: 0 });
    const [uploadIdx, setUploadIdx] = useState(null);
    const imageInputRef = useRef(null);
    const busyCount = useRef(0);
    const scenes = project?.sceneQueue || [];
    if (!scenes.length) return null;

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });
    const flash = (msg, isErr = false) => { setMessage(msg); setTimeout(() => setMessage(''), 5000); };
    const anyBusy = Object.keys(busy).length > 0;

    // Wraps an action so the hub knows rendering is active (disables Approve etc.)
    const withBusy = async (key, value, fn) => {
        busyCount.current += 1;
        onBusyChange?.(true);
        setBusy(prev => ({ ...prev, [key]: value }));
        try { await fn(); }
        finally {
            setBusy(prev => { const n = { ...prev }; delete n[key]; return n; });
            busyCount.current -= 1;
            if (busyCount.current <= 0) { busyCount.current = 0; onBusyChange?.(false); }
        }
    };

    const renderScene = (idx) => withBusy(idx, 'scene', async () => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/render`, voiceOpts, { headers: auth() });
            if (res.data.success) { flash(`✅ Scene ${idx + 1} ready`); await onChanged?.(); }
            else flash(res.data.message || 'Scene render failed', true);
        } catch (e) { flash(e.response?.data?.message || 'Scene render failed', true); }
    });

    const renderAll = () => withBusy('all', 'all', async () => {
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/render-all`, voiceOpts, { headers: auth() });
            flash(res.data.message || 'Render all finished');
            await onChanged?.();
        } catch (e) { flash(e.response?.data?.message || 'Render all failed', true); }
    });

    const uploadSceneImage = (idx, file) => {
        if (!file) return;
        withBusy(`up-${idx}`, 'upload', async () => {
            try {
                const fd = new FormData();
                fd.append('file', file);
                const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${idx}/upload-image`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
                if (res.data.success) { flash(`✅ Scene ${idx + 1} image uploaded`); await onChanged?.(); }
                else flash(res.data.message || 'Image upload failed', true);
            } catch (e) { flash(e.response?.data?.message || 'Image upload failed', true); }
        });
    };

    const readyCount = scenes.filter(s => s.imageUrl || s.audioUrl).length;
    return (
        <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                    <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>🎞️ Scene Assets — {readyCount}/{scenes.length} ready</h3>
                    <p style={{ color: '#888', fontSize: '11px', margin: '4px 0 0' }}>9:16 keyframes + MP3 voiceovers. Eco uses Gemini/Imagen → Pollinations; Pro prefers OpenAI.</p>
                </div>
                <button onClick={renderAll} disabled={anyBusy} style={{ padding: '10px 16px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px' }}>
                    {busy.all ? '⏳ Rendering all…' : '✨ Render All Scenes'}
                </button>
            </div>
            <input ref={imageInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { uploadSceneImage(uploadIdx, e.target.files?.[0]); setUploadIdx(null); e.target.value = ''; }} />
            <div style={{ marginTop: '12px', padding: '10px 12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                <SparkVoicePicker value={voiceOpts} onChange={setVoiceOpts} sparkBase={sparkBase} getToken={getToken} compact />
                <p style={{ color: '#777', fontSize: '10px', margin: '6px 0 0' }}>Voice settings apply to newly rendered voiceovers (Edge Neural voices — free & studio-quality).</p>
            </div>
            {message && <div style={{ marginTop: '10px', color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>{message}</div>}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: '12px', marginTop: '14px' }}>
                {scenes.map((s, i) => (
                    <div key={i} style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ color: GOLD, fontWeight: 'bold', fontSize: '12px' }}>#{s.sceneNumber || i + 1}</span>
                            <span style={{ fontSize: '10px', fontWeight: 'bold', color: statusColor[s.status] || '#888' }}>{String(s.status || 'pending').toUpperCase()}</span>
                        </div>
                        {s.imageUrl ? (
                            <a href={s.imageUrl} target="_blank" rel="noreferrer">
                                <img src={s.imageUrl} alt={`scene ${i + 1}`} style={{ width: '100%', aspectRatio: '9/16', objectFit: 'cover', borderRadius: '8px', background: '#111', display: 'block' }} />
                            </a>
                        ) : (
                            <div style={{ width: '100%', aspectRatio: '9/16', borderRadius: '8px', background: '#15151a', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: '11px' }}>No keyframe yet</div>
                        )}
                        {s.audioUrl && <audio controls src={s.audioUrl} style={{ width: '100%', height: '32px' }} />}
                        {s.errorMessage && <div style={{ color: '#ffb4b4', fontSize: '10px', lineHeight: 1.4 }}>{s.errorMessage}</div>}
                        {s.providerUsed && <div style={{ color: '#777', fontSize: '10px' }}>via {s.providerUsed}</div>}
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button onClick={() => renderScene(i)} disabled={!!busy[i] || !!busy.all} style={{ flex: 1, padding: '8px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: 'rgba(212,175,55,0.14)', color: GOLD, fontSize: '11px', fontWeight: 'bold' }}>
                                {busy[i] === 'scene' ? '⏳' : (s.imageUrl || s.audioUrl ? '🔄 Re-render' : '🎬 Render')}
                            </button>
                            <button onClick={() => { setUploadIdx(i); imageInputRef.current?.click(); }} disabled={!!busy[`up-${i}`] || !!busy.all} style={{ padding: '8px 10px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: 'rgba(255,255,255,0.06)', color: '#ccc', fontSize: '11px', fontWeight: 'bold' }} title="Upload your own image for this scene">
                                {busy[`up-${i}`] === 'upload' ? '⏳' : '🖼️'}
                            </button>
                            {s.imageUrl && <a href={s.imageUrl} download={`spark-scene-${i + 1}.png`} style={{ padding: '8px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.06)', color: '#ccc', fontSize: '11px', textDecoration: 'none' }}>🖼️</a>}
                            {s.audioUrl && <a href={s.audioUrl} download={`spark-voiceover-${i + 1}.mp3`} style={{ padding: '8px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.06)', color: '#ccc', fontSize: '11px', textDecoration: 'none' }}>🔊</a>}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default SparkSceneAssets;
