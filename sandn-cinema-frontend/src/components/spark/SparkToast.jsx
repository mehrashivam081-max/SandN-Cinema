import React, { useEffect, useState } from 'react';

// ==========================================
// ✨ SNEVIO SPARK — Toast notifications
// Lightweight corner toasts. Fire anywhere via sparkToast('msg', 'info'|'error'|'success')
// ==========================================

const GOLD = '#D4AF37';

export const sparkToast = (msg, type = 'info') => {
    window.dispatchEvent(new CustomEvent('snevio-spark-toast', { detail: { msg: String(msg || ''), type } }));
};

const TYPE_STYLE = {
    info: { border: `1px solid rgba(212,175,55,0.4)`, color: GOLD, bg: 'rgba(18,18,22,0.96)' },
    success: { border: '1px solid rgba(126,226,168,0.5)', color: '#7ee2a8', bg: 'rgba(18,18,22,0.96)' },
    error: { border: '1px solid rgba(255,107,107,0.5)', color: '#ff9d9d', bg: 'rgba(30,16,16,0.96)' }
};

const SparkToast = () => {
    const [items, setItems] = useState([]);

    useEffect(() => {
        const handler = (e) => {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setItems(prev => [...prev.slice(-4), { id, ...(e.detail || { msg: '', type: 'info' }) }]);
            setTimeout(() => setItems(prev => prev.filter(i => i.id !== id)), 4200);
        };
        window.addEventListener('snevio-spark-toast', handler);
        return () => window.removeEventListener('snevio-spark-toast', handler);
    }, []);

    if (!items.length) return null;
    return (
        <div style={{ position: 'fixed', bottom: '22px', right: '22px', display: 'flex', flexDirection: 'column', gap: '8px', zIndex: 10000, maxWidth: '340px' }}>
            {items.map(t => (
                <div key={t.id} style={{
                    padding: '11px 16px', borderRadius: '10px', fontSize: '12.5px', fontWeight: 'bold',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.5)', backdropFilter: 'blur(6px)',
                    ...(TYPE_STYLE[t.type] || TYPE_STYLE.info)
                }}>
                    {t.msg}
                </div>
            ))}
        </div>
    );
};

export default SparkToast;
