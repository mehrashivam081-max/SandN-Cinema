import React, { useState } from 'react';
import { sparkToast } from './SparkToast';

// ==========================================
// ✨ SNEVIO SPARK — Launch Kit
// Sprint 2 — shows ONLY the approved option's kit by default;
// unapproved draft options collapse under a toggle.
// ==========================================

const GOLD = '#D4AF37';
const CARD = '#121216';
const BORDER = 'rgba(212,175,55,0.35)';

const CopyBtn = ({ text }) => {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text || '');
        } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text || ''; document.body.appendChild(ta); ta.select();
            document.execCommand('copy'); document.body.removeChild(ta);
        }
        setCopied(true); setTimeout(() => setCopied(false), 1500);
        sparkToast('📋 Copied to clipboard!', 'success');
    };
    return (
        <button onClick={copy} style={{
            padding: '5px 12px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer',
            background: copied ? 'rgba(126,226,168,0.15)' : 'rgba(212,175,55,0.08)',
            color: copied ? '#7ee2a8' : GOLD, fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap'
        }}>{copied ? '✅ Copied!' : '📋 Copy'}</button>
    );
};

const Block = ({ title, children, copyText }) => (
    <div style={{ background: '#0B0B0E', border: `1px solid ${BORDER}`, borderRadius: '12px', padding: '14px', marginBottom: '10px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ color: GOLD, fontSize: '12px', fontWeight: 'bold', letterSpacing: '1px' }}>{title}</span>
            {copyText ? <CopyBtn text={copyText} /> : null}
        </div>
        <div style={{ color: '#ddd', fontSize: '12px', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{children}</div>
    </div>
);

const OptionKit = ({ opt, approved }) => {
    const kit = opt.socialMediaKit || {};
    const ig = kit.instagramReels || {};
    const yt = kit.youtubeShorts || {};
    const wa = kit.whatsappBroadcast || {};
    const fb = kit.facebookLinkedIn || {};
    const th = kit.thumbnail || {};

    const igText = [ig.hook && `🎣 ${ig.hook}`, ig.caption, ig.hashtags?.length && ig.hashtags.join(' '), ig.pinnedComment && `📌 ${ig.pinnedComment}`, ig.cta && `👉 ${ig.cta}`].filter(Boolean).join('\n\n');
    const ytText = [`TITLE IDEAS:\n${(yt.titles || []).map((t, i) => `${i + 1}. ${t}`).join('\n')}`, yt.description && `DESCRIPTION:\n${yt.description}`, yt.tags?.length && `TAGS:\n${yt.tags.join(', ')}`].filter(Boolean).join('\n\n');
    const fbText = fb.post || '';
    const thText = [th.headline && `HEADLINE: ${th.headline}`, th.subtext && `SUBTEXT: ${th.subtext}`].filter(Boolean).join('\n');

    return (
        <div style={{ marginBottom: '18px', paddingBottom: '14px', borderBottom: `1px solid rgba(212,175,55,0.15)` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                <span style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold' }}>OPTION {opt.id} — {opt.label}</span>
                {approved && <span style={{ fontSize: '9.5px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '10px', background: 'rgba(126,226,168,0.12)', color: '#7ee2a8', border: '1px solid rgba(126,226,168,0.4)' }}>✓ APPROVED</span>}
            </div>
            <div style={{ color: approved ? GOLD : '#888', fontSize: '12px', marginBottom: '10px' }}>🎣 Hook: "{opt.hookLine}"</div>

            <Block title="📸 INSTAGRAM REELS" copyText={igText}>
                {igText || 'No kit generated yet — run Generate first.'}
            </Block>
            <Block title="▶️ YOUTUBE SHORTS" copyText={ytText}>
                {ytText || '—'}
            </Block>
            <Block title="💬 WHATSAPP BROADCAST" copyText={wa.message || ''}>
                {wa.message || '—'}
            </Block>
            <Block title="📘 FACEBOOK / LINKEDIN" copyText={fbText}>
                {fbText || '—'}
            </Block>
            <Block title="🖼️ THUMBNAIL TEXT" copyText={thText}>
                {thText || '—'}
            </Block>
        </div>
    );
};

const SparkLaunchKit = ({ options, approvedOptionId }) => {
    const [showDrafts, setShowDrafts] = useState(false);
    if (!options?.length) return null;

    // Sprint 2 — approved option is the default view; drafts collapse.
    const approved = options.find(o => String(o.id) === String(approvedOptionId)) || options[0];
    const drafts = options.filter(o => o !== approved);

    return (
        <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: '16px', padding: '18px 20px' }}>
            <h3 style={{ color: GOLD, margin: '0 0 4px', fontSize: '16px' }}>🚀 Launch Kit — ready to post</h3>
            <p style={{ color: '#888', fontSize: '11px', margin: '0 0 14px' }}>
                {approvedOptionId
                    ? 'Copy-paste assets for your approved concept — post-ready hooks, captions, hashtags & CTAs.'
                    : 'No option approved yet — showing the first draft. Approve a concept in Step 1 to lock it in.'}
            </p>

            <OptionKit opt={approved} approved={!!approvedOptionId} />

            {drafts.length > 0 && (
                <div>
                    <button onClick={() => setShowDrafts(d => !d)} style={{
                        padding: '7px 14px', border: `1px solid ${BORDER}`, borderRadius: '8px', cursor: 'pointer',
                        background: 'rgba(255,255,255,0.04)', color: '#999', fontSize: '11.5px', fontWeight: 'bold'
                    }}>
                        {showDrafts ? '▾' : '▸'} Other draft options ({drafts.length})
                    </button>
                    {showDrafts && (
                        <div style={{ marginTop: '10px', opacity: 0.75 }}>
                            {drafts.map(opt => <OptionKit key={opt.id} opt={opt} approved={false} />)}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default React.memo(SparkLaunchKit);
