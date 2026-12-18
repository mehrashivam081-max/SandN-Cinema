import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { sparkToast } from './SparkToast';

// ==========================================
// ✨ SNEVIO SPARK — Brand Asset Library (Phase 2.8)
// Upload real Snevio screenshots/studio photos once, apply to any scene in 1 click.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';
const CATEGORIES = ['APP_UI', 'STUDIO', 'LOGO', 'OTHER'];
const CAT_LABEL = { APP_UI: '📱 App UI', STUDIO: '📸 Studio', LOGO: '🏷️ Logo', OTHER: '🗂️ Other' };

const SparkBrandAssetsModal = ({ project, sceneIndex, sparkBase, getToken, onClose, onApplied }) => {
    const [assets, setAssets] = useState([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState('');
    const [label, setLabel] = useState('');
    const [category, setCategory] = useState('APP_UI');
    const fileRef = useRef(null);

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });
    const isScenePick = sceneIndex !== null && sceneIndex !== undefined;

    const load = async () => {
        setLoading(true);
        try {
            const res = await axios.get(`${sparkBase}/brand-assets`, { headers: auth() });
            if (res.data.success) setAssets(res.data.data || []);
        } catch (e) { sparkToast('Failed to load brand library', 'error'); }
        setLoading(false);
    };

    useEffect(() => { load(); }, []);

    const upload = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setBusyId('upload');
        try {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('label', label.trim() || file.name.replace(/\.[^.]+$/, ''));
            fd.append('category', category);
            const res = await axios.post(`${sparkBase}/brand-assets`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
            if (res.data.success) {
                sparkToast('🗂️ Brand asset saved', 'success');
                setLabel('');
                await load();
            } else sparkToast(res.data.message || 'Upload failed', 'error');
        } catch (err) { sparkToast(err.response?.data?.message || 'Upload failed', 'error'); }
        setBusyId('');
    };

    const remove = async (asset) => {
        setBusyId(asset._id);
        try {
            const res = await axios.delete(`${sparkBase}/brand-assets/${asset._id}`, { headers: auth() });
            if (res.data.success) { sparkToast('🗑️ Asset removed', 'info'); setAssets(prev => prev.filter(a => a._id !== asset._id)); }
            else sparkToast(res.data.message || 'Delete failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Delete failed', 'error'); }
        setBusyId('');
    };

    const apply = async (asset) => {
        if (!isScenePick || !project?._id) return;
        setBusyId(asset._id);
        try {
            const res = await axios.post(`${sparkBase}/projects/${project._id}/scenes/${sceneIndex}/use-brand-asset`, { assetId: asset._id }, { headers: auth() });
            if (res.data.success) {
                sparkToast(`🗂️ "${asset.label || 'Asset'}" applied to scene ${sceneIndex + 1}`, 'success');
                await onApplied?.();
                onClose?.();
            } else sparkToast(res.data.message || 'Apply failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Apply failed', 'error'); }
        setBusyId('');
    };

    const inputStyle = { padding: '8px 10px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '12px' };
    const miniBtn = { padding: '6px 10px', border: `1px solid ${BORDER}`, borderRadius: '7px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '11px', fontWeight: 'bold' };

    return (
        <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
            <div onClick={e => e.stopPropagation()} style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px', width: 'min(680px, 95vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <div>
                        <h3 style={{ color: GOLD, margin: 0, fontSize: '16px' }}>🗂️ Snevio Brand Library</h3>
                        <p style={{ color: '#888', fontSize: '11px', margin: '3px 0 0' }}>{isScenePick ? `Click an asset to apply it to Scene ${sceneIndex + 1}` : 'Manage reusable app screenshots & studio photos'}</p>
                    </div>
                    <button onClick={onClose} style={miniBtn}>✕ Close</button>
                </div>

                {/* Upload row */}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', padding: '10px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', marginBottom: '12px' }}>
                    <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={upload} />
                    <button onClick={() => fileRef.current?.click()} disabled={busyId === 'upload'} style={{ padding: '8px 14px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px' }}>
                        {busyId === 'upload' ? '⏳ Uploading…' : '＋ Upload Asset'}
                    </button>
                    <input value={label} onChange={e => setLabel(e.target.value)} placeholder="Label (e.g. Snevio Dashboard)" style={{ ...inputStyle, flex: '1 1 160px' }} />
                    <select value={category} onChange={e => setCategory(e.target.value)} style={inputStyle}>
                        {CATEGORIES.map(c => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}
                    </select>
                </div>

                {/* Asset grid */}
                <div style={{ overflowY: 'auto', flex: 1 }}>
                    {loading ? (
                        <p style={{ color: '#777', fontSize: '12px', textAlign: 'center', padding: '30px' }}>Loading library…</p>
                    ) : assets.length === 0 ? (
                        <p style={{ color: '#777', fontSize: '12px', textAlign: 'center', padding: '30px' }}>No brand assets yet — upload your first Snevio screenshot above.</p>
                    ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(140px,1fr))', gap: '10px' }}>
                            {assets.map(a => (
                                <div key={a._id} style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                                    <div style={{ position: 'relative', aspectRatio: '4/3', background: '#15151a' }}>
                                        <img src={a.url} alt={a.label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                                        <span style={{ position: 'absolute', top: '6px', left: '6px', fontSize: '9px', fontWeight: 'bold', padding: '2px 7px', borderRadius: '10px', background: 'rgba(0,0,0,0.7)', color: GOLD }}>{CAT_LABEL[a.category] || a.category}</span>
                                    </div>
                                    <div style={{ padding: '7px 8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                        <div style={{ color: '#ddd', fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={a.label}>{a.label || 'Untitled'}</div>
                                        <div style={{ display: 'flex', gap: '5px' }}>
                                            {isScenePick && (
                                                <button onClick={() => apply(a)} disabled={busyId === a._id} style={{ ...miniBtn, flex: 1, color: '#7ee2a8', borderColor: 'rgba(126,226,168,0.4)' }}>
                                                    {busyId === a._id ? '⏳' : '✓ Use'}
                                                </button>
                                            )}
                                            <a href={a.url} target="_blank" rel="noreferrer" style={{ ...miniBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>↗</a>
                                            <button onClick={() => remove(a)} disabled={busyId === a._id} style={{ ...miniBtn, color: '#ff9d9d', borderColor: 'rgba(255,107,107,0.3)' }}>🗑️</button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default React.memo(SparkBrandAssetsModal);
