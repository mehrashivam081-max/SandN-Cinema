// Phase 6A — authenticated media proxy download.
// Cross-origin S3/R2 <a download> is ignored by Chrome and navigates the tab away
// from the React app (Back resets the dashboard). All Spark downloads route through
// the backend allowlisted proxy (GET /api/spark/download) so they save silently.
// Usage: downloadSparkAsset(url, filename, { sparkBase, getToken })
import axios from 'axios';

const saveBlob = (blob, filename) => {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'spark-asset';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
};

export const downloadSparkAsset = async (url, filename = 'spark-asset', opts = {}) => {
    if (!url) return;
    const { sparkBase, getToken } = opts || {};
    try {
        if (sparkBase) {
            const res = await axios.get(`${sparkBase}/download`, {
                params: { url, filename },
                responseType: 'blob',
                headers: getToken ? { Authorization: `Bearer ${getToken()}` } : {}
            });
            saveBlob(res.data, filename);
            return;
        }
        throw new Error('no-sparkBase');
    } catch (e) {
        // Fallback: direct fetch → blob → object URL (still never navigates away).
        try {
            const r = await fetch(url);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            saveBlob(await r.blob(), filename);
        } catch (e2) {
            console.error('Spark download failed:', e2.message);
        }
    }
};

export default downloadSparkAsset;
