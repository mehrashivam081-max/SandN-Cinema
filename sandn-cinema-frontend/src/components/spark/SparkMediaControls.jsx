import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';

// ==========================================
// ✨ SNEVIO SPARK — Phase 2 Media Controls
// Face photo upload + voice record/upload -> Groq Whisper transcript.
// ==========================================

const GOLD = '#D4AF37';
const BORDER = 'rgba(212,175,55,0.35)';
const btn = (active) => ({
    padding: '8px 12px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold',
    border: `1px solid ${BORDER}`, background: active ? 'linear-gradient(135deg,#D4AF37,#b8912f)' : 'rgba(212,175,55,0.08)',
    color: active ? '#0B0B0E' : GOLD
});

const SparkMediaControls = ({ sparkBase, getToken, faceUrl = '', onFaceUrl, onTranscript, showVoice = true, compact = false }) => {
    const [facePreview, setFacePreview] = useState('');
    const [faceBusy, setFaceBusy] = useState('');
    const [voiceBusy, setVoiceBusy] = useState('');
    const [recording, setRecording] = useState(false);
    const [recSeconds, setRecSeconds] = useState(0);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const faceInputRef = useRef(null);
    const audioInputRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const chunksRef = useRef([]);
    const streamRef = useRef(null);
    const timerRef = useRef(null);

    useEffect(() => { if (faceUrl) setFacePreview(''); }, [faceUrl]);
    useEffect(() => () => { clearInterval(timerRef.current); streamRef.current?.getTracks?.().forEach(t => t.stop()); }, []);

    const flash = (msg, isErr = false) => { setError(isErr ? msg : ''); setMessage(isErr ? '' : msg); setTimeout(() => { setMessage(''); setError(''); }, 4000); };
    const authHeaders = () => ({ Authorization: `Bearer ${getToken()}` });

    const uploadFace = async (file) => {
        if (!file) return;
        setFaceBusy('upload'); setFacePreview(URL.createObjectURL(file)); setError('');
        try {
            const fd = new FormData(); fd.append('file', file);
            const res = await axios.post(`${sparkBase}/upload/face`, fd, { headers: { ...authHeaders(), 'Content-Type': 'multipart/form-data' } });
            if (res.data.success) { onFaceUrl?.(res.data.data.url); flash('✅ Face photo uploaded'); }
            else { setFacePreview(''); flash(res.data.message || 'Face upload failed', true); }
        } catch (e) { setFacePreview(''); flash(e.response?.data?.message || 'Face upload failed', true); }
        setFaceBusy('');
    };

    const uploadAudioBlob = async (blob, filename = 'voice.webm') => {
        setVoiceBusy('transcribe'); setError(''); setMessage('');
        try {
            const fd = new FormData(); fd.append('file', blob, filename);
            const res = await axios.post(`${sparkBase}/transcribe`, fd, { headers: { ...authHeaders(), 'Content-Type': 'multipart/form-data' } });
            if (res.data.success) {
                onTranscript?.(res.data.data.transcript || '');
                flash(`✅ Transcribed ${res.data.data.segments?.length || 0} segment(s)`);
            } else flash(res.data.message || 'Transcription failed', true);
        } catch (e) { flash(e.response?.data?.message || 'Transcription failed', true); }
        setVoiceBusy('');
    };

    const startRecording = async () => {
        try {
            streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
            const mr = new MediaRecorder(streamRef.current, { mimeType: mime });
            chunksRef.current = [];
            mr.ondataavailable = (e) => { if (e.data?.size) chunksRef.current.push(e.data); };
            mr.onstop = async () => {
                streamRef.current?.getTracks?.().forEach(t => t.stop());
                clearInterval(timerRef.current); setRecording(false);
                const blob = new Blob(chunksRef.current, { type: mime });
                await uploadAudioBlob(blob, 'recording.webm');
            };
            mr.start(); mediaRecorderRef.current = mr; setRecording(true); setRecSeconds(0);
            timerRef.current = setInterval(() => setRecSeconds(s => s + 1), 1000);
        } catch (e) { flash('Microphone permission denied or unavailable.', true); }
    };
    const stopRecording = () => mediaRecorderRef.current?.stop();

    const shownFace = facePreview || faceUrl || '';
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? '8px' : '12px' }}>
            {/* Face photo */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ width: '52px', height: '52px', borderRadius: '50%', overflow: 'hidden', border: `2px solid ${GOLD}`, background: '#1a1a1f', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {shownFace ? <img src={shownFace} alt="face" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '👤'}
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input ref={faceInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { uploadFace(e.target.files?.[0]); e.target.value = ''; }} />
                    <button type="button" onClick={() => faceInputRef.current?.click()} disabled={!!faceBusy} style={btn(!!faceBusy)}>{faceBusy === 'upload' ? '⏳ Uploading…' : '📷 Upload Face Photo'}</button>
                    {faceUrl && <span style={{ color: '#7ee2a8', fontSize: '11px', alignSelf: 'center' }}>✓ locked</span>}
                </div>
            </div>

            {/* Voice */}
            {showVoice && (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <input ref={audioInputRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.webm" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) uploadAudioBlob(f, f.name); e.target.value = ''; }} />
                    {recording ? (
                        <button type="button" onClick={stopRecording} style={{ ...btn(true), background: '#ff6b6b', color: '#fff' }}>⏹ Stop ({recSeconds}s)</button>
                    ) : (
                        <button type="button" onClick={startRecording} disabled={voiceBusy === 'transcribe'} style={btn(false)}>🎙️ Record Voice</button>
                    )}
                    <button type="button" onClick={() => audioInputRef.current?.click()} disabled={voiceBusy === 'transcribe'} style={btn(false)}>{voiceBusy === 'transcribe' ? '⏳ Transcribing…' : '📁 Upload Audio'}</button>
                    {message && <span style={{ color: '#7ee2a8', fontSize: '11px' }}>{message}</span>}
                </div>
            )}
            {error && <div style={{ color: '#ffb4b4', fontSize: '11px' }}>{error}</div>}
        </div>
    );
};

export default React.memo(SparkMediaControls);
