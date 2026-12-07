import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';

// Dev (localhost:5173) uses the Vite proxy -> localhost:5000; production uses the live Render backend
const API_BASE = import.meta.env.DEV ? '/api/auth' : import.meta.env.VITE_API_BASE;
const SERVER_URL = import.meta.env.VITE_SERVER_URL;
const API_ORIGIN = import.meta.env.PROD ? (SERVER_URL || '').replace(/\/+$/, '') : '';

const safeText = (v) => (typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : ''));

const VIS_DEFAULTS = { showBio: true, showActivity: true, showPortfolio: true, showServices: true, showContactButtons: true, showSocialLinks: true };
const SOCIAL_DEFAULTS = { instagram: '', youtube: '', website: '', externalPortfolio: '' };

// Merge with safe defaults so older studios never crash or show blanks
const cleanPublicProfile = (raw) => {
    const r = (raw && typeof raw === 'object') ? raw : {};
    const s = (r.socialLinks && typeof r.socialLinks === 'object') ? r.socialLinks : {};
    const v = (r.visibility && typeof r.visibility === 'object') ? r.visibility : {};
    return {
        tagline: safeText(r.tagline), bio: safeText(r.bio), coverImage: safeText(r.coverImage), logoUrl: safeText(r.logoUrl),
        city: safeText(r.city), mapsUrl: safeText(r.mapsUrl), whatsappNumber: safeText(r.whatsappNumber),
        socialLinks: {
            instagram: safeText(s.instagram), youtube: safeText(s.youtube),
            website: safeText(s.website), externalPortfolio: safeText(s.externalPortfolio)
        },
        services: Array.isArray(r.services) ? r.services.filter(x => x && typeof x === 'object').map(x => ({ title: safeText(x.title), price: safeText(x.price) })).filter(x => x.title || x.price) : [],
        portfolioImages: Array.isArray(r.portfolioImages) ? r.portfolioImages.filter(u => typeof u === 'string' && u.trim()).slice(0, 12) : [],
        posts: Array.isArray(r.posts) ? r.posts.filter(p => p && typeof p.text === 'string' && p.text.trim()).map(p => ({ id: p.id || '', text: safeText(p.text), date: safeText(p.date), createdAt: p.createdAt || '' })) : [],
        visibility: {
            showBio: v.showBio !== false, showActivity: v.showActivity !== false, showPortfolio: v.showPortfolio !== false,
            showServices: v.showServices !== false, showContactButtons: v.showContactButtons !== false, showSocialLinks: v.showSocialLinks !== false
        }
    };
};

const getCleanUrl = (filePath) => {
    if (!filePath || typeof filePath !== 'string') return '';
    if (filePath.startsWith('http')) return filePath;
    return `${SERVER_URL}${filePath.replace(/\\/g, '/')}`;
};

const inqInput = { width: '100%', padding: '11px 13px', background: '#14141c', border: '1px solid rgba(212,175,55,0.3)', borderRadius: '10px', color: '#eee', fontSize: '14px', boxSizing: 'border-box', outline: 'none' };

const Spinner = () => (
    <div style={{ minHeight: '100vh', background: '#0a0a0a', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '14px' }}>
        <style>{`@keyframes msSpin { to { transform: rotate(360deg); } }`}</style>
        <div style={{ width: '44px', height: '44px', border: '3px solid rgba(255,215,0,0.25)', borderTopColor: '#FFD700', borderRadius: '50%', animation: 'msSpin 0.8s linear infinite' }} />
        <p style={{ color: '#FFD700', fontSize: '13px', letterSpacing: '1px', margin: 0 }}>Loading Studio...</p>
    </div>
);

const SectionTitle = ({ children }) => (
    <h2 style={{ textAlign: 'center', color: '#FFD700', fontSize: '20px', letterSpacing: '2px', margin: '0 0 22px', textTransform: 'uppercase' }}>{children}</h2>
);

const SocialIcon = ({ kind }) => {
    const common = { width: '20px', height: '20px', viewBox: '0 0 24 24', fill: 'currentColor' };
    if (kind === 'instagram') return <svg {...common}><path d="M12 2.2c3.2 0 3.6 0 4.9.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1 .4 2.2.1 1.3.1 1.7.1 4.9s0 3.6-.1 4.9c-.1 1.2-.2 1.8-.4 2.2-.2.6-.5 1-.9 1.4-.4.4-.8.7-1.4.9-.4.2-1 .4-2.2.4-1.3.1-1.7.1-4.9.1s-3.6 0-4.9-.1c-1.2-.1-1.8-.2-2.2-.4-.6-.2-1-.5-1.4-.9-.4-.4-.7-.8-.9-1.4-.2-.4-.4-1-.4-2.2C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.9c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1-.4 2.2-.4C8.4 2.2 8.8 2.2 12 2.2zm0 1.8c-3.1 0-3.5 0-4.8.1-1.1.1-1.7.2-2.1.4-.5.2-.9.4-1.3.8-.4.4-.6.8-.8 1.3-.2.4-.3 1-.4 2.1-.1 1.3-.1 1.7-.1 4.8s0 3.5.1 4.8c.1 1.1.2 1.7.4 2.1.2.5.4.9.8 1.3.4.4.8.6 1.3.8.4.2 1 .3 2.1.4 1.3.1 1.7.1 4.8.1s3.5 0 4.8-.1c1.1-.1 1.7-.2 2.1-.4.5-.2.9-.4 1.3-.8.4-.4.6-.8.8-1.3.2-.4.3-1 .4-2.1.1-1.3.1-1.7.1-4.8s0-3.5-.1-4.8c-.1-1.1-.2-1.7-.4-2.1-.2-.5-.4-.9-.8-1.3-.4-.4-.8-.6-1.3-.8-.4-.2-1-.3-2.1-.4-1.3-.1-1.7-.1-4.8-.1zm0 3.1a5.9 5.9 0 1 1 0 11.8 5.9 5.9 0 0 1 0-11.8zm0 9.7a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zm7.6-9.9a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 0 1 2.8 0z"/></svg>;
    if (kind === 'youtube') return <svg {...common}><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.6 15.6V8.4l6.2 3.6-6.2 3.6z"/></svg>;
    if (kind === 'website') return <svg {...common}><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm7.9 9h-3a15.6 15.6 0 0 0-1.2-5.6A8 8 0 0 1 19.9 11zM12 4c.9 1.2 1.8 3.3 2 6h-4c.2-2.7 1.1-4.8 2-6zM4.3 13a8 8 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4H4.3zm.8 2h3a15.6 15.6 0 0 0 1.2 5.6A8 8 0 0 1 5.1 15zm3-8H5.1a8 8 0 0 1 4.2-3.6A15.6 15.6 0 0 0 8.1 7zM12 20c-.9-1.2-1.8-3.3-2-6h4c-.2 2.7-1.1 4.8-2 6zm2.3-8H9.7a14.5 14.5 0 0 1 0-4h4.6a14.5 14.5 0 0 1 0 4zm.5 5.6c.5-1.8 1-3.9 1.2-5.6h3a8 8 0 0 1-4.2 5.6zm1.2-7.6a15.6 15.6 0 0 0-1.2-5.6 8 8 0 0 1 4.2 5.6h-3z"/></svg>;
    return <svg {...common}><path d="M3 3h8l10 10-8 8L3 11V3zm4 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"/></svg>;
};

const StudioPage = () => {
    const { studioName } = useParams();
    const navigate = useNavigate();

    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);
    const [studioData, setStudioData] = useState(null);
    const [posts, setPosts] = useState([]);
    const [previewMedia, setPreviewMedia] = useState(null);
    const [lightboxIndex, setLightboxIndex] = useState(null);
    const [studioEvents, setStudioEvents] = useState([]);
    const [showInquiry, setShowInquiry] = useState(false);
    const [inquiry, setInquiry] = useState({ name: '', phone: '', eventDate: '', eventType: 'Wedding', message: '' });
    const [inquiryStatus, setInquiryStatus] = useState('idle'); // idle | sending | sent | error
    const [inquiryError, setInquiryError] = useState('');
    const [scanNotice, setScanNotice] = useState('');

    const pp = studioData ? cleanPublicProfile(studioData.publicProfile) : null;
    const portfolio = pp ? pp.portfolioImages : [];

    useEffect(() => {
        const fetchStudioProfile = async () => {
            try {
                const fetchBySlug = async (slug) => (await axios.get(`${API_BASE}/studio-page/${encodeURIComponent(slug)}`)).data;
                let data = await fetchBySlug(studioName);
                // Legacy backend fallback: older deployments only matched names with trailing spaces via a trailing hyphen
                if (!data.success && !studioName.endsWith('-')) {
                    try { data = await fetchBySlug(studioName + '-'); } catch (e) { /* keep original result */ }
                }
                if (data.success) {
                    setStudioData(data.studio);
                    setPosts(Array.isArray(data.posts) ? data.posts : []);
                    // Fetch public live events and keep only this studio's
                    try {
                        const evRes = await axios.get(`${API_ORIGIN}/api/qr-session/live-events`);
                        const slug = encodeURIComponent(safeText(data.studio.studioName).trim().replace(/\s+/g, '-'));
                        const name = safeText(data.studio.studioName).trim().toLowerCase();
                        const mine = (evRes.data?.events || []).filter(ev =>
                            (ev.studioSlug && ev.studioSlug === slug) ||
                            (ev.studioName && ev.studioName.trim().toLowerCase() === name)
                        );
                        setStudioEvents(mine);
                    } catch (e) { setStudioEvents([]); }
                } else {
                    setNotFound(true);
                }
            } catch (err) {
                console.error(err);
                setNotFound(true);
            } finally {
                setLoading(false);
            }
        };
        fetchStudioProfile();
    }, [studioName]);

    // Lightbox keyboard controls
    useEffect(() => {
        if (lightboxIndex === null) return;
        const onKey = (e) => {
            if (e.key === 'Escape') setLightboxIndex(null);
            if (e.key === 'ArrowRight') setLightboxIndex(i => (i + 1) % portfolio.length);
            if (e.key === 'ArrowLeft') setLightboxIndex(i => (i - 1 + portfolio.length) % portfolio.length);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [lightboxIndex, portfolio.length]);

    if (loading) return <Spinner />;

    if (notFound || !studioData || !pp) {
        return (
            <div style={{ minHeight: '100vh', background: '#0a0a0a', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '20px', textAlign: 'center' }}>
                <div style={{ fontSize: '44px' }}>📸</div>
                <h2 style={{ color: '#FFD700', margin: 0 }}>Studio Not Found</h2>
                <p style={{ color: '#888', fontSize: '14px', maxWidth: '320px' }}>This studio page doesn't exist or the link is incorrect.</p>
                <button onClick={() => navigate('/')} style={{ background: 'linear-gradient(135deg, #F59E0B, #D97706)', color: '#fff', border: 'none', padding: '10px 24px', borderRadius: '30px', fontWeight: 'bold', cursor: 'pointer' }}>Go Home</button>
            </div>
        );
    }

    const cityLine = pp.city || safeText(studioData.location);
    const waDigits = pp.whatsappNumber.replace(/\D/g, '');
    const waLink = waDigits ? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hi! I found your studio ${safeText(studioData.studioName)} on Snevio.`)}` : '';
    const callLink = waDigits ? `tel:+${waDigits}` : '';
    const mapsLink = pp.mapsUrl || (pp.city ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pp.city)}` : '');
    const bookShootLink = waDigits ? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hi! I'd like to book a shoot with ${safeText(studioData.studioName)}.`)}` : '';
    const hasContact = pp.visibility.showContactButtons && (waLink || callLink || mapsLink);

    const submitInquiry = async () => {
        if (!inquiry.name.trim() || !inquiry.phone.trim()) {
            setInquiryError('Please enter your name and phone number.');
            return;
        }
        setInquiryStatus('sending'); setInquiryError('');
        try {
            const res = await axios.post(`${API_ORIGIN}/api/studio/${encodeURIComponent(studioName)}/inquiry`, {
                name: inquiry.name.trim(), phone: inquiry.phone.trim(),
                eventDate: inquiry.eventDate, eventType: inquiry.eventType, message: inquiry.message.trim()
            });
            if (res.data && res.data.success) {
                setInquiryStatus('sent');
            } else {
                setInquiryStatus('error');
                setInquiryError((res.data && res.data.message) || 'Could not send inquiry.');
            }
        } catch (e) {
            setInquiryStatus('error');
            setInquiryError((e.response && e.response.data && e.response.data.message) || 'Network error — please try again.');
        }
    };

    const inquiryWhatsAppLink = () => {
        const digits = waDigits;
        if (!digits) return '';
        const text = encodeURIComponent(`Hi! I just sent a booking inquiry via your Snevio page.\nName: ${inquiry.name}\nPhone: ${inquiry.phone}${inquiry.eventType ? `\nEvent: ${inquiry.eventType}` : ''}${inquiry.eventDate ? `\nDate: ${inquiry.eventDate}` : ''}${inquiry.message ? `\nNote: ${inquiry.message}` : ''}`);
        return `https://wa.me/${digits}?text=${text}`;
    };

    const socialLinks = [
        ['instagram', pp.socialLinks.instagram],
        ['youtube', pp.socialLinks.youtube],
        ['website', pp.socialLinks.website],
        ['portfolio', pp.socialLinks.externalPortfolio]
    ].filter(([, url]) => typeof url === 'string' && url.trim());

    const cardStyle = { background: 'linear-gradient(145deg, rgba(24,24,32,0.9), rgba(12,12,18,0.9))', border: '1px solid rgba(255,215,0,0.18)', borderRadius: '18px', padding: '22px' };

    return (
        <div style={{ background: '#0a0a0a', minHeight: '100vh', color: '#fff', paddingBottom: '60px' }}>
            {/* FLOATING BACK BUTTON (Black & Gold) */}
            <button
                onClick={() => { if (window.history.length > 1) navigate(-1); else navigate('/'); }}
                style={{ position: 'fixed', top: '14px', left: '14px', zIndex: 100, display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(13,13,16,0.85)', backdropFilter: 'blur(8px)', border: '1px solid rgba(212,175,55,0.4)', color: '#d4af37', borderRadius: '30px', padding: '8px 16px', fontSize: '13px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.5)' }}
            >
                ← Back
            </button>

            {/* HERO */}
            <div style={{ position: 'relative', minHeight: '420px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '60px 20px 46px', overflow: 'hidden' }}>
                {pp.coverImage ? (
                    <>
                        <img src={getCleanUrl(pp.coverImage)} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to bottom, rgba(10,10,10,0.55), rgba(10,10,10,0.92))' }} />
                    </>
                ) : (
                    <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at center, rgba(245,158,11,0.16), transparent 60%), linear-gradient(135deg, #14141c, #0b0b10)' }} />
                )}

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', width: '100%' }}>
                    <div style={{ width: '104px', height: '104px', borderRadius: '50%', border: '3px solid #FFD700', background: '#1a1a1a', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', boxShadow: '0 0 0 6px rgba(255,215,0,0.12), 0 10px 30px rgba(0,0,0,0.6)' }}>
                        {pp.logoUrl ? (
                            <img src={getCleanUrl(pp.logoUrl)} alt="Studio Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : studioData.profileImage ? (
                            <img src={getCleanUrl(studioData.profileImage)} alt="Studio" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                            <span style={{ fontSize: '42px' }}>📸</span>
                        )}
                    </div>
                    <h1 style={{ margin: 0, fontSize: '30px', color: '#fff', textShadow: '0 2px 12px rgba(0,0,0,0.8)' }}>
                        {safeText(studioData.studioName)} {studioData.isVerified && <span title="Verified Studio" style={{ color: '#FFD700', fontSize: '20px' }}>✦</span>}
                    </h1>
                    {pp.tagline && <p style={{ margin: 0, color: '#FFD700', fontSize: '15px', fontWeight: 600, letterSpacing: '0.5px' }}>{pp.tagline}</p>}
                    {cityLine && <p style={{ margin: 0, color: '#bbb', fontSize: '14px' }}>📍 {cityLine}</p>}
                    <button onClick={() => { setInquiry({ name: '', phone: '', eventDate: '', eventType: 'Wedding', message: '' }); setInquiryStatus('idle'); setInquiryError(''); setShowInquiry(true); }} style={{ marginTop: '8px', background: 'linear-gradient(135deg, #F59E0B, #D97706)', color: '#fff', border: 'none', padding: '11px 30px', borderRadius: '30px', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer', boxShadow: '0 6px 18px rgba(245,158,11,0.4)' }}>
                        Book a Shoot
                    </button>
                </div>
            </div>

            {/* QUICK ACTION BAR */}
            {hasContact && (
                <div style={{ maxWidth: '720px', margin: '-24px auto 0', padding: '0 16px', position: 'relative', zIndex: 3 }}>
                    <div style={{ ...cardStyle, display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap', padding: '14px' }}>
                        {waLink && <a href={waLink} target="_blank" rel="noreferrer" style={{ flex: '1 1 140px', maxWidth: '220px', textAlign: 'center', background: '#25D366', color: '#fff', textDecoration: 'none', padding: '11px 16px', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px' }}>💬 WhatsApp Enquiry</a>}
                        {callLink && <a href={callLink} style={{ flex: '1 1 140px', maxWidth: '220px', textAlign: 'center', background: '#FFD700', color: '#111', textDecoration: 'none', padding: '11px 16px', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px' }}>📞 Call Now</a>}
                        {mapsLink && <a href={mapsLink} target="_blank" rel="noreferrer" style={{ flex: '1 1 140px', maxWidth: '220px', textAlign: 'center', background: 'rgba(255,255,255,0.08)', color: '#fff', border: '1px solid rgba(255,215,0,0.4)', textDecoration: 'none', padding: '11px 16px', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px' }}>📍 Directions</a>}
                    </div>
                </div>
            )}

            <div style={{ maxWidth: '860px', margin: '0 auto', padding: '26px 16px 0', display: 'flex', flexDirection: 'column', gap: '34px' }}>

                {/* ABOUT */}
                {pp.visibility.showBio && pp.bio && (
                    <div style={cardStyle}>
                        <SectionTitle>About Us</SectionTitle>
                        <p style={{ margin: 0, color: '#ddd', fontSize: '15px', lineHeight: 1.7, textAlign: 'center', maxWidth: '640px', marginLeft: 'auto', marginRight: 'auto', whiteSpace: 'pre-wrap' }}>{pp.bio}</p>
                    </div>
                )}

                {/* FEATURED PORTFOLIO */}
                {pp.visibility.showPortfolio && portfolio.length > 0 && (
                    <div>
                        <SectionTitle>Featured Portfolio</SectionTitle>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '12px' }}>
                            {portfolio.map((url, idx) => (
                                <div key={url + idx} onClick={() => setLightboxIndex(idx)} style={{ position: 'relative', paddingTop: '100%', borderRadius: '14px', overflow: 'hidden', cursor: 'pointer', border: '1px solid rgba(255,215,0,0.2)', background: '#111' }}>
                                    <img src={getCleanUrl(url)} alt={`Portfolio ${idx + 1}`} loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.4s ease' }}
                                        onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.06)'} onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'} />
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* SERVICES & PRICING */}
                {pp.visibility.showServices && pp.services.length > 0 && (
                    <div>
                        <SectionTitle>Services & Pricing</SectionTitle>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
                            {pp.services.map((svc, i) => (
                                <div key={i} style={{ ...cardStyle, padding: '18px 20px', textAlign: 'center' }}>
                                    <h3 style={{ margin: '0 0 8px', color: '#fff', fontSize: '16px' }}>{svc.title}</h3>
                                    <p style={{ margin: 0, color: '#FFD700', fontWeight: 'bold', fontSize: '14px' }}>{svc.price}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* LIVE EVENTS BY THIS STUDIO (real data only) */}
                {studioEvents.length > 0 && (
                    <div>
                        <SectionTitle>Live Events</SectionTitle>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {studioEvents.map(ev => {
                                const fmt = (d) => d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
                                const sT = fmt(ev.startTime), eT = fmt(ev.endTime);
                                const schedule = (!ev.startTime && !ev.endTime) || (sT && sT === eT) ? 'Live Today' : [sT, eT].filter(Boolean).join(' – ');
                                return (
                                    <div key={ev.sessionId} style={{ ...cardStyle, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                                        <div style={{ minWidth: 0 }}>
                                            <p style={{ margin: '0 0 4px', color: '#fff', fontWeight: 'bold', fontSize: '15px' }}>🎭 {safeText(ev.title)}</p>
                                            <p style={{ margin: '0 0 2px', color: '#bbb', fontSize: '12px' }}>{safeText(ev.venueName) ? `📍 ${safeText(ev.venueName)}` : ''}</p>
                                            <p style={{ margin: 0, color: '#d4af37', fontSize: '11px', fontWeight: 'bold' }}>{schedule}</p>
                                        </div>
                                        <button
                                            onClick={() => {
                                                // Studio/Admin owners can't run a guest Face Scan — warn instead of bouncing them
                                                let role = '';
                                                try { role = (JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user') || '{}') || {}).role || ''; } catch (e) {}
                                                if (['STUDIO', 'ADMIN', 'OWNER'].includes(role)) {
                                                    setScanNotice("You're logged in with a Studio account. Open this Mini-Website in an Incognito tab or log in as a Guest/User to test Face Scan.");
                                                    setTimeout(() => setScanNotice(''), 6000);
                                                    return;
                                                }
                                                window.location.hash = `#/?scan=${encodeURIComponent(ev.sessionId)}`;
                                            }}
                                            style={{ background: 'linear-gradient(135deg, #d4af37, #b8912f)', color: '#0d0d10', border: 'none', borderRadius: '10px', padding: '10px 18px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
                                        >
                                            🎭 Find My Photos
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* RECENT ACTIVITY (studio updates + real posts — hidden when both empty) */}
                {pp.visibility.showActivity && (pp.posts.length > 0 || posts.length > 0) && (
                    <div>
                        <SectionTitle>Recent Activity</SectionTitle>
                        {pp.posts.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: posts.length > 0 ? '18px' : 0 }}>
                                {pp.posts.map((p) => (
                                    <div key={p.id || p.text} style={{ ...cardStyle, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        <span style={{ fontSize: '20px' }}>📢</span>
                                        <div>
                                            <p style={{ margin: 0, color: '#fff', fontSize: '14px', fontWeight: 600 }}>{p.text}</p>
                                            {p.date && <p style={{ margin: '3px 0 0', color: '#9a8a4a', fontSize: '11px' }}>{p.date}</p>}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        {posts.length > 0 && (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '12px' }}>
                                {posts.map((post, idx) => (
                                    <div key={post._id || idx} onClick={() => setPreviewMedia(post)} style={{ position: 'relative', paddingTop: '100%', borderRadius: '14px', overflow: 'hidden', cursor: 'pointer', border: '1px solid rgba(255,215,0,0.15)', background: '#111' }}>
                                        {post.fileType === 'video' ? (
                                            <>
                                                <video src={getCleanUrl(post.file)} muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.85 }} />
                                                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '26px' }}>▶️</div>
                                            </>
                                        ) : (
                                            <img src={getCleanUrl(post.file)} alt={safeText(post.description) || 'Post'} loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* SOCIAL & EXTERNAL LINKS */}
                {pp.visibility.showSocialLinks && socialLinks.length > 0 && (
                    <div style={{ textAlign: 'center' }}>
                        <SectionTitle>Connect With Us</SectionTitle>
                        <div style={{ display: 'flex', gap: '14px', justifyContent: 'center', flexWrap: 'wrap' }}>
                            {socialLinks.map(([kind, url]) => (
                                <a key={kind} href={safeText(url)} target="_blank" rel="noreferrer" title={kind}
                                    style={{ width: '52px', height: '52px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,215,0,0.35)', color: '#FFD700', textDecoration: 'none', transition: 'all 0.25s ease' }}
                                    onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 20px rgba(255,215,0,0.25)'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none'; }}>
                                    <SocialIcon kind={kind} />
                                </a>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* FOOTER */}
            <div style={{ textAlign: 'center', marginTop: '50px', padding: '22px 20px 0', borderTop: '1px solid rgba(255,215,0,0.12)' }}>
                <p style={{ fontSize: '11px', color: '#666', margin: '0 0 8px', letterSpacing: '1px' }}>POWERED BY</p>
                <h2 style={{ margin: 0, fontSize: '18px', letterSpacing: '3px', color: '#fff', cursor: 'pointer' }} onClick={() => navigate('/')}>
                    SNE<span style={{ color: '#FFD700' }}>VIO</span>
                </h2>
            </div>

            {/* STUDIO-ROLE FACE SCAN NOTICE */}
            {scanNotice && (
                <div style={{ position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)', background: 'rgba(13,13,16,0.95)', border: '1px solid rgba(212,175,55,0.4)', color: '#e8c96a', padding: '12px 20px', borderRadius: '14px', fontSize: '13px', fontWeight: 'bold', zIndex: 999999, maxWidth: '90vw', textAlign: 'center', boxShadow: '0 10px 30px rgba(0,0,0,0.6)' }}>
                    {scanNotice}
                </div>
            )}

            {/* BOOK A SHOOT — QUICK INQUIRY POPUP (Black & Gold) */}
            {showInquiry && (
                <div onClick={() => inquiryStatus !== 'sending' && setShowInquiry(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', zIndex: 999998, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '18px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#0d0d10', border: '1px solid rgba(212,175,55,0.35)', borderRadius: '20px', width: '100%', maxWidth: '420px', padding: '24px', boxShadow: '0 24px 60px rgba(0,0,0,0.7)' }}>
                        {inquiryStatus === 'sent' ? (
                            <div style={{ textAlign: 'center', padding: '10px 0' }}>
                                <div style={{ fontSize: '44px', marginBottom: '10px' }}>✅</div>
                                <h3 style={{ color: '#ffd700', margin: '0 0 8px', fontSize: '18px' }}>Inquiry Sent!</h3>
                                <p style={{ color: '#bbb', fontSize: '13px', margin: '0 0 18px', lineHeight: 1.5 }}>The studio has received your details and will contact you soon.</p>
                                {inquiryWhatsAppLink() && (
                                    <a href={inquiryWhatsAppLink()} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', padding: '11px 24px', background: '#25D366', color: '#fff', borderRadius: '30px', fontWeight: 'bold', fontSize: '13px', textDecoration: 'none', marginBottom: '10px' }}>💬 Continue on WhatsApp</a>
                                )}
                                <br />
                                <button onClick={() => setShowInquiry(false)} style={{ marginTop: '8px', background: 'transparent', border: '1px solid rgba(212,175,55,0.4)', color: '#d4af37', borderRadius: '30px', padding: '9px 22px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>Close</button>
                            </div>
                        ) : (
                            <>
                                <h3 style={{ color: '#ffd700', margin: '0 0 4px', fontSize: '18px', textAlign: 'center' }}>🎭 Book a Shoot</h3>
                                <p style={{ color: '#888', fontSize: '12px', textAlign: 'center', margin: '0 0 18px' }}>Tell {safeText(studioData.studioName)} about your event</p>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    <input value={inquiry.name} onChange={(e) => setInquiry(p => ({ ...p, name: e.target.value }))} placeholder="Your Name *" style={inqInput} />
                                    <input value={inquiry.phone} onChange={(e) => setInquiry(p => ({ ...p, phone: e.target.value }))} placeholder="Phone / WhatsApp *" type="tel" style={inqInput} />
                                    <div style={{ display: 'flex', gap: '10px' }}>
                                        <input value={inquiry.eventDate} onChange={(e) => setInquiry(p => ({ ...p, eventDate: e.target.value }))} type="date" style={{ ...inqInput, flex: 1 }} />
                                        <select value={inquiry.eventType} onChange={(e) => setInquiry(p => ({ ...p, eventType: e.target.value }))} style={{ ...inqInput, flex: 1, cursor: 'pointer' }}>
                                            {['Wedding', 'Pre-Wedding', 'Birthday', 'Corporate', 'Fashion / Portfolio', 'Maternity', 'Other'].map(t => <option key={t} value={t} style={{ background: '#14141c' }}>{t}</option>)}
                                        </select>
                                    </div>
                                    <textarea value={inquiry.message} onChange={(e) => setInquiry(p => ({ ...p, message: e.target.value }))} placeholder="Tell us about your event (optional)" rows={3} style={{ ...inqInput, resize: 'vertical' }} />
                                    {inquiryError && <p style={{ color: '#ff8a80', fontSize: '12px', margin: 0, fontWeight: 'bold' }}>{inquiryError}</p>}
                                    <button onClick={submitInquiry} disabled={inquiryStatus === 'sending'} style={{ padding: '13px', background: 'linear-gradient(135deg, #d4af37, #b8912f)', color: '#0d0d10', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '14px', cursor: inquiryStatus === 'sending' ? 'wait' : 'pointer' }}>
                                        {inquiryStatus === 'sending' ? 'Sending...' : '📩 Send Inquiry'}
                                    </button>
                                    <button onClick={() => setShowInquiry(false)} disabled={inquiryStatus === 'sending'} style={{ background: 'none', border: 'none', color: '#888', fontSize: '12px', cursor: 'pointer' }}>Cancel</button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* PORTFOLIO LIGHTBOX */}
            {lightboxIndex !== null && portfolio[lightboxIndex] && (
                <div onClick={() => setLightboxIndex(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.94)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <button onClick={(e) => { e.stopPropagation(); setLightboxIndex(null); }} style={{ position: 'absolute', top: '18px', right: '18px', background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,215,0,0.4)', borderRadius: '50%', width: '42px', height: '42px', fontSize: '20px', cursor: 'pointer', zIndex: 10 }}>✕</button>
                    {portfolio.length > 1 && (
                        <>
                            <button onClick={(e) => { e.stopPropagation(); setLightboxIndex(i => (i - 1 + portfolio.length) % portfolio.length); }} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.12)', color: '#FFD700', border: '1px solid rgba(255,215,0,0.4)', borderRadius: '50%', width: '44px', height: '44px', fontSize: '22px', cursor: 'pointer', zIndex: 10 }}>‹</button>
                            <button onClick={(e) => { e.stopPropagation(); setLightboxIndex(i => (i + 1) % portfolio.length); }} style={{ position: 'absolute', right: '14px', top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.12)', color: '#FFD700', border: '1px solid rgba(255,215,0,0.4)', borderRadius: '50%', width: '44px', height: '44px', fontSize: '22px', cursor: 'pointer', zIndex: 10 }}>›</button>
                        </>
                    )}
                    <img src={getCleanUrl(portfolio[lightboxIndex])} alt="Portfolio" style={{ maxWidth: '92vw', maxHeight: '86vh', objectFit: 'contain', borderRadius: '8px' }} />
                    <p style={{ position: 'absolute', bottom: '18px', color: '#FFD700', fontSize: '12px', letterSpacing: '1px' }}>{lightboxIndex + 1} / {portfolio.length}</p>
                </div>
            )}

            {/* ACTIVITY POST PREVIEW MODAL (video/image) */}
            {previewMedia && (
                <div onClick={() => setPreviewMedia(null)} style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(0,0,0,0.95)', zIndex: 999999, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <button onClick={(e) => { e.stopPropagation(); setPreviewMedia(null); }} style={{ position: 'absolute', top: '20px', right: '20px', background: 'rgba(255,255,255,0.2)', color: '#fff', border: 'none', borderRadius: '50%', width: '40px', height: '40px', fontSize: '20px', cursor: 'pointer', zIndex: 10 }}>✖</button>
                    <div onClick={(e) => e.stopPropagation()} style={{ width: '90%', maxWidth: '500px', maxHeight: '80vh', display: 'flex', justifyContent: 'center', background: '#000', borderRadius: '15px', overflow: 'hidden' }}>
                        {previewMedia.fileType === 'video' ? (
                            <video src={getCleanUrl(previewMedia.file)} controls autoPlay style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                        ) : (
                            <img src={getCleanUrl(previewMedia.file)} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                        )}
                    </div>
                    {previewMedia.description && <p style={{ color: '#fff', marginTop: '15px', fontSize: '14px', textAlign: 'center', maxWidth: '80%' }}>{safeText(previewMedia.description)}</p>}
                </div>
            )}
        </div>
    );
};

export default StudioPage;
