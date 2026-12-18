import React, { useEffect, useState } from 'react';
import axios from 'axios';

// ==========================================
// ✨ SNEVIO SPARK — Phase 2.5 Voice Picker
// Neural voice (language/gender) + rate + pitch controls.
// Fetches the live catalog from GET /api/spark/voices (static fallback included).
// ==========================================

const GOLD = '#D4AF37';
const BORDER = 'rgba(212,175,55,0.35)';

const FALLBACK_VOICES = [
    { voice: 'hi-IN-MadhurNeural', label: 'Hindi/Hinglish — Male (Deep & Warm)', language: 'hindi', gender: 'male', default: true },
    { voice: 'hi-IN-SwaraNeural', label: 'Hindi/Hinglish — Female (Expressive)', language: 'hindi', gender: 'female' },
    { voice: 'en-IN-PrabhatNeural', label: 'Indian English — Male', language: 'english', gender: 'male' },
    { voice: 'en-IN-NeerjaNeural', label: 'Indian English — Female', language: 'english', gender: 'female' },
    { voice: 'mr-IN-ManoharNeural', label: 'Marathi — Male', language: 'marathi', gender: 'male' },
    { voice: 'mr-IN-AarohiNeural', label: 'Marathi — Female', language: 'marathi', gender: 'female' },
    { voice: 'gu-IN-NiranjanNeural', label: 'Gujarati — Male', language: 'gujarati', gender: 'male' },
    { voice: 'gu-IN-DhwaniNeural', label: 'Gujarati — Female', language: 'gujarati', gender: 'female' },
    { voice: 'ta-IN-ValluvarNeural', label: 'Tamil — Male', language: 'tamil', gender: 'male' },
    { voice: 'ta-IN-PallaviNeural', label: 'Tamil — Female', language: 'tamil', gender: 'female' },
    { voice: 'te-IN-MohanNeural', label: 'Telugu — Male', language: 'telugu', gender: 'male' },
    { voice: 'te-IN-ShrutiNeural', label: 'Telugu — Female', language: 'telugu', gender: 'female' },
    { voice: 'hi-IN-MadhurNeural', label: 'Punjabi — Male (Hindi neural voice)', language: 'punjabi', gender: 'male' },
    { voice: 'hi-IN-SwaraNeural', label: 'Punjabi — Female (Hindi neural voice)', language: 'punjabi', gender: 'female' },
    { voice: 'es-ES-AlvaroNeural', label: 'Spanish — Male', language: 'spanish', gender: 'male' },
    { voice: 'es-ES-ElviraNeural', label: 'Spanish — Female', language: 'spanish', gender: 'female' }
];

const LANG_LABEL = { hindi: '🇮🇳 Hindi / Hinglish', english: '🇮🇳 Indian English', marathi: 'मराठी', gujarati: 'ગુજરાતી', tamil: 'தமிழ்', telugu: 'తెలుగు', punjabi: 'ਪੰਜਾਬੀ', spanish: 'Español' };

const SparkVoicePicker = ({ value = {}, onChange, sparkBase, getToken, compact = false }) => {
    const [catalog, setCatalog] = useState(FALLBACK_VOICES);
    const voice = value.voice || '';
    const rate = Number(value.rate) || 0;
    const pitch = Number(value.pitch) || 0;

    useEffect(() => {
        if (!sparkBase || !getToken) return;
        axios.get(`${sparkBase}/voices`, { headers: { Authorization: `Bearer ${getToken()}` } })
            .then(res => {
                if (res.data?.success && Array.isArray(res.data.data?.voices) && res.data.data.voices.length) {
                    setCatalog(res.data.data.voices);
                }
            })
            .catch(() => { /* fallback catalog already loaded */ });
    }, [sparkBase, getToken]);

    const set = (patch) => onChange?.({ voice, rate, pitch, ...patch });

    // Group voices by language for the <optgroup> selector
    const groups = {};
    catalog.forEach(v => { (groups[v.language] = groups[v.language] || []).push(v); });

    const inputStyle = {
        padding: '8px 10px', borderRadius: '8px', border: `1px solid ${BORDER}`,
        background: '#0B0B0E', color: '#eee', fontSize: '12px', boxSizing: 'border-box'
    };
    const labelStyle = { display: 'block', color: '#bbb', fontSize: '10px', fontWeight: 'bold', margin: '8px 0 3px', letterSpacing: '0.5px' };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? '6px' : '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : '1.4fr 1fr 1fr', gap: '8px', alignItems: 'end' }}>
                <div>
                    <label style={labelStyle}>🎙️ NEURAL VOICE</label>
                    <select style={{ ...inputStyle, width: '100%' }} value={voice} onChange={e => set({ voice: e.target.value })}>
                        <option value="">Auto (match project language)</option>
                        {Object.entries(groups).map(([lang, vs]) => (
                            <optgroup key={lang} label={LANG_LABEL[lang] || lang}>
                                {vs.map(v => <option key={`${v.voice}-${v.gender}-${v.label}`} value={v.voice}>{v.label}</option>)}
                            </optgroup>
                        ))}
                    </select>
                </div>
                <div>
                    <label style={labelStyle}>SPEED {rate > 0 ? `+${rate}%` : rate < 0 ? `${rate}%` : '—'}</label>
                    <input type="range" min="-50" max="50" step="5" value={rate} onChange={e => set({ rate: Number(e.target.value) })} style={{ width: '100%', accentColor: GOLD }} />
                </div>
                <div>
                    <label style={labelStyle}>PITCH {pitch > 0 ? `+${pitch}st` : pitch < 0 ? `${pitch}st` : '—'}</label>
                    <input type="range" min="-6" max="6" step="1" value={pitch} onChange={e => set({ pitch: Number(e.target.value) })} style={{ width: '100%', accentColor: GOLD }} />
                </div>
            </div>
        </div>
    );
};

export default React.memo(SparkVoicePicker);
