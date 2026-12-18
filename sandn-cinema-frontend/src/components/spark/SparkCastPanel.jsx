import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { sparkToast } from './SparkToast';

// ==========================================
// ✨ SNEVIO SPARK — Cast & Character Faces (Phase 4.5)
// Auto-detected multi-character cast, per-character face locks
// (MANUAL ref image -> Fal Kontext) or AI Auto. Eco stays 100% free —
// appearanceDesc text anchors keep looks coherent at ₹0.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const SparkCastPanel = ({ project, sparkBase, getToken, onChanged, onConfirmCast, externalBusy = false }) => {
    // Phase 5C — local draft + debounced PUT: typing used to fire one PUT per keystroke.
    const [localChars, setLocalChars] = useState(null);
    const chars = localChars || (Array.isArray(project?.characters) ? project.characters : []);
    const saveTimer = useRef(null);
    const pendingSave = useRef(false);
    useEffect(() => { setLocalChars(null); }, [project?._id]);
    useEffect(() => { if (!pendingSave.current) setLocalChars(null); }, [project?.characters]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => clearTimeout(saveTimer.current), []);
    const scenes = project?.sceneQueue || [];
    const isPro = project?.tier === 'PRO_PAID';
    const [busyKey, setBusyKey] = useState('');   // 'detect' | 'add' | `${charKey}:face` | `${charKey}:reset` | 'brand:<key>'
    const [brandPickFor, setBrandPickFor] = useState(null); // charKey whose brand-face picker is open
    const [brandAssets, setBrandAssets] = useState([]);
    const [brandLoading, setBrandLoading] = useState(false);
    const [shelfOpen, setShelfOpen] = useState(false);   // Phase 5A — Saved Unused Faces shelf
    const fileRefs = useRef({});
    // Phase 5A — global job lock: any running project job disables cast controls.
    const dis = !!busyKey || !!externalBusy;

    const auth = () => ({ Authorization: `Bearer ${getToken()}` });
    const base = `${sparkBase}/projects/${project?._id}`;

    const refresh = async (updated) => {
        if (updated?.data) { /* parent reload via onChanged keeps single source of truth */ }
        await onChanged?.();
    };

    // ---------- cast actions ----------
    const detectCast = async () => {
        setBusyKey('detect');
        try {
            const res = await axios.post(`${base}/extract-cast`, {}, { headers: auth() });
            if (res.data.success) { sparkToast(`🎭 ${res.data.message}`, 'success'); await refresh(res); }
            else sparkToast(res.data.message || 'No characters found', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Cast detection failed', 'error'); }
        setBusyKey('');
    };

    const putCharacters = async (nextChars, extra = {}) => {
        const res = await axios.put(`${base}/characters`, { characters: nextChars, ...extra }, { headers: auth() });
        if (res.data?.success) await onChanged?.();
        else sparkToast(res.data?.message || 'Cast update failed', 'error');
        return res.data;
    };

    const addCharacter = async () => {
        setBusyKey('add');
        const used = new Set(chars.map(c => c.key));
        let n = chars.length + 1;
        let key = `char_${n}`;
        while (used.has(key)) key = `char_${++n}`;
        await putCharacters([...chars, { key, name: `Character ${n}`, role: 'SUPPORTING', appearanceDesc: '', faceMode: 'AUTO', refImageUrl: '' }]);
        sparkToast('➕ Character added — fill in name & look', 'success');
        setBusyKey('');
    };

    const updateChar = (idx, patch) => {
        const next = chars.map((c, i) => i === idx ? { ...c, ...patch } : c);
        setLocalChars(next);
        pendingSave.current = true;
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(async () => {
            try { await putCharacters(next); }
            catch { /* putCharacters toasts its own errors */ }
            finally { pendingSave.current = false; }
        }, 700);
    };

    const deleteChar = async (idx) => {
        const next = chars.filter((_, i) => i !== idx);
        await putCharacters(next);
        sparkToast('🗑️ Character removed', 'info');
    };

    const uploadFace = async (charKey, file) => {
        if (!file) return;
        setBusyKey(`${charKey}:face`);
        try {
            const fd = new FormData();
            fd.append('file', file);
            const res = await axios.post(`${base}/characters/${encodeURIComponent(charKey)}/upload-face`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
            if (res.data.success) { sparkToast(`🔒 Face locked for ${charKey}`, 'success'); await onChanged?.(); }
            else sparkToast(res.data.message || 'Face upload failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Face upload failed', 'error'); }
        setBusyKey('');
    };

    const pickBrandFace = async (charKey, asset) => {
        setBusyKey(`${charKey}:brand`);
        setBrandPickFor(null);
        try {
            const res = await axios.post(`${base}/characters/${encodeURIComponent(charKey)}/upload-face`, { refImageUrl: asset.url }, { headers: auth() });
            if (res.data.success) { sparkToast(`🔒 "${asset.label || 'Asset'}" locked as face`, 'success'); await onChanged?.(); }
            else sparkToast(res.data.message || 'Face lock failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Face lock failed', 'error'); }
        setBusyKey('');
    };

    const openBrandPicker = async (charKey) => {
        setBrandPickFor(charKey);
        if (brandAssets.length) return;
        setBrandLoading(true);
        try {
            const res = await axios.get(`${sparkBase}/brand-assets`, { headers: auth() });
            if (res.data.success) setBrandAssets(res.data.data || []);
        } catch (e) { sparkToast('Failed to load brand library', 'error'); }
        setBrandLoading(false);
    };

    const resetFace = async (charKey) => {
        setBusyKey(`${charKey}:reset`);
        try {
            const res = await axios.delete(`${base}/characters/${encodeURIComponent(charKey)}/face`, { headers: auth() });
            if (res.data.success) { sparkToast('🎲 Face reset to AI Auto', 'info'); await onChanged?.(); }
            else sparkToast(res.data.message || 'Reset failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Reset failed', 'error'); }
        setBusyKey('');
    };

    // Phase 6A — 1-click split for legacy merged cast cards ("Aarav and Meera").
    // Keeps the original key on the first half so existing scene tags still resolve;
    // the second half gets a fresh key with AI Auto face mode.
    const splitChar = async (idx) => {
        const c = chars[idx];
        const parts = String(c.name || '').split(/\s+(?:and|&|\+)\s+/i).map(s => s.trim()).filter(Boolean);
        if (parts.length < 2 || dis) return;
        const slug = s => (s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'char').slice(0, 24);
        const used = new Set(chars.map(x => x.key));
        let key2 = slug(parts[1]);
        for (let n = 2; used.has(key2); n++) key2 = `${slug(parts[1])}_${n}`;
        used.add(key2);
        const first = { ...c, name: parts[0] };
        const second = { ...c, name: parts.slice(1).join(' & '), key: key2, faceMode: 'AUTO', refImageUrl: '' };
        const next = [...chars];
        next.splice(idx, 1, first, second);
        await putCharacters(next, { castVersion: (Number(project?.castVersion) || 0) + 1 });
        sparkToast('✂️ Character split into 2 — assign faces separately', 'success');
    };

    const confirmCast = async () => {
        setBusyKey('confirm');
        try {
            const res = await axios.put(`${base}/characters`, { castReviewed: true }, { headers: auth() });
            if (res.data.success) {
                sparkToast('✓ Cast confirmed — ready to render', 'success');
                await onConfirmCast?.(res.data.data);
            } else sparkToast(res.data.message || 'Confirm failed', 'error');
        } catch (e) { sparkToast(e.response?.data?.message || 'Confirm failed', 'error'); }
        setBusyKey('');
    };

    const scenesFor = (key) => scenes.map((s, i) => (s.characterKeys || []).includes(key) ? i + 1 : 0).filter(Boolean);
    const inputStyle = { padding: '6px 8px', borderRadius: '7px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '11px', width: '100%', boxSizing: 'border-box' };
    const miniBtn = { padding: '5px 9px', border: `1px solid ${BORDER}`, borderRadius: '7px', cursor: 'pointer', background: 'rgba(255,255,255,0.05)', color: '#ccc', fontSize: '10.5px', fontWeight: 'bold', whiteSpace: 'nowrap' };

    // Phase 5A — split active cast from preserved-but-unused manual faces.
    const activeChars = chars.filter(c => !c.unusedInScript);
    const unusedChars = chars.filter(c => c.unusedInScript);

    const charCard = (c, idx) => {
        const sceneNums = scenesFor(c.key);
        const manual = c.faceMode === 'MANUAL' && c.refImageUrl;
        return (
            <div style={{ background: CARD, border: `1px solid ${manual ? 'rgba(126,226,168,0.45)' : BORDER}`, borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    {manual ? (
                        <img src={c.refImageUrl} alt={c.name} style={{ width: '40px', height: '40px', borderRadius: '8px', objectFit: 'cover', border: '1px solid rgba(126,226,168,0.5)', flexShrink: 0 }} />
                    ) : (
                        <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: '#15151a', border: `1px dashed ${BORDER}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', flexShrink: 0 }}>🎲</div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <input value={c.name || ''} onChange={e => updateChar(idx, { name: e.target.value })} style={{ ...inputStyle, fontWeight: 'bold', padding: '4px 7px' }} placeholder="Character name" />
                        <div style={{ display: 'flex', gap: '5px', marginTop: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <select value={c.role || 'SUPPORTING'} onChange={e => updateChar(idx, { role: e.target.value })} style={{ ...inputStyle, width: 'auto', padding: '3px 6px', fontSize: '10px' }}>
                                <option value="MAIN">MAIN</option>
                                <option value="SUPPORTING">SUPPORTING</option>
                            </select>
                            <span style={{ fontSize: '9px', color: manual ? '#7ee2a8' : '#888' }}>{manual ? '🔒 Face locked' : 'AI Auto'}</span>
                        </div>
                    </div>
                    <button onClick={() => deleteChar(idx)} disabled={dis} style={{ ...miniBtn, color: '#ff9d9d', padding: '4px 7px' }} title="Remove character">🗑️</button>
                </div>

                <input value={c.appearanceDesc || ''} onChange={e => updateChar(idx, { appearanceDesc: e.target.value })} style={inputStyle} placeholder="Visual look — age, hair, outfit (keeps AI consistent)" />
                {sceneNums.length > 0 && <div style={{ fontSize: '9.5px', color: '#888' }}>Appears in scene{sceneNums.length > 1 ? 's' : ''} #{sceneNums.join(', #')}</div>}
                {c.unusedInScript && <div style={{ fontSize: '9px', color: '#c9a7ff', fontWeight: 'bold' }}>💜 Saved face — not in current script</div>}

                <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    <input ref={el => fileRefs.current[c.key] = el} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { uploadFace(c.key, e.target.files?.[0]); e.target.value = ''; }} />
                    <button onClick={() => fileRefs.current[c.key]?.click()} disabled={dis} style={{ ...miniBtn, color: GOLD, opacity: dis ? 0.6 : 1 }} title={isPro ? 'Upload a face photo to lock identity (Pro)' : 'Upload a face photo — used automatically in Pro mode'}>
                        {busyKey === `${c.key}:face` ? '⏳' : '📸 Upload Face'}
                    </button>
                    <button onClick={() => openBrandPicker(c.key)} disabled={dis} style={{ ...miniBtn, opacity: dis ? 0.6 : 1 }} title="Pick a face from Brand Library">🗂️ Brand</button>
                    {/\s+(?:and|&|\+)\s+/i.test(c.name || '') && (
                        <button onClick={() => splitChar(idx)} disabled={dis} style={{ ...miniBtn, color: '#c9a7ff', borderColor: 'rgba(201,167,255,0.45)', opacity: dis ? 0.6 : 1 }} title="Split a merged name like 'Aarav and Meera' into two separate cast cards">✂️ Split into 2</button>
                    )}
                    {manual && (
                        <button onClick={() => resetFace(c.key)} disabled={dis} style={{ ...miniBtn, color: '#f1c40f', opacity: dis ? 0.6 : 1 }} title="Reset to AI Auto (uses visual look text)">🎲 AI Auto</button>
                    )}
                </div>

                {/* Inline brand-asset picker for this character */}
                {brandPickFor === c.key && (
                    <div style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '8px', padding: '8px', maxHeight: '180px', overflowY: 'auto' }}>
                        {brandLoading ? <div style={{ color: '#777', fontSize: '10px', textAlign: 'center', padding: '10px' }}>Loading…</div>
                            : brandAssets.length === 0 ? <div style={{ color: '#777', fontSize: '10px', textAlign: 'center', padding: '10px' }}>No brand assets — upload via Brand Library first.</div>
                            : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(64px,1fr))', gap: '6px' }}>
                                    {brandAssets.map(a => (
                                        <button key={a._id} onClick={() => pickBrandFace(c.key, a)} disabled={dis} title={a.label || 'asset'} style={{ padding: 0, border: `1px solid ${BORDER}`, borderRadius: '6px', overflow: 'hidden', cursor: 'pointer', background: '#15151a' }}>
                                            <img src={a.url} alt={a.label} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' }} />
                                        </button>
                                    ))}
                                </div>
                            )}
                        <button onClick={() => setBrandPickFor(null)} style={{ ...miniBtn, marginTop: '6px', width: '100%' }}>✕ Close</button>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div style={{ marginTop: '12px', padding: '12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>🎭 Cast & Character Faces</span>
                    {project?.castReviewed
                        ? <span style={{ fontSize: '9px', padding: '2px 8px', borderRadius: '10px', background: 'rgba(126,226,168,0.15)', color: '#7ee2a8', fontWeight: 'bold' }}>✓ REVIEWED</span>
                        : <span style={{ fontSize: '9px', padding: '2px 8px', borderRadius: '10px', background: 'rgba(241,196,15,0.15)', color: '#f1c40f', fontWeight: 'bold' }}>REVIEW BEFORE RENDER</span>}
                    {!isPro && <span style={{ fontSize: '9px', padding: '2px 8px', borderRadius: '10px', background: 'rgba(255,255,255,0.08)', color: '#aaa', fontWeight: 'bold' }}>ECO</span>}
                    {isPro && <span style={{ fontSize: '9px', padding: '2px 8px', borderRadius: '10px', background: 'rgba(212,175,55,0.15)', color: GOLD, fontWeight: 'bold' }}>PRO</span>}
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button onClick={detectCast} disabled={dis} style={{ ...miniBtn, color: GOLD, opacity: dis ? 0.6 : 1 }} title="Auto-detect characters from the script & scenes (free)">
                        {busyKey === 'detect' ? '⏳ Scanning…' : '🔍 Detect Cast from Script'}
                    </button>
                    <button onClick={addCharacter} disabled={!!busyKey || chars.length >= 8} style={{ ...miniBtn, opacity: dis ? 0.6 : 1 }} title="Manually add a character">＋ Add Character</button>
                </div>
            </div>

            <p style={{ color: '#777', fontSize: '10px', margin: '0 0 10px', lineHeight: 1.5 }}>
                {isPro
                    ? 'In Paid (Pro) mode, uploaded faces lock exact identity across scenes (supports up to 2 locked faces per scene). In Free (Eco) mode, visual look descriptions keep styling consistent at ₹0.'
                    : 'Free (Eco) mode: visual look descriptions keep characters consistent at ₹0. Upgrade to Pro to lock exact faces.'}
            </p>

            {/* Legacy single-face note */}
            {!chars.length && project?.characterRefUrl && (
                <div style={{ padding: '8px 10px', background: 'rgba(212,175,55,0.06)', border: '1px dashed rgba(212,175,55,0.4)', borderRadius: '8px', color: '#bbb', fontSize: '11px', marginBottom: '10px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <img src={project.characterRefUrl} alt="legacy face" style={{ width: '34px', height: '34px', borderRadius: '6px', objectFit: 'cover' }} />
                    <span>Legacy face ref{project.characterName ? ` — ${project.characterName}` : ''} detected. Tap <b>🔍 Detect Cast</b> to expand into a full cast.</span>
                </div>
            )}

            {chars.length === 0 && !project?.characterRefUrl && (
                <div style={{ padding: '16px', textAlign: 'center', color: '#666', fontSize: '11px', background: '#0B0B0E', border: `1px dashed ${BORDER}`, borderRadius: '8px' }}>
                    No cast yet — tap <b style={{ color: GOLD }}>🔍 Detect Cast from Script</b> to auto-build characters from your script, or <b>＋ Add Character</b> manually.
                </div>
            )}

            {/* Active cast — characters referenced by the current script */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: '10px' }}>
                {chars.map((c, idx) => c.unusedInScript ? null : <React.Fragment key={c.key || idx}>{charCard(c, idx)}</React.Fragment>)}
            </div>

            {/* Phase 5A — Saved Faces shelf: preserved manual faces unused in current script */}
            {unusedChars.length > 0 && (
                <div className="spark-saved-faces">
                    <button onClick={() => setShelfOpen(o => !o)} style={{ ...miniBtn, width: '100%', color: '#c9a7ff', borderColor: 'rgba(201,167,255,0.4)', background: 'rgba(201,167,255,0.08)' }} title="Faces uploaded for a previous script option — reassign by tagging the character in ✏️ scene edit, or delete">
                        🗂️ Saved Faces (Unused in current script) — {unusedChars.length} {shelfOpen ? '▴' : '▾'}
                    </button>
                    {shelfOpen && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: '10px', marginTop: '8px' }}>
                            {unusedChars.map(c => <React.Fragment key={c.key}>{charCard(c, chars.indexOf(c))}</React.Fragment>)}
                        </div>
                    )}
                </div>
            )}

            {/* Confirm cast — used by the pre-render modal (onConfirmCast) or standalone mark-reviewed */}
            {onConfirmCast ? (
                <button onClick={confirmCast} disabled={dis} style={{ marginTop: '12px', width: '100%', padding: '11px', border: 'none', borderRadius: '10px', cursor: dis ? 'not-allowed' : 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '12px', opacity: dis ? 0.6 : 1 }}>
                    {busyKey === 'confirm' ? '⏳ Confirming…' : '✓ Confirm Cast & Render Scenes'}
                </button>
            ) : project && !project.castReviewed && chars.length > 0 && (
                <button onClick={confirmCast} disabled={dis} style={{ ...miniBtn, marginTop: '10px', color: '#7ee2a8', borderColor: 'rgba(126,226,168,0.4)' }}>
                    ✓ Mark Cast Reviewed
                </button>
            )}
        </div>
    );
};

export default React.memo(SparkCastPanel);
