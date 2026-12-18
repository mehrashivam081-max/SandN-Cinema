import React, { useEffect, useState } from 'react';
import axios from 'axios';
import SparkLaunchKit from './SparkLaunchKit';
import SparkVoicePicker from './SparkVoicePicker';
import SparkExportPanel from './SparkExportPanel';
import { sparkToast } from './SparkToast';
import { downloadSparkAsset } from './sparkDownload';

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 AI Video Translator
// Upload video/audio -> Whisper -> translate -> SRT/VTT -> dubbed MP3.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';
const LANGS = ['hindi', 'english', 'hinglish', 'marathi', 'gujarati', 'tamil', 'telugu', 'punjabi', 'spanish'];

const SparkTranslatorView = ({ project, sparkBase, getToken, onChanged, tier, activeJob, setActiveJob }) => {
    const [file, setFile] = useState(null);
    const [mediaUrl, setMediaUrl] = useState('');
    const [targetLanguage, setTargetLanguage] = useState(project?.inputMeta?.targetLanguage || 'hindi');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [localTranslation, setLocalTranslation] = useState(null);
    const [voiceOpts, setVoiceOpts] = useState({ voice: '', rate: 0, pitch: 0 });
    const translation = localTranslation || project?.translation || {};

    // Phase 5C — never bleed results/uploads/status across projects.
    useEffect(() => {
        setLocalTranslation(null); setFile(null); setMediaUrl(''); setStatus(''); setBusy(false);
        setTargetLanguage(project?.inputMeta?.targetLanguage || 'hindi');
        setVoiceOpts({ voice: '', rate: 0, pitch: 0 });
    }, [project?._id]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!project) {
        return <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '30px', textAlign: 'center', color: '#888' }}>Create a <b>AI Video Translator</b> project in Simple Mode first.</div>;
    }
    if (project.mode !== 'VIDEO_TRANSLATOR') {
        return <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '24px', color: '#ccc' }}>This panel is for <b>VIDEO_TRANSLATOR</b> projects only.</div>;
    }

    const inputStyle = { width: '100%', padding: '10px 12px', borderRadius: '8px', border: `1px solid ${BORDER}`, background: '#0B0B0E', color: '#eee', fontSize: '13px', boxSizing: 'border-box' };
    const labelStyle = { display: 'block', color: '#bbb', fontSize: '11px', fontWeight: 'bold', margin: '10px 0 4px', letterSpacing: '0.5px' };
    const auth = () => ({ Authorization: `Bearer ${getToken()}` });

    const copyText = async (text) => {
        try { await navigator.clipboard.writeText(text || ''); sparkToast('📋 Copied to clipboard!', 'success'); }
        catch (e) { sparkToast('Copy failed — select the text manually.', 'error'); }
    };

    const downloadText = (filename, text, mime = 'text/plain') => {
        const blob = new Blob([text || ''], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = filename; a.click();
        URL.revokeObjectURL(a.href);
    };

    const translate = async () => {
        if (!file && !mediaUrl.trim()) { setStatus('⚠️ Upload a video/audio file or paste a media URL.'); return; }
        setBusy(true); setStatus('⏳ Transcribing audio with Groq Whisper…');
        try {
            let res;
            if (file) {
                const fd = new FormData();
                fd.append('file', file);
                fd.append('targetLanguage', targetLanguage);
                if (voiceOpts.voice) fd.append('voice', voiceOpts.voice);
                if (voiceOpts.rate) fd.append('rate', String(voiceOpts.rate));
                if (voiceOpts.pitch) fd.append('pitch', String(voiceOpts.pitch));
                res = await axios.post(`${sparkBase}/projects/${project._id}/translate-video`, fd, { headers: { ...auth(), 'Content-Type': 'multipart/form-data' } });
            } else {
                res = await axios.post(`${sparkBase}/projects/${project._id}/translate-video`, { videoUrl: mediaUrl.trim(), audioUrl: mediaUrl.trim(), mediaUrl: mediaUrl.trim(), targetLanguage, ...voiceOpts }, { headers: auth() });
            }
            if (res.data.success) {
                setLocalTranslation(res.data.data?.translation || null);
                setStatus('✅ Translation complete — subtitles + dubbed audio ready.');
                await onChanged?.();
            } else setStatus(res.data.message || 'Translation failed');
        } catch (e) {
            setStatus(e.response?.data?.message || 'Translation failed');
        }
        setBusy(false);
    };

    const hasResult = translation?.originalTranscript || translation?.translatedTranscript || translation?.srt;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
                <h3 style={{ color: GOLD, margin: '0 0 4px', fontSize: '16px' }}>🌐 AI Video Translator — Phase 2</h3>
                <p style={{ color: '#888', fontSize: '12px', margin: 0 }}>Engine: {tier === 'PRO_PAID' ? '💎 Pro' : '🌱 Eco'} • Groq Whisper → Gemini/Groq translate → SRT/VTT → dubbed MP3</p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '12px' }}>
                    <div>
                        <label style={labelStyle}>UPLOAD VIDEO / AUDIO</label>
                        <input type="file" accept="video/*,audio/*,.mp4,.mov,.webm,.mp3,.wav,.m4a" onChange={e => setFile(e.target.files?.[0] || null)} style={{ ...inputStyle, padding: '8px' }} />
                        {file && <div style={{ color: '#7ee2a8', fontSize: '11px', marginTop: '4px' }}>✓ {file.name}</div>}
                    </div>
                    <div>
                        <label style={labelStyle}>OR MEDIA URL</label>
                        <input style={inputStyle} value={mediaUrl} onChange={e => setMediaUrl(e.target.value)} placeholder="https://.../video.mp4" />
                    </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', alignItems: 'end', marginTop: '10px' }}>
                    <div>
                        <label style={labelStyle}>TARGET LANGUAGE</label>
                        <select style={inputStyle} value={targetLanguage} onChange={e => setTargetLanguage(e.target.value)}>
                            {LANGS.map(l => <option key={l} value={l}>{l[0].toUpperCase() + l.slice(1)}</option>)}
                        </select>
                    </div>
                    <button onClick={translate} disabled={busy} style={{ padding: '12px 18px', border: 'none', borderRadius: '10px', cursor: 'pointer', background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E', fontWeight: 'bold', fontSize: '13px' }}>
                        {busy ? '⏳ Translating…' : '🚀 Translate Video'}
                    </button>
                </div>
                <div style={{ marginTop: '12px', padding: '10px 12px', background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '10px' }}>
                    <SparkVoicePicker value={voiceOpts} onChange={setVoiceOpts} sparkBase={sparkBase} getToken={getToken} compact />
                    <p style={{ color: '#777', fontSize: '10px', margin: '6px 0 0' }}>Voice for the dubbed MP3 — Edge Neural voices (free, studio-quality).</p>
                </div>
                {status && <div style={{ marginTop: '10px', color: status.startsWith('✅') ? '#7ee2a8' : status.startsWith('⚠️') ? '#ffb4b4' : GOLD, fontSize: '12px', fontWeight: 'bold' }}>{status}</div>}
            </div>

            {hasResult && (
                <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <div style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span style={{ color: GOLD, fontSize: '11px', fontWeight: 'bold', letterSpacing: '1px' }}>🗣️ ORIGINAL TRANSCRIPT</span>
                                <button onClick={() => copyText(translation.originalTranscript)} style={{ padding: '4px 10px', border: `1px solid ${BORDER}`, borderRadius: '6px', cursor: 'pointer', background: 'rgba(212,175,55,0.08)', color: GOLD, fontSize: '10px', fontWeight: 'bold' }}>📋 Copy</button>
                            </div>
                            <p style={{ color: '#ddd', fontSize: '12px', lineHeight: 1.7, whiteSpace: 'pre-wrap', margin: 0 }}>{translation.originalTranscript || '—'}</p>
                        </div>
                        <div style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span style={{ color: GOLD, fontSize: '11px', fontWeight: 'bold', letterSpacing: '1px' }}>🌐 TRANSLATED ({String(translation.targetLanguage || targetLanguage).toUpperCase()})</span>
                                <button onClick={() => copyText(translation.translatedTranscript)} style={{ padding: '4px 10px', border: `1px solid ${BORDER}`, borderRadius: '6px', cursor: 'pointer', background: 'rgba(212,175,55,0.08)', color: GOLD, fontSize: '10px', fontWeight: 'bold' }}>📋 Copy</button>
                            </div>
                            <p style={{ color: '#ddd', fontSize: '12px', lineHeight: 1.7, whiteSpace: 'pre-wrap', margin: 0 }}>{translation.translatedTranscript || '—'}</p>
                        </div>
                    </div>

                    <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '16px 18px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                        <span style={{ color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>📥 EXPORTS</span>
                        <button onClick={() => downloadText(`spark-subtitles-${project._id}.srt`, translation.srt, 'text/plain')} style={{ padding: '8px 12px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>⬇️ .SRT</button>
                        <button onClick={() => downloadText(`spark-subtitles-${project._id}.vtt`, translation.vtt, 'text/vtt')} style={{ padding: '8px 12px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer', background: 'transparent', color: GOLD, fontSize: '12px', fontWeight: 'bold' }}>⬇️ .VTT</button>
                        {translation.dubbedAudioUrl && (
                            <>
                                <audio controls src={translation.dubbedAudioUrl} style={{ height: '34px', maxWidth: '260px' }} />
                                <button onClick={() => downloadSparkAsset(translation.dubbedAudioUrl, `spark-dub-${project._id}.mp3`, { sparkBase, getToken })} style={{ padding: '8px 12px', border: 'none', borderRadius: '8px', background: 'rgba(212,175,55,0.12)', color: GOLD, fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}>⬇️ Dubbed MP3</button>
                            </>
                        )}
                        {translation.errorMessage && <span style={{ color: '#ffb4b4', fontSize: '11px' }}>{translation.errorMessage}</span>}
                    </div>

                    {/* Phase 3 — dubbed MP4 export */}
                    <SparkExportPanel project={project} sparkBase={sparkBase} getToken={getToken} onChanged={onChanged} isTranslator={true} activeJob={activeJob} setActiveJob={setActiveJob} />

                    {translation.socialKit && Object.keys(translation.socialKit).length > 0 && (
                        <SparkLaunchKit options={[{ id: 'T', label: `Translated Launch Kit (${targetLanguage})`, hookLine: translation.translatedTranscript?.slice(0, 120), socialMediaKit: translation.socialKit }]} />
                    )}
                </>
            )}
        </div>
    );
};

export default React.memo(SparkTranslatorView);
