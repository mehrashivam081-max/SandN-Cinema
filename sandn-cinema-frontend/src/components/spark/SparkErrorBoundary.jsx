import React from 'react';

// ==========================================
// ✨ SNEVIO SPARK — Sprint 1 Error Boundary
// Catches any runtime render error inside Spark panels so a single
// component crash can NEVER take down OwnerDashboard / the whole app.
// ==========================================

class SparkErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { error: null };
    }

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error, info) {
        console.error('🔥 SparkErrorBoundary caught:', error, info?.componentStack || '');
    }

    render() {
        const { error } = this.state;
        if (!error) return this.props.children;
        return (
            <div style={{
                background: '#121216', border: '1px solid rgba(255,107,107,0.4)', borderRadius: '14px',
                padding: '22px 20px', margin: '10px 0', textAlign: 'center'
            }}>
                <div style={{ fontSize: '30px', marginBottom: '8px' }}>🛡️</div>
                <div style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold', marginBottom: '6px' }}>Spark panel hit an error</div>
                <p style={{ color: '#ff9d9d', fontSize: '11.5px', margin: '0 0 14px', wordBreak: 'break-word', lineHeight: 1.5 }}>
                    {String(error?.message || error || 'Unknown render error')}
                </p>
                <button
                    onClick={() => this.setState({ error: null })}
                    style={{
                        padding: '9px 20px', border: 'none', borderRadius: '10px', cursor: 'pointer',
                        background: 'linear-gradient(135deg,#D4AF37,#b8912f)', color: '#0B0B0E',
                        fontWeight: 'bold', fontSize: '12.5px'
                    }}
                >↻ Retry Panel</button>
            </div>
        );
    }
}

export default SparkErrorBoundary;
