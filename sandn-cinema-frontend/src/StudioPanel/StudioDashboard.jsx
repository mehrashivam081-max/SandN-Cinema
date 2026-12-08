import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { jsPDF } from "jspdf";
import autoTable from 'jspdf-autotable';
import './StudioDashboard.css'; 
import useBackButton from '../hooks/useBackButton';
import SyncPlayer from '../components/SyncPlayer';
import io from 'socket.io-client'; // 👈 NAYA: Socket.io Client Import
import { QRCodeSVG } from 'qrcode.react';

const API_BASE = import.meta.env.VITE_API_BASE;
const SERVER_URL = import.meta.env.VITE_SERVER_URL;
// 🌐 Production (GitHub Pages) → live Render backend origin; dev → '' so the Vite proxy hits localhost:5000
const API_ORIGIN = import.meta.env.PROD ? (SERVER_URL || '').replace(/\/+$/, '') : '';

// 🎯 EVENT QR & AI FACE — shared inline styles (dark + gold SNEVIO VIP theme)
const qrInputStyle = { width: '100%', padding: '10px 12px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '10px', color: '#111827', fontSize: '13px', boxSizing: 'border-box' };
const qrGoldButtonStyle = { width: '100%', padding: '12px', background: 'linear-gradient(135deg, #F59E0B, #D97706)', color: '#ffffff', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '1px' };
const qrSmallButtonStyle = (bg) => ({ flex: 1, padding: '8px 10px', background: 'transparent', color: bg, border: `1px solid ${bg}`, borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' });

// 🎯 Default expiry: 15 days from today (YYYY-MM-DD)
const getDefaultQrExpiry = () => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};
const qrTableThStyle = { padding: '12px 14px', textAlign: 'left', color: '#111827', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '1px', borderBottom: '1px solid #e5e7eb', whiteSpace: 'nowrap', background: '#f9fafb' };
const qrTableTdStyle = { padding: '12px 14px', color: '#374151', fontSize: '13px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'middle' };
const qrActionButtonStyle = (color) => ({ padding: '6px 12px', background: '#ffffff', color, border: `1px solid ${color}`, borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '11px', whiteSpace: 'nowrap' });
const qrFocusHandlers = { onFocus: (e) => { e.target.style.borderColor = '#F59E0B'; e.target.style.boxShadow = '0 0 0 3px rgba(245,158,11,0.15)'; }, onBlur: (e) => { e.target.style.borderColor = '#d1d5db'; e.target.style.boxShadow = 'none'; } };
const qrBadge = (bg, color, border, text) => (
    <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '12px', fontSize: '10px', fontWeight: 'bold', background: bg, color, border: `1px solid ${border}`, whiteSpace: 'nowrap' }}>{text}</span>
);

// ✅ SUPER TOKEN GRABBER: Ye 'token' aur 'authToken' dono ko check karega, kabhi Khali (null) nahi bhejega!
const getValidToken = () => {
    return localStorage.getItem('token') || sessionStorage.getItem('token') || localStorage.getItem('authToken') || sessionStorage.getItem('authToken') || '';
};

const StudioDashboard = ({ user, onLogout }) => {
    // --- UI TABS STATES ---
    const [activeTab, setActiveTab] = useState('DASHBOARD');
    const [showExitPopup, setShowExitPopup] = useState(false);

    // ✅ NEW: DROPDOWN MENU STATE FOR SIDEBAR
    const [openDropdown, setOpenDropdown] = useState(null);

    // 🎯 EVENT QR & AI FACE STATES
    const [qrEventForm, setQrEventForm] = useState({ title: '', expiresAt: getDefaultQrExpiry(), maxDownloads: 10, venueName: '', mapsUrl: '', latitude: '', longitude: '', startTime: '', endTime: '', isPublic: false, locationPinned: false });
    const [isLocating, setIsLocating] = useState(false);
    const [locationError, setLocationError] = useState('');
    const [qrSessions, setQrSessions] = useState([]);
    const [qrLoading, setQrLoading] = useState(false);
    const [qrNotifyMsg, setQrNotifyMsg] = useState({});
    const [qrUploadModal, setQrUploadModal] = useState(null);
    const [qrUploadFiles, setQrUploadFiles] = useState([]);
    const [qrUploadAutoNotify, setQrUploadAutoNotify] = useState(true);
    const [qrUploadRunning, setQrUploadRunning] = useState(false);
    const [qrUploadStats, setQrUploadStats] = useState({ percent: 0, speed: 0, eta: 0, done: 0, total: 0 });
    const [qrUploadModalStatus, setQrUploadModalStatus] = useState('');
    const [qrUploadDoneInfo, setQrUploadDoneInfo] = useState(null);
    const qrUploadEntriesRef = useRef([]);
    const qrUploadLiveRef = useRef({ runIds: new Set(), totalBytes: 0, startTime: 0 });
    const qrUploadAbortRef = useRef(null);
    const qrUploadTickRef = useRef(null);
    const qrUploadModalInputRef = useRef(null);
    const qrSvgRefs = useRef({});
    const [qrReadySession, setQrReadySession] = useState(null);
    const [qrFilter, setQrFilter] = useState('ALL');
    const [qrLinkCopied, setQrLinkCopied] = useState(false);

    // ✅ NEW: LONG MEDIA (CINEMATIC) UPLOAD STATES
    const [longMediaForm, setLongMediaForm] = useState({ title: '', description: '', category: 'Wedding Highlight', customPrice: '', ytLink: '', freeHours: '0', monthlyPrice: '', yearlyPrice: '' });
    const [longMediaFile, setLongMediaFile] = useState(null);
    const [longMediaPreview, setLongMediaPreview] = useState('');
    const [isLongUploading, setIsLongUploading] = useState(false);

    // MINI-WEBSITE MANAGER STATES
    const [showMiniSiteModal, setShowMiniSiteModal] = useState(false);
    const [miniSiteForm, setMiniSiteForm] = useState(null);
    const [miniSiteSaving, setMiniSiteSaving] = useState(false);
    const [miniSiteUploading, setMiniSiteUploading] = useState('');
    const [miniSiteMsg, setMiniSiteMsg] = useState(null);
    const [miniSiteTab, setMiniSiteTab] = useState('brand'); // brand | services | updates | social
    const [miniSiteLeads, setMiniSiteLeads] = useState([]);
    const [miniSiteLeadsLoading, setMiniSiteLeadsLoading] = useState(false);
    const [miniSiteLinkCopied, setMiniSiteLinkCopied] = useState(false);
    const [uploadJob, setUploadJob] = useState(null); // {kind, phase, progress/pct, files[], current, total, startTime}
    const [uploadTick, setUploadTick] = useState(0);
    const [localPreviews, setLocalPreviews] = useState({ logo: '', cover: '', portfolio: [] });
    const [mapLocating, setMapLocating] = useState(false);
    const [mapLocMsg, setMapLocMsg] = useState('');
    const qrCardRef = useRef(null);

    // Tick every 500ms while an upload job is active (drives the "(3s)" elapsed label)
    useEffect(() => {
        if (!uploadJob) return undefined;
        const t = setInterval(() => setUploadTick(x => x + 1), 500);
        return () => clearInterval(t);
    }, [!!uploadJob]);
    
    // 🔥 NEW: AUDIO vs VIDEO TOGGLE & 500MB CHECKER
    const [uploadMode, setUploadMode] = useState('AUDIO'); // Default 'AUDIO' rakhna safe hai
    // --- DATA STATES ---
    const [studioProfile, setStudioProfile] = useState(user);
    const [clientMobile, setClientMobile] = useState('');
    const [clientName, setClientName] = useState('');
    const [clientEmail, setClientEmail] = useState(''); 
    const [files, setFiles] = useState([]);
    const [feedFiles, setFeedFiles] = useState([]); 
    const [clients, setClients] = useState([]); 
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(false);

    // ✅ PREMIUM UPLOADER STATES (For Feed Drag & Drop)
    const [isDragging, setIsDragging] = useState(false);
    const [feedPreviews, setFeedPreviews] = useState([]);

    // ✅ NEW: FEED FORM STATES WITH CUSTOM EXPIRY
    const [feedDescription, setFeedDescription] = useState('');
    const [feedCategory, setFeedCategory] = useState('trending');
    const [feedPrice, setFeedPrice] = useState('');
    const [feedExpiryType, setFeedExpiryType] = useState('permanent'); // Predefined & Custom Logic
    const [customExpiryHours, setCustomExpiryHours] = useState('');

    // ✅ NEW: SMART ALBUM SELECTION STATES
    const [uploadType, setUploadType] = useState('NORMAL'); // 'NORMAL' or 'SELECTION'
    const [selectionForm, setSelectionForm] = useState({ sheetLimit: '30', imagesPerSheet: '4', costPerExtraSheet: '150', totalPhases: '3' });
    const [mySelections, setMySelections] = useState([]); // Projects list
    const [fetchingSelections, setFetchingSelections] = useState(false);

    // ✅ NEW: SEARCH CLIENT STATE
    const [clientSearchQuery, setClientSearchQuery] = useState('');

    // --- FOLDER & FILE COUNTER STATES ---
    const [folderName, setFolderName] = useState('');
    const [useDateFolder, setUseDateFolder] = useState(false); 
    
    // --- LIMIT & EXPIRY STATES ---
    const [expiryDays, setExpiryDays] = useState('');
    const [downloadLimit, setDownloadLimit] = useState('');

    // 🏷️ NEW: DYNAMIC SUBSCRIPTION PLANS
    const [subPlans, setSubPlans] = useState([]);

    const [showFolderSuggestions, setShowFolderSuggestions] = useState(false);
    const [showMobileSuggestions, setShowMobileSuggestions] = useState(false);
    const [fileStats, setFileStats] = useState({ photos: 0, videos: 0, feedPhotos: 0, feedVideos: 0 }); 
    const [maxBatchLimitGB, setMaxBatchLimitGB] = useState(1.5); // 🔥 NAYA: Admin controlled limit, default 1.5GB

    // ✅ NEW: SMART DOWNLOADER STATES
    const [downloadManager, setDownloadManager] = useState({
        active: false, paused: false, projectId: null, clientName: '', 
        totalFiles: 0, downloadedFiles: 0, progressPercent: 0, speed: '', eta: '', failedFiles: [] 
    });
    const abortControllerRef = useRef(null);
    const [showNotifications, setShowNotifications] = useState(false); // ✅ Added Notification State
    
    // ✅ NEW: VIEW CLIENT UI STATE (For Modal)
    const [previewProject, setPreviewProject] = useState(null);
    const [renderLimit, setRenderLimit] = useState(50); // 🔥 NAYA: Infinite Scroll DOM Chunking (Speed Booster)

    // Jab bhi Preview Modal naya khule, limit wapas 50 pe reset kar do
    useEffect(() => {
        if (previewProject) setRenderLimit(50);
    }, [previewProject]);

    // --- UPLOAD PROGRESS TRACKER STATES ---
    const [uploadProgress, setUploadProgress] = useState(0);
    const [uploadSpeed, setUploadSpeed] = useState('');
    const [uploadETA, setUploadETA] = useState('');
    const [uploadStats, setUploadStats] = useState(''); // 🔥 NAYA: Kitna MB upload hua
    const [uploadController, setUploadController] = useState(null); // 🔥 NAYA: Upload rokne ke liye (Abort)
    const [uploadLogSearch, setUploadLogSearch] = useState('');
    const [uploadLogLimit, setUploadLogLimit] = useState(5);

    // ==========================================
    // 📱 PWA INSTALL (ADD TO HOME SCREEN) LOGIC
    // ==========================================
    const [deferredPrompt, setDeferredPrompt] = useState(null);

    useEffect(() => {
        const handleBeforeInstallPrompt = (e) => {
            e.preventDefault(); // Browser ka default popup roko
            setDeferredPrompt(e); // Event ko save kar lo
        };
        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    }, []);

    const handleInstallClick = async () => {
        if (deferredPrompt) {
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            if (outcome === 'accepted') {
                setDeferredPrompt(null);
            }
        }
    };

    // ==========================================
    // 💡 SCREEN WAKE LOCK (PREVENT SLEEP) LOGIC
    // ==========================================
    const wakeLockRef = useRef(null);
    
    // Check: Agar normal upload ya long video upload chal raha hai toh true hoga
    const isActivelyUploading = loading || isLongUploading || (uploadProgress > 0 && uploadProgress < 100);

    useEffect(() => {
        const requestWakeLock = async () => {
            if ('wakeLock' in navigator && isActivelyUploading) {
                try {
                    wakeLockRef.current = await navigator.wakeLock.request('screen');
                    console.log('💡 Screen Wake Lock Active: Screen will NOT sleep during upload!');
                } catch (err) {
                    console.error('Wake Lock failed:', err);
                }
            }
        };

        const releaseWakeLock = async () => {
            if (wakeLockRef.current !== null && !isActivelyUploading) {
                await wakeLockRef.current.release();
                wakeLockRef.current = null;
                console.log('💤 Wake Lock Released: Screen can sleep now.');
            }
        };

        if (isActivelyUploading) requestWakeLock();
        else releaseWakeLock();

        return () => {
            if (wakeLockRef.current) {
                wakeLockRef.current.release();
                wakeLockRef.current = null;
            }
        };
    }, [isActivelyUploading]);

    // 🚀 NEW: LIVE TRACKER STATES
    const [liveActionText, setLiveActionText] = useState(''); 
    const [fileProgressMap, setFileProgressMap] = useState({}); 
    const fileProgressRef = useRef({});

    // ✅ STUDIO REMOVE TAB STATES
    const [studioRemoveMobile, setStudioRemoveMobile] = useState('');
    const [studioRemoveSearchSuggestions, setStudioRemoveSearchSuggestions] = useState(false);
    const [studioRemoveUserObj, setStudioRemoveUserObj] = useState(null);

    // ✅ NEW: MY FEED POSTS STATES
    const [myFeedPosts, setMyFeedPosts] = useState([]);
    const [fetchingFeed, setFetchingFeed] = useState(false);

    // ✅ NEW: STUDIO WITHDRAWAL & PAYOUT STATES
    const [withdrawForm, setWithdrawForm] = useState({ amount: '', upiId: '' });
    const [myPayouts, setMyPayouts] = useState([]);
    const [fetchingPayouts, setFetchingPayouts] = useState(false);

    const fetchMyPayouts = async () => {
        setFetchingPayouts(true);
        try {
            const res = await axios.get(`${API_BASE}/my-payouts`, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            if (res.data.success) setMyPayouts(res.data.data);
        } catch(e) { console.error("Failed to fetch payouts:", e); }
        setFetchingPayouts(false);
    };

    // ✅ NEW: BOOKING LEADS & PROPOSAL STATES
    const [studioBookings, setStudioBookings] = useState([]);
    const [fetchingBookings, setFetchingBookings] = useState(false);
    const [activeProposalBooking, setActiveProposalBooking] = useState(null);
    const [proposalForm, setProposalForm] = useState({
        totalPrice: '',
        advanceAmount: '',
        deliverables: 'Complete edited photos & cinematic highlight video',
        terms: '30% Advance is non-refundable. Final payment is required before full data delivery.',
        expiryHours: '48'
    });

    // ✅ LOAD PENDING DRAFT ON START
    useEffect(() => {
        const savedDraft = localStorage.getItem('feedUploadDraft');
        if (savedDraft) {
            const parsed = JSON.parse(savedDraft);
            setFeedDescription(parsed.desc || '');
            setFeedCategory(parsed.cat || 'trending');
            setFeedPrice(parsed.price || '');
            setFeedExpiryType(parsed.expType || 'permanent');
            setCustomExpiryHours(parsed.customExp || '');
        }
    }, []);

    // ✅ SAVE DRAFT AUTOMATICALLY ON CHANGE
    useEffect(() => {
        localStorage.setItem('feedUploadDraft', JSON.stringify({
            desc: feedDescription,
            cat: feedCategory,
            price: feedPrice,
            expType: feedExpiryType,
            customExp: customExpiryHours
        }));
    }, [feedDescription, feedCategory, feedPrice, feedExpiryType, customExpiryHours]);

    // ✅ HELPER: 72-HOUR CHECKER FOR SPLIT MODE
    const isSplitWindowActive = (project) => {
        if (!project || !project.finalSubmissionDate) return false;
        if (project.splitCompleted) return false;
        const now = new Date();
        const submittedAt = new Date(project.finalSubmissionDate);
        const hoursDiff = (now - submittedAt) / (1000 * 60 * 60);
        return hoursDiff <= 72;
    };

    // --- PROFILE EDIT STATES (WITH PORTFOLIO) ---
    const [profileEdit, setProfileEdit] = useState({
        studioName: user.studioName || '',
        ownerName: user.ownerName || '',
        email: user.email || '',
        password: '',
        location: user.location || '',
        portfolioUrl: user.portfolioUrl || '' 
    });

    // --- 1. FETCH LOGIC & 🔥 REAL-TIME WEBSOCKETS ---
    useEffect(() => {
        if (user && user.mobile) {
            // Initial Fetch
            fetchMyProfile();
            fetchClients();
            fetchStudioBookings();
            fetchSubPlans(); // Fetch dynamic plans
            if (studioProfile.isFeedApproved) fetchMyFeedPosts();
            fetchStudioSelections(); 

            // 🔥 FETCH ADMIN CLOUD ROUTING LIMITS
            const fetchSettings = async () => {
                try {
                    const res = await axios.get(`${API_BASE}/get-platform-settings`);
                    if (res.data.success && res.data.data?.cloudRouting) {
                        setMaxBatchLimitGB(parseFloat(res.data.data.cloudRouting.maxBatchSizeGB) || 1.5);
                    }
                } catch(e) { console.error("Failed to fetch limits:", e); }
            };
            fetchSettings();

            // 🚀 SOCKET.IO REAL-TIME CONNECTION
            const socket = io(SERVER_URL); 

            // Connect hone par apna mobile number bhej kar private "Room" me jud jao
            socket.on('connect', () => {
                socket.emit('join_user_room', user.mobile);
            });

            // 🔥 JAB BHI BACKEND SE SIGNAL AAYE, CHUPCHAAP DATA REFRESH MARO!
            socket.on('data_updated', (data) => {
                console.log("⚡ Studio Real-time update received! Fetching fresh data...");
                fetchMyProfile();
                fetchClients();
                fetchStudioBookings();
                if (studioProfile.isFeedApproved) fetchMyFeedPosts();
                fetchStudioSelections(); // 🔥 ADD THIS LINE FOR REAL-TIME MAGIC!
            });

            // Cleanup Socket on unmount
            return () => {
                if (socket) socket.disconnect();
            };
        }
    }, [user, studioProfile.isFeedApproved]);

    // Update specific tabs instantly when clicked (Bonus responsiveness)
    useEffect(() => {
        if (activeTab === 'LEADS') fetchStudioBookings();
        if (activeTab === 'FEED' && studioProfile.isFeedApproved) fetchMyFeedPosts();
        if (activeTab === 'DASHBOARD') fetchClients();
        if (activeTab === 'PAYOUTS') fetchMyPayouts(); // 💳 Naya Payouts Fetch
        if (activeTab === 'SELECTION_PROJECTS') fetchStudioSelections(); // 🔥 ADD THIS LINE!
        if (activeTab === 'EVENT_QR') fetchQrSessions();
    }, [activeTab]);

    // ✅ 1. SMART NETWORK MONITOR (Infinite Wait - No Auto Logout)
    const [isNetworkDown, setIsNetworkDown] = useState(!navigator.onLine);
    const [pendingResumeState, setPendingResumeState] = useState(null);

    useEffect(() => {
        const handleOffline = () => setIsNetworkDown(true);
        const handleOnline = () => setIsNetworkDown(false);

        window.addEventListener('offline', handleOffline);
        window.addEventListener('online', handleOnline);
        
        // Check for failed drafts on load
        const savedDraft = localStorage.getItem('snevio_failed_upload');
        if (savedDraft) setPendingResumeState(JSON.parse(savedDraft));

        return () => {
            window.removeEventListener('offline', handleOffline);
            window.removeEventListener('online', handleOnline);
        };
    }, []);

    // ✅ 2. RESUME UPLOAD CLICK HANDLER
    const handleResumeClick = () => {
        if(pendingResumeState) {
            setClientMobile(pendingResumeState.clientMobile);
            setFolderName(pendingResumeState.folderName);
            setActiveTab('UPLOAD');
            alert(`🔄 Ready to resume! Please select the SAME folder/files. We will automatically skip the ${pendingResumeState.uploadedFiles.length} files that are already safe on the server.`);
        }
    };

    useBackButton(() => {
        if (showExitPopup) {
            setShowExitPopup(false);
        } else if (activeProposalBooking) {
            setActiveProposalBooking(null); 
        } else if (studioRemoveUserObj) {
            setStudioRemoveUserObj(null); 
        } else if (activeTab !== 'DASHBOARD') { 
            setActiveTab('DASHBOARD'); 
        } else {
            setShowExitPopup(true);
        }
    });

    const handleKeyDown = (e, action) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            action(e);
        }
    };

    // MINI-WEBSITE MANAGER HELPERS
    const buildMiniSiteForm = (raw) => {
        const r = (raw && typeof raw === 'object') ? raw : {};
        const s = r.socialLinks || {};
        const v = r.visibility || {};
        return {
            tagline: r.tagline || '', bio: r.bio || '', coverImage: r.coverImage || '', logoUrl: r.logoUrl || '', city: r.city || '',
            mapsUrl: r.mapsUrl || '', whatsappNumber: r.whatsappNumber || '',
            socialLinks: { instagram: s.instagram || '', youtube: s.youtube || '', website: s.website || '', externalPortfolio: s.externalPortfolio || '' },
            services: Array.isArray(r.services) ? r.services.map(x => ({ title: (x && x.title) || '', price: (x && x.price) || '' })) : [],
            portfolioImages: Array.isArray(r.portfolioImages) ? r.portfolioImages.filter(u => typeof u === 'string' && u).slice(0, 12) : [],
            posts: Array.isArray(r.posts) ? r.posts.filter(p => p && p.text).map(p => ({ id: p.id || `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text: p.text || '', date: p.date || '' })) : [],
            visibility: {
                showBio: v.showBio !== false, showActivity: v.showActivity !== false, showPortfolio: v.showPortfolio !== false,
                showServices: v.showServices !== false, showContactButtons: v.showContactButtons !== false, showSocialLinks: v.showSocialLinks !== false
            }
        };
    };

    const getMiniSiteSlug = () => encodeURIComponent((studioProfile.studioName || user.ownerName || 'studio').trim().replace(/\s+/g, '-'));

    const openMiniSiteManager = () => {
        setMiniSiteForm(buildMiniSiteForm(studioProfile.publicProfile));
        setMiniSiteMsg(null);
        setMiniSiteTab('brand');
        setShowMiniSiteModal(true);
        fetchMiniSiteLeads();
    };

    const updateMiniSite = (patch) => setMiniSiteForm(prev => ({ ...prev, ...patch }));

    // ⚡ Client-side compression: resize to max 1600px, JPEG q0.82 (PNG kept as PNG for logo transparency)
    const compressImageFile = (file) => new Promise((resolve) => {
        const img = new Image();
        const objUrl = URL.createObjectURL(file);
        img.onload = () => {
            URL.revokeObjectURL(objUrl);
            try {
                const max = 1600;
                const scale = Math.min(1, max / Math.max(img.width, img.height));
                if (scale === 1 && file.size < 400 * 1024) return resolve(file);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w; canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                const isPng = file.type === 'image/png';
                const outType = isPng ? 'image/png' : 'image/jpeg';
                canvas.toBlob((blob) => {
                    if (!blob) return resolve(file);
                    const ext = isPng ? '.png' : '.jpg';
                    const name = (file.name || 'image').replace(/\.\w+$/, '') + ext;
                    resolve(new File([blob], name, { type: outType }));
                }, outType, 0.82);
            } catch (e) { resolve(file); }
        };
        img.onerror = () => { URL.revokeObjectURL(objUrl); resolve(file); };
        img.src = objUrl;
    });

    const uploadMiniSiteImage = async (file, onProgress) => {
        const compressed = await compressImageFile(file);
        const authHeaders = { 'Authorization': `Bearer ${getValidToken()}` };
        const fd = new FormData();
        fd.append('file', compressed);
        // Plan-based cloud routing happens server-side in /api/studio/upload-profile-media
        const uploadUrl = `${import.meta.env.DEV ? '' : (API_BASE || '').replace(/\/api\/auth\/?$/, '')}/api/studio/upload-profile-media`;
        const res = await axios.post(uploadUrl, fd, {
            headers: authHeaders,
            onUploadProgress: (e) => { if (onProgress) onProgress(e.total ? Math.min(99, Math.round((e.loaded / e.total) * 100)) : 0); }
        });
        if (!res.data || !res.data.success || !res.data.url) throw new Error((res.data && res.data.message) || 'Upload failed');
        return res.data.url;
    };

    const handleMiniSiteCoverUpload = async (file) => {
        if (!file || !file.type.startsWith('image/')) return;
        setLocalPreviews(p => ({ ...p, cover: URL.createObjectURL(file) }));
        setUploadJob({ kind: 'cover', phase: 'compress', progress: 0, startTime: Date.now() });
        setMiniSiteUploading('cover'); setMiniSiteMsg(null);
        try {
            const url = await uploadMiniSiteImage(file, (pct) => setUploadJob(j => j && j.kind === 'cover' ? { ...j, phase: 'upload', progress: pct } : j));
            updateMiniSite({ coverImage: url });
        } catch (e) {
            setMiniSiteMsg({ type: 'error', text: `Cover upload failed: ${e.message}` });
        } finally {
            setUploadJob(null); setMiniSiteUploading('');
            setLocalPreviews(p => ({ ...p, cover: '' }));
        }
    };

    const handleMiniSitePortfolioUpload = async (fileList) => {
        const remaining = 12 - ((miniSiteForm && miniSiteForm.portfolioImages) ? miniSiteForm.portfolioImages.length : 0);
        const images = Array.from(fileList || []).filter(f => f.type && f.type.startsWith('image/')).slice(0, Math.max(0, remaining));
        if (images.length === 0) return;
        const previews = images.map(f => URL.createObjectURL(f));
        setLocalPreviews(p => ({ ...p, portfolio: previews }));
        setUploadJob({ kind: 'portfolio', phase: 'compress', progress: 0, files: images.map((f, i) => ({ preview: previews[i], pct: 0, status: 'wait' })), current: 0, total: images.length, startTime: Date.now() });
        setMiniSiteUploading('portfolio'); setMiniSiteMsg(null);
        const urls = [];
        let failed = 0;
        for (let i = 0; i < images.length; i++) {
            setUploadJob(j => j && j.kind === 'portfolio' ? { ...j, current: i, files: j.files.map((f, k) => k === i ? { ...f, status: 'compress', pct: 0 } : f) } : j);
            try {
                const url = await uploadMiniSiteImage(images[i], (pct) => setUploadJob(j => j && j.kind === 'portfolio' ? { ...j, phase: 'upload', files: j.files.map((f, k) => k === i ? { ...f, status: 'upload', pct } : f) } : j));
                urls.push(url);
                setUploadJob(j => j && j.kind === 'portfolio' ? { ...j, phase: 'finalizing', files: j.files.map((f, k) => k === i ? { ...f, status: 'done', pct: 100 } : f) } : j);
            } catch (e) { failed++; }
        }
        setMiniSiteForm(prev => ({ ...prev, portfolioImages: [...prev.portfolioImages, ...urls].slice(0, 12) }));
        if (failed > 0) setMiniSiteMsg({ type: 'error', text: `${failed} photo(s) failed to upload.` });
        setUploadJob(null); setMiniSiteUploading('');
        previews.forEach(u => URL.revokeObjectURL(u));
        setLocalPreviews(p => ({ ...p, portfolio: [] }));
    };

    const saveMiniSite = async () => {
        if (!miniSiteForm || miniSiteSaving) return false;
        setMiniSiteSaving(true); setMiniSiteMsg(null);
        try {
            const payload = { ...miniSiteForm, services: miniSiteForm.services.filter(s => s.title.trim() || s.price.trim()), posts: (miniSiteForm.posts || []).filter(p => (p.text || '').trim()) };
            const res = await axios.put(`${import.meta.env.DEV ? '' : (API_BASE || '').replace(/\/api\/auth\/?$/, '')}/api/studio/public-profile`, payload, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            if (res.data.success) {
                setStudioProfile(prev => ({ ...prev, publicProfile: res.data.publicProfile }));
                setMiniSiteMsg({ type: 'success', text: 'Changes saved! Your mini-website is live' });
                return true;
            }
            setMiniSiteMsg({ type: 'error', text: res.data.message || 'Failed to save changes' });
            return false;
        } catch (e) {
            let msg = 'Error saving changes';
            if (e.response) {
                const d = e.response.data;
                if (d && d.message) msg = d.message;
                else if (typeof d === 'string' && d.trim()) msg = `Server error (HTTP ${e.response.status}) — backend may need redeploy`;
                else msg = `HTTP ${e.response.status}`;
            } else if (e.message) {
                msg = e.message;
            }
            setMiniSiteMsg({ type: 'error', text: msg });
            return false;
        } finally { setMiniSiteSaving(false); }
    };

    const MINI_SITE_STEPS = ['brand', 'services', 'updates', 'social'];
    const miniSiteStepIndex = Math.max(0, MINI_SITE_STEPS.indexOf(miniSiteTab));

    const goMiniSiteStep = (dir) => {
        const next = MINI_SITE_STEPS[miniSiteStepIndex + dir];
        if (next) { setMiniSiteTab(next); if (next === 'updates') fetchMiniSiteLeads(); }
    };

    const saveAndNextMiniSite = async () => {
        const ok = await saveMiniSite();
        if (ok) goMiniSiteStep(1);
    };

    // ---- Mini-Website extras: logo, posts, leads, share actions ----
    const getMiniSiteUrl = () => `${window.location.origin}${window.location.pathname}#/studio/${getMiniSiteSlug()}`;

    const handleMiniSiteLogoUpload = async (file) => {
        if (!file || !file.type.startsWith('image/')) return;
        setLocalPreviews(p => ({ ...p, logo: URL.createObjectURL(file) }));
        setUploadJob({ kind: 'logo', phase: 'compress', progress: 0, startTime: Date.now() });
        setMiniSiteUploading('logo'); setMiniSiteMsg(null);
        try {
            const url = await uploadMiniSiteImage(file, (pct) => setUploadJob(j => j && j.kind === 'logo' ? { ...j, phase: 'upload', progress: pct } : j));
            updateMiniSite({ logoUrl: url });
        } catch (e) {
            setMiniSiteMsg({ type: 'error', text: `Logo upload failed: ${e.message}` });
        } finally {
            setUploadJob(null); setMiniSiteUploading('');
            setLocalPreviews(p => ({ ...p, logo: '' }));
        }
    };

    const addMiniSitePost = () => {
        setMiniSiteForm(prev => ({
            ...prev,
            posts: [{ id: `post_${Date.now()}`, text: '', date: new Date().toISOString().slice(0, 10) }, ...(prev.posts || [])].slice(0, 30)
        }));
    };
    const updateMiniSitePost = (id, patch) => setMiniSiteForm(prev => ({ ...prev, posts: (prev.posts || []).map(p => p.id === id ? { ...p, ...patch } : p) }));
    const removeMiniSitePost = (id) => setMiniSiteForm(prev => ({ ...prev, posts: (prev.posts || []).filter(p => p.id !== id) }));

    const useCurrentLocationForMap = () => {
        if (!navigator.geolocation) {
            setMapLocMsg('⚠️ Location not supported on this device — paste the Maps link manually.');
            setTimeout(() => setMapLocMsg(''), 4000);
            return;
        }
        setMapLocating(true); setMapLocMsg('');
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const lat = pos.coords.latitude.toFixed(6);
                const lng = pos.coords.longitude.toFixed(6);
                updateMiniSite({ mapsUrl: `https://www.google.com/maps?q=${lat},${lng}` });
                setMapLocMsg('✅ Current location added!');
                setMapLocating(false);
                setTimeout(() => setMapLocMsg(''), 3000);
            },
            () => {
                setMapLocMsg('⚠️ Location access denied — paste the Maps link manually.');
                setMapLocating(false);
                setTimeout(() => setMapLocMsg(''), 4000);
            },
            { timeout: 10000, maximumAge: 300000 }
        );
    };

    const fetchMiniSiteLeads = async () => {
        setMiniSiteLeadsLoading(true);
        try {
            const res = await axios.get(`${API_ORIGIN}/api/studio/leads`, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            if (res.data && res.data.success) setMiniSiteLeads(res.data.leads || []);
        } catch (e) { /* leads optional */ }
        finally { setMiniSiteLeadsLoading(false); }
    };

    const copyMiniSiteLink = async () => {
        const url = getMiniSiteUrl();
        try {
            await navigator.clipboard.writeText(url);
        } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = url; document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); } catch (_) {}
            document.body.removeChild(ta);
        }
        setMiniSiteLinkCopied(true);
        setTimeout(() => setMiniSiteLinkCopied(false), 2000);
    };

    // Black & Gold digital visiting card PNG (QR + studio name + URL)
    const downloadQrCard = async () => {
        const svgEl = qrCardRef.current && qrCardRef.current.querySelector('svg');
        if (!svgEl) { setMiniSiteMsg({ type: 'error', text: 'QR not ready yet — try again in a second.' }); return; }
        try {
            const svgStr = new XMLSerializer().serializeToString(svgEl);
            const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(svgBlob);
            const img = new Image();
            await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });

            const W = 1080, H = 1350;
            const canvas = document.createElement('canvas');
            canvas.width = W; canvas.height = H;
            const ctx = canvas.getContext('2d');

            ctx.fillStyle = '#0d0d10'; ctx.fillRect(0, 0, W, H);
            // gold border
            ctx.strokeStyle = 'rgba(212,175,55,0.65)'; ctx.lineWidth = 6;
            ctx.strokeRect(30, 30, W - 60, H - 60);
            ctx.strokeStyle = 'rgba(212,175,55,0.25)'; ctx.lineWidth = 2;
            ctx.strokeRect(48, 48, W - 96, H - 96);
            // top accent line
            ctx.fillStyle = '#d4af37';
            ctx.fillRect(W / 2 - 160, 96, 320, 5);

            const studioName = (studioProfile.studioName || user.ownerName || 'Studio').toString();
            const tagline = (miniSiteForm.tagline || '').toString();
            const siteUrl = getMiniSiteUrl();

            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            // studio name (auto-shrink)
            let nameSize = 58;
            ctx.font = `bold ${nameSize}px Arial, sans-serif`;
            while (ctx.measureText(studioName).width > W - 220 && nameSize > 30) {
                nameSize -= 4;
                ctx.font = `bold ${nameSize}px Arial, sans-serif`;
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillText(studioName, W / 2, 210);
            if (tagline) {
                ctx.fillStyle = '#d4af37';
                ctx.font = 'italic 30px Arial, sans-serif';
                ctx.fillText(tagline.slice(0, 60), W / 2, 280);
            }

            // QR on white card
            const qrSize = 460, qrX = (W - qrSize) / 2, qrY = 360;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.roundRect(qrX - 30, qrY - 30, qrSize + 60, qrSize + 60, 28); ctx.fill();
            ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

            ctx.fillStyle = '#e8c96a';
            ctx.font = 'bold 30px Arial, sans-serif';
            ctx.fillText('Scan to Visit Our Portfolio', W / 2, qrY + qrSize + 90);
            ctx.fillStyle = '#9a8a4a';
            ctx.font = '24px Arial, sans-serif';
            const shortUrl = siteUrl.replace(/^https?:\/\//, '');
            ctx.fillText(shortUrl.slice(0, 60), W / 2, qrY + qrSize + 140);
            ctx.fillStyle = 'rgba(212,175,55,0.5)';
            ctx.font = '22px Arial, sans-serif';
            ctx.fillText('POWERED BY SNEVIO', W / 2, H - 90);

            URL.revokeObjectURL(url);
            saveAs(canvas.toDataURL('image/png'), `snevio-card-${getMiniSiteSlug()}.png`);
        } catch (e) {
            setMiniSiteMsg({ type: 'error', text: 'Could not generate QR card. Try again.' });
        }
    };

    const getMiniSiteProgress = () => {
        if (!miniSiteForm) return { pct: 0, missing: [] };
        const checks = [
            { ok: !!(miniSiteForm.logoUrl || '').trim(), label: 'Logo' },
            { ok: !!(miniSiteForm.coverImage || '').trim(), label: 'Cover' },
            { ok: !!(miniSiteForm.tagline || '').trim() || !!(miniSiteForm.bio || '').trim(), label: 'About/Tagline' },
            { ok: (miniSiteForm.services || []).some(s => (s.title || '').trim() || (s.price || '').trim()), label: 'Services' },
            { ok: (miniSiteForm.portfolioImages || []).length >= 3, label: '3+ Portfolio Photos' },
            { ok: !!(miniSiteForm.whatsappNumber || '').trim() || !!(miniSiteForm.city || '').trim() || Object.values(miniSiteForm.socialLinks || {}).some(v => (v || '').trim()), label: 'Contact/Social Links' }
        ];
        const done = checks.filter(c => c.ok).length;
        return { pct: Math.round((done / checks.length) * 100), missing: checks.filter(c => !c.ok).map(c => c.label) };
    };

    const fetchMyProfile = async () => {
        try {
            const res = await axios.post(`${API_BASE}/search-account`, { mobile: user.mobile });
            if(res.data.success) {
                setStudioProfile(res.data.data);
                setProfileEdit({
                    studioName: res.data.data.studioName || '',
                    ownerName: res.data.data.ownerName || '',
                    email: res.data.data.email || '',
                    password: '',
                    location: res.data.data.location || '',
                    portfolioUrl: res.data.data.portfolioUrl || ''
                });
                sessionStorage.setItem('user', JSON.stringify(res.data.data)); 
            }
        } catch (e) { console.error("Failed to fetch studio profile:", e); }
    };

    const fetchClients = async () => {
        setFetching(true);
        try {
            const res = await axios.post(`${API_BASE}/list-accounts`, {
                requesterRole: 'STUDIO',
                requesterMobile: user.mobile
            });
            if (res.data.success) {
                setClients(res.data.data);
            }
        } catch (error) {
            console.error("Failed to fetch clients:", error);
        } finally {
            setFetching(false);
        }
    };

    const fetchStudioBookings = async () => {
        setFetchingBookings(true);
        try {
            const res = await axios.get(`${API_BASE}/get-bookings?t=${Date.now()}`); 
            if (res.data.success) {
                const myLeads = res.data.data.filter(b => b.providerTarget === (studioProfile.studioName || user.ownerName));
                setStudioBookings(myLeads);
            }
        } catch (e) {
            console.error("Failed to fetch leads", e);
        } finally {
            setFetchingBookings(false);
        }
    };

    const fetchMyFeedPosts = async () => {
        setFetchingFeed(true);
        try {
            const res = await axios.get(`${API_BASE}/get-public-feed?t=${Date.now()}`); 
            if (res.data.success) {
                const myPosts = res.data.data.filter(post => post.studioMobile === user.mobile);
                setMyFeedPosts(myPosts);
            }
        } catch (e) {
            console.error("Failed to fetch feed posts", e);
        } finally {
            setFetchingFeed(false);
        }
    };

    const fetchSubPlans = async () => {
        try {
            const res = await axios.get(`${API_BASE}/get-subscription-plans`);
            if(res.data.success) setSubPlans(res.data.data);
        } catch(e) { console.error("Failed to fetch plans:", e); }
    };

    const fetchStudioSelections = async () => {
        setFetchingSelections(true);
        try {
            const res = await axios.post(`${API_BASE}/get-studio-selections`, {}, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            if(res.data.success) setMySelections(res.data.data);
        } catch(e) { console.error("Failed to fetch selections:", e); }
        setFetchingSelections(false);
    };

    const qrAuthHeaders = () => ({ 'Authorization': `Bearer ${getValidToken()}` });

    const fetchQrSessions = async () => {
        try {
            const res = await axios.post(`${API_ORIGIN}/api/qr-session/list`, {}, { headers: qrAuthHeaders() });
            if (res.data.success) setQrSessions(res.data.sessions || []);
        } catch (e) {
            console.error("Failed to fetch QR sessions", e);
        }
    };

    const createQrSession = async (e) => {
        e.preventDefault();
        setQrLoading(true);
        try {
            const res = await axios.post(`${API_ORIGIN}/api/qr-session/create`, {
                title: qrEventForm.title,
                expiresAt: new Date(`${qrEventForm.expiresAt}T23:59:59`).toISOString(),
                maxDownloads: Number(qrEventForm.maxDownloads) || 10,
                venueName: qrEventForm.venueName || '',
                latitude: qrEventForm.latitude !== '' ? Number(qrEventForm.latitude) : null,
                longitude: qrEventForm.longitude !== '' ? Number(qrEventForm.longitude) : null,
                startTime: qrEventForm.startTime ? new Date(qrEventForm.startTime).toISOString() : null,
                endTime: qrEventForm.endTime ? new Date(qrEventForm.endTime).toISOString() : null,
                isPublic: qrEventForm.isPublic === true
            }, { headers: qrAuthHeaders() });
            if (res.data.success) {
                setQrEventForm({ title: '', expiresAt: getDefaultQrExpiry(), maxDownloads: 10, venueName: '', mapsUrl: '', latitude: '', longitude: '', startTime: '', endTime: '', isPublic: false, locationPinned: false });
                setQrReadySession(res.data.session || null);
                fetchQrSessions();
            } else {
                alert(res.data.message || 'Failed to create QR session');
            }
        } catch (err) {
            alert('Error creating QR session');
        }
        setQrLoading(false);
    };

    const pinQrLocation = () => {
        if (!navigator.geolocation) { setLocationError('Geolocation is not supported by your browser.'); return; }
        setIsLocating(true);
        setLocationError('');
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setQrEventForm(prev => ({ ...prev, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6), locationPinned: true }));
                setIsLocating(false);
            },
            (err) => {
                setIsLocating(false);
                setLocationError('Could not detect location. Please try again or paste a Google Maps link.');
            },
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
    };

    // 🎯 EVENT QR UPLOAD MANAGER — tracked single-file cloud upload (XHR progress + abort)
    const uploadQrFileTracked = (file, sessionId, onProgress, signal) => {
        return new Promise((resolve, reject) => {
            axios.post(`${API_BASE}/generate-upload-signature`, {
                fileName: file.name,
                fileType: file.type,
                fileSizeGB: file.size / (1024 * 1024 * 1024),
                targetFolder: `event-qr/${sessionId}`
            }, { headers: qrAuthHeaders(), signal })
            .then((sigRes) => {
                if (sigRes.data.directUpload) {
                    if (sigRes.data.provider === 'CLOUDINARY') {
                        const fd = new FormData();
                        fd.append('file', file);
                        fd.append('api_key', sigRes.data.apiKey);
                        fd.append('timestamp', sigRes.data.timestamp);
                        fd.append('signature', sigRes.data.signature);
                        fd.append('folder', sigRes.data.folder);
                        const xhr = new XMLHttpRequest();
                        xhr.open('POST', `https://api.cloudinary.com/v1_1/${sigRes.data.cloudName}/auto/upload`);
                        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded); };
                        xhr.onload = () => {
                            if (xhr.status === 200 || xhr.status === 201) {
                                try { resolve(JSON.parse(xhr.responseText).secure_url); }
                                catch (e) { reject(new Error('Bad Cloudinary response')); }
                            } else reject(new Error(`Cloudinary Error: ${xhr.status}`));
                        };
                        xhr.onerror = () => reject(new Error('Network error'));
                        xhr.onabort = () => reject(new Error('Aborted'));
                        signal.addEventListener('abort', () => xhr.abort());
                        xhr.send(fd);
                    } else {
                        const xhr = new XMLHttpRequest();
                        xhr.open('PUT', sigRes.data.signedUrl);
                        xhr.setRequestHeader('Content-Type', file.type);
                        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded); };
                        xhr.onload = () => { if (xhr.status === 200) resolve(sigRes.data.publicUrl); else reject(new Error('Storage upload failed')); };
                        xhr.onerror = () => reject(new Error('Network error'));
                        xhr.onabort = () => reject(new Error('Aborted'));
                        signal.addEventListener('abort', () => xhr.abort());
                        xhr.send(file);
                    }
                } else {
                    const fd = new FormData();
                    fd.append('file', file);
                    fd.append('skipPreview', 'true');
                    axios.post(`${API_BASE}/proxy-upload`, fd, {
                        headers: qrAuthHeaders(),
                        signal,
                        onUploadProgress: (e) => { if (e.lengthComputable) onProgress(e.loaded); }
                    }).then((proxyRes) => resolve(proxyRes.data.url)).catch(reject);
                }
            })
            .catch(reject);
        });
    };

    const formatQrBytes = (bytes) => {
        if (!bytes || bytes <= 0) return '0 KB';
        if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
        return `${Math.ceil(bytes / 1024)} KB`;
    };

    const formatQrSpeed = (bps) => {
        if (!bps || bps <= 0) return '0 KB/s';
        if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
        return `${Math.round(bps / 1024)} KB/s`;
    };

    const formatQrEta = (sec) => {
        if (!isFinite(sec) || sec <= 0) return '';
        if (sec < 60) return `~${Math.ceil(sec)}s left`;
        if (sec < 3600) return `~${Math.floor(sec / 60)}m ${Math.ceil(sec % 60)}s left`;
        return `~${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m left`;
    };

    const syncQrUploadFiles = () => setQrUploadFiles(qrUploadEntriesRef.current.map(e => ({ ...e })));

    const addQrUploadFiles = (fileList) => {
        const images = Array.from(fileList || []).filter(f => f.type && f.type.startsWith('image/'));
        if (images.length === 0) return;
        const now = Date.now();
        const newEntries = images.map((f, i) => ({
            id: `${now}-${i}-${Math.random().toString(36).slice(2)}`,
            file: f, name: f.name, size: f.size,
            status: 'queued', progressBytes: 0
        }));
        qrUploadEntriesRef.current = [...qrUploadEntriesRef.current, ...newEntries];
        syncQrUploadFiles();
    };

    const removeQrUploadFile = (id) => {
        qrUploadEntriesRef.current = qrUploadEntriesRef.current.filter(e => e.id !== id);
        syncQrUploadFiles();
    };

    const openQrUploadModal = (session) => {
        qrUploadEntriesRef.current = [];
        qrUploadAbortRef.current = null;
        setQrUploadFiles([]);
        setQrUploadStats({ percent: 0, speed: 0, eta: 0, done: 0, total: 0 });
        setQrUploadModalStatus('');
        setQrUploadDoneInfo(null);
        setQrUploadAutoNotify(true);
        setQrUploadModal({ sessionId: session.sessionId, title: session.title });
    };

    const cancelQrUpload = () => {
        if (qrUploadAbortRef.current) qrUploadAbortRef.current.abort();
    };

    const startQrUpload = async (onlyFailed = false) => {
        if (!qrUploadModal || qrUploadRunning) return;
        const entries = qrUploadEntriesRef.current;
        const targets = onlyFailed
            ? entries.filter(e => e.status === 'failed')
            : entries.filter(e => e.status === 'queued' || e.status === 'failed');
        if (targets.length === 0) return;

        targets.forEach(e => { e.status = 'queued'; e.progressBytes = 0; e.error = ''; });
        const runIds = new Set(targets.map(e => e.id));
        qrUploadLiveRef.current = {
            runIds,
            totalBytes: targets.reduce((s, e) => s + e.size, 0),
            startTime: Date.now()
        };
        qrUploadAbortRef.current = new AbortController();
        setQrUploadModalStatus('');
        setQrUploadRunning(true);
        setQrUploadDoneInfo(null);
        syncQrUploadFiles();

        qrUploadTickRef.current = setInterval(() => {
            const live = qrUploadLiveRef.current;
            let uploaded = 0, finished = 0;
            qrUploadEntriesRef.current.forEach(e => {
                if (!live.runIds.has(e.id)) return;
                if (e.status === 'done') { uploaded += e.size; finished++; }
                else if (e.status === 'failed') finished++;
                else if (e.status === 'uploading') uploaded += (e.progressBytes || 0);
            });
            const elapsed = (Date.now() - live.startTime) / 1000;
            const speed = elapsed > 0 ? uploaded / elapsed : 0;
            const remaining = Math.max(0, live.totalBytes - uploaded);
            setQrUploadStats({
                percent: live.totalBytes > 0 ? Math.min(100, Math.round((uploaded / live.totalBytes) * 100)) : 0,
                speed,
                eta: speed > 0 ? remaining / speed : 0,
                done: finished,
                total: live.runIds.size
            });
        }, 300);

        const uploadEntry = async (entry) => {
            entry.status = 'uploading';
            entry.progressBytes = 0;
            syncQrUploadFiles();
            try {
                const url = await uploadQrFileTracked(entry.file, qrUploadModal.sessionId, (loaded) => {
                    entry.progressBytes = loaded;
                }, qrUploadAbortRef.current.signal);
                entry.status = 'done';
                entry.url = url;
                entry.progressBytes = entry.size;
            } catch (err) {
                const aborted = err.message === 'Aborted' || (qrUploadAbortRef.current && qrUploadAbortRef.current.signal.aborted);
                if (aborted) {
                    entry.status = 'queued';
                    entry.progressBytes = 0;
                } else {
                    entry.status = 'failed';
                    entry.error = err.response?.data?.message || err.message || 'Upload failed';
                }
            }
        };

        const queue = qrUploadEntriesRef.current.filter(e => runIds.has(e.id) && e.status !== 'done');
        for (let i = 0; i < queue.length; i += 3) {
            await Promise.all(queue.slice(i, i + 3).map(uploadEntry));
            if (qrUploadAbortRef.current.signal.aborted) break;
        }

        clearInterval(qrUploadTickRef.current);
        qrUploadTickRef.current = null;
        setQrUploadRunning(false);
        syncQrUploadFiles();

        const sessionId = qrUploadModal.sessionId;
        const urls = qrUploadEntriesRef.current.filter(e => e.status === 'done' && e.url).map(e => e.url);
        if (urls.length > 0) {
            try {
                await axios.post(`${API_ORIGIN}/api/qr-session/${sessionId}/upload`, { photoUrls: urls }, { headers: qrAuthHeaders() });
            } catch (err) {
                setQrUploadModalStatus(`Cloud upload done but saving failed: ${err.response?.data?.message || err.message}`);
                await fetchQrSessions();
                return;
            }
        }
        let guestsNotified = false;
        if (qrUploadAutoNotify && urls.length > 0) {
            try {
                const res = await axios.post(`${API_ORIGIN}/api/qr-session/${sessionId}/notify-users`, {}, { headers: qrAuthHeaders() });
                guestsNotified = !!(res.data && res.data.success);
                setQrUploadModalStatus(res.data.success ? `Uploaded & Guests Notified ✅ (${res.data.notifiedCount ?? 0} guests)` : `Uploaded ✅ — Notify: ${res.data.message || 'failed'}`);
            } catch (err) {
                setQrUploadModalStatus(`Uploaded ✅ — Notify error: ${err.response?.data?.message || err.message}`);
            }
        } else if (urls.length > 0) {
            setQrUploadModalStatus(`Uploaded ✅ (${urls.length} photo(s) saved)`);
        } else {
            setQrUploadModalStatus('Upload cancelled — no new photos saved.');
        }
        if (urls.length > 0) setQrUploadDoneInfo({ count: urls.length, notified: guestsNotified });
        await fetchQrSessions();
    };
    const notifyQrGuests = async (sessionId) => {
        setQrNotifyMsg(prev => ({ ...prev, [sessionId]: 'Sending...' }));
        try {
            const res = await axios.post(`${API_ORIGIN}/api/qr-session/${sessionId}/notify-users`, {}, { headers: qrAuthHeaders() });
            if (res.data.success) {
                setQrNotifyMsg(prev => ({ ...prev, [sessionId]: `${res.data.notifiedCount ?? 0} guests notified` }));
            } else {
                setQrNotifyMsg(prev => ({ ...prev, [sessionId]: res.data.message || 'Failed' }));
            }
        } catch (err) {
            setQrNotifyMsg(prev => ({ ...prev, [sessionId]: 'Error sending notifications' }));
        }
    };

    const copyQrLink = (sessionId) => {
        const link = `${window.location.origin}/?qrSession=${sessionId}`;
        navigator.clipboard.writeText(link).then(() => {
            setQrLinkCopied(true);
            setTimeout(() => setQrLinkCopied(false), 2000);
        });
    };

    const downloadQrImage = (sessionId) => {
        const container = qrSvgRefs.current[sessionId];
        const svgElement = container && container.querySelector('svg');
        if (!svgElement) return;
        const svgData = new XMLSerializer().serializeToString(svgElement);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();
        img.onload = () => {
            canvas.width = img.width;
            canvas.height = img.height;
            ctx.drawImage(img, 0, 0);
            const link = document.createElement('a');
            link.download = `qr-${sessionId}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        img.src = 'data:image/svg+xml;base64,' + btoa(svgData);
    };

    const downloadQrEventCard = (session) => {
        const container = qrSvgRefs.current[session.sessionId];
        const svgElement = container && container.querySelector('svg');
        if (!svgElement) return;
        const svgData = new XMLSerializer().serializeToString(svgElement);
        const qrImg = new Image();
        qrImg.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = 1080;
            canvas.height = 1350;
            const ctx = canvas.getContext('2d');

            const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
            grad.addColorStop(0, '#1a1813');
            grad.addColorStop(1, '#0a0a0a');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            ctx.strokeStyle = 'rgba(255,215,0,0.55)';
            ctx.lineWidth = 6;
            ctx.strokeRect(30, 30, canvas.width - 60, canvas.height - 60);

            ctx.textAlign = 'center';
            ctx.fillStyle = '#FFD700';
            ctx.font = 'bold 72px Arial';
            ctx.fillText('SNEVIO', canvas.width / 2, 170);
            ctx.fillStyle = '#9a9a9a';
            ctx.font = '34px Arial';
            ctx.fillText('AI EVENT PHOTOS', canvas.width / 2, 230);

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 42px Arial';
            const words = String(session.title || '').split(' ');
            const lines = [];
            let line = '';
            for (const w of words) {
                const test = line ? line + ' ' + w : w;
                if (ctx.measureText(test).width > canvas.width - 160 && line) { lines.push(line); line = w; } else { line = test; }
            }
            if (line) lines.push(line);
            lines.slice(0, 2).forEach((l, i) => ctx.fillText(l, canvas.width / 2, 330 + i * 56));

            const qrSize = 520;
            const qrX = (canvas.width - qrSize) / 2;
            const qrY = 470;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(qrX - 28, qrY - 28, qrSize + 56, qrSize + 56);
            ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

            ctx.fillStyle = '#FFD700';
            ctx.font = 'bold 38px Arial';
            ctx.fillText('Scan QR to get your AI Event Photos', canvas.width / 2, canvas.height - 190);

            const link = document.createElement('a');
            link.download = `event-card-${session.sessionId}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        qrImg.src = 'data:image/svg+xml;base64,' + btoa(svgData);
    };

    const deleteQrSession = async (sessionId) => {
        if (!window.confirm('Delete this QR session? This cannot be undone.')) return;
        try {
            const res = await axios.delete(`${API_ORIGIN}/api/qr-session/${sessionId}`, { headers: qrAuthHeaders() });
            if (res.data.success) {
                await fetchQrSessions();
            } else {
                alert(res.data.message || 'Failed to delete session');
            }
        } catch (err) {
            alert('Error deleting session');
        }
    };

    const qrFilteredSessions = qrSessions.filter((session) => {
        const photos = (session.uploadedPhotos || []).length;
        const expired = session.isActive === false || new Date() > new Date(session.expiresAt);
        if (qrFilter === 'PENDING') return photos === 0;
        if (qrFilter === 'UPLOADED') return photos > 0;
        if (qrFilter === 'EXPIRED') return expired;
        return true;
    });

    const handleDeleteClient = async (targetMobile) => {
        if (!window.confirm(`Are you sure you want to delete client ${targetMobile}? This will remove their account and all uploaded data.`)) return;

        try {
            const res = await axios.post(`${API_BASE}/delete-account`, {
                targetMobile: targetMobile,
                targetRole: 'USER' 
            });

            if (res.data.success) {
                alert("✅ Client deleted successfully.");
                fetchClients(); 
                if (studioRemoveUserObj && studioRemoveUserObj.mobile === targetMobile) setStudioRemoveUserObj(null);
            } else {
                alert("❌ Failed to delete: " + res.data.message);
            }
        } catch (error) {
            alert("Error connecting to server.");
        }
    };

    // ✅ UPGRADED: Can read files OR entire folders natively!
    const handleFileChange = (e, isFolderUpload = false) => {
        const selectedFiles = Array.from(e.target.files);
        
        // Filter out junk files (like .DS_Store on Mac or .ini on Windows)
        const validMediaFiles = selectedFiles.filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'));
        
        // Extract sub-folder names automatically from the file path
        const structuredFiles = validMediaFiles.map(file => {
            let extractedSubFolder = 'Main Event';
            if (isFolderUpload && file.webkitRelativePath) {
                // Path looks like: "Wedding_Data/Haldi/IMG_001.jpg"
                const pathParts = file.webkitRelativePath.split('/');
                if (pathParts.length >= 3) {
                    extractedSubFolder = pathParts[pathParts.length - 2]; // Get the immediate parent folder name (e.g., 'Haldi')
                }
            }
            // Safely attach the subfolder name to the file object
            Object.defineProperty(file, 'customSubFolder', { value: extractedSubFolder, writable: true });
            return file;
        });

        setFiles(prev => [...prev, ...structuredFiles]);
        
        const photos = structuredFiles.filter(file => file.type.startsWith('image/')).length;
        const videos = structuredFiles.filter(file => file.type.startsWith('video/')).length;
        
        // 🚀 NEW: Count unique folders
        const uniqueFolders = new Set(structuredFiles.map(f => f.customSubFolder || 'Main Event'));
        setFileStats(prev => ({ 
            ...prev, 
            photos: prev.photos + photos, 
            videos: prev.videos + videos,
            subFolders: uniqueFolders.size 
        }));
    };

    const processFeedFiles = (selectedFiles) => {
        const validFiles = selectedFiles.filter(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
        if (validFiles.length === 0) return alert("Only image and video files are allowed!");

        const newPreviews = validFiles.map(file => ({
            file,
            url: URL.createObjectURL(file),
            type: file.type,
            name: file.name
        }));

        setFeedFiles(prev => [...prev, ...validFiles]);
        setFeedPreviews(prev => [...prev, ...newPreviews]);

        const allFiles = [...feedFiles, ...validFiles];
        const feedPhotos = allFiles.filter(f => f.type.startsWith('image/')).length;
        const feedVideos = allFiles.filter(f => f.type.startsWith('video/')).length;
        setFileStats(prev => ({ ...prev, feedPhotos, feedVideos }));
    };

    const handleFeedDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
    const handleFeedDragLeave = () => { setIsDragging(false); };
    const handleFeedDrop = (e) => {
        e.preventDefault();
        setIsDragging(false);
        const droppedFiles = Array.from(e.dataTransfer.files);
        processFeedFiles(droppedFiles);
    };

    const removeFeedFile = (indexToRemove) => {
        const updatedFiles = feedFiles.filter((_, i) => i !== indexToRemove);
        const updatedPreviews = feedPreviews.filter((_, i) => i !== indexToRemove);
        setFeedFiles(updatedFiles);
        setFeedPreviews(updatedPreviews);
        const feedPhotos = updatedFiles.filter(f => f.type.startsWith('image/')).length;
        const feedVideos = updatedFiles.filter(f => f.type.startsWith('video/')).length;
        setFileStats(prev => ({ ...prev, feedPhotos, feedVideos }));
    };

    // 🛡️ Data Masking Helpers for Security
    const maskName = (name) => {
        if (!name) return '';
        if (name.length <= 2) return name;
        return name.charAt(0) + '*'.repeat(name.length - 2) + name.charAt(name.length - 1);
    };

    const maskEmail = (email) => {
        if (!email || !email.includes('@')) return '';
        const [local, domain] = email.split('@');
        if (local.length <= 2) return email;
        return local.charAt(0) + '*'.repeat(local.length - 2) + local.charAt(local.length - 1) + '@' + domain;
    };

    const handleMobileChange = async (e) => {
        const val = e.target.value;
        setClientMobile(val);
        setShowMobileSuggestions(val.length > 0);

        // 1. Existing Client Check (Full Details)
        const exactMatch = clients.find(c => c.mobile === val);
        if (exactMatch) {
            setClientName(exactMatch.name || exactMatch.studioName || '');
            setClientEmail(exactMatch.email && !exactMatch.email.includes('dummy_') ? exactMatch.email : ''); 
        } 
        // 2. Global Search for New Clients (Masked Details)
        else if (val.length === 10) {
            try {
                const res = await axios.post(`${API_BASE}/search-account`, { mobile: val });
                if (res.data.success && res.data.data) {
                    const globalUser = res.data.data;
                    setClientName(maskName(globalUser.name || globalUser.studioName || 'Client'));
                    if (globalUser.email && !globalUser.email.includes('dummy_')) {
                        setClientEmail(maskEmail(globalUser.email));
                    } else {
                        setClientEmail('');
                    }
                    alert("User found in Snevio Network! Details are masked for privacy.");
                } else {
                    setClientName('');
                    setClientEmail('');
                }
            } catch (err) {
                console.log("Global search failed");
            }
        } 
        else {
            setClientName('');
            setClientEmail('');
        }
    };


// 🛑 STOP UPLOAD LOGIC
    const handleStopUpload = () => {
        if (uploadController) {
            uploadController.abort(); // API Request ko turant rok dega
            setUploadController(null);
            setLoading(false);
            setUploadProgress(0);
            setUploadStats('');
            setUploadSpeed('');
            setUploadETA('');
            alert("⚠️ Upload stopped by user.");
        }
    };

    // 🧹 GARBAGE COLLECTOR HELPER (Auto-Deletes Orphaned Cloud Files)
    const rollbackGhostFiles = async (urlsToTrash) => {
        if (!urlsToTrash || urlsToTrash.length === 0) return;
        try {
            console.log(`🧹 ROLLBACK: Attempting to trash ${urlsToTrash.length} ghost files from cloud...`);
            // Backend Rollback API ko hit karo
            await axios.post(`${API_BASE}/rollback-uploads`, { fileUrls: urlsToTrash }, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            console.log("✅ Ghost files trashed successfully. Cloud space saved!");
        } catch (e) { console.error("❌ Rollback failed:", e); }
    };

// 🚀 DIRECT CLOUDINARY UPLOAD FUNCTION (SMART DEFERRED RETRY + CHUNKING)
    const handleUpload = async (isFeed = false) => {
        if (!isFeed && (!clientMobile || clientMobile.length !== 10)) return alert("Please enter a valid 10-digit mobile number.");
        const currentFiles = isFeed ? feedFiles : files;
        if (currentFiles.length === 0) return alert("Please select files to upload.");

        let baseFolder = folderName.trim() || 'Snevio Photography';
        let targetSubFolder = '';
        if (useDateFolder && !isFeed) {
            targetSubFolder = new Date().toLocaleDateString('en-GB').replace(/\//g, '-'); 
        }
        
        const isResuming = pendingResumeState && pendingResumeState.clientMobile === clientMobile && pendingResumeState.folderName === baseFolder;
        let alreadyUploadedNames = isResuming ? pendingResumeState.uploadedFiles : [];
        
        const filesToUpload = isFeed ? currentFiles : currentFiles.filter(file => !alreadyUploadedNames.includes(file.name));
        
        if (!isFeed && filesToUpload.length === 0 && currentFiles.length > 0) {
            alert("✅ All selected files are already uploaded!");
            localStorage.removeItem('snevio_failed_upload');
            setPendingResumeState(null);
            return;
        }

        setLoading(true);
        setUploadProgress(0);
        setUploadSpeed(isResuming ? 'Resuming Upload...' : 'Preparing Upload...');
        setUploadETA('Calculating...');

        const totalBytes = filesToUpload.reduce((acc, file) => acc + file.size, 0);
        
        // 🔥 SERVER RAM PROTECTOR (Admin Controlled)
        const totalGB = totalBytes / (1024 * 1024 * 1024);
        if (totalGB > maxBatchLimitGB) {
            setLoading(false);
            return alert(`🚨 Upload Limit Exceeded!\n\nTo ensure smooth uploads, the Admin has allowed a maximum of ${maxBatchLimitGB} GB per batch.\nYou selected ${totalGB.toFixed(2)} GB.\n\nPlease select fewer files and try uploading in parts.`);
        }

        const uploadedUrls = isResuming ? pendingResumeState.uploadedUrlsList || [] : [];

        let startTime = Date.now();
        let lastTime = startTime;
        let lastTotalLoaded = 0;

        const controller = new AbortController();
        setUploadController(controller);

        if (!fileProgressRef.current) fileProgressRef.current = {};

        try {
            // 🔥 SMART QUEUE SYSTEM
            let pendingQueue = [...filesToUpload];
            let deferredQueue = []; 
            let isRetryPhase = false;
            let successNames = [];
            let permanentlyFailed = [];
            let retryCounter = 0;
            let loadedBytesMap = {}; 

            const updateGlobalProgress = () => {
                const tempTotalLoaded = Object.values(loadedBytesMap).reduce((a, b) => a + b, 0);
                const percent = Math.round((tempTotalLoaded * 100) / totalBytes);
                setUploadProgress(Math.min(percent, 99));
                setUploadStats(`${(tempTotalLoaded / (1024 * 1024)).toFixed(2)} MB / ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
                
                // Speed Calculation
                const currentTime = Date.now();
                if ((currentTime - lastTime) / 1000 > 0.5) { 
                    const speedBps = (tempTotalLoaded - lastTotalLoaded) / ((currentTime - lastTime) / 1000);
                    setUploadSpeed(`${(speedBps / (1024 * 1024)).toFixed(2)} MB/s`);
                    const secs = (totalBytes - tempTotalLoaded) / speedBps;
                    setUploadETA(secs > 60 ? `${Math.floor(secs / 60)}m left` : `${Math.floor(secs)}s left`);
                    lastTotalLoaded = tempTotalLoaded; 
                    lastTime = currentTime;
                }
            };

            // 🛑 MAIN LOOP
            while (pendingQueue.length > 0 || (!isRetryPhase && deferredQueue.length > 0)) {
                if (pendingQueue.length === 0 && !isRetryPhase && deferredQueue.length > 0) {
                    isRetryPhase = true;
                    pendingQueue = [...deferredQueue];
                    deferredQueue = [];
                    setLiveActionText(`🔄 Retrying ${pendingQueue.length} failed files...`);
                    await new Promise(res => setTimeout(res, 3000)); 
                }

                const file = pendingQueue.shift(); 
                if (controller.signal.aborted) throw new Error("Upload Cancelled");

                if (isRetryPhase) retryCounter++;

                setLiveActionText(isRetryPhase ? `Retrying: ${file.name.substring(0, 15)}...` : `Uploading: ${file.name.substring(0, 15)}...`);
                fileProgressRef.current[file.name] = 0;
                setFileProgressMap({ ...fileProgressRef.current });

                try {
                    loadedBytesMap[file.name] = 0; 
                    
                    const sigRes = await axios.post(`${API_BASE}/generate-upload-signature`, {
                        fileName: file.name, 
                        fileType: file.type, 
                        fileSizeGB: file.size / (1024 * 1024 * 1024),
                        targetFolder: file.customSubFolder ? `${baseFolder}/${file.customSubFolder}` : baseFolder
                    }, { headers: { 'Authorization': `Bearer ${getValidToken()}` }, signal: controller.signal });

                    let finalUrl = '';

                    if (sigRes.data.directUpload) {
                        if (sigRes.data.provider === 'CLOUDINARY') {
                            // ✂️ CHUNKING LOGIC FOR CLOUDINARY (Solves the 500MB crash)
                            finalUrl = await new Promise((resolve, reject) => {
                                const chunkSize = 15 * 1024 * 1024; // 15MB ke tukde
                                const uniqueUploadId = Math.random().toString(36).substring(2) + Date.now().toString(36);
                                const totalSize = file.size;
                                let currentChunk = 0;
                                let totalChunks = Math.ceil(totalSize / chunkSize);
                                let totalUploadedSoFar = 0;

                                const uploadNextChunk = () => {
                                    if (controller.signal.aborted) return reject(new Error("Aborted"));

                                    const start = currentChunk * chunkSize;
                                    const end = Math.min(start + chunkSize, totalSize);
                                    const chunk = file.slice(start, end);

                                    const cFormData = new FormData();
                                    cFormData.append('file', chunk);
                                    cFormData.append('api_key', sigRes.data.apiKey);
                                    cFormData.append('timestamp', sigRes.data.timestamp);
                                    cFormData.append('signature', sigRes.data.signature);
                                    cFormData.append('folder', sigRes.data.folder);

                                    const xhr = new XMLHttpRequest();
                                    xhr.open('POST', `https://api.cloudinary.com/v1_1/${sigRes.data.cloudName}/auto/upload`);
                                    xhr.setRequestHeader('X-Unique-Upload-Id', uniqueUploadId);
                                    xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${totalSize}`);

                                    xhr.upload.onprogress = (e) => {
                                        if (e.lengthComputable) {
                                            const currentLoaded = totalUploadedSoFar + e.loaded;
                                            loadedBytesMap[file.name] = currentLoaded;
                                            fileProgressRef.current[file.name] = Math.round((currentLoaded * 100) / totalSize);
                                            setFileProgressMap({ ...fileProgressRef.current });
                                            updateGlobalProgress();
                                        }
                                    };

                                    xhr.onload = () => {
                                        if (xhr.status === 200 || xhr.status === 201) {
                                            totalUploadedSoFar += chunk.size;
                                            currentChunk++;
                                            if (currentChunk < totalChunks) {
                                                uploadNextChunk(); // Agla tukda bhejo
                                            } else {
                                                resolve(JSON.parse(xhr.responseText).secure_url); // Upload poora hua
                                            }
                                        } else {
                                            reject(new Error(`Cloudinary Error: ${xhr.status}`));
                                        }
                                    };

                                    xhr.onerror = () => reject(new Error("Network Error"));
                                    xhr.onabort = () => reject(new Error("Aborted"));
                                    controller.signal.addEventListener('abort', () => xhr.abort());
                                    
                                    xhr.send(cFormData);
                                };

                                uploadNextChunk(); // Process Start Karo
                            });

                        } else {
                            // AWS S3
                            finalUrl = await new Promise((resolve, reject) => {
                                const xhr = new XMLHttpRequest();
                                xhr.open('PUT', sigRes.data.signedUrl);
                                xhr.setRequestHeader('Content-Type', file.type);
                                
                                xhr.upload.onprogress = (e) => {
                                    if (e.lengthComputable) {
                                        loadedBytesMap[file.name] = e.loaded;
                                        fileProgressRef.current[file.name] = Math.round((e.loaded * 100) / e.total);
                                        setFileProgressMap({ ...fileProgressRef.current });
                                        updateGlobalProgress();
                                    }
                                };
                                xhr.onload = () => {
                                    if (xhr.status === 200) resolve(sigRes.data.publicUrl);
                                    else reject(new Error("AWS Error"));
                                };
                                xhr.onerror = () => reject(new Error("Network Error"));
                                xhr.onabort = () => reject(new Error("Aborted"));
                                controller.signal.addEventListener('abort', () => xhr.abort());
                                xhr.send(file);
                            });
                        }
                    } else {
                        // Proxy Upload
                        if (file.size > 100 * 1024 * 1024) throw new Error("File too large for proxy");
                        const fd = new FormData();
                        fd.append('file', file);
                        fd.append('skipPreview', 'true'); 

                        const proxyRes = await axios.post(`${API_BASE}/proxy-upload`, fd, {
                            headers: { 'Authorization': `Bearer ${getValidToken()}` },
                            signal: controller.signal, 
                            onUploadProgress: (e) => {
                                if (e.lengthComputable) {
                                    loadedBytesMap[file.name] = e.loaded;
                                    fileProgressRef.current[file.name] = Math.round((e.loaded * 100) / e.total);
                                    setFileProgressMap({ ...fileProgressRef.current });
                                    updateGlobalProgress();
                                }
                            }
                        });
                        finalUrl = proxyRes.data.url;
                    }

                    // ✅ MARK AS SUCCESS
                    loadedBytesMap[file.name] = file.size;
                    fileProgressRef.current[file.name] = 100;
                    setFileProgressMap({ ...fileProgressRef.current });
                    
                    const successData = isFeed ? finalUrl : { url: finalUrl, subFolder: file.customSubFolder || targetSubFolder || 'Main Event' };
                    uploadedUrls.push(successData);
                    successNames.push(file.name);
                    
                    if (!isFeed) {
                        alreadyUploadedNames.push(file.name);
                        const updatedDraft = { clientMobile, folderName: baseFolder, uploadedFiles: alreadyUploadedNames, uploadedUrlsList: uploadedUrls };
                        localStorage.setItem('snevio_failed_upload', JSON.stringify(updatedDraft));
                        setPendingResumeState(updatedDraft);
                    }

                } catch (err) {
                    if (err.name === "AbortError" || axios.isCancel(err) || err.message === "Aborted") throw err; 
                    
                    if (!isRetryPhase) {
                        console.log(`⚠️ File failed, saving for end retry: ${file.name}`);
                        deferredQueue.push(file);
                        loadedBytesMap[file.name] = 0; 
                        fileProgressRef.current[file.name] = 0; 
                        setFileProgressMap({ ...fileProgressRef.current });
                    } else {
                        permanentlyFailed.push(file.name);
                        fileProgressRef.current[file.name] = -1; // ❌ MARK AS FAILED
                        setFileProgressMap({ ...fileProgressRef.current });
                    }
                }
            } // end while loop
            
            // 📊 GENERATE SMART REPORT
            const failedFilesCount = permanentlyFailed.length;
            const uploadReportData = { 
                total: currentFiles.length, 
                success: successNames.length, 
                failed: failedFilesCount, 
                retryCount: retryCounter, 
                failedNames: permanentlyFailed,
                successNames: successNames
            };

            if (failedFilesCount > 0) {
                setUploadSpeed(`⚠️ ${failedFilesCount} files failed`);
                setUploadETA('Paused.');
                setFileProgressMap({ ...fileProgressRef.current });

                const userWantsToSave = window.confirm(`⚠️ ${failedFilesCount} files failed permanently after retrying.\n\nDo you want to save the successful files to the database anyway?\n\n✅ Click 'OK' to Save.\n❌ Click 'Cancel' to try uploading failed files again later.`);
                
                if (!userWantsToSave) {
                    setLoading(false);
                    return; 
                }
            }

            if (uploadedUrls.length === 0 && !isResuming) {
                setLoading(false);
                return alert("❌ All uploads failed. Database save aborted.");
            }

            setUploadProgress(100);
            setUploadSpeed('Finalizing...');
            setUploadETA('Saving Data to Server...');

            if (isFeed) {
                let finalExpiryHours = '';
                if (feedExpiryType === 'custom') finalExpiryHours = customExpiryHours;
                else if (feedExpiryType !== 'permanent') finalExpiryHours = feedExpiryType;

                const feedPayload = {
                    mobile: studioProfile.mobile,
                    studioName: studioProfile.studioName || user.ownerName,
                    description: feedDescription,
                    feedCategory: feedCategory,
                    price: feedPrice,
                    expiryHours: finalExpiryHours, 
                    fileUrls: uploadedUrls 
                };
                
                const feedRes = await axios.post(`${API_BASE}/upload-feed-post`, feedPayload, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
                
                if (feedRes.data.success) {
                    setUploadETA('Complete!');
                    localStorage.removeItem('feedUploadDraft');
                    setTimeout(() => {
                        alert(`✅ Success: ${feedRes.data.message}`);
                        setUploadProgress(0); setUploadSpeed(''); setUploadETA('');
                        setFeedFiles([]); setFeedPreviews([]);
                        setFeedDescription(''); setFeedPrice(''); setFeedCategory('trending');
                        setFeedExpiryType('permanent'); setCustomExpiryHours('');
                        setFileStats(prev => ({ ...prev, feedPhotos: 0, feedVideos: 0 }));
                        setLoading(false);
                        fetchMyFeedPosts(); 
                    }, 500);
                } else {
                    alert(`❌ Error: ${feedRes.data.message}`); 
                    setLoading(false);
                    rollbackGhostFiles(uploadedUrls); // 🔥 NAYA: Feed DB error rollback
                }
                return; 
            }

            let dbResNormal;
            const uploaderNameText = studioProfile?.studioName || user?.name || 'Studio Partner';

            if (uploadType === 'SELECTION') {
                const selPayload = {
                    clientMobile, 
                    clientEmail, 
                    folderName: baseFolder, 
                    uploadReport: uploadReportData,
                    sheetLimit: selectionForm.sheetLimit,
                    imagesPerSheet: selectionForm.imagesPerSheet,
                    costPerExtraSheet: selectionForm.costPerExtraSheet,
                    totalPhases: selectionForm.totalPhases,
                    cloudProvider: 'CLOUDINARY',
                    addedBy: studioProfile?.mobile || user?.mobile || 'STUDIO',
                    studioMobile: studioProfile?.mobile || user?.mobile,
                    assignToStudio: studioProfile?.mobile || user?.mobile,
                    uploaderName: uploaderNameText,
                    uploaderRole: 'Studio Partner',
                    fileUrls: uploadedUrls
                };
                
                dbResNormal = await axios.post(`${API_BASE}/create-album-selection`, selPayload, {
                    headers: { 'Authorization': `Bearer ${getValidToken()}` },
                    signal: controller.signal
                });
            } else {
                const payload = {
                    mobile: clientMobile, name: clientName || 'Client', type: 'USER', 
                    uploadReport: uploadReportData, 
                    folderName: baseFolder, subFolderName: targetSubFolder, 
                    email: clientEmail, expiryDays: expiryDays || '30', downloadLimit: downloadLimit || '0',
                    addedBy: user?.mobile || 'ADMIN',
                    uploaderName: uploaderNameText, 
                    uploaderRole: 'Studio Partner', 
                    fileUrls: uploadedUrls, 
                    imageCost: '5', videoCost: '10', unlockValidity: '24 Hours'
                };

                dbResNormal = await axios.post(`${API_BASE}/admin-add-user-cloud`, payload, {
                    headers: { 'Authorization': `Bearer ${getValidToken()}` },
                    signal: controller.signal 
                });
            }

            if (dbResNormal.data.success) {
                setUploadETA('Complete!');
                localStorage.removeItem('snevio_failed_upload'); 
                setPendingResumeState(null);
                setTimeout(() => {
                    alert(`✅ Success: ${dbResNormal.data.message}\n📩 Notification sent!`);
                    setUploadProgress(0); setUploadSpeed(''); setUploadETA('');
                    setClientMobile(''); setClientName(''); setClientEmail(''); setFolderName(''); 
                    setExpiryDays(''); setDownloadLimit(''); setUseDateFolder(false);
                    setFiles([]); document.getElementById('file-input-field').value = '';
                    setFileStats(prev => ({ ...prev, photos: 0, videos: 0 }));
                    fetchClients(); fetchMyProfile();
                    fetchStudioSelections();
                    if(studioRemoveUserObj && studioRemoveUserObj.mobile === clientMobile) searchUserForRemoval(clientMobile);
                    setLoading(false);
                }, 500);
            } else { 
                alert(`❌ Error from Database: ${dbResNormal.data.message}`); 
                fetchMyProfile(); 
                setLoading(false);
                rollbackGhostFiles(uploadedUrls); // 🔥 NAYA: Normal DB error rollback
            }
        } catch (error) { 
            // 🔥 NAYA CATCH BLOCK: Cancel/Stop button ya Network crash par Garbage Collection
            if (error.name === "AbortError" || axios.isCancel(error)) {
                console.log('🛑 Upload manually aborted. Trashing incomplete files...');
                rollbackGhostFiles(uploadedUrls); 
                setLoading(false);
                return;
            }
            alert("Upload Failed. Check internet connection."); 
            console.error("Upload Loop Error:", error);
            rollbackGhostFiles(uploadedUrls); // 🔥 Kisi aur error par bhi kachra saaf!
            fetchMyProfile(); 
            setLoading(false);
        } 
    };

    const handleProfileUpdate = async (e) => {
        if(e) e.preventDefault();
        try {
            const payload = { mobile: user.mobile, ...profileEdit };
            const res = await axios.post(`${API_BASE}/update-studio-profile`, payload);
            if (res.data.success) {
                alert("✅ Profile Updated Successfully!");
                fetchMyProfile();
            } else alert("Update failed.");
        } catch (error) { alert("Server error."); }
    };

    const searchUserForRemoval = (mobile) => {
        if(mobile.length !== 10) return alert("Please enter valid 10-digit mobile number.");
        const foundUser = clients.find(a => a.mobile === mobile);
        if (foundUser) {
            setStudioRemoveUserObj(foundUser);
            setStudioRemoveSearchSuggestions(false);
        } else {
            alert("No client found in your list with this mobile number.");
            setStudioRemoveUserObj(null);
        }
    };

    const handleAdvancedDelete = async (mobile, folderName, subFolderName = null, fileUrl = null) => {
        let msg = "Are you sure you want to delete this ";
        if (fileUrl) msg += "Specific File?";
        else if (subFolderName) msg += `Sub-Folder "${subFolderName}" and ALL its files?`;
        else msg += `Entire Main Folder "${folderName}" and ALL its contents?`;
        
        if (!window.confirm(`⚠️ WARNING: ${msg}\nThis action cannot be undone!`)) return;

        try {
            const res = await axios.post(`${API_BASE}/delete-specific-data`, { mobile, folderName, subFolderName, fileUrl });
            if (res.data.success) {
                alert("🗑️ Deleted successfully!");
                setStudioRemoveUserObj(prev => ({ ...prev, uploadedData: res.data.updatedData }));
                fetchClients(); 
            } else {
                alert(res.data.message || "Failed to delete.");
            }
        } catch (e) { alert("Error connecting to server."); }
    };

    // 🧾 AUTOMATED PDF INVOICE GENERATOR (CRASH-PROOF)
    const downloadInvoice = (item) => {
        try {
            const doc = new jsPDF();
            
            // SNEVIO Header Branding
            doc.setFontSize(22);
            doc.setTextColor(41, 128, 185); // Professional Blue
            doc.text("SNEVIO STUDIO NETWORK", 14, 20);
            
            doc.setFontSize(10);
            doc.setTextColor(100);
            doc.text("Official Payment Receipt / Invoice", 14, 26);
            doc.text(`Date: ${new Date().toLocaleDateString('en-IN')}`, 150, 20);
            doc.text(`Receipt ID: TXN-${Math.floor(Math.random() * 900000) + 100000}`, 150, 26);
            
            doc.setLineWidth(0.5);
            doc.line(14, 30, 196, 30);
            
            // Studio / Billed To Details
            doc.setFontSize(12);
            doc.setTextColor(0);
            doc.text("Billed To:", 14, 40);
            doc.setFontSize(10);
            doc.setTextColor(80);
            doc.text(`Studio Name: ${studioProfile.studioName || user.ownerName || 'Studio'}`, 14, 46);
            doc.text(`Mobile Number: ${studioProfile.mobile}`, 14, 52);
            if(studioProfile.email) doc.text(`Email ID: ${studioProfile.email}`, 14, 58);
            
            // Transaction Table
            autoTable(doc, {
                startY: 65,
                head: [['Description of Action', 'Date', 'Transaction Type', 'Amount']],
                body: [
                    [item.action || 'N/A', item.date || 'N/A', (item.type || 'N/A').toUpperCase(), item.amount || '0']
                ],
                headStyles: { fillColor: [44, 62, 80], textColor: [255, 255, 255] },
                alternateRowStyles: { fillColor: [245, 245, 245] },
                margin: { top: 10 }
            });
            
            // Footer Notes
            const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 20 : 100;
            doc.setFontSize(10);
            doc.setTextColor(100);
            doc.text("Thank you for choosing Snevio Platform for your digital business!", 14, finalY);
            doc.setFontSize(8);
            doc.text("Note: This is a computer-generated document. No physical signature is required.", 14, finalY + 6);
            
            // Save the PDF
            doc.save(`Snevio_Receipt_${new Date().getTime()}.pdf`);
            
        } catch (error) {
            console.error("PDF Generation Error: ", error);
            alert("⚠️ Error generating PDF. Please check the browser console (F12).");
        }
    };

    // ✅ AUTO-UPGRADE STORAGE PLAN VIA INSTAMOJO
    const handlePlanUpgrade = async (plan) => {
        const finalPrice = plan.discountPercentage > 0 
            ? (plan.monthlyPrice - (plan.monthlyPrice * plan.discountPercentage / 100)).toFixed(0) 
            : plan.monthlyPrice;

        if (!window.confirm(`Proceed to upgrade to ${plan.planName} for ₹${finalPrice}? You will be redirected to the payment gateway.`)) return;

        setLoading(true);
        try {
            const res = await axios.post(`${API_BASE}/create-payment`, {
                amount: finalPrice,
                purpose: `Storage Upgrade - ${plan.planName}`,
                buyer_name: studioProfile.studioName || user.name || 'Studio Owner',
                email: studioProfile.email || 'dummy@snevio.com',
                phone: user.mobile,
                itemType: 'PLAN_UPGRADE', // Backend ko batayega ki ye plan upgrade hai
                itemValue: `${plan.planName}|${plan.storageLimitGB}` // Plan ki details
            }, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });

            if (res.data.success && res.data.paymentUrl) {
                window.location.href = res.data.paymentUrl;
            } else {
                alert("Failed to initialize payment gateway.");
                setLoading(false);
            }
        } catch (error) {
            console.error(error);
            alert("Connection error. Could not start payment.");
            setLoading(false);
        }
    };

    // ✅ HANDLE STUDIO WITHDRAWAL
    const handleWithdraw = async (e) => {
        e.preventDefault();
        if (withdrawForm.amount < 500) return alert("Minimum withdrawal is ₹500.");
        
        setLoading(true);
        try {
            const res = await axios.post(`${API_BASE}/request-withdrawal`, withdrawForm, { 
                headers: { 'Authorization': `Bearer ${getValidToken()}` } 
            });
            if (res.data.success) {
                // UI को तुरंत अपडेट करने के लिए प्रोफाइल रिफ्रेश कर लो
                fetchMyProfile();
                alert("✅ Withdrawal Request Sent! Admin will process it within 24-48 hours.");
                setWithdrawForm({ amount: '', upiId: '' });
            } else {
                alert(res.data.message);
            }
        } catch (err) {
            alert("Error submitting request.");
        } finally {
            setLoading(false);
        }
    };

    const handleSendProposal = async (e) => {
        e.preventDefault();
        if (!proposalForm.totalPrice || !proposalForm.advanceAmount) return alert("Please fill the pricing details.");

        setLoading(true);
        try {
            const res = await axios.post(`${API_BASE}/send-proposal`, {
                bookingId: activeProposalBooking._id,
                ...proposalForm
            });

            if (res.data.success) {
                alert("✅ Custom Proposal Sent to User Successfully!");
                setActiveProposalBooking(null);
                fetchStudioBookings(); 
            } else {
                alert(res.data.message || "Failed to send proposal.");
            }
        } catch (err) {
            alert("Server error sending proposal.");
        } finally {
            setLoading(false);
        }
    };

    // ✅ 1. VIEW CLIENT UI (Opens In-App Modal) [OPTIMIZED WITH LAZY LOADING]
    const handleMagicLogin = async (project) => {
        if (!project) return;
        setLoading(true);
        try {
            // 🔥 NAYA: Studio panel me bhi on-demand full data mangayenge
            const res = await axios.post(`${API_BASE}/get-selection-folder-data`, { projectId: project._id }, { headers: { 'Authorization': `Bearer ${getValidToken()}` } });
            if (res.data.success && res.data.data) {
                setPreviewProject(res.data.data); 
            } else {
                alert("Failed to load full album data. Please try again.");
            }
        } catch (error) {
            console.error("Fetch full album error:", error);
            alert("Network error while loading album.");
        } finally {
            setLoading(false);
        }
    };

    // ✅ NEW: DELETE SMART SELECTION PROJECT (Single Correct Version)
    const handleDeleteSelectionProject = async (projectId) => {
        if (!window.confirm("⚠️ WARNING: Are you absolutely sure you want to delete this Selection Project? All data and client progress will be permanently lost!")) return;
        
        try {
            const token = getValidToken();
            if(!token) return alert("Security Token missing. Please relogin.");

            const res = await axios.post(`${API_BASE}/delete-selection-project`, { projectId }, { headers: { 'Authorization': `Bearer ${token}` } });
            
            if (res.data.success) {
                alert("✅ Project deleted successfully!");
                setMySelections(prev => prev.filter(sel => sel._id !== projectId)); 
            } else {
                alert("❌ Failed to delete: " + res.data.message);
            }
        } catch (e) {
            console.error("Delete Error:", e);
            alert(`Error deleting project: ${e.response?.data?.message || e.message}`);
        }
    };

    // ✅ 2. SMART ZIP DOWNLOADER ENGINE (Auto-Resume & Progress Tracking)
    const startSmartDownload = async (selectionProject) => {
        if (!selectionProject || !selectionProject.images) return;
        
        const selectedImages = selectionProject.images.filter(img => img.status === 'selected');
        if (selectedImages.length === 0) return alert("No images selected by client yet!");

        if (!window.confirm(`Start downloading ${selectedImages.length} original photos for ${selectionProject.folderName}?`)) return;

        setDownloadManager({
            active: true, paused: false, projectId: selectionProject._id, 
            clientName: selectionProject.clientMobile, totalFiles: selectedImages.length, 
            downloadedFiles: 0, progressPercent: 0, speed: 'Starting...', eta: 'Calculating...', failedFiles: []
        });

        const zip = new JSZip();
        const mainFolder = zip.folder(`${selectionProject.folderName}_Final_Selection`);
        abortControllerRef.current = new AbortController();

        let successfulDownloads = 0;
        let failedDownloads = [];
        let startTime = Date.now();
        let totalDownloadedBytes = 0;

        for (let i = 0; i < selectedImages.length; i++) {
            if (abortControllerRef.current.signal.aborted) {
                setDownloadManager(prev => ({ ...prev, paused: true, speed: 'Paused' }));
                return; // Stop if paused
            }

            const imgUrl = getCleanUrl(selectedImages[i].url);
            // 🛡️ SMART NUMBERING: File name ke aage '001_', '002_' lagayenge taaki sequence na bigde aur file overwrite na ho!
            const originalName = imgUrl.split('/').pop().split('?')[0] || `image_${i + 1}.jpg`;
            const fileExt = originalName.includes('.') ? originalName.split('.').pop() : 'jpg';
            const safeName = originalName.split('.')[0].slice(-10); // Lamba naam chhota karne ke liye
            const uniqueFileName = `${String(i + 1).padStart(3, '0')}_${safeName}.${fileExt}`;

            try {
                // 🚀 SUPER FIX: Call our own Backend Proxy to bypass all CORS/CSP issues!
                const response = await axios.post(`${API_BASE}/proxy-download`, 
                    { fileUrl: imgUrl }, 
                    { 
                        responseType: 'blob', // We still want a blob back to put in the ZIP
                        signal: abortControllerRef.current.signal 
                    }
                );
                
                const blob = response.data;
                
                totalDownloadedBytes += blob.size;
                
                // ✅ DYNAMIC SPLIT ALBUM & SUB-FOLDER CREATION IN ZIP
                const isSplit = selectionProject.splitCompleted && selectionProject.splitDetails?.hasSplit;
                const albumFolderName = isSplit ? `${selectedImages[i].albumTag || 'Album 1'}/` : '';
                
                // 📂 Hamesha folder banayega, chahe 'Haldi' ho ya 'Main Event'
                const zipSubFolder = selectedImages[i].subFolder ? `${selectedImages[i].subFolder}/` : 'Other_Photos/';
                
                // Folder structure: Final_Selection -> Album 1 -> Haldi -> 001_image.jpg
                mainFolder.file(`${albumFolderName}${zipSubFolder}${uniqueFileName}`, blob);
                successfulDownloads++;

                // Let's scope the math variables tightly to avoid any redeclaration issues
                {
                    const elapsedSecs = (Date.now() - startTime) / 1000; 
                    const currentSpeedBps = totalDownloadedBytes / elapsedSecs;
                    const currentSpeedMbps = (currentSpeedBps / (1024 * 1024)).toFixed(2);
                    
                    const averageSize = totalDownloadedBytes / successfulDownloads;
                    const bytesLeft = averageSize * (selectedImages.length - successfulDownloads);
                    const secondsLeft = bytesLeft / currentSpeedBps;

                    setDownloadManager(prev => ({
                        ...prev,
                        downloadedFiles: successfulDownloads,
                        progressPercent: Math.round((successfulDownloads / selectedImages.length) * 100),
                        speed: `${currentSpeedMbps} MB/s`,
                        eta: secondsLeft > 60 ? `${Math.floor(secondsLeft/60)}m left` : `${Math.floor(secondsLeft)}s left`
                    }));
                }

            } catch (err) {
                if (axios.isCancel(err)) {
                    console.log('Download paused by user');
                } else {
                    console.error("Failed to fetch:", imgUrl, err);
                    failedDownloads.push(fileName);
                    // We don't stop the whole process, just record failure and continue
                }
            }
        }

        if (!abortControllerRef.current.signal.aborted) {
            setDownloadManager(prev => ({ ...prev, speed: 'Zipping files...', eta: 'Almost ready...' }));
            
            // Generate ZIP
            zip.generateAsync({ type: "blob" }).then((content) => {
                saveAs(content, `${selectionProject.folderName}_${selectionProject.clientMobile}_Final.zip`);
                
                setDownloadManager(prev => ({ ...prev, active: false }));
                alert(`✅ Download Complete!\n${successfulDownloads} downloaded.\n${failedDownloads.length > 0 ? `⚠️ ${failedDownloads.length} files failed.` : ''}`);
                
                // Fire Email/SMS via backend to notify studio (as requested)
                axios.post(`${API_BASE}/deduct-coins`, { mobile: studioProfile.mobile, amount: 0, reason: `Downloaded ${selectionProject.folderName}` });
            });
        }
    };

    const pauseDownload = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort(); // Triggers the cancel catch block
            
            // Send warning if paused for long (Simulation logic)
            setTimeout(() => {
                if (downloadManager.paused) {
                    alert("⚠️ Your download has been paused for a while. Please resume to finish.");
                }
            }, 600000); // 10 minutes warning
        }
    };

    const isVideo = (filePath) => {
        if (!filePath || typeof filePath !== 'string') return false;
        // 👇 YE NAYI LINE ADD KARNI HAI 👇
        if (filePath.startsWith('CINEMATIC::')) return true; 
        
        if (filePath.includes('/video/upload/')) return true; 
        return filePath.match(/\.(mp4|webm|ogg|mov)$/i);
    };

    // ✅ 100% SAFE & FAST IMAGE URL GENERATOR
    const getCleanUrl = (filePath, isThumbnail = false) => {
        try {
            if (!filePath || typeof filePath !== 'string') return '';
            
            // 1. Cinematic Video (Skip)
            if (filePath.startsWith('CINEMATIC::')) return filePath; 

            // 2. Cloudinary Auto-Compression (Magic Trick 🎩) - Safer Logic
            if (filePath.includes('cloudinary.com') && !filePath.includes('/video/upload')) {
                const uploadIndex = filePath.indexOf('/upload/');
                // Agar URL mein '/upload/' hai aur thumb mangaya hai, tabhi transform karo
                if (uploadIndex !== -1 && isThumbnail) {
                    const baseUrl = filePath.slice(0, uploadIndex + 8); // Up to '.../upload/'
                    const imagePath = filePath.slice(uploadIndex + 8); // Rest of the path
                    return `${baseUrl}c_scale,w_400,q_auto,f_auto/${imagePath}`;
                }
                return filePath; // Full quality agar thumbnail nahi chahiye
            }
            
            // 3. Absolute URL (already includes http)
            if (filePath.startsWith('http')) return filePath; 

            // 4. Relative URL (Local server storage)
            return `${SERVER_URL}${filePath.replace(/\\/g, '/')}`; 

        } catch (error) {
            // Agar code fate, toh original URL return karo takki screen black na ho
            console.error("getCleanUrl error:", error, filePath);
            return typeof filePath === 'string' && filePath.startsWith('http') ? filePath : '';
        }
    };

    const filteredMobileSuggestions = clients.filter(c => c.mobile && c.mobile.includes(clientMobile));
    const selectedClient = clients.find(c => c.mobile === clientMobile);
    const filteredClientsList = clients.filter(c => c.mobile && c.mobile.includes(clientSearchQuery));

    let existingFolders = [];
    if (selectedClient && selectedClient.uploadedData) {
        if(Array.isArray(selectedClient.uploadedData)){
             existingFolders = selectedClient.uploadedData.map(f => f.folderName).filter(Boolean);
        }
    }
    const filteredFolderSuggestions = existingFolders.filter(fName => fName.toLowerCase().includes(folderName.toLowerCase()));

    // Safe wallet values
    const studioWallet = studioProfile?.wallet || {};
    const studioRevenue = studioWallet.revenue || 0;
    const studioCoins = studioWallet.coins || 0;
    const studioHistory = studioWallet.history || [];

    // 📄 PDF GENERATOR FOR FAILED UPLOADS
    const generateFailedReportPDF = (log) => {
        if (!log.report) return alert("No report data available for this upload.");
        try {
            const doc = new jsPDF();
            doc.setFontSize(18);
            doc.setTextColor(231, 76, 60); // Red
            doc.text("Snevio - Upload Failure Report", 14, 20);
            
            doc.setFontSize(12);
            doc.setTextColor(50);
            doc.text(`Date: ${log.date}`, 14, 30);
            doc.text(`Action: ${log.action}`, 14, 38);
            doc.text(`Folder: ${log.amount || 'N/A'}`, 14, 46);
            
            doc.setFontSize(14);
            doc.setTextColor(41, 128, 185); // Blue
            doc.text("Upload Statistics:", 14, 60);
            
            doc.setFontSize(12);
            doc.setTextColor(0);
            doc.text(`Total Files Attempted: ${log.report.total}`, 14, 70);
            doc.text(`Successfully Uploaded: ${log.report.success}`, 14, 78);
            doc.setTextColor(231, 76, 60); 
            doc.text(`Failed Files: ${log.report.failed}`, 14, 86);
            
            if (log.report.failedNames && log.report.failedNames.length > 0) {
                const tableData = log.report.failedNames.map((name, index) => [index + 1, name, "Network / Cloud Timeout"]);
                autoTable(doc, {
                    startY: 95,
                    head: [['#', 'Failed File Name', 'Reason']],
                    body: tableData,
                    headStyles: { fillColor: [231, 76, 60] },
                });
            }
            
            doc.save(`Failed_Upload_Report_${Date.now()}.pdf`);
        } catch (err) {
            console.error(err);
            alert("Error generating PDF.");
        }
    };

    return (
        <div className="owner-dashboard-container">

            {/* 🔴 AUTO-RESUME NETWORK ALERT */}
            {isNetworkDown && (
                <div style={{ position: 'fixed', top: '0', left: '0', width: '100%', background: '#e74c3c', color: '#fff', textAlign: 'center', padding: '10px', zIndex: 9999999, fontWeight: 'bold', boxShadow: '0 4px 10px rgba(0,0,0,0.2)' }}>
                    ⚠️ Internet Connection Lost! Uploads and tasks are paused. Waiting to reconnect...
                </div>
            )}
            
            {/* 🟠 FAILED DRAFT RESUME BANNER */}
            {pendingResumeState && !loading && activeTab !== 'UPLOAD' && (
                <div style={{ background: '#f39c12', color: '#fff', margin: '10px 20px', padding: '15px', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}>
                    <div>
                        <h4 style={{ margin: 0 }}>⚠️ Incomplete Upload Detected!</h4>
                        <p style={{ margin: '5px 0 0 0', fontSize: '13px' }}>Client: {pendingResumeState.clientMobile} | Folder: {pendingResumeState.folderName}</p>
                    </div>
                    <button onClick={handleResumeClick} style={{ background: '#fff', color: '#d35400', border: 'none', padding: '8px 15px', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}>
                        🔄 Click to Resume
                    </button>
                </div>
            )}

            {/* ✅ FLOATING SMART DOWNLOAD MANAGER */}
            {downloadManager.active && (
                <div style={{ position: 'fixed', bottom: '20px', right: '20px', width: '350px', background: '#fff', borderRadius: '15px', boxShadow: '0 10px 40px rgba(0,0,0,0.3)', zIndex: 999999, border: '1px solid #3498db', overflow: 'hidden' }}>
                    <div style={{ background: '#3498db', padding: '15px', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h4 style={{ margin: 0, fontSize: '14px' }}>📥 Downloading Album Data</h4>
                        {downloadManager.paused ? (
                            <button onClick={() => startSmartDownload(mySelections.find(s => s._id === downloadManager.projectId))} style={{ background: '#2ecc71', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '5px', fontSize: '11px', cursor: 'pointer', fontWeight: 'bold' }}>▶️ Resume</button>
                        ) : (
                            <button onClick={pauseDownload} style={{ background: '#e74c3c', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '5px', fontSize: '11px', cursor: 'pointer', fontWeight: 'bold' }}>⏸️ Pause</button>
                        )}
                    </div>
                    <div style={{ padding: '20px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '12px', fontWeight: 'bold', color: '#2c3e50' }}>
                            <span>{downloadManager.downloadedFiles} / {downloadManager.totalFiles} Files</span>
                            <span>{downloadManager.progressPercent}%</span>
                        </div>
                        <div style={{ width: '100%', background: '#eee', borderRadius: '10px', height: '8px', overflow: 'hidden', marginBottom: '15px' }}>
                            <div style={{ width: `${downloadManager.progressPercent}%`, background: downloadManager.paused ? '#f1c40f' : '#2ecc71', height: '100%', transition: 'width 0.3s ease' }}></div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#7f8c8d' }}>
                            <span>⚡ Speed: <strong style={{color: '#3498db'}}>{downloadManager.speed}</strong></span>
                            <span>⏳ Time Left: <strong style={{color: '#e67e22'}}>{downloadManager.eta}</strong></span>
                        </div>
                        {downloadManager.failedFiles.length > 0 && (
                            <p style={{ margin: '10px 0 0 0', fontSize: '10px', color: '#e74c3c', textAlign: 'center' }}>⚠️ {downloadManager.failedFiles.length} files failed. System will retry them.</p>
                        )}
                    </div>
                </div>
            )}

            {/* ✅ CLIENT DATA PREVIEW MODAL */}
            {previewProject && (
                <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(0,0,0,0.9)', zIndex: 9999999, display: 'flex', justifyContent: 'center', alignItems: 'center', backdropFilter: 'blur(5px)' }}>
                    <div style={{ background: '#1a1a2e', padding: '20px', borderRadius: '15px', width: '90%', maxWidth: '800px', height: '80vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.5)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '1px solid #333', paddingBottom: '10px' }}>
                            <div>
                                <h2 style={{ margin: 0, color: '#fff', fontSize: '18px' }}>📂 Preview: {previewProject.folderName}</h2>
                                <p style={{ margin: '5px 0 0 0', fontSize: '12px', color: '#aaa' }}>Client: {previewProject.clientMobile} | Total Images: {previewProject.images?.length || 0}</p>
                            </div>
                            <button onClick={() => setPreviewProject(null)} style={{ background: 'transparent', border: 'none', fontSize: '24px', color: '#fff', cursor: 'pointer' }}>✖</button>
                        </div>
                        
                        {/* 🔥 THE FIX: onScroll event for Infinite Scroll DOM Chunking! */}
                        <div style={{ flex: 1, overflowY: 'auto', padding: '10px' }} onScroll={(e) => {
                            if (e.target.scrollHeight - e.target.scrollTop <= e.target.clientHeight + 400) {
                                setRenderLimit(prev => Math.min(prev + 50, previewProject.images?.length || prev));
                            }
                        }}>
                            {previewProject.images && previewProject.images.length > 0 ? (
                                (() => {
                                    const allSelectedImgs = previewProject.images.filter(img => img.status === 'selected');
                                    if (allSelectedImgs.length === 0) return <p style={{ color: '#888', textAlign: 'center', marginTop: '40px' }}>No finalized images available yet.</p>;

                                    // 1. Calculate Real Totals using ALL images
                                    const originalGroupedData = {};
                                    allSelectedImgs.forEach(img => {
                                        const aTag = img.albumTag || 'Album 1';
                                        const sTag = img.subFolder || 'Main Event';
                                        if (!originalGroupedData[aTag]) originalGroupedData[aTag] = {};
                                        if (!originalGroupedData[aTag][sTag]) originalGroupedData[aTag][sTag] = [];
                                        originalGroupedData[aTag][sTag].push(img);
                                    });

                                    // 2. Chunking logic (DOM Optimization)
                                    const displayImgs = allSelectedImgs.slice(0, renderLimit);
                                    const groupedData = {};
                                    displayImgs.forEach(img => {
                                        const aTag = img.albumTag || 'Album 1';
                                        const sTag = img.subFolder || 'Main Event';
                                        if (!groupedData[aTag]) groupedData[aTag] = {};
                                        if (!groupedData[aTag][sTag]) groupedData[aTag][sTag] = [];
                                        groupedData[aTag][sTag].push(img);
                                    });

                                    return (
                                        <>
                                            {Object.keys(originalGroupedData).sort().map((albumName) => {
                                                const originalSubFolders = originalGroupedData[albumName];
                                                const totalInAlbum = Object.values(originalSubFolders).flat().length;
                                                
                                                const subFolders = groupedData[albumName];
                                                if (!subFolders) return null; // Skip rendering if chunk not reached
                                                
                                                return (
                                                    <div key={albumName} style={{ marginBottom: '30px', background: 'linear-gradient(135deg, #1a1a2e, #0f172a)', padding: '20px', borderRadius: '15px', border: `1px solid ${albumName === 'Album 2' ? '#f39c12' : '#3498db'}`, boxShadow: '0 10px 30px rgba(0,0,0,0.5)', position: 'relative', overflow: 'hidden' }}>
                                                        {/* 🔥 Premium Glow Effect */}
                                                        <div style={{ position: 'absolute', top: '-20px', right: '-20px', width: '150px', height: '150px', background: albumName === 'Album 2' ? 'rgba(243, 156, 18, 0.15)' : 'rgba(52, 152, 219, 0.15)', borderRadius: '50%', filter: 'blur(40px)', zIndex: 0 }}></div>
                                                        
                                                        <h3 style={{ 
                                                            color: albumName === 'Album 2' ? '#f1c40f' : '#3498db', 
                                                            borderBottom: '1px solid rgba(255,255,255,0.05)', 
                                                            paddingBottom: '10px', 
                                                            marginBottom: '20px',
                                                            display: 'flex', alignItems: 'center', gap: '8px', fontSize: '16px', position: 'relative', zIndex: 2
                                                        }}>
                                                            {albumName === 'Album 2' ? '📙' : '📘'} {albumName} 
                                                            <span style={{ fontSize: '11px', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', padding: '3px 10px', borderRadius: '12px', marginLeft: 'auto' }}>
                                                                {totalInAlbum} Photos
                                                            </span>
                                                        </h3>
                                                        
                                                        {Object.keys(subFolders).sort().map(folderName => (
                                                            <div key={folderName} style={{ marginBottom: '25px', position: 'relative', zIndex: 2 }}>
                                                                <h4 style={{ margin: '0 0 12px 0', color: '#e0e0e0', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px', letterSpacing: '0.5px' }}>
                                                                    📁 {folderName} <span style={{fontSize: '10px', background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.1)', color: '#bdc3c7', padding: '3px 8px', borderRadius: '8px', fontWeight: 'bold'}}>{subFolders[folderName].length} Items</span>
                                                                </h4>
                                                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: '10px' }}>
                                                                    {subFolders[folderName].map((img, idx) => (
                                                                        <div key={idx} style={{ position: 'relative', height: '100px', background: '#111', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${albumName === 'Album 2' ? '#f39c12' : '#3498db'}`, boxShadow: '0 2px 5px rgba(0,0,0,0.3)' }}>
                                                                            {/* 🔥 THE FIX: decoding="async" prevents UI freezes! */}
                                                                            <img src={getCleanUrl(img.url, true)} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} alt={`img-${idx}`} />
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                );
                                            })}
                                            
                                            {/* 🔥 Auto-Loading Indicator */}
                                            {allSelectedImgs.length > renderLimit && (
                                                <div style={{textAlign: 'center', padding: '15px', color: '#f1c40f', fontWeight: 'bold'}}>
                                                    ⏳ Scroll down to load more images... ({renderLimit} / {allSelectedImgs.length})
                                                </div>
                                            )}
                                        </>
                                    );
                                })()
                            ) : (
                                <p style={{ color: '#888', textAlign: 'center', marginTop: '40px' }}>No images found.</p>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ✅ STUDIO EXIT APP POPUP */}
            {showExitPopup && (
                <div className="popup-overlay-fixed" style={{position:'fixed', top:0, left:0, width:'100%', height:'100%', background:'rgba(0,0,0,0.8)', zIndex:99999, display:'flex', alignItems:'center', justifyContent:'center', backdropFilter: 'blur(5px)'}}>
                    <div style={{background:'#1a1a2e', padding:'30px', borderRadius:'15px', textAlign:'center', color:'#fff', boxShadow:'0 10px 30px rgba(0,0,0,0.7)', border: '1px solid #333', maxWidth: '300px', width: '90%'}}>
                        <div style={{fontSize: '40px', marginBottom: '10px'}}>📸</div>
                        <h3 style={{marginBottom:'10px', marginTop: 0}}>Close Studio?</h3>
                        <p style={{fontSize: '13px', color: '#aaa', marginBottom: '20px'}}>Are you sure you want to exit your Studio Panel?</p>
                        
                        <div style={{display:'flex', gap:'15px', justifyContent:'center'}}>
                            <button onClick={() => window.location.replace('/')} style={{background:'#e74c3c', color:'#fff', padding:'10px 20px', border:'none', borderRadius:'8px', cursor:'pointer', fontWeight:'bold', flex: 1}}>Yes, Exit</button>
                            <button onClick={() => setShowExitPopup(false)} style={{background:'#34495e', color:'#fff', padding:'10px 20px', border:'none', borderRadius:'8px', cursor:'pointer', fontWeight:'bold', flex: 1}}>No, Stay</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ✅ PROPOSAL MODAL */}
            {activeProposalBooking && (
                <div className="popup-overlay-fixed" style={{position:'fixed', top:0, left:0, width:'100%', height:'100%', background:'rgba(0,0,0,0.85)', zIndex:99999, display:'flex', alignItems:'center', justifyContent:'center', backdropFilter: 'blur(5px)'}}>
                    <div style={{background:'#fff', padding:'30px', borderRadius:'20px', width:'90%', maxWidth:'450px', boxShadow:'0 20px 50px rgba(0,0,0,0.3)', maxHeight: '90vh', overflowY: 'auto'}}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                            <h2 style={{ margin: 0, color: '#2c3e50' }}>📝 Send Proposal</h2>
                            <button onClick={() => setActiveProposalBooking(null)} style={{ background: 'transparent', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#888' }}>✖</button>
                        </div>
                        
                        <div style={{ background: '#f8f9fa', padding: '10px', borderRadius: '8px', marginBottom: '20px', borderLeft: '4px solid #3498db' }}>
                            <p style={{ margin: '0 0 5px 0', fontSize: '12px', color: '#7f8c8d' }}>Responding to:</p>
                            <p style={{ margin: 0, fontWeight: 'bold', color: '#333' }}>{activeProposalBooking.name} - {activeProposalBooking.type}</p>
                        </div>

                        <form onSubmit={handleSendProposal} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                            <div style={{ display: 'flex', gap: '15px' }}>
                                <div style={{ flex: 1 }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>Total Estimate (₹)</label>
                                    <input type="number" required placeholder="e.g. 50000" value={proposalForm.totalPrice} onChange={(e) => handlePriceChange(e.target.value)} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', marginTop: '5px' }} />
                                </div>
                                <div style={{ flex: 1 }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#e74c3c' }}>Advance 30% (₹)</label>
                                    <input type="number" required value={proposalForm.advanceAmount} onChange={(e) => setProposalForm({...proposalForm, advanceAmount: e.target.value})} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #e74c3c', marginTop: '5px', background: '#fdedec', color: '#c0392b', fontWeight: 'bold' }} />
                                </div>
                            </div>

                            <div>
                                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>Deliverables</label>
                                <textarea rows="2" required value={proposalForm.deliverables} onChange={(e) => setProposalForm({...proposalForm, deliverables: e.target.value})} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', marginTop: '5px', resize: 'vertical' }}></textarea>
                            </div>

                            <div>
                                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>Terms & Conditions</label>
                                <textarea rows="2" required value={proposalForm.terms} onChange={(e) => setProposalForm({...proposalForm, terms: e.target.value})} style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', marginTop: '5px', resize: 'vertical' }}></textarea>
                            </div>

                            <button type="submit" disabled={loading} style={{ background: '#2ecc71', color: '#fff', border: 'none', padding: '15px', borderRadius: '10px', fontSize: '15px', fontWeight: 'bold', cursor: loading ? 'not-allowed' : 'pointer', marginTop: '10px' }}>
                                {loading ? 'Sending...' : '🚀 Send Proposal to User'}
                            </button>
                        </form>
                    </div>
                </div>
            )}
            
            {/* MINI-WEBSITE MANAGER MODAL */}
            {showMiniSiteModal && miniSiteForm && (() => {
                const prog = getMiniSiteProgress();
                const msTabs = [
                    ['brand', '1. Brand'],
                    ['services', '2. Portfolio'],
                    ['updates', '3. Updates'],
                    ['social', '4. Visibility']
                ];
                const stepIdx = Math.max(0, MINI_SITE_STEPS.indexOf(miniSiteTab));
                const uploadStatusText = () => {
                    if (!uploadJob) return '';
                    const s = `${Math.max(0, Math.floor((Date.now() - uploadJob.startTime) / 1000))}s`;
                    if (uploadJob.phase === 'compress') return `Processing image... (${s})`;
                    if (uploadJob.phase === 'finalizing') return 'Finalizing...';
                    if (uploadJob.kind === 'portfolio') {
                        const cur = uploadJob.files && uploadJob.files[uploadJob.current];
                        return `Uploading ${uploadJob.current + 1}/${uploadJob.total} • ${cur ? cur.pct : 0}% (${s})`;
                    }
                    return `Uploading • ${uploadJob.progress}% (${s})`;
                };
                const uploadPct = () => {
                    if (!uploadJob) return 0;
                    if (uploadJob.phase === 'compress') return 8;
                    if (uploadJob.phase === 'finalizing') return 100;
                    if (uploadJob.kind === 'portfolio') {
                        const cur = uploadJob.files && uploadJob.files[uploadJob.current];
                        return Math.round(((uploadJob.current + (cur ? cur.pct / 100 : 0)) / uploadJob.total) * 100);
                    }
                    return uploadJob.progress || 0;
                };
                const renderUploadOverlay = (pctOverride) => (
                    <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,8,12,0.78)', backdropFilter: 'blur(4px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', borderRadius: 'inherit', zIndex: 5 }}>
                        <div style={{ width: '26px', height: '26px', border: '3px solid rgba(212,175,55,0.25)', borderTopColor: '#d4af37', borderRadius: '50%', animation: 'msSpin 0.8s linear infinite' }} />
                        <div style={{ width: '72%', height: '5px', borderRadius: '3px', background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${pctOverride !== undefined ? pctOverride : uploadPct()}%`, background: 'linear-gradient(90deg, #b8912f, #ffd700)', borderRadius: '3px', transition: 'width 0.2s ease' }} />
                        </div>
                        <span style={{ color: '#e8c96a', fontSize: '10px', fontWeight: 'bold' }}>{uploadStatusText()}</span>
                    </div>
                );
                const darkCard = { border: '1px solid rgba(212,175,55,0.22)', borderRadius: '14px', padding: '16px', background: 'rgba(255,255,255,0.03)' };
                const darkLabel = { fontSize: '11px', color: '#c9b166', fontWeight: 'bold', letterSpacing: '0.5px', display: 'block', marginBottom: '6px' };
                const darkInput = { width: '100%', padding: '10px 12px', background: '#14141c', border: '1px solid rgba(212,175,55,0.25)', borderRadius: '10px', color: '#eee', fontSize: '13px', boxSizing: 'border-box', outline: 'none' };
                const goldBtn = { padding: '8px 14px', background: 'linear-gradient(135deg, #d4af37, #b8912f)', color: '#0d0d10', border: 'none', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' };
                const ghostBtn = { padding: '8px 14px', background: 'transparent', color: '#e8c96a', border: '1px solid rgba(212,175,55,0.35)', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' };
                const delBtn = { padding: '8px 12px', background: 'rgba(231,76,60,0.12)', color: '#ff8a80', border: '1px solid rgba(231,76,60,0.35)', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' };
                return (
                <div onClick={() => { if (!miniSiteSaving && !miniSiteUploading) setShowMiniSiteModal(false); }} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(6px)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
                    <div onClick={(e) => e.stopPropagation()} style={{ background: '#0d0d10', borderRadius: '20px', width: '96%', maxWidth: '760px', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px rgba(0,0,0,0.7), 0 0 0 1px rgba(212,175,55,0.15)', border: '1px solid rgba(212,175,55,0.3)' }}>
                        {/* Hidden QR source for PNG card export */}
                        <div ref={qrCardRef} style={{ position: 'absolute', left: '-9999px', top: 0 }}>
                            <QRCodeSVG value={getMiniSiteUrl()} size={220} level="M" fgColor="#0d0d10" bgColor="#ffffff" includeMargin={false} />
                        </div>
                        <style>{`.mini-site-btn { transition: all 0.25s ease; } .mini-site-btn:hover { transform: translateY(-2px); box-shadow: 0 8px 22px rgba(212,175,55,0.3); } .mini-site-btn:disabled { opacity: 0.55; cursor: not-allowed; transform: none; box-shadow: none; } @keyframes msSpin { to { transform: rotate(360deg); } }`}</style>

                        {/* HEADER (compact, never shrinks) */}
                        <div style={{ padding: '14px 20px 10px', borderBottom: '1px solid rgba(212,175,55,0.18)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                <h3 style={{ margin: 0, color: '#fff', fontSize: '17px', whiteSpace: 'nowrap' }}>🌐 Mini-Website</h3>
                                <span style={{ background: prog.pct === 100 ? 'rgba(46,204,113,0.15)' : 'rgba(212,175,55,0.12)', border: `1px solid ${prog.pct === 100 ? 'rgba(46,204,113,0.4)' : 'rgba(212,175,55,0.35)'}`, color: prog.pct === 100 ? '#7be3a8' : '#e8c96a', borderRadius: '20px', padding: '3px 10px', fontSize: '11px', fontWeight: 'bold', whiteSpace: 'nowrap' }}>{prog.pct}%</span>
                            </div>
                            <button onClick={() => setShowMiniSiteModal(false)} disabled={miniSiteSaving || !!miniSiteUploading} style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(212,175,55,0.3)', fontSize: '18px', cursor: 'pointer', color: '#d4af37', width: '32px', height: '32px', borderRadius: '50%', lineHeight: 1, flexShrink: 0 }}>✕</button>
                        </div>

                        {/* PROGRESS + QUICK ACTIONS (never shrinks) */}
                        <div style={{ padding: '10px 20px', borderBottom: '1px solid rgba(212,175,55,0.12)', flexShrink: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                                <span style={{ fontSize: '10px', color: '#7a6f45' }}>{prog.missing.length ? `Add: ${prog.missing.slice(0, 3).join(', ')}${prog.missing.length > 3 ? '…' : ''}` : 'Looking premium!'}</span>
                            </div>
                            <div style={{ height: '5px', borderRadius: '3px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: '8px' }}>
                                <div style={{ height: '100%', width: `${prog.pct}%`, borderRadius: '3px', background: 'linear-gradient(90deg, #b8912f, #d4af37, #f1d77a)', transition: 'width 0.4s ease' }} />
                            </div>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <button className="mini-site-btn" onClick={() => { window.location.hash = `#/studio/${getMiniSiteSlug()}`; }} style={{ ...ghostBtn, flex: 1, minWidth: '100px', padding: '8px 10px', fontSize: '11px' }}>👁️ Preview</button>
                                <button className="mini-site-btn" onClick={copyMiniSiteLink} style={{ ...ghostBtn, flex: 1, minWidth: '100px', padding: '8px 10px', fontSize: '11px' }}>{miniSiteLinkCopied ? '✅ Copied!' : '🔗 Copy Link'}</button>
                                <button className="mini-site-btn" onClick={downloadQrCard} style={{ ...goldBtn, flex: 1, minWidth: '100px', padding: '8px 10px', fontSize: '11px' }}>📲 QR Card</button>
                            </div>
                        </div>

                        {/* STEP TABS (stepper, never shrinks) */}
                        <div style={{ display: 'flex', gap: '6px', padding: '10px 20px 0', overflowX: 'auto', borderBottom: '1px solid rgba(212,175,55,0.18)', flexShrink: 0 }}>
                            {msTabs.map(([key, label], i) => {
                                const active = miniSiteTab === key;
                                const done = i < stepIdx;
                                return (
                                    <button key={key} onClick={() => { setMiniSiteTab(key); if (key === 'updates') fetchMiniSiteLeads(); }} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 12px', background: active ? 'rgba(212,175,55,0.14)' : 'transparent', border: 'none', borderBottom: `2px solid ${active ? '#d4af37' : 'transparent'}`, borderRadius: '10px 10px 0 0', color: active ? '#ffd700' : done ? '#9a8a4a' : '#6b6136', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                        <span style={{ width: '18px', height: '18px', borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', background: active ? '#d4af37' : done ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.07)', color: active ? '#0d0d10' : done ? '#7be3a8' : '#8a7f52', border: `1px solid ${active ? '#d4af37' : 'rgba(212,175,55,0.3)'}` }}>{done ? '✓' : i + 1}</span>
                                        {label}
                                    </button>
                                );
                            })}
                        </div>

                        {/* TAB CONTENT (only scrollable region) */}
                        <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '14px' }}>

                            {miniSiteTab === 'brand' && (
                                <>
                                    <div style={darkCard}>
                                        <h4 style={{ margin: '0 0 12px', color: '#ffd700', fontSize: '14px' }}>🎨 Branding</h4>
                                        <div style={{ display: 'flex', gap: '16px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
                                            <div style={{ width: '76px', height: '76px', borderRadius: '50%', border: '2px solid rgba(212,175,55,0.5)', background: '#14141c', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, position: 'relative' }}>
                                                {(localPreviews.logo || miniSiteForm.logoUrl) ? <img src={localPreviews.logo || miniSiteForm.logoUrl} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: '26px' }}>🖼️</span>}
                                                {uploadJob && uploadJob.kind === 'logo' && renderUploadOverlay()}
                                            </div>
                                            <div style={{ flex: 1, minWidth: '200px' }}>
                                                <span style={darkLabel}>Studio Logo (circle avatar on your page)</span>
                                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                                                    <label className="mini-site-btn" style={{ ...goldBtn, cursor: miniSiteUploading ? 'wait' : 'pointer', opacity: miniSiteUploading && miniSiteUploading !== 'logo' ? 0.5 : 1 }}>
                                                        {miniSiteUploading === 'logo' ? 'Uploading...' : (miniSiteForm.logoUrl || localPreviews.logo) ? '🔄 Change Logo' : '📤 Upload Logo'}
                                                        <input type="file" accept="image/*" style={{ display: 'none' }} disabled={!!miniSiteUploading} onChange={(e) => { handleMiniSiteLogoUpload(e.target.files[0]); e.target.value = ''; }} />
                                                    </label>
                                                    {miniSiteForm.logoUrl && <button className="mini-site-btn" onClick={() => updateMiniSite({ logoUrl: '' })} style={delBtn}>Remove</button>}
                                                    {!miniSiteForm.logoUrl && !localPreviews.logo && <input style={{ ...darkInput, flex: 1, minWidth: '160px' }} placeholder="...or paste logo URL" value={miniSiteForm.logoUrl} onChange={(e) => updateMiniSite({ logoUrl: e.target.value })} />}
                                                </div>
                                            </div>
                                        </div>
                                        <span style={darkLabel}>Cover Banner</span>
                                        <div style={{ height: '110px', borderRadius: '12px', margin: '6px 0 8px', background: (localPreviews.cover || miniSiteForm.coverImage) ? `url(${localPreviews.cover || miniSiteForm.coverImage}) center/cover` : 'linear-gradient(135deg, #14141c, #3a2a0a)', border: '1px solid rgba(212,175,55,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#d4af37', fontSize: '12px', fontWeight: 'bold', position: 'relative', overflow: 'hidden' }}>
                                            {!(localPreviews.cover || miniSiteForm.coverImage) && 'No cover yet — dark gold gradient will be used'}
                                            {uploadJob && uploadJob.kind === 'cover' && renderUploadOverlay()}
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                                            <label className="mini-site-btn" style={{ ...ghostBtn, cursor: miniSiteUploading ? 'wait' : 'pointer', opacity: miniSiteUploading && miniSiteUploading !== 'cover' ? 0.5 : 1 }}>
                                                {miniSiteUploading === 'cover' ? 'Uploading...' : (miniSiteForm.coverImage || localPreviews.cover) ? '🔄 Change Cover' : '📤 Upload Cover'}
                                                <input type="file" accept="image/*" style={{ display: 'none' }} disabled={!!miniSiteUploading} onChange={(e) => { handleMiniSiteCoverUpload(e.target.files[0]); e.target.value = ''; }} />
                                            </label>
                                            {miniSiteForm.coverImage && <button className="mini-site-btn" onClick={() => updateMiniSite({ coverImage: '' })} style={delBtn}>Remove</button>}
                                            {!miniSiteForm.coverImage && !localPreviews.cover && <input style={{ ...darkInput, flex: 1, minWidth: '180px' }} placeholder="...or paste cover URL" value={miniSiteForm.coverImage} onChange={(e) => updateMiniSite({ coverImage: e.target.value })} />}
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                                            <input style={darkInput} maxLength={160} placeholder="Tagline (e.g. Cinematic Wedding Stories)" value={miniSiteForm.tagline} onChange={(e) => updateMiniSite({ tagline: e.target.value })} />
                                            <input style={darkInput} placeholder="City / Address" value={miniSiteForm.city} onChange={(e) => updateMiniSite({ city: e.target.value })} />
                                        </div>
                                        <textarea style={{ ...darkInput, marginTop: '10px', resize: 'vertical' }} rows={3} maxLength={1500} placeholder="Short bio about your studio..." value={miniSiteForm.bio} onChange={(e) => updateMiniSite({ bio: e.target.value })} />
                                    </div>
                                    <div style={darkCard}>
                                        <h4 style={{ margin: '0 0 12px', color: '#ffd700', fontSize: '14px' }}>📞 Contact</h4>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                                            <input style={darkInput} placeholder="WhatsApp number (e.g. 9876543210)" value={miniSiteForm.whatsappNumber} onChange={(e) => updateMiniSite({ whatsappNumber: e.target.value.replace(/[^\d+]/g, '') })} />
                                            <div>
                                                <div style={{ display: 'flex', gap: '6px' }}>
                                                    <input style={{ ...darkInput, flex: 1 }} placeholder="Google Maps link" value={miniSiteForm.mapsUrl} onChange={(e) => updateMiniSite({ mapsUrl: e.target.value })} />
                                                    <button type="button" onClick={useCurrentLocationForMap} disabled={mapLocating} className="mini-site-btn" style={{ ...ghostBtn, padding: '10px 12px', fontSize: '11px', whiteSpace: 'nowrap', cursor: mapLocating ? 'wait' : 'pointer', opacity: mapLocating ? 0.7 : 1 }}>
                                                        {mapLocating ? '⏳ Locating...' : '📍 Use Current Location'}
                                                    </button>
                                                </div>
                                                {mapLocMsg && <p style={{ margin: '6px 0 0', fontSize: '11px', fontWeight: 'bold', color: mapLocMsg.startsWith('✅') ? '#7be3a8' : '#ff8a80' }}>{mapLocMsg}</p>}
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}

                            {miniSiteTab === 'services' && (
                                <div style={darkCard}>
                                    <h4 style={{ margin: '0 0 12px', color: '#ffd700', fontSize: '14px' }}>💼 Services & Portfolio Gallery</h4>
                                    {miniSiteForm.services.map((svc, i) => (
                                        <div key={i} style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                                            <input style={{ ...darkInput, flex: 2 }} placeholder="Service (e.g. Wedding Photography)" value={svc.title} onChange={(e) => updateMiniSite({ services: miniSiteForm.services.map((s, j) => j === i ? { ...s, title: e.target.value } : s) })} />
                                            <input style={{ ...darkInput, flex: 1 }} placeholder="₹25,000 onwards" value={svc.price} onChange={(e) => updateMiniSite({ services: miniSiteForm.services.map((s, j) => j === i ? { ...s, price: e.target.value } : s) })} />
                                            <button onClick={() => updateMiniSite({ services: miniSiteForm.services.filter((_, j) => j !== i) })} style={delBtn}>✕</button>
                                        </div>
                                    ))}
                                    <button className="mini-site-btn" onClick={() => updateMiniSite({ services: [...miniSiteForm.services, { title: '', price: '' }] })} disabled={miniSiteForm.services.length >= 30} style={{ ...ghostBtn, borderStyle: 'dashed' }}>+ Add Service</button>

                                    <h4 style={{ margin: '18px 0 10px', color: '#ffd700', fontSize: '14px' }}>📸 Featured Portfolio ({miniSiteForm.portfolioImages.length}/12)</h4>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: '8px' }}>
                                        {miniSiteForm.portfolioImages.map((url, i) => (
                                            <div key={url + i} style={{ position: 'relative', paddingTop: '100%', borderRadius: '10px', overflow: 'hidden', background: '#14141c', border: '1px solid rgba(212,175,55,0.2)' }}>
                                                <img src={url} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                                                <button onClick={() => updateMiniSite({ portfolioImages: miniSiteForm.portfolioImages.filter((_, j) => j !== i) })} style={{ position: 'absolute', top: '4px', right: '4px', width: '22px', height: '22px', borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: '11px', cursor: 'pointer' }}>✕</button>
                                            </div>
                                        ))}
                                        {uploadJob && uploadJob.kind === 'portfolio' && uploadJob.files && uploadJob.files.map((f, i) => (
                                            <div key={`uploading-${i}`} style={{ position: 'relative', paddingTop: '100%', borderRadius: '10px', overflow: 'hidden', background: '#14141c', border: '1px solid rgba(212,175,55,0.4)' }}>
                                                <img src={f.preview} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                                                {renderUploadOverlay(f.status === 'done' ? 100 : (f.status === 'upload' ? f.pct : 8))}
                                            </div>
                                        ))}
                                        {miniSiteForm.portfolioImages.length < 12 && (
                                            <label style={{ position: 'relative', paddingTop: '100%', borderRadius: '10px', border: '1px dashed rgba(212,175,55,0.5)', cursor: miniSiteUploading ? 'wait' : 'pointer', background: 'rgba(212,175,55,0.05)' }}>
                                                <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#e8c96a', fontSize: '11px', fontWeight: 'bold', textAlign: 'center' }}>{miniSiteUploading === 'portfolio' ? 'Uploading...' : '+ Add Photos'}</span>
                                                <input type="file" accept="image/*" multiple style={{ display: 'none' }} disabled={!!miniSiteUploading} onChange={(e) => { handleMiniSitePortfolioUpload(e.target.files); e.target.value = ''; }} />
                                            </label>
                                        )}
                                    </div>
                                </div>
                            )}

                            {miniSiteTab === 'updates' && (
                                <>
                                    <div style={darkCard}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                            <h4 style={{ margin: 0, color: '#ffd700', fontSize: '14px' }}>📝 Recent Activity / Offers</h4>
                                            <button onClick={addMiniSitePost} disabled={(miniSiteForm.posts || []).length >= 30} style={{ ...ghostBtn, padding: '6px 12px', fontSize: '11px' }}>+ Add Update</button>
                                        </div>
                                        <p style={{ margin: '0 0 10px', color: '#7a6f45', fontSize: '11px' }}>Short updates shown on your mini-website (e.g. "2026–27 Wedding Bookings Open!")</p>
                                        {(miniSiteForm.posts || []).length === 0 && <p style={{ color: '#666', fontSize: '12px', margin: '0 0 8px' }}>No updates yet — add your first announcement.</p>}
                                        {(miniSiteForm.posts || []).map((p) => (
                                            <div key={p.id} style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                                                <input style={{ ...darkInput, flex: 3 }} maxLength={300} placeholder="Update text..." value={p.text} onChange={(e) => updateMiniSitePost(p.id, { text: e.target.value })} />
                                                <input style={{ ...darkInput, flex: 1, minWidth: '120px' }} type="date" value={p.date || ''} onChange={(e) => updateMiniSitePost(p.id, { date: e.target.value })} />
                                                <button onClick={() => removeMiniSitePost(p.id)} style={delBtn}>✕</button>
                                            </div>
                                        ))}
                                    </div>
                                    <div style={darkCard}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                            <h4 style={{ margin: 0, color: '#ffd700', fontSize: '14px' }}>📥 Booking Leads ({miniSiteLeads.length})</h4>
                                            <button onClick={fetchMiniSiteLeads} disabled={miniSiteLeadsLoading} style={{ ...ghostBtn, padding: '6px 12px', fontSize: '11px' }}>{miniSiteLeadsLoading ? 'Loading...' : '🔄 Refresh'}</button>
                                        </div>
                                        {miniSiteLeads.length === 0 && <p style={{ color: '#666', fontSize: '12px', margin: 0 }}>{miniSiteLeadsLoading ? 'Loading leads...' : 'No inquiries yet — they appear here when clients use "Book a Shoot".'}</p>}
                                        {miniSiteLeads.map((lead, i) => {
                                            const waDigits = (lead.phone || '').replace(/\D/g, '');
                                            const waText = encodeURIComponent(`Hi ${lead.name || 'there'}! Thanks for your inquiry${lead.eventType ? ` for ${lead.eventType}` : ''}${lead.eventDate ? ` on ${lead.eventDate}` : ''}. Let's discuss your shoot! — ${studioProfile.studioName || user.ownerName || 'Studio'}`);
                                            return (
                                                <div key={i} style={{ border: '1px solid rgba(212,175,55,0.18)', borderRadius: '10px', padding: '10px 12px', marginBottom: '8px', background: 'rgba(255,255,255,0.02)' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                        <span style={{ color: '#fff', fontWeight: 'bold', fontSize: '13px' }}>{lead.name || 'Guest'}</span>
                                                        <span style={{ color: '#7a6f45', fontSize: '10px' }}>{lead.createdAt ? new Date(lead.createdAt).toLocaleDateString() : ''}</span>
                                                    </div>
                                                    <div style={{ color: '#bbb', fontSize: '12px', marginTop: '4px' }}>
                                                        📞 {lead.phone || '-'}{lead.eventType ? ` • 🎪 ${lead.eventType}` : ''}{lead.eventDate ? ` • 📅 ${lead.eventDate}` : ''}
                                                    </div>
                                                    {lead.message && <div style={{ color: '#999', fontSize: '11px', marginTop: '4px', fontStyle: 'italic' }}>"{lead.message}"</div>}
                                                    {waDigits && (
                                                        <a href={`https://wa.me/${waDigits}?text=${waText}`} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginTop: '8px', padding: '6px 12px', background: '#25D366', color: '#fff', borderRadius: '8px', fontSize: '11px', fontWeight: 'bold', textDecoration: 'none' }}>💬 WhatsApp Reply</a>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}

                            {miniSiteTab === 'social' && (
                                <>
                                    <div style={darkCard}>
                                        <h4 style={{ margin: '0 0 12px', color: '#ffd700', fontSize: '14px' }}>🔗 Social & Portfolio Links</h4>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                                            {[['instagram', 'Instagram URL'], ['youtube', 'YouTube URL'], ['website', 'Website URL'], ['externalPortfolio', 'External Portfolio (Drive / Behance)']].map(([key, ph]) => (
                                                <input key={key} style={darkInput} placeholder={ph} value={miniSiteForm.socialLinks[key]} onChange={(e) => updateMiniSite({ socialLinks: { ...miniSiteForm.socialLinks, [key]: e.target.value } })} />
                                            ))}
                                        </div>
                                    </div>
                                    <div style={darkCard}>
                                        <h4 style={{ margin: '0 0 12px', color: '#ffd700', fontSize: '14px' }}>👁️ Section Visibility</h4>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                                            {[['showBio', 'About / Bio'], ['showActivity', 'Recent Activity'], ['showPortfolio', 'Portfolio Gallery'], ['showServices', 'Services & Pricing'], ['showContactButtons', 'Contact Buttons'], ['showSocialLinks', 'Social Links']].map(([key, label]) => {
                                                const on = miniSiteForm.visibility[key];
                                                return (
                                                    <div key={key} onClick={() => updateMiniSite({ visibility: { ...miniSiteForm.visibility, [key]: !on } })} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(212,175,55,0.18)', borderRadius: '10px', cursor: 'pointer' }}>
                                                        <span style={{ fontSize: '12px', color: '#eee', fontWeight: 600 }}>{label}</span>
                                                        <span style={{ width: '40px', height: '22px', borderRadius: '11px', background: on ? '#d4af37' : '#2a2a33', position: 'relative', transition: 'background 0.2s ease', flexShrink: 0 }}>
                                                            <span style={{ position: 'absolute', top: '3px', left: on ? '21px' : '3px', width: '16px', height: '16px', borderRadius: '50%', background: '#0d0d10', transition: 'left 0.2s ease' }} />
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* FOOTER — guided step flow (never shrinks) */}
                        <div style={{ padding: '12px 20px', borderTop: '1px solid rgba(212,175,55,0.18)', display: 'flex', flexDirection: 'column', gap: '8px', flexShrink: 0 }}>
                            {miniSiteMsg && (
                                <div style={{ fontSize: '12px', fontWeight: 'bold', padding: '8px 12px', borderRadius: '10px', background: miniSiteMsg.type === 'success' ? 'rgba(46,204,113,0.12)' : 'rgba(231,76,60,0.12)', color: miniSiteMsg.type === 'success' ? '#7be3a8' : '#ff8a80', border: `1px solid ${miniSiteMsg.type === 'success' ? 'rgba(46,204,113,0.35)' : 'rgba(231,76,60,0.35)'}` }}>{miniSiteMsg.text}</div>
                            )}
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                                {stepIdx > 0 && (
                                    <button className="mini-site-btn" onClick={() => goMiniSiteStep(-1)} disabled={miniSiteSaving || !!miniSiteUploading} style={{ ...ghostBtn, flex: 1, minWidth: '120px', padding: '12px' }}>← Previous</button>
                                )}
                                {stepIdx < MINI_SITE_STEPS.length - 1 ? (
                                    <button className="mini-site-btn" onClick={saveAndNextMiniSite} disabled={miniSiteSaving || !!miniSiteUploading} style={{ flex: 2, minWidth: '160px', padding: '12px', background: 'linear-gradient(135deg, #d4af37, #b8912f)', color: '#0d0d10', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}>{miniSiteSaving ? 'Saving...' : '💾 Save & Next →'}</button>
                                ) : (
                                    <button className="mini-site-btn" onClick={saveMiniSite} disabled={miniSiteSaving || !!miniSiteUploading} style={{ flex: 2, minWidth: '160px', padding: '12px', background: 'linear-gradient(135deg, #2ecc71, #27ae60)', color: '#0d0d10', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}>{miniSiteSaving ? 'Saving...' : '✅ Save & Publish'}</button>
                                )}
                            </div>
                            <p style={{ margin: 0, textAlign: 'center', color: '#5f5636', fontSize: '10px' }}>Step {stepIdx + 1} of {MINI_SITE_STEPS.length} — {msTabs[stepIdx][1]}</p>
                        </div>
                    </div>
                </div>
                );
            })()}
            <aside className="admin-sidebar">
                {/* 🚀 SNEVIO LOGO + STUDIO PANEL INDICATOR */}
                <div className="sidebar-header" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '25px 0', borderBottom: '1px solid rgba(255,255,255,0.05)', marginBottom: '15px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <h2 style={{ margin: 0, fontSize: '26px', fontWeight: '400', letterSpacing: '3px', color: '#fff' }}>
                            SNE<span style={{ fontWeight: '800', color: '#f1c40f' }}>VIO</span>
                        </h2>
                    </div>
                    {/* 👇 Ye clear karega ki ye Studio Panel hai 👇 */}
                    <span style={{ marginTop: '8px', background: 'transparent', color: '#888', border: '1px solid #f1c40f', fontSize: '10px', padding: '3px 12px', borderRadius: '15px', letterSpacing: '2px', fontWeight: 'bold' }}>
                        STUDIO PANEL
                    </span>
                </div>
                
                <div style={{ background: '#0f3460', padding: '15px', borderRadius: '8px', marginBottom: '20px', textAlign: 'center' }}>
                    <h4 style={{ margin: 0, color: '#4dabf7' }}>{studioProfile.studioName || user.ownerName}</h4>
                    <p style={{ margin: '5px 0 0', fontSize: '12px', color: '#aeb6bf' }}>{studioProfile.mobile}</p>
                    
                    {studioProfile.isFeedApproved && (
                        <span style={{ display:'inline-block', marginTop:'10px', background:'#2ecc71', color:'#fff', fontSize:'11px', padding:'3px 8px', borderRadius:'10px', fontWeight: 'bold' }}>✓ Verified Creator</span>
                    )}

                    {/* 🔥 NAYA: SHARE PORTFOLIO BUTTON 🔥 */}
                    <button onClick={() => {
                        // Safe URL generation replacing spaces with hyphens
                        const safeName = encodeURIComponent((studioProfile.studioName || user.ownerName || 'studio').trim().replace(/\s+/g, '-'));
                        // Chuki HashRouter use ho raha hai, link me # ayega
                        const shareLink = `https://snevio.com/#/studio/${safeName}`; 
                        const shareText = `Hello! Check out our latest photography & cinematic portfolio on Snevio. Book your shoot with us today! ✨📷 \n\nView here: ${shareLink}`;
                        
                        if (navigator.share) {
                            navigator.share({ title: 'Our Studio Portfolio', text: shareText });
                        } else {
                            navigator.clipboard.writeText(shareText);
                            alert("Portfolio Link Copied! Paste & Share on WhatsApp or Instagram.");
                        }
                    }} style={{ width: '100%', background: '#f1c40f', color: '#000', border: 'none', padding: '8px', borderRadius: '8px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', marginTop: '15px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                        🔗 Share Public Profile
                    </button>
                    <button className="mini-site-btn" onClick={openMiniSiteManager} style={{ width: '100%', background: 'transparent', color: '#f1c40f', border: '1px solid #f1c40f', padding: '8px', borderRadius: '8px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer', marginTop: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                        🌐 Manage Mini-Website
                    </button>
                </div>

                <ul className="sidebar-menu">
                    <div className="menu-group">
                        <div className={`menu-group-header ${openDropdown === 'MENU' ? 'open' : ''}`} onClick={() => setOpenDropdown(openDropdown === 'MENU' ? null : 'MENU')} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px', background: '#1a1a2e', cursor: 'pointer', fontWeight: 'bold', color: '#fff', borderRadius: '5px', marginBottom: '5px' }}>
                            <span>📁 Studio Options</span>
                            <span>{openDropdown === 'MENU' ? '▲' : '▼'}</span>
                        </div>
                        {openDropdown === 'MENU' && (
                            <div className="menu-dropdown-content" style={{ paddingLeft: '15px', display: 'flex', flexDirection: 'column', gap: '5px', marginBottom: '10px' }}>
                                <li className={activeTab === 'DASHBOARD' ? 'active' : ''} onClick={() => { setActiveTab('DASHBOARD'); setOpenDropdown(null); }}>👥 My Clients</li>
                                <li className={activeTab === 'LEADS' ? 'active' : ''} onClick={() => { setActiveTab('LEADS'); setOpenDropdown(null); }}>📅 Booking Leads</li>
                                <li className={activeTab === 'UPLOAD' ? 'active' : ''} onClick={() => { setActiveTab('UPLOAD'); setOpenDropdown(null); }}>📤 Upload Client Data</li>
                                <li className={activeTab === 'SELECTION_PROJECTS' ? 'active' : ''} onClick={() => { setActiveTab('SELECTION_PROJECTS'); fetchStudioSelections(); setOpenDropdown(null); }} style={{color: '#f1c40f', fontWeight: 'bold'}}>✨ Smart Album Selections</li>
<li className={activeTab === 'EVENT_QR' ? 'active' : ''} onClick={() => { setActiveTab('EVENT_QR'); fetchQrSessions(); setOpenDropdown(null); }} style={{color: '#FFD700', fontWeight: 'bold'}}>📸 Event QR & AI Face</li>
                                
                                {studioProfile.isFeedApproved && (
                                    <li className={activeTab === 'FEED' ? 'active' : ''} onClick={() => { setActiveTab('FEED'); setOpenDropdown(null); }}>🌟 Feed Management</li>
                                )}
                                <li className={activeTab === 'LONG_UPLOAD' ? 'active' : ''} onClick={() => { setActiveTab('LONG_UPLOAD'); setOpenDropdown(null); }} style={{color: '#3498db', fontWeight: 'bold'}}>🎬 Cinematic Upload (Pro)</li>
                                <li className={activeTab === 'REVENUE' ? 'active' : ''} onClick={() => { setActiveTab('REVENUE'); setOpenDropdown(null); }}>💰 Revenue</li>
                                <li className={activeTab === 'PAYOUTS' ? 'active' : ''} onClick={() => { setActiveTab('PAYOUTS'); setOpenDropdown(null); }} style={{color: '#f39c12', fontWeight: 'bold'}}>💳 Payouts</li>
                                <li className={activeTab === 'MY_STORAGE' ? 'active' : ''} onClick={() => { setActiveTab('MY_STORAGE'); setOpenDropdown(null); }} style={{color: '#2ecc71', fontWeight: 'bold'}}>🗄️ My Storage Vault</li>
                                <li className={activeTab === 'PROFILE' ? 'active' : ''} onClick={() => { setActiveTab('PROFILE'); setOpenDropdown(null); }}>⚙️ Studio Profile</li>
                            </div>
                        )}
                    </div>
                </ul>

                {/* 📱 SMART INSTALL APP BUTTON */}
                {deferredPrompt && (
                    <button 
                        onClick={handleInstallClick} 
                        style={{ background: 'linear-gradient(135deg, #e67e22, #f39c12)', color: '#fff', border: 'none', padding: '12px', width: '90%', margin: '10px auto 0', display: 'block', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '14px', boxShadow: '0 4px 10px rgba(230, 126, 34, 0.4)' }}
                    >
                        📲 Install Studio App
                    </button>
                )}

                <button onClick={onLogout} className="admin-logout-btn" style={{marginTop: '15px'}}>Log Out</button>
            </aside>

            <main className="admin-main-content">

                {/* 🔴 TAB 1: CLIENTS DASHBOARD */}
                {activeTab === 'DASHBOARD' && (
                    <div className="view-section">
                        <div className="section-header" style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px'}}>
                            <h2 style={{margin: 0, color: '#2c3e50', fontWeight: 'bold'}}>👥 My Recent Clients</h2>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                                <input 
                                    type="number" 
                                    placeholder="🔍 Search Mobile No..." 
                                    value={clientSearchQuery}
                                    onChange={(e) => setClientSearchQuery(e.target.value)}
                                    onKeyDown={(e) => handleKeyDown(e, fetchClients)}
                                    style={{ padding: '8px 15px', borderRadius: '5px', border: '1px solid #ccc', outline: 'none', width: '180px', color: '#000', fontWeight: '500' }}
                                />
                                <button className="refresh-btn" style={{padding: '8px 15px', background: '#3498db', color: '#fff', border: 'none', borderRadius: '5px', cursor: 'pointer', whiteSpace: 'nowrap'}} onClick={fetchClients} disabled={fetching}>
                                    {fetching ? '...' : '🔄 Refresh List'}
                                </button>
                            </div>
                        </div>
                        
                        <div className="data-table-container" style={{ marginTop: '20px' }}>
                            <table className="admin-table" style={{color: '#333'}}>
                                <thead>
                                    <tr>
                                        <th style={{color: '#2c3e50'}}>Client Name</th>
                                        <th style={{color: '#2c3e50'}}>Mobile Number</th>
                                        <th style={{color: '#2c3e50'}}>Uploaded Folders</th>
                                        <th style={{color: '#2c3e50'}}>Joined Date</th>
                                        <th style={{color: '#2c3e50'}}>Actions</th> 
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredClientsList.length > 0 ? (
                                        filteredClientsList.map((client, idx) => {
                                            let fileCount = 0;
                                            if(Array.isArray(client.uploadedData)) fileCount = client.uploadedData.length;
                                            return (
                                                <tr key={idx}>
                                                    <td className="bold-text" style={{fontWeight: 'bold'}}>{client.name}</td>
                                                    <td>{client.mobile}</td>
                                                    <td><span className="status-badge normal">{fileCount} Folders</span></td>
                                                    <td>{new Date(client.joinedDate).toLocaleDateString()}</td>
                                                    <td style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                                        <button className="pdf-btn" style={{ padding: '6px 12px', fontSize: '12px', background: '#34495e', border: 'none', color: 'white', borderRadius: '4px', cursor: 'pointer' }} onClick={() => { setStudioRemoveMobile(client.mobile); searchUserForRemoval(client.mobile); }}>
                                                            📂 Manage Data
                                                        </button>
                                                        <button onClick={() => handleMagicLogin(client.mobile)} style={{ padding: '6px 12px', fontSize: '12px', background: '#f1c40f', color: '#000', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
                                                            👁️ View UI
                                                        </button>
                                                        <button className="pdf-btn" style={{ padding: '6px 12px', fontSize: '12px', background: '#e74c3c', border: 'none', color: 'white', borderRadius: '4px', cursor: 'pointer' }} onClick={() => handleDeleteClient(client.mobile)}>
                                                            🗑️ Delete Client
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    ) : (
                                        <tr>
                                            <td colSpan="5" style={{ textAlign: 'center', padding: '20px', color: '#888' }}>
                                                {clientSearchQuery ? 'No clients found with this mobile number.' : 'No clients added yet. Start by uploading data.'}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* DATA MANAGER SECTION */}
                        {studioRemoveUserObj && (
                            <div className="update-creation-container" style={{ maxWidth: '900px', margin: '30px auto', background: '#f8f9fa', border: '1px solid #ddd' }}>
                                <h3 style={{ borderBottom: '2px solid #bdc3c7', paddingBottom: '10px', color: '#2c3e50', display: 'flex', justifyContent: 'space-between' }}>
                                    <span>👤 Data for: {studioRemoveUserObj.name || studioRemoveUserObj.studioName} ({studioRemoveUserObj.mobile})</span>
                                    <button onClick={() => setStudioRemoveUserObj(null)} style={{background: 'transparent', border: 'none', fontSize: '16px', cursor: 'pointer'}}>✖</button>
                                </h3>

                                {studioRemoveUserObj.uploadedData && studioRemoveUserObj.uploadedData.length > 0 ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', marginTop: '20px' }}>
                                        {studioRemoveUserObj.uploadedData.map((folder, fIdx) => (
                                            <div key={fIdx} style={{ background: '#fff', border: '1px solid #bdc3c7', borderRadius: '8px', padding: '15px', boxShadow: '0 2px 5px rgba(0,0,0,0.05)' }}>
                                                
                                                {/* MAIN FOLDER HEADER */}
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ecf0f1', padding: '10px', borderRadius: '5px' }}>
                                                    <h4 style={{ margin: 0, color: '#2980b9' }}>📁 {folder.folderName}</h4>
                                                    <button onClick={() => handleAdvancedDelete(studioRemoveUserObj.mobile, folder.folderName)} style={{ background: '#e74c3c', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>Delete Entire Folder</button>
                                                </div>

                                                {/* ROOT FILES IN MAIN FOLDER */}
                                                {folder.files && folder.files.length > 0 && (
                                                    <div style={{ padding: '10px', borderBottom: folder.subFolders?.length > 0 ? '1px dashed #ccc' : 'none' }}>
                                                        <p style={{ margin: '0 0 10px 0', fontSize: '12px', fontWeight: 'bold', color: '#7f8c8d' }}>Root Media Files:</p>
                                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '15px' }}>
                                                            {folder.files.map((fileUrl, idx) => (
                                                                <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#fdfefe', border: '1px solid #eee', padding: '8px', borderRadius: '4px' }}>
                                                                    <div style={{ width: '100%', height: '80px', background: '#000', marginBottom: '8px', borderRadius: '4px', overflow: 'hidden', position: 'relative' }}>
                                                                        {fileUrl.startsWith('CINEMATIC::') ? (
    <div style={{width:'100%', height:'100%', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', background:'#2c3e50', color:'#f1c40f', fontSize:'10px', textAlign:'center', padding:'5px'}}>
        <span style={{fontSize: '20px'}}>🎬</span><span style={{fontWeight: 'bold', marginTop: '5px'}}>Cinematic<br/>(YT Sync)</span>
    </div>
) : isVideo(fileUrl) ? (
    <><video src={getCleanUrl(fileUrl)} playsInline muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /><div style={{position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', color: 'white'}}>▶️</div></>
) : (
    <img src={getCleanUrl(fileUrl)} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
)}
                                                                    </div>
                                                                    <button onClick={() => handleAdvancedDelete(studioRemoveUserObj.mobile, folder.folderName, null, fileUrl)} style={{ background: 'transparent', color: '#e74c3c', border: '1px solid #e74c3c', padding: '3px 6px', borderRadius: '3px', cursor: 'pointer', fontSize: '10px', width: '100%' }}>Delete File</button>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* SUB-FOLDERS (DATES) */}
                                                {folder.subFolders && folder.subFolders.length > 0 && (
                                                    <div style={{ padding: '10px' }}>
                                                        <p style={{ margin: '0 0 10px 0', fontSize: '12px', fontWeight: 'bold', color: '#8e44ad' }}>Date Sub-Folders:</p>
                                                        {folder.subFolders.map((sub, sIdx) => (
                                                            <div key={sIdx} style={{ marginBottom: '15px', borderLeft: '3px solid #9b59b6', paddingLeft: '10px' }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f5eef8', padding: '8px', borderRadius: '4px', marginBottom: '8px' }}>
                                                                    <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#2c3e50' }}>🗓️ {sub.name}</span>
                                                                    <button onClick={() => handleAdvancedDelete(studioRemoveUserObj.mobile, folder.folderName, sub.name)} style={{ background: '#e67e22', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>Delete Sub-Folder</button>
                                                                </div>
                                                                
                                                                {sub.files && sub.files.length > 0 ? (
                                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '15px' }}>
                                                                        {sub.files.map((subFileUrl, fidx) => (
                                                                            <div key={fidx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#fff', border: '1px solid #eee', padding: '8px', borderRadius: '4px' }}>
                                                                                <div style={{ width: '100%', height: '80px', background: '#000', marginBottom: '8px', borderRadius: '4px', overflow: 'hidden', position: 'relative' }}>
                                                                                    {isVideo(subFileUrl) ? (<><video src={getCleanUrl(subFileUrl)} playsInline muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /><div style={{position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', color: 'white'}}>▶️</div></>) : <img src={getCleanUrl(subFileUrl)} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                                                                                </div>
                                                                                <button onClick={() => handleAdvancedDelete(studioRemoveUserObj.mobile, folder.folderName, sub.name, subFileUrl)} style={{ background: 'transparent', color: '#c0392b', border: '1px solid #c0392b', padding: '3px 6px', borderRadius: '3px', cursor: 'pointer', fontSize: '10px', width: '100%' }}>Delete File</button>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                ) : <p style={{fontSize: '11px', color: '#aaa', margin: 0}}>Empty sub-folder.</p>}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ) : <p style={{ textAlign: 'center', color: '#7f8c8d', padding: '30px 0' }}>No folders uploaded for this user yet.</p>}
                            </div>
                        )}
                    </div>
                )}

                {/* 🔴 TAB: BOOKING LEADS (THE ESCROW SYSTEM) */}
                {activeTab === 'LEADS' && (
                    <div className="view-section">
                        <div className="section-header" style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
                            <h2 style={{margin: 0, color: '#2c3e50', fontWeight: 'bold'}}>📅 Incoming Booking Leads</h2>
                            <button className="refresh-btn" style={{padding: '8px 15px', background: '#3498db', color: '#fff', border: 'none', borderRadius: '5px', cursor: 'pointer'}} onClick={fetchStudioBookings} disabled={fetchingBookings}>
                                {fetchingBookings ? '...' : '🔄 Refresh'}
                            </button>
                        </div>

                        {fetchingBookings ? (
                            <p style={{ textAlign: 'center', color: '#888', marginTop: '30px' }}>Loading incoming leads...</p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px', marginTop: '20px' }}>
                                {studioBookings.length > 0 ? studioBookings.map((booking, idx) => {
                                    
                                    // Status Badge Logic
                                    let statusColor = '#f1c40f'; // Pending
                                    let statusText = 'Pending Your Proposal';
                                    if(booking.status === 'Pending Payment') { statusColor = '#e67e22'; statusText = 'Awaiting 30% User Payment'; }
                                    if(booking.status === 'Confirmed' || booking.status === 'Accepted') { statusColor = '#2ecc71'; statusText = 'DEAL CLOSED - Contact Revealed'; }
                                    if(booking.status === 'Declined') { statusColor = '#e74c3c'; statusText = 'Cancelled / Expired'; }

                                    // Masking Logic
                                    const isRevealed = booking.status === 'Confirmed' || booking.status === 'Accepted';
                                    const maskedMobile = booking.mobile ? `+91 ********${booking.mobile.slice(-2)}` : 'N/A';
                                    const displayMobile = isRevealed ? booking.mobile : maskedMobile;
                                    const displayEmail = isRevealed ? (booking.email || 'N/A') : '*****@***.com';

                                    return (
                                        <div key={idx} style={{ background: '#fff', borderRadius: '15px', padding: '20px', borderLeft: `5px solid ${statusColor}`, boxShadow: '0 4px 15px rgba(0,0,0,0.05)', position: 'relative' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                                                <div>
                                                    <h3 style={{ color: '#2c3e50', margin: 0, fontSize: '18px' }}>{booking.type}</h3>
                                                    <p style={{ color: '#7f8c8d', margin: '5px 0 0 0', fontSize: '13px' }}>Received on: {new Date(booking.createdAt).toLocaleDateString()}</p>
                                                </div>
                                                <span style={{ fontSize: '12px', fontWeight: 'bold', color: statusColor, background: `${statusColor}22`, padding: '5px 10px', borderRadius: '8px', textAlign: 'right' }}>
                                                    {statusText}
                                                </span>
                                            </div>
                                            
                                            <div style={{ background: '#f8f9fa', padding: '15px', borderRadius: '8px', marginBottom: '15px', display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
                                                <div>
                                                    <p style={{ margin: '0 0 5px 0', fontSize: '12px', color: '#95a5a6' }}>Client Name</p>
                                                    <p style={{ margin: 0, fontWeight: 'bold', color: '#34495e' }}>{booking.name}</p>
                                                </div>
                                                <div>
                                                    <p style={{ margin: '0 0 5px 0', fontSize: '12px', color: '#95a5a6' }}>Contact Number</p>
                                                    <p style={{ margin: 0, fontWeight: 'bold', color: isRevealed ? '#27ae60' : '#e74c3c' }}>
                                                        {displayMobile} {isRevealed && '📞'}
                                                    </p>
                                                </div>
                                                <div>
                                                    <p style={{ margin: '0 0 5px 0', fontSize: '12px', color: '#95a5a6' }}>Email ID</p>
                                                    <p style={{ margin: 0, fontWeight: 'bold', color: '#34495e' }}>{displayEmail}</p>
                                                </div>
                                            </div>

                                            {/* Action Buttons */}
                                            {booking.status === 'Pending' && (
                                                <button onClick={() => setActiveProposalBooking(booking)} style={{ background: '#3498db', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
                                                    📝 Send Custom Proposal
                                                </button>
                                            )}

                                            {booking.status === 'Confirmed' && (
                                                <div style={{ background: '#e8f8f5', border: '1px solid #2ecc71', color: '#27ae60', padding: '10px', borderRadius: '8px', fontSize: '13px', fontWeight: 'bold' }}>
                                                    ✅ You have received ₹{booking.proposal?.advanceAmount} in your Wallet. You can now contact the client to proceed with the work!
                                                </div>
                                            )}
                                        </div>
                                    );
                                }) : (
                                    <div style={{ textAlign: 'center', padding: '40px 20px', color: '#888' }}>
                                        <div style={{ fontSize: '40px', marginBottom: '10px' }}>📭</div>
                                        <h3>No Booking Leads Yet</h3>
                                        <p style={{ fontSize: '13px' }}>Keep uploading quality content to your feed to attract clients!</p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* 🔴 TAB 2: UPLOAD CLIENT DATA */}
                {activeTab === 'UPLOAD' && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>📤 Upload Client Data</h2></div>
                        
                        {/* 🔥 NAYA: Top Level Main Switch (Normal vs Smart) */}
                        <div style={{ display: 'flex', gap: '10px', maxWidth: '600px', margin: '0 auto 25px', background: '#f8f9fa', padding: '5px', borderRadius: '12px', border: '1px solid #ddd' }}>
                            <button type="button" onClick={() => setUploadType('NORMAL')} style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', fontWeight: 'bold', cursor: 'pointer', transition: '0.3s', background: uploadType === 'NORMAL' ? '#3498db' : 'transparent', color: uploadType === 'NORMAL' ? '#fff' : '#555', boxShadow: uploadType === 'NORMAL' ? '0 4px 10px rgba(52, 152, 219, 0.3)' : 'none' }}>
                                📁 Normal Gallery
                            </button>
                            <button type="button" onClick={() => setUploadType('SELECTION')} style={{ flex: 1, padding: '12px', borderRadius: '8px', border: 'none', fontWeight: 'bold', cursor: 'pointer', transition: '0.3s', background: uploadType === 'SELECTION' ? '#8e44ad' : 'transparent', color: uploadType === 'SELECTION' ? '#fff' : '#555', boxShadow: uploadType === 'SELECTION' ? '0 4px 10px rgba(142, 68, 173, 0.3)' : 'none' }}>
                                ✨ Smart Album
                            </button>
                        </div>

                        <div className="update-creation-container" style={{ maxWidth: '600px', margin: '0 auto', borderTop: uploadType === 'SELECTION' ? '4px solid #8e44ad' : 'none' }}>
                            
                            {/* Show Active Mode Indicator */}
                            {uploadType === 'SELECTION' && (
                                <div style={{ background: '#f5eef8', padding: '10px', borderRadius: '8px', border: '1px dashed #8e44ad', fontSize: '12px', color: '#8e44ad', fontWeight: 'bold', marginBottom: '20px' }}>
                                    ✨ Smart Album Mode Active. User can select photos.
                                </div>
                            )}
                            {uploadType === 'SELECTION' && (
                                <div style={{ background: '#f5eef8', padding: '15px', borderRadius: '8px', marginBottom: '20px' }}>
                                    <h4 style={{ margin: '0 0 10px 0', color: '#8e44ad' }}>📸 Smart Album Configuration</h4>
                                    <p style={{ fontSize: '11px', color: '#555', margin: '0 0 15px 0' }}>The client will receive an email link. They will go through a multi-phase selection process. You can set limits to charge for extra photo selections automatically.</p>
                                    
                                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                                        <div style={{ flex: '1 1 120px' }}>
                                            <label style={{ fontSize: '11px', fontWeight: 'bold' }}>Number of Sheets Allowed</label>
                                            <input type="number" value={selectionForm.sheetLimit} onChange={e => setSelectionForm({...selectionForm, sheetLimit: e.target.value})} className="custom-admin-input" style={{ marginTop: '5px', padding: '8px' }} />
                                        </div>
                                        <div style={{ flex: '1 1 120px' }}>
                                            <label style={{ fontSize: '11px', fontWeight: 'bold' }}>Images per Sheet</label>
                                            <input type="number" value={selectionForm.imagesPerSheet} onChange={e => setSelectionForm({...selectionForm, imagesPerSheet: e.target.value})} className="custom-admin-input" style={{ marginTop: '5px', padding: '8px' }} />
                                        </div>
                                        <div style={{ flex: '1 1 120px' }}>
                                            <label style={{ fontSize: '11px', fontWeight: 'bold', color: '#e67e22' }}>Cost per Extra Sheet (₹)</label>
                                            <input type="number" value={selectionForm.costPerExtraSheet} onChange={e => setSelectionForm({...selectionForm, costPerExtraSheet: e.target.value})} className="custom-admin-input" style={{ marginTop: '5px', padding: '8px', border: '1px solid #f39c12' }} />
                                        </div>
                                        <div style={{ flex: '1 1 120px' }}>
                                            <label style={{ fontSize: '11px', fontWeight: 'bold' }}>Selection Phases</label>
                                            <select value={selectionForm.totalPhases} onChange={e => setSelectionForm({...selectionForm, totalPhases: e.target.value})} className="custom-admin-input" style={{ marginTop: '5px', padding: '8px' }}>
                                                <option value="1">1 Phase (Direct Final)</option>
                                                <option value="2">2 Phases (Shortlist &gt; Final)</option>
                                                <option value="3">3 Phases (Recommended)</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div style={{ marginTop: '10px', padding: '8px', background: '#fff', borderRadius: '5px', border: '1px dashed #ccc', fontSize: '11px', color: '#333' }}>
                                        <strong>Math Check:</strong> Client can select max <strong>{Number(selectionForm.sheetLimit) * Number(selectionForm.imagesPerSheet)}</strong> images for free.
                                    </div>
                                </div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                                
                                <div style={{ position: 'relative' }}>
                                    <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#333' }}>Client Mobile</label>
                                    <input 
                                        type="number" 
                                        placeholder="10-Digit Number" 
                                        value={clientMobile} 
                                        onChange={handleMobileChange}
                                        onFocus={() => setShowMobileSuggestions(true)} 
                                        onBlur={() => setTimeout(() => setShowMobileSuggestions(false), 200)}
                                        className="custom-admin-input" style={{color: '#000', fontWeight: 'bold'}}
                                    />
                                    {showMobileSuggestions && clientMobile && filteredMobileSuggestions.length > 0 && (
                                        <ul style={{ position: 'absolute', top: '100%', left: 0, width: '100%', background: '#fff', border: '1px solid #ccc', maxHeight: '150px', overflowY: 'auto', zIndex: 10, padding: 0, listStyle: 'none', borderRadius: '5px', boxShadow: '0 4px 10px rgba(0,0,0,0.15)' }}>
                                            {filteredMobileSuggestions.map((c, idx) => (
                                                <li key={idx} onMouseDown={() => {
                                                    setClientMobile(c.mobile);
                                                    setClientName(c.name || 'Client');
                                                    setClientEmail(c.email || '');
                                                    setShowMobileSuggestions(false);
                                                }} style={{ padding: '10px', borderBottom: '1px solid #eee', cursor: 'pointer', color: '#000', fontWeight: '500' }}>
                                                    📞 <strong>{c.mobile}</strong> - <span style={{color: '#2980b9'}}>{c.name}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                                
                                <div>
                                    <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#333' }}>Client Name {selectedClient && <span style={{color: '#2ecc71', fontSize: '11px'}}>(Auto-filled)</span>}</label>
                                    <input type="text" placeholder="Full Name" value={clientName} onChange={(e) => setClientName(e.target.value)} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, () => handleUpload(false))} />
                                </div>

                                <div>
                                    <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#333' }}>Client Email (For Notification) {clientEmail && selectedClient && <span style={{color: '#2ecc71', fontSize: '11px'}}>(Auto-filled)</span>}</label>
                                    <input type="email" placeholder="example@email.com (Optional)" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, () => handleUpload(false))} />
                                    <p style={{fontSize:'11px', color:'#777', margin:'3px 0 0 0'}}>We will send a notification to this email once data is uploaded.</p>
                                </div>
                                
                                <div style={{ background: '#ebf5fb', padding: '15px', borderRadius: '8px', border: '1px solid #bce0fd', position: 'relative' }}>
                                    <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#2b5876' }}>📂 Folder Name</label>
                                    <p style={{ fontSize: '11px', color: '#555', margin: '5px 0 10px 0' }}>Type to select existing or create new.</p>
                                    <input 
                                        type="text" 
                                        placeholder="e.g., Wedding, Pre-Wedding" 
                                        value={folderName} 
                                        onChange={(e) => { setFolderName(e.target.value); setShowFolderSuggestions(true); }} 
                                        onFocus={() => setShowFolderSuggestions(true)} 
                                        onBlur={() => setTimeout(() => setShowFolderSuggestions(false), 200)} 
                                        className="custom-admin-input" style={{color: '#000', fontWeight: '500'}}
                                        onKeyDown={(e) => handleKeyDown(e, () => handleUpload(false))}
                                    />
                                    {(!folderName || folderName.trim() === '') && (
                                        <div style={{ marginTop: '8px', fontSize: '12px', color: '#e67e22', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                            <span>⚠️</span> Default folder "Stranger Photography" will be used.
                                        </div>
                                    )}

                                    {showFolderSuggestions && existingFolders.length > 0 && (
                                        <ul style={{ position: 'absolute', top: '100%', left: 0, width: '100%', background: '#fff', border: '1px solid #ccc', maxHeight: '150px', overflowY: 'auto', zIndex: 10, padding: 0, listStyle: 'none', borderRadius: '5px', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}>
                                            {filteredFolderSuggestions.map((folder, idx) => (
                                                <li key={idx} onMouseDown={() => { setFolderName(folder); setShowFolderSuggestions(false); }} style={{ padding: '10px', borderBottom: '1px solid #eee', cursor: 'pointer', color: '#000', fontWeight: 'bold' }}>
                                                    📁 <strong>{folder}</strong>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                    
                                    <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <input type="checkbox" id="useDateFolder" checked={useDateFolder} onChange={(e) => setUseDateFolder(e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                                        <label htmlFor="useDateFolder" style={{ fontSize: '12px', color: '#333', cursor: 'pointer', fontWeight: 'bold' }}>🗓️ Save inside Today's Date Sub-Folder</label>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', gap: '15px', background: '#fffdf5', padding: '15px', borderRadius: '8px', border: '1px solid #f1c40f' }}>
                                    <div style={{ flex: 1 }}>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#d4ac0d' }}>⏳ Expiry (Days)</label>
                                        <input type="number" placeholder="e.g. 30 (0 = Never)" value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} className="custom-admin-input" style={{marginTop:'5px', color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, () => handleUpload(false))} />
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#d4ac0d' }}>📥 Max Downloads</label>
                                        <input type="number" placeholder="e.g. 3 (0 = Unlimited)" value={downloadLimit} onChange={(e) => setDownloadLimit(e.target.value)} className="custom-admin-input" style={{marginTop:'5px', color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, () => handleUpload(false))} />
                                    </div>
                                </div>

                                <div style={{ border: '2px dashed #ccc', padding: '20px', borderRadius: '10px', textAlign: 'center', background: '#f9f9f9' }}>
                                    <label style={{ fontWeight: 'bold', display: 'block', marginBottom: '15px', color: '#444' }}>📁 Upload Media (Smart Structuring)</label>
                                    
                                    <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
                                        <button type="button" onClick={() => document.getElementById('file-input-field').click()} style={{ background: '#3498db', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                                            📄 Select Specific Files
                                        </button>
                                        <button type="button" onClick={() => document.getElementById('folder-input-field').click()} style={{ background: '#8e44ad', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                                            🗂️ Select Entire Folder
                                        </button>
                                    </div>
                                    <p style={{ fontSize: '11px', color: '#777', margin: '0 0 15px 0' }}>Tip: Select a root folder (e.g. 'Wedding') and we'll automatically detect its sub-folders (Haldi, Mehndi)!</p>

                                    <input id="file-input-field" type="file" multiple accept="image/*,video/*" onChange={(e) => handleFileChange(e, false)} style={{ display: 'none' }} />
                                    {/* ✅ THE MAGIC DIRECTORY ATTRIBUTE */}
                                    <input id="folder-input-field" type="file" webkitdirectory="true" directory="true" multiple onChange={(e) => handleFileChange(e, true)} style={{ display: 'none' }} />
                                    
                                    {files.length > 0 && (
                                        <div style={{ marginTop: '15px', display: 'flex', justifyContent: 'center', gap: '15px', flexWrap: 'wrap' }}>
                                            <div style={{ background: '#e8f8f5', border: '1px solid #2ecc71', color: '#27ae60', padding: '5px 15px', borderRadius: '20px', fontSize: '13px', fontWeight: 'bold' }}>
                                                📸 Photos: {fileStats.photos}
                                            </div>
                                            <div style={{ background: '#fdedec', border: '1px solid #e74c3c', color: '#c0392b', padding: '5px 15px', borderRadius: '20px', fontSize: '13px', fontWeight: 'bold' }}>
                                                🎥 Videos: {fileStats.videos}
                                            </div>
                                            {fileStats.subFolders > 0 && (
                                                <div style={{ background: '#f5eef8', border: '1px solid #9b59b6', color: '#8e44ad', padding: '5px 15px', borderRadius: '20px', fontSize: '13px', fontWeight: 'bold' }}>
                                                    📂 Folders: {fileStats.subFolders}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* ✅ SMART PER-FILE PROGRESS & RETRY BLOCK (CLIENT UPLOAD) */}
                                {(loading || (pendingResumeState && !loading && uploadSpeed.includes('failures'))) && (() => {
                                    let successCount = 0;
                                    let failCount = 0;
                                    let pendingCount = 0;
                                    const failedFilesList = [];
                                    
                                    files.forEach(f => {
                                        const prog = fileProgressMap[f.name];
                                        const isAlreadyDone = pendingResumeState?.uploadedFiles?.includes(f.name);
                                        
                                        if (prog === 100 || isAlreadyDone) successCount++;
                                        else if (prog === -1) { failCount++; failedFilesList.push(f.name); }
                                        else pendingCount++;
                                    });

                                    return (
                                        <div style={{ background: '#fff', padding: '15px', borderRadius: '8px', border: '1px solid #ddd', boxShadow: '0 2px 10px rgba(0,0,0,0.05)' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px', fontWeight: 'bold', color: '#2c3e50' }}>
                                                <span>{uploadProgress === 100 ? 'Saving to Database...' : `Cloud Upload... ${uploadProgress}%`}</span>
                                                <span style={{ color: '#3498db' }}>{uploadSpeed}</span>
                                            </div>
                                            <div style={{ width: '100%', background: '#eee', borderRadius: '10px', height: '12px', overflow: 'hidden' }}>
                                                <div style={{ width: `${uploadProgress}%`, background: 'linear-gradient(90deg, #3498db, #2ecc71)', height: '100%', transition: 'width 0.3s ease' }}></div>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', fontSize: '12px', fontWeight: 'bold' }}>
                                                <span style={{ color: '#f1c40f' }}>{uploadStats}</span>
                                                <span style={{ color: '#e67e22' }}>⏳ {uploadETA}</span>
                                            </div>
                                            
                                            {/* 🔄 LIVE ACTION TEXT */}
                                            {liveActionText && loading && (
                                                <div style={{ marginTop: '10px', padding: '8px', background: '#f5f6fa', borderRadius: '5px', fontSize: '11px', color: '#2c3e50', borderLeft: '3px solid #3498db', fontWeight: 'bold' }}>
                                                    🔄 {liveActionText}
                                                </div>
                                            )}

                                            {/* 📊 SUCCESS / FAIL STATS */}
                                            <div style={{ display: 'flex', gap: '10px', marginTop: '15px' }}>
                                                <div style={{ flex: 1, background: '#e8f8f5', border: '1px solid #2ecc71', color: '#27ae60', padding: '8px', borderRadius: '6px', textAlign: 'center', fontSize: '11px', fontWeight: 'bold' }}>✅ {successCount} Uploaded</div>
                                                <div style={{ flex: 1, background: '#fdedec', border: '1px solid #e74c3c', color: '#c0392b', padding: '8px', borderRadius: '6px', textAlign: 'center', fontSize: '11px', fontWeight: 'bold' }}>❌ {failCount} Failed</div>
                                                <div style={{ flex: 1, background: '#ebf5fb', border: '1px solid #3498db', color: '#2980b9', padding: '8px', borderRadius: '6px', textAlign: 'center', fontSize: '11px', fontWeight: 'bold' }}>⏳ {pendingCount} Queued</div>
                                            </div>

                                            {/* 🛑 FAILURES RETRY ACTION */}
                                            {failCount > 0 && !loading && (
                                                <div style={{ background: '#fdf2e9', padding: '15px', borderRadius: '8px', marginTop: '15px', border: '1px dashed #e67e22', textAlign: 'center' }}>
                                                    <p style={{ margin: '0 0 10px 0', color: '#d35400', fontWeight: 'bold', fontSize: '13px' }}>⚠️ Some files failed to upload</p>
                                                    <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
                                                        <button onClick={() => handleUpload(false)} style={{ background: '#e67e22', color: '#fff', padding: '8px 15px', border: 'none', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>🔄 Retry Failed Files</button>
                                                        <button onClick={() => alert(`FAILED FILES:\n\n${failedFilesList.join('\n')}`)} style={{ background: 'transparent', color: '#e74c3c', textDecoration: 'underline', border: 'none', padding: '8px 15px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>👁️ View List</button>
                                                    </div>
                                                </div>
                                            )}
                                            
                                            {/* 🛑 Stop Upload Button */}
                                            {loading && (
                                                <div style={{ textAlign: 'center', marginTop: '15px' }}>
                                                    <button onClick={handleStopUpload} style={{ background: 'rgba(231, 76, 60, 0.1)', color: '#e74c3c', border: '1px solid #e74c3c', padding: '6px 15px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', transition: '0.2s' }}>
                                                        🛑 Stop Upload
                                                    </button>
                                                </div>
                                            )}
                                            
                                            <div style={{marginTop: '15px', maxHeight: '200px', overflowY: 'auto', borderTop: '1px solid #eee', paddingTop: '10px'}}>
                                                <p style={{fontSize: '11px', color: '#888', fontWeight: 'bold', margin: '0 0 10px 0'}}>PER FILE UPLOAD STATUS:</p>
                                                {files.map((f, i) => {
                                                    const fileProg = fileProgressMap[f.name] || (pendingResumeState?.uploadedFiles?.includes(f.name) ? 100 : 0);
                                                    let statusColor = '#f39c12'; 
                                                    let statusText = '⏳ Queued';
                                                    
                                                    if (fileProg > 0 && fileProg < 100) {
                                                        statusColor = '#3498db'; 
                                                        statusText = `🚀 ${fileProg}%`;
                                                    } else if (fileProg === 100) {
                                                        statusColor = '#2ecc71'; 
                                                        statusText = '✅ Done';
                                                    } else if (fileProg === -1) {
                                                        statusColor = '#e74c3c'; 
                                                        statusText = '❌ Failed';
                                                    }

                                                    return (
                                                        <div key={i} style={{ padding: '8px', background: '#fff', marginBottom: '5px', borderRadius: '6px', border: '1px solid #eee', fontSize: '11px', color: '#444', position: 'relative', overflow: 'hidden' }}>
                                                            {/* Background Live Loading Bar */}
                                                            <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', width: `${fileProg === -1 ? 100 : fileProg}%`, background: fileProg === 100 ? 'rgba(46, 204, 113, 0.15)' : (fileProg === -1 ? 'rgba(231, 76, 60, 0.15)' : 'rgba(52, 152, 219, 0.15)'), transition: 'width 0.3s ease', zIndex: 0 }}></div>
                                                            
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative', zIndex: 1 }}>
                                                                <div style={{width: '70%', display: 'flex', flexDirection: 'column'}}>
                                                                    <span style={{whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: fileProg > 0 ? 'bold' : 'normal', color: fileProg === -1 ? '#e74c3c' : '#444'}}>
                                                                        📄 {f.name}
                                                                    </span>
                                                                    {f.customSubFolder && (
                                                                        <span style={{fontSize: '9px', color: '#888', marginTop: '2px'}}>📂 {f.customSubFolder}</span>
                                                                    )}
                                                                </div>
                                                                <span style={{ color: statusColor, fontWeight: 'bold', background: '#fff', padding: '2px 6px', borderRadius: '4px', border: `1px solid ${statusColor}` }}>
                                                                    {statusText}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    );
                                })()}
                                
                                <button onClick={() => handleUpload(false)} disabled={loading} className="global-update-btn" style={{ width: '100%', padding: '15px', fontSize: '16px', background: loading ? '#95a5a6' : (uploadType === 'SELECTION' ? '#8e44ad' : '#2ecc71'), cursor: loading ? 'not-allowed' : 'pointer' }}>
                                    {loading ? 'Uploading to Cloud...' : (uploadType === 'SELECTION' ? '✨ Upload Selection Project & Email Client' : '🚀 Upload Folder & Notify Client')}
                                </button>
                            </div>
                        </div>

                        {/* ✅ UPLOAD HISTORY SECTION (SEARCH & SHOW MORE) */}
                        <div className="update-creation-container" style={{ maxWidth: '600px', margin: '30px auto 0', background: '#fff', border: '1px solid #ddd', borderRadius: '15px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '2px solid #f5f6fa', paddingBottom: '10px' }}>
                                <h3 style={{ margin: 0, color: '#2c3e50', fontSize: '16px' }}>📜 Recent Uploads</h3>
                                <input
                                    type="text"
                                    placeholder="🔍 Search history..."
                                    value={uploadLogSearch}
                                    onChange={(e) => setUploadLogSearch(e.target.value)}
                                    style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #ccc', fontSize: '12px', width: '150px', outline: 'none' }}
                                />
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
    {(() => {
        // 🔥 ULTIMATE FIX: Fetching Real History directly from Backend Wallet Logs
        const uploadHistory = (studioProfile?.wallet?.history || []).filter(item => item.type === 'upload');
        const filteredLogs = uploadHistory.filter(log => 
            log.action.toLowerCase().includes(uploadLogSearch.toLowerCase()) || 
            (log.amount && log.amount.toLowerCase().includes(uploadLogSearch.toLowerCase()))
        );

        if (filteredLogs.length === 0) return <p style={{ textAlign: 'center', color: '#999', fontSize: '12px', padding: '10px 0' }}>No upload history found.</p>;

        return (
            <>
                {filteredLogs.slice(0, uploadLogLimit).map((log, idx) => {
                    // 🔍 DEBUG: Log check karo ki amount sahi hai ya nahi
                    const folderNameFromLog = log.amount ? log.amount.replace(/📁 |📂 /g, '').trim() : null;
                    
                    // 🔍 DEBUG: Check karo ki mySelections mein project hai ya nahi
                    const associatedProject = mySelections.find(s => s.folderName === folderNameFromLog);
                    if (!associatedProject) {
                        console.log("Searching for project:", folderNameFromLog, "Found:", !!associatedProject);
                    }

                    return (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: '#f8f9fa', borderRadius: '8px', borderLeft: '4px solid #8e44ad', boxShadow: '0 2px 5px rgba(0,0,0,0.02)' }}>
                            <div>
                                <p style={{ margin: '0 0 4px 0', fontSize: '13px', fontWeight: 'bold', color: '#2c3e50' }}>{log.action}</p>
                                <p style={{ margin: 0, fontSize: '11px', color: '#7f8c8d' }}>🕒 {log.date}</p>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '5px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    {log.amount && (
                                        <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#8e44ad', background: 'rgba(142, 68, 173, 0.1)', border: '1px solid rgba(142, 68, 173, 0.2)', padding: '5px 10px', borderRadius: '6px' }}>
                                            {log.amount}
                                        </div>
                                    )}
                                    
                                    {/* 🔥 EDIT BUTTON (Dikhna chahiye agar project mil gaya) */}
                                    {associatedProject && (
                                        <button 
                                            onClick={() => {
                                                setPreviewProject(associatedProject);
                                                setIsEditMode(true);
                                                setEditDraftImages([...associatedProject.images]);
                                                setAlbumIsFrozen(associatedProject.isFrozen || false);
                                            }} 
                                            style={{ background: '#f39c12', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '5px', fontSize: '10px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 2px 4px rgba(243, 156, 18, 0.3)' }}
                                        >
                                            ✏️ Edit Folder
                                        </button>
                                    )}
                                </div>
                                {log.report && log.report.failed > 0 && (
                                    <button onClick={() => generateFailedReportPDF(log)} style={{ background: '#e74c3c', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 2px 4px rgba(231,76,60,0.3)' }}>
                                        📄 Download Error Report
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
                {filteredLogs.length > uploadLogLimit && (
                    <button onClick={() => setUploadLogLimit(prev => prev + 5)} style={{ width: '100%', marginTop: '10px', background: '#ecf0f1', color: '#34495e', border: 'none', padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', transition: '0.3s' }}>
                        Show More 👇
                    </button>
                )}
            </>
        );
    })()}
</div>
                        </div>

                    </div>
                )}

                {/* 🔴 TAB: SELECTION PROJECTS */}
                {activeTab === 'SELECTION_PROJECTS' && (
                    <div className="view-section">
                        <div className="section-header" style={{display: 'flex', justifyContent: 'space-between'}}>
                            <h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>✨ Smart Album Selections</h2>
                            <button className="refresh-btn" onClick={fetchStudioSelections} disabled={fetchingSelections} style={{background:'#8e44ad', color:'white', border:'none', padding:'8px 15px', borderRadius:'5px', cursor:'pointer'}}>
                                {fetchingSelections ? 'Refreshing...' : '🔄 Refresh Status'}
                            </button>
                        </div>
                        <p style={{fontSize: '13px', color: '#666', marginBottom: '20px'}}>Track which clients have selected photos for their albums. Download final lists or share access.</p>

                        <div className="data-table-container">
                            <table className="admin-table">
                                <thead>
                                    <tr><th>Project Details</th><th>Client</th><th>Selection Progress</th><th>Extra Amount</th><th>Actions</th></tr>
                                </thead>
                                <tbody>
                                    {mySelections.map((sel, i) => {
                                        const totalImgs = sel.allImages ? sel.allImages.length : 0;
                                        const selectedImgs = sel.images ? sel.images.filter(img => img.status === 'selected').length : 0;
                                        return (
                                            <tr key={i}>
                                                <td>
                                                    <strong>{sel.folderName}</strong>
                                                    <div style={{fontSize:'10px', color:'#777', marginTop:'3px'}}>Created: {new Date(sel.createdAt).toLocaleDateString()}</div>
                                                    
                                                    {/* ✅ NEW: SHOW DELIVERY DATE & EDIT BUTTON IF COMPLETED */}
                                                    {sel.status === 'Completed' && sel.expectedDeliveryDate && (
                                                        <div style={{fontSize:'11px', color:'#27ae60', marginTop:'8px', fontWeight:'bold', background: '#e8f8f5', padding: '5px', borderRadius: '4px', display: 'inline-block'}}>
                                                            🚚 Delivery: {new Date(sel.expectedDeliveryDate).toLocaleDateString()}
                                                            <span onClick={() => {
                                                                const days = window.prompt("Update Expected Delivery (in DAYS from today):", "25");
                                                                if (days && !isNaN(days)) {
                                                                    axios.post(`${API_BASE}/update-album-delivery-date`, { projectId: sel._id, newDaysToAdd: days }, { headers: { 'Authorization': `Bearer ${getValidToken()}` }}).then(() => { alert("✅ Date Updated & Reminders Reset!"); fetchStudioSelections(); });
                                                                }
                                                            }} style={{cursor:'pointer', marginLeft:'10px', color:'#3498db', textDecoration: 'underline'}}>✏️ Edit</span>
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    <span style={{fontWeight: 'bold'}}>{sel.clientMobile}</span>
                                                    
                                                    {/* ✅ NEW: FAMILY COLLAB BADGE (Shows Nicknames) */}
                                                    {sel.familyMembers && sel.familyMembers.length > 0 && (
                                                        <div style={{marginTop: '8px', background: '#fcf3cf', border: '1px dashed #f39c12', padding: '6px', borderRadius: '6px', fontSize: '10px', color: '#d35400'}}>
                                                            <strong style={{fontSize: '11px'}}>👨‍👩‍👧‍👦 Family Collab Active</strong><br/>
                                                            {sel.familyMembers.length} Members Invited:
                                                            <div style={{marginTop: '3px', color: '#555', fontWeight: 'bold'}}>
                                                                {sel.familyMembers.map(f => f.nickname || f.mobile).join(', ')}
                                                            </div>
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    <span style={{background: sel.status === 'Completed' ? '#2ecc71' : (sel.status === 'Pending' ? '#f1c40f' : '#3498db'), color: '#fff', padding: '3px 8px', borderRadius: '15px', fontSize: '11px', fontWeight: 'bold'}}>
                                                        {sel.status}
                                                    </span>
                                                    <div style={{fontSize:'11px', marginTop:'5px'}}>Phase: {sel.currentPhase} / {sel.totalPhases}</div>
                                                    <div style={{fontSize:'11px', color:'#8e44ad'}}><strong>{selectedImgs}</strong> of {totalImgs} picked</div>
                                                </td>
                                                <td>
                                                <strong style={{color: sel.extraAmountToPay > 0 ? '#e74c3c' : '#2ecc71'}}>₹{sel.extraAmountToPay || 0}</strong>
                                                {sel.extraAmountToPay > 0 && <div style={{fontSize:'10px', color: sel.isPaid ? '#2ecc71' : '#e74c3c'}}>{sel.isPaid ? 'Paid' : 'Unpaid'}</div>}
                                                
                                                {/* ✅ SPLIT ALBUM DETAILS INDICATOR */}
                                                {sel.splitCompleted && sel.splitDetails?.hasSplit && (
                                                    <div style={{ marginTop: '5px', background: '#fdf2e9', border: '1px dashed #e67e22', padding: '5px', borderRadius: '5px', fontSize: '9px', color: '#d35400', fontWeight: 'bold' }}>
                                                        📘 Main: {sel.splitDetails.album1Count} Pics<br/>
                                                        📙 Mini: {sel.splitDetails.album2Count} Pics
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                                <button onClick={() => handleMagicLogin(sel)} style={{background:'#34495e', color:'white', border:'none', padding:'6px 10px', borderRadius:'4px', fontSize:'11px', cursor:'pointer', fontWeight: 'bold'}}>👁️ Preview Data</button>
                                                
                                                <button onClick={() => handleDeleteSelectionProject(sel._id)} style={{background:'#e74c3c', color:'white', border:'none', padding:'6px 10px', borderRadius:'4px', fontSize:'11px', cursor:'pointer', fontWeight: 'bold'}}>🗑️ Delete</button>
                                                
                                                {/* ✅ SMART DOWNLOAD LOGIC BASED ON STATUS */}
                                                {sel.status === 'Confirmed' || (sel.status === 'Completed' && !isSplitWindowActive(sel)) ? (
                                                    <button onClick={() => startSmartDownload(sel)} disabled={downloadManager.active && downloadManager.projectId === sel._id} style={{background: (downloadManager.active && downloadManager.projectId === sel._id) ? '#bdc3c7' : '#2ecc71', color:'white', border:'none', padding:'6px 10px', borderRadius:'4px', fontSize:'11px', cursor:'pointer', fontWeight: 'bold'}}>
                                                        {downloadManager.active && downloadManager.projectId === sel._id ? 'Downloading...' : '📥 Download ZIP'}
                                                    </button>
                                                ) : (sel.status === 'Submitted' || sel.status === 'Split Mode') ? (
                                                    <button disabled style={{background:'#95a5a6', color:'white', border:'none', padding:'6px 10px', borderRadius:'4px', fontSize:'10px', cursor:'not-allowed', fontWeight: 'bold'}}>
                                                        ⏳ Locked (Client Splitting...)
                                                    </button>
                                                ) : null}
                                            </td>
                                        </tr>
                                        );
                                    })}
                                    {mySelections.length === 0 && !fetchingSelections && (
                                        <tr><td colSpan="5" style={{textAlign:'center', color:'#888', padding:'20px'}}>No Smart Selections created yet. Start uploading in Selection Mode!</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* 🔴 TAB 3: FEED MANAGEMENT */}
                {activeTab === 'FEED' && studioProfile.isFeedApproved && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>🌟 Feed Management</h2></div>
                        <div className="update-creation-container" style={{ maxWidth: '600px', margin: '0 auto', textAlign:'center' }}>
                            <div style={{background: '#fffdf5', border: '1px solid #f1c40f', padding: '20px', borderRadius: '10px', marginBottom: '25px'}}>
                                <h3 style={{color: '#d4ac0d', marginTop: 0}}>Grow Your Audience</h3>
                                <p style={{color:'#555', fontSize: '14px', lineHeight: '1.5'}}>
                                    Upload your best shots (images or short 1-min clips) here. These will be randomly featured on Snevio's main public trending page!
                                </p>
                            </div>
                            
                            {/* ✅ PREMIUM DRAG & DROP ZONE FOR FEED */}
                            <div 
                                onDragOver={handleFeedDragOver}
                                onDragLeave={handleFeedDragLeave}
                                onDrop={handleFeedDrop}
                                style={{ 
                                    border: isDragging ? '2px dashed #2ecc71' : '2px dashed #d4af37', 
                                    padding: '40px 20px', 
                                    borderRadius: '15px', 
                                    background: isDragging ? 'rgba(46, 204, 113, 0.1)' : '#fafafa', 
                                    transition: 'all 0.3s ease',
                                    cursor: 'pointer',
                                    position: 'relative'
                                }}
                                onClick={() => document.getElementById('feed-hidden-input').click()}
                            >
                                <div style={{ fontSize: '50px', marginBottom: '10px', animation: isDragging ? 'bounce 1s infinite' : 'none' }}>📥</div>
                                <h3 style={{ color: isDragging ? '#27ae60' : '#8e6b1e', margin: '0 0 10px 0' }}>
                                    {isDragging ? 'Drop Files Here!' : 'Drag & Drop Media Here'}
                                </h3>
                                <p style={{ color: '#888', fontSize: '13px', margin: 0 }}>or click to browse files from your device</p>
                                
                                <input 
                                    id="feed-hidden-input" 
                                    type="file" 
                                    multiple 
                                    accept="image/*,video/mp4,video/mov" 
                                    onChange={(e) => processFeedFiles(Array.from(e.target.files))} 
                                    style={{ display: 'none' }}
                                />
                            </div>

                            {/* ✅ NEW: FEED DETAILS FORM WITH CUSTOM EXPIRY LOGIC */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px', marginTop: '20px', textAlign: 'left', background: '#fff', padding: '20px', borderRadius: '15px', border: '1px solid #eee' }}>
                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>📝 Post Description / Caption</label>
                                    <textarea rows="2" value={feedDescription} onChange={(e) => setFeedDescription(e.target.value)} className="custom-admin-input" placeholder="Write a catchy caption detailing the shot..." style={{marginTop: '5px', width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', color: '#000', fontWeight: '500'}}></textarea>
                                </div>
                                <div style={{ display: 'flex', gap: '15px', flexWrap: 'wrap' }}>
                                    <div style={{ flex: 1, minWidth: '150px' }}>
                                        <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>🗂️ Select Feed Category</label>
                                        <select value={feedCategory} onChange={(e) => setFeedCategory(e.target.value)} className="custom-admin-input" style={{marginTop: '5px', width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', background: '#fff', color: '#000', fontWeight: 'bold'}}>
                                            <option value="trending">🔥 Trending Now</option>
                                            <option value="viral">🚀 Viral Content</option>
                                        </select>
                                    </div>
                                    <div style={{ flex: 1, minWidth: '150px' }}>
                                        <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>💰 Booking Price (₹)</label>
                                        <input type="number" value={feedPrice} onChange={(e) => setFeedPrice(e.target.value)} className="custom-admin-input" placeholder="e.g. 15000" style={{marginTop: '5px', width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', color: '#000', fontWeight: '500'}} />
                                    </div>

                                    {/* ✅ FOMO Expiry Logic Input */}
                                    <div style={{ flex: '1 1 100%' }}>
                                        <label style={{fontWeight:'bold', fontSize:'13px', color: '#d4ac0d'}}>⏳ Limited Time Offer Expiry</label>
                                        
                                        <select 
                                            value={feedExpiryType} 
                                            onChange={(e) => setFeedExpiryType(e.target.value)} 
                                            className="custom-admin-input" 
                                            style={{marginTop: '5px', width: '100%', padding: '10px', borderRadius: '8px', border: '1px dashed #f1c40f', background: '#fffdf5', cursor: 'pointer', color: '#000', fontWeight: 'bold'}}
                                        >
                                            <option value="permanent">♾️ Permanent (No Expiry)</option>
                                            <option value="12">⏳ 12 Hours</option>
                                            <option value="24">⏳ 24 Hours (1 Day)</option>
                                            <option value="72">⏳ 72 Hours (3 Days)</option>
                                            <option value="168">⏳ 1 Week</option>
                                            <option value="custom">✍️ Custom Hours</option>
                                        </select>

                                        {feedExpiryType === 'custom' && (
                                            <input 
                                                type="number" 
                                                value={customExpiryHours} 
                                                onChange={(e) => setCustomExpiryHours(e.target.value)} 
                                                className="custom-admin-input" 
                                                placeholder="Enter exact hours (e.g., 48)" 
                                                style={{marginTop: '10px', width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', color: '#000', fontWeight: '500'}} 
                                            />
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* ✅ LIVE MEDIA PREVIEW GRID FOR FEED */}
                            {feedPreviews.length > 0 && (
                                <div style={{ marginTop: '20px', background: '#fff', padding: '15px', borderRadius: '15px', border: '1px solid #eee' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                                        <span style={{ fontWeight: 'bold', color: '#333' }}>Selected Media ({feedPreviews.length})</span>
                                        <div style={{ display: 'flex', gap: '10px', fontSize: '11px', fontWeight: 'bold' }}>
                                            <span style={{ background: '#e8f8f5', color: '#27ae60', padding: '4px 10px', borderRadius: '10px' }}>📸 {fileStats.feedPhotos} Photos</span>
                                            <span style={{ background: '#fdedec', color: '#c0392b', padding: '4px 10px', borderRadius: '10px' }}>🎥 {fileStats.feedVideos} Videos</span>
                                        </div>
                                    </div>

                                    <div style={{ display: 'flex', gap: '15px', overflowX: 'auto', paddingBottom: '10px' }}>
                                        {feedPreviews.map((preview, idx) => (
                                            <div key={idx} style={{ position: 'relative', minWidth: '100px', height: '100px', borderRadius: '10px', overflow: 'hidden', border: '1px solid #ddd', background: '#000', flexShrink: 0 }}>
                                                <button 
                                                    onClick={(e) => { e.stopPropagation(); removeFeedFile(idx); }} 
                                                    style={{ position: 'absolute', top: '5px', right: '5px', background: 'rgba(231, 76, 60, 0.9)', color: '#fff', border: 'none', borderRadius: '50%', width: '22px', height: '22px', fontSize: '10px', cursor: 'pointer', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                                >
                                                    ✖
                                                </button>
                                                {preview.type.startsWith('video/') ? (
                                                    <>
                                                        <video src={preview.url} playsInline muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.8 }} />
                                                        <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', color: '#fff', fontSize: '20px' }}>▶️</div>
                                                    </>
                                                ) : (
                                                    <img src={preview.url} alt={preview.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* ✅ PER-FILE PROGRESS BLOCK (FEED UPLOAD) */}
                            {loading && (
                                <div style={{ background: '#fff', padding: '15px', borderRadius: '8px', border: '1px solid #ddd', marginTop: '20px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px', fontWeight: 'bold', color: '#2c3e50' }}>
                                        <span>Publishing... {uploadProgress}%</span>
                                        <span style={{ color: '#d4af37' }}>{uploadSpeed}</span>
                                    </div>
                                    <div style={{ width: '100%', background: '#eee', borderRadius: '10px', height: '12px', overflow: 'hidden' }}>
                                        <div style={{ width: `${uploadProgress}%`, background: 'linear-gradient(90deg, #f1c40f, #d4af37)', height: '100%', transition: 'width 0.3s ease' }}></div>
                                    </div>
                                    <div style={{ textAlign: 'center', marginTop: '10px', fontSize: '12px', color: '#e67e22', fontWeight: 'bold' }}>
                                        ⏳ {uploadETA}
                                    </div>

                                    <div style={{marginTop: '15px', maxHeight: '150px', overflowY: 'auto', borderTop: '1px solid #eee', paddingTop: '10px'}}>
                                        <p style={{fontSize: '11px', color: '#888', fontWeight: 'bold', margin: '0 0 10px 0'}}>PER FILE UPLOAD STATUS:</p>
                                        {feedFiles.map((f, i) => (
                                            <div key={i} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px', background: '#fdfbf7', marginBottom: '5px', borderRadius: '4px', fontSize: '10px', color: '#444'}}>
                                                <span style={{width: '60%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'}}>📄 {f.name}</span>
                                                <span style={{color: uploadProgress >= ((i+1)/feedFiles.length)*100 ? '#2ecc71' : '#f39c12', fontWeight: 'bold'}}>
                                                    {uploadProgress >= ((i+1)/feedFiles.length)*100 ? '✅ Uploaded' : '⏳ Queued...'}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            
                            <button onClick={() => handleUpload(true)} disabled={loading} className="global-update-btn" style={{ width: '100%', padding: '15px', marginTop:'20px', background: loading ? '#bdc3c7' : 'linear-gradient(135deg, #d4af37, #f1c40f)', color:'#000', fontSize: '16px', fontWeight: 'bold', border: 'none', cursor: loading ? 'not-allowed' : 'pointer' }}>
                                {loading ? 'Uploading to Cloud Server...' : '🔥 Upload to Global Feed'}
                            </button>
                        </div>

                        {/* ✅ FEED ANALYTICS DISPLAY */}
                        <div className="update-creation-container" style={{ maxWidth: '900px', margin: '30px auto', background: '#f8f9fa' }}>
                            <h3 style={{ color: '#2c3e50', borderBottom: '2px solid #eee', paddingBottom: '10px', textAlign: 'left' }}>📊 My Feed Analytics</h3>
                            {fetchingFeed ? (
                                <p style={{ color: '#888', textAlign: 'center', marginTop: '20px' }}>Loading your feed posts...</p>
                            ) : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '15px', marginTop: '20px' }}>
                                    {myFeedPosts.length > 0 ? myFeedPosts.map((post, idx) => (
                                        <div key={idx} style={{ background: '#fff', borderRadius: '10px', overflow: 'hidden', boxShadow: '0 4px 10px rgba(0,0,0,0.1)', position: 'relative' }}>
                                            {/* Views Counter Overlay */}
                                            <div style={{ position: 'absolute', top: '10px', left: '10px', background: 'rgba(0,0,0,0.7)', color: '#fff', padding: '4px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', zIndex: 10 }}>
                                                👁️ {post.views || 0} Views
                                            </div>
                                            <div style={{ height: '180px', background: '#000', position: 'relative' }}>
                                                {post.fileType === 'video' ? (
                                                    <>
                                                        <video src={getCleanUrl(post.file)} playsInline muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                        <div style={{ position: 'absolute', top: '10px', right: '10px', background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: '10px', padding: '2px 6px', borderRadius: '10px' }}>🎥</div>
                                                    </>
                                                ) : (
                                                    <img src={getCleanUrl(post.file)} alt="Feed" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                )}
                                            </div>
                                            <div style={{ padding: '12px', textAlign: 'left' }}>
                                                <p style={{ margin: '0 0 5px 0', fontSize: '12px', fontWeight: 'bold', color: post.feedCategory === 'trending' ? '#e74c3c' : '#3498db' }}>{post.feedCategory === 'trending' ? '🔥 Trending' : '🚀 Viral'}</p>
                                                <p style={{ margin: 0, fontSize: '11px', color: '#777', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{post.description}</p>
                                                <p style={{ margin: '8px 0', fontSize: '14px', color: '#27ae60', fontWeight: 'bold' }}>₹{post.price}</p>
                                                {/* Timer/Expiry Tag */}
                                                <div style={{ background: post.expiryDate ? '#fdf2e9' : '#ebf5fb', color: post.expiryDate ? '#e67e22' : '#2980b9', padding: '5px', borderRadius: '5px', fontSize: '10px', fontWeight: 'bold', textAlign: 'center' }}>
                                                    {post.expiryDate ? `⏳ Expires: ${new Date(post.expiryDate).toLocaleString()}` : '♾️ Permanent Post'}
                                                </div>
                                            </div>
                                        </div>
                                    )) : (
                                        <p style={{ color: '#888', fontSize: '13px', gridColumn: '1 / -1', textAlign: 'center', padding: '20px 0' }}>You haven't uploaded any public feed posts yet.</p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* 🔴 TAB 6: LONG MEDIA / CINEMATIC UPLOAD */}
                {activeTab === 'LONG_UPLOAD' && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>🎬 Cinematic & Long Video Upload</h2></div>
                        <p style={{fontSize: '13px', color: '#666', marginBottom: '20px'}}>Upload large videos directly to client's account. System will extract audio, link YouTube, and send SMS/Email notifications automatically.</p>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
                            
                            {/* 👤 TOP ROW: CLIENT ASSIGNMENT */}
                            <div className="update-creation-container" style={{ flex: '1 1 100%', margin: 0, borderTop: '4px solid #f39c12', display: 'flex', flexWrap: 'wrap', gap: '15px', background: '#fffdf5' }}>
                                <div style={{ flex: '1 1 200px', position: 'relative' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#d35400' }}>👤 Assign to Client Mobile</label>
                                    <input 
                                        type="number" placeholder="10-Digit Number" value={clientMobile} onChange={handleMobileChange}
                                        onFocus={() => setShowMobileSuggestions(true)} onBlur={() => setTimeout(() => setShowMobileSuggestions(false), 200)}
                                        className="custom-admin-input" style={{marginTop: '5px', border: '1px solid #f39c12'}}
                                    />
                                    {showMobileSuggestions && clientMobile && filteredMobileSuggestions.length > 0 && (
                                        <ul style={{ position: 'absolute', top: '100%', left: 0, width: '100%', background: '#fff', border: '1px solid #ccc', maxHeight: '150px', overflowY: 'auto', zIndex: 10, padding: 0, listStyle: 'none', borderRadius: '5px', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}>
                                            {filteredMobileSuggestions.map((c, idx) => (
                                                <li key={idx} onMouseDown={() => { setClientMobile(c.mobile); setClientName(c.name || 'Client'); setClientEmail(c.email || ''); setShowMobileSuggestions(false); }} style={{ padding: '10px', borderBottom: '1px solid #eee', cursor: 'pointer', color: '#333' }}>
                                                    📞 <strong>{c.mobile}</strong> - {c.name}
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                                <div style={{ flex: '1 1 200px' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>Client Name {selectedClient && <span style={{color: '#2ecc71'}}>(Auto)</span>}</label>
                                    <input type="text" placeholder="Full Name" value={clientName} onChange={(e) => setClientName(e.target.value)} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                </div>
                                <div style={{ flex: '1 1 200px' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>Client Email {selectedClient && <span style={{color: '#2ecc71'}}>(Auto)</span>}</label>
                                    <input type="email" placeholder="For Instant Link Delivery" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                </div>
                                <div style={{ flex: '1 1 200px', position: 'relative' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#444' }}>📂 Target Folder Name</label>
                                    <input type="text" placeholder="e.g. Wedding Cinematic" value={folderName} onChange={(e) => { setFolderName(e.target.value); setShowFolderSuggestions(true); }} onFocus={() => setShowFolderSuggestions(true)} onBlur={() => setTimeout(() => setShowFolderSuggestions(false), 200)} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                    {showFolderSuggestions && existingFolders.length > 0 && (
                                        <ul style={{ position: 'absolute', top: '100%', left: 0, width: '100%', background: '#fff', border: '1px solid #ccc', maxHeight: '150px', overflowY: 'auto', zIndex: 10, padding: 0, listStyle: 'none', borderRadius: '5px' }}>
                                            {filteredFolderSuggestions.map((folder, idx) => (
                                                <li key={idx} onMouseDown={() => { setFolderName(folder); setShowFolderSuggestions(false); }} style={{ padding: '10px', borderBottom: '1px solid #eee', cursor: 'pointer', color: '#333' }}>📁 <strong>{folder}</strong></li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            </div>

                            {/* LEFT COLUMN: FORM DETAILS */}
                            <div className="update-creation-container" style={{ flex: '1 1 350px', margin: 0, borderTop: '4px solid #3498db' }}>
                                <h3 style={{ margin: '0 0 15px 0', color: '#2c3e50' }}>📝 Video & Subscription Details</h3>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                                    <div>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#7f8c8d' }}>Video Title</label>
                                        <input type="text" placeholder="e.g. Royal Rajput Wedding Highlight" value={longMediaForm.title} onChange={(e) => setLongMediaForm({...longMediaForm, title: e.target.value})} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                    </div>

                                    {/* YOUTUBE LINK INPUT */}
                                    <div style={{ background: '#fdf2e9', padding: '10px', borderRadius: '8px', borderLeft: '4px solid #e67e22' }}>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#d35400' }}>🔗 Real YouTube Link (Unlisted)</label>
                                        <input type="url" placeholder="Paste your Unlisted YouTube link here" value={longMediaForm.ytLink} onChange={(e) => setLongMediaForm({...longMediaForm, ytLink: e.target.value})} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                    </div>

                                    {/* ✅ NEW: SUBSCRIPTION & FREE TIME LOGIC */}
                                    <div style={{ background: '#e8f8f5', padding: '10px', borderRadius: '8px', borderLeft: '4px solid #1abc9c' }}>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#16a085' }}>⏳ Free Access Time (Hours)</label>
                                        <input type="number" placeholder="e.g. 24 (Leave 0 for always free)" value={longMediaForm.freeHours} onChange={(e) => setLongMediaForm({...longMediaForm, freeHours: e.target.value})} className="custom-admin-input" style={{marginTop: '5px', marginBottom: '10px'}}/>
                                        
                                        <div style={{ display: 'flex', gap: '10px' }}>
                                            <div style={{ flex: 1 }}>
                                                <label style={{ fontSize: '11px', fontWeight: 'bold', color: '#16a085' }}>Monthly Charge (₹)</label>
                                                <input type="number" placeholder="e.g. 199" value={longMediaForm.monthlyPrice} onChange={(e) => setLongMediaForm({...longMediaForm, monthlyPrice: e.target.value})} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                            </div>
                                            <div style={{ flex: 1 }}>
                                                <label style={{ fontSize: '11px', fontWeight: 'bold', color: '#16a085' }}>Yearly Charge (₹)</label>
                                                <input type="number" placeholder="e.g. 999" value={longMediaForm.yearlyPrice} onChange={(e) => setLongMediaForm({...longMediaForm, yearlyPrice: e.target.value})} className="custom-admin-input" style={{marginTop: '5px'}}/>
                                            </div>
                                        </div>
                                        <p style={{fontSize: '10px', color: '#7f8c8d', margin: '5px 0 0 0'}}>Users can watch free for the specified time, then must buy a plan.</p>
                                    </div>

                                    <div>
                                        <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#7f8c8d' }}>Category</label>
                                        <select value={longMediaForm.category} onChange={(e) => setLongMediaForm({...longMediaForm, category: e.target.value})} className="custom-admin-input" style={{marginTop: '5px'}}>
                                            <option value="Wedding Highlight">Wedding Highlight</option>
                                            <option value="Pre-Wedding">Pre-Wedding Song</option>
                                        </select>
                                    </div>
                                </div>
                            </div>

                            {/* RIGHT COLUMN: PREVIEW & UPLOAD ACTION */}
                            <div className="update-creation-container" style={{ flex: '1 1 350px', margin: 0, background: '#f8f9fa', border: '1px dashed #bdc3c7' }}>
                                <h3 style={{ margin: '0 0 15px 0', color: '#2c3e50' }}>📺 Media Upload Mode</h3>
                                
                                {/* 🔥 NEW: The Smart Toggle Switch */}
                                <div style={{ display: 'flex', gap: '10px', marginBottom: '15px', background: '#fff', padding: '5px', borderRadius: '8px', border: '1px solid #ccc' }}>
                                    <button 
                                        type="button" 
                                        onClick={() => { setUploadMode('AUDIO'); setLongMediaFile(null); setLongMediaPreview(''); document.getElementById('long-video-upload').value = ''; }} 
                                        style={{ flex: 1, padding: '10px', borderRadius: '5px', border: 'none', fontWeight: 'bold', cursor: 'pointer', background: uploadMode === 'AUDIO' ? '#2ecc71' : 'transparent', color: uploadMode === 'AUDIO' ? '#fff' : '#777', transition: '0.3s' }}
                                    >
                                        🎵 Upload Audio Only (.mp3)
                                    </button>
                                    <button 
                                        type="button" 
                                        onClick={() => { setUploadMode('VIDEO'); setLongMediaFile(null); setLongMediaPreview(''); document.getElementById('long-video-upload').value = ''; }} 
                                        style={{ flex: 1, padding: '10px', borderRadius: '5px', border: 'none', fontWeight: 'bold', cursor: 'pointer', background: uploadMode === 'VIDEO' ? '#e74c3c' : 'transparent', color: uploadMode === 'VIDEO' ? '#fff' : '#777', transition: '0.3s' }}
                                    >
                                        🎥 Upload Video (Max 500MB)
                                    </button>
                                </div>

                                {!longMediaPreview ? (
                                    <div style={{ height: '150px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#ecf0f1', borderRadius: '10px', cursor: 'pointer', border: '2px dashed #95a5a6' }} onClick={() => document.getElementById('long-video-upload').click()}>
                                        <span style={{ fontSize: '40px' }}>{uploadMode === 'AUDIO' ? '🎵' : '📁'}</span>
                                        <p style={{ margin: '10px 0 0 0', fontWeight: 'bold', color: '#34495e', textAlign: 'center' }}>
                                            {uploadMode === 'AUDIO' ? 'Select Extracted Audio (.mp3, .wav)' : 'Select Original Video with Audio'}
                                        </p>
                                        
                                        {/* 🛑 500MB CRASH PROTECTOR LOGIC HERE */}
                                        <input 
                                            id="long-video-upload" 
                                            type="file" 
                                            accept={uploadMode === 'AUDIO' ? "audio/*" : "video/mp4,video/mov"} 
                                            style={{ display: 'none' }} 
                                            onChange={(e) => { 
                                                const file = e.target.files[0]; 
                                                if(file) { 
                                                    // 500MB Check (500 * 1024 * 1024 bytes = 524288000 bytes)
                                                    if (uploadMode === 'VIDEO' && file.size > 524288000) {
                                                        alert("🚨 WARNING: Video is larger than 500MB! Your server will crash.\n\nPlease switch to 'Upload Audio Only' mode and provide the MP3 file instead.");
                                                        e.target.value = ''; 
                                                        return;
                                                    }
                                                    setLongMediaFile(file); 
                                                    setLongMediaPreview(URL.createObjectURL(file)); 
                                                } 
                                            }}
                                        />
                                    </div>
                                ) : (
                                    <div style={{ position: 'relative', width: '100%', borderRadius: '10px', overflow: 'hidden', background: '#000', boxShadow: '0 5px 15px rgba(0,0,0,0.2)' }}>
                                        {uploadMode === 'VIDEO' ? (
                                            <video src={longMediaPreview} controls style={{ width: '100%', height: 'auto', maxHeight: '250px', display: 'block' }} />
                                        ) : (
                                            <div style={{ height: '150px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#2ecc71', background: '#1a1a2e' }}>
                                                <span style={{ fontSize: '30px' }}>🎧</span>
                                                <p style={{ marginTop: '10px', fontWeight: 'bold', fontSize: '14px' }}>Audio Selected ({ (longMediaFile.size / (1024 * 1024)).toFixed(2) } MB)</p>
                                                <p style={{ margin: '5px 0 0 0', fontSize: '11px', color: '#aaa' }}>Ready for lightning fast upload! ⚡</p>
                                            </div>
                                        )}
                                        <button onClick={() => { setLongMediaFile(null); setLongMediaPreview(''); document.getElementById('long-video-upload').value = ''; }} style={{ position: 'absolute', top: '10px', right: '10px', background: '#e74c3c', color: '#fff', border: 'none', borderRadius: '5px', padding: '5px 10px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold', zIndex: 10 }} disabled={isLongUploading}>✖ Remove</button>
                                    </div>
                                )}

                                {/* PROGRESS & ACTION BUTTON */}
                                {isLongUploading && (
                                    <div style={{ marginTop: '20px', padding: '15px', background: '#ebf5fb', borderRadius: '8px', border: '1px solid #3498db' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', fontSize: '13px', fontWeight: 'bold' }}>
                                            <span style={{color: '#2980b9'}}>🚀 {uploadSpeed || 'Calculating...'}</span>
                                            <span style={{color: '#e67e22'}}>⏳ {uploadETA || 'Calculating...'}</span>
                                        </div>
                                        <div style={{ width: '100%', height: '10px', background: '#ccc', borderRadius: '10px', overflow: 'hidden' }}>
                                            <div style={{ width: `${uploadProgress}%`, height: '100%', background: '#3498db', transition: 'width 0.3s' }}></div>
                                        </div>
                                        <p style={{ textAlign: 'center', fontSize: '11px', marginTop: '8px', color: '#555', fontWeight: 'bold' }}>Uploading: {uploadProgress}%</p>
                                    </div>
                                )}

                                <button 
                                    disabled={isLongUploading || !longMediaFile || !longMediaForm.title || !longMediaForm.ytLink}
                                    onClick={async () => {
                                        if(!clientMobile || clientMobile.length !== 10) return alert("Please assign to a valid 10-digit client mobile number!");
                                        if(!folderName) return alert("Please provide a Target Folder Name!");

                                        setIsLongUploading(true);
                                        setUploadProgress(0); setUploadSpeed('Starting...'); setUploadETA('Calculating...');
                                        
                                        // 1. Extract YouTube ID
                                        let extractedYtId = "";
                                        try {
                                            const urlObj = new URL(longMediaForm.ytLink);
                                            extractedYtId = urlObj.searchParams.get("v") || urlObj.pathname.split('/').pop();
                                        } catch(e) {
                                            alert("Invalid YouTube Link!"); setIsLongUploading(false); return;
                                        }

                                        let startTime = Date.now(); let lastTime = startTime; let lastLoaded = 0;

                                        try {
                                            const fd = new FormData();
                                            fd.append('videoFile', longMediaFile);
                                            // 2. Upload to Server (Audio Extraction)
                                            const extractRes = await axios.post(`${API_BASE}/upload-split-video`, fd, {
                                                headers: { 'Authorization': `Bearer ${getValidToken()}` },
                                                onUploadProgress: (progressEvent) => {
                                                    const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
                                                    setUploadProgress(percentCompleted);
                                                    const currentTime = Date.now();
                                                    if ((currentTime - lastTime) / 1000 > 0.5) { 
                                                        const speedBps = (progressEvent.loaded - lastLoaded) / ((currentTime - lastTime) / 1000);
                                                        setUploadSpeed(`${(speedBps / (1024 * 1024)).toFixed(2)} MB/s`);
                                                        const secs = (progressEvent.total - progressEvent.loaded) / speedBps;
                                                        setUploadETA(secs > 60 ? `${Math.floor(secs / 60)}m left` : `${Math.floor(secs)}s left`);
                                                        lastLoaded = progressEvent.loaded; lastTime = currentTime;
                                                    }
                                                }
                                            });

                                            if(extractRes.data.success) {
                                                setUploadSpeed('Linking to Client DB...'); setUploadETA('Sending Notification...');
                                                
                                                // 3. Format String and Save to DB (Triggers Email/SMS Automatically!)
                                                const cinematicMediaString = `CINEMATIC::${extractedYtId}::${extractRes.data.data.audioCloudUrl}::${longMediaForm.freeHours || 0}::${longMediaForm.monthlyPrice || 0}::${longMediaForm.yearlyPrice || 0}`;
                                                
                                                const payload = {
                                                    mobile: clientMobile,
                                                    name: clientName || 'Client',
                                                    type: 'USER',
                                                    folderName: folderName.trim(),
                                                    subFolderName: '', 
                                                    email: clientEmail,
                                                    addedBy: user.mobile,
                                                    fileUrls: [cinematicMediaString] 
                                                };

                                                const dbRes = await axios.post(`${API_BASE}/admin-add-user-cloud`, payload, {
                                                    headers: { 'Authorization': `Bearer ${getValidToken()}` }
                                                });

                                                if(dbRes.data.success) {
                                                    alert(`✅ Success!\nCinematic Video saved to DB.\nSubscription Plans Applied.`);
                                                    setLongMediaFile(null); setLongMediaPreview('');
                                                    setLongMediaForm({ title: '', description: '', category: 'Wedding Highlight', customPrice: '', ytLink: '' });
                                                    setClientMobile(''); setClientName(''); setClientEmail(''); setFolderName('');
                                                    fetchClients(); // Refresh Dashboard List
                                                } else {
                                                    alert("❌ Database Error: " + dbRes.data.message);
                                                }
                                            } else {
                                                alert("❌ Extraction Failed: " + extractRes.data.message);
                                            }
                                        } catch (error) {
                                            alert(`❌ Upload Error: ${error.response?.data?.message || error.message}`);
                                        } finally {
                                            setIsLongUploading(false); setUploadProgress(0); setUploadSpeed(''); setUploadETA('');
                                        }
                                    }}
                                    className="global-update-btn" 
                                    style={{ width: '100%', marginTop: '20px', padding: '15px', fontSize: '16px', background: (isLongUploading || !longMediaFile || !longMediaForm.title || !longMediaForm.ytLink) ? '#bdc3c7' : '#2ecc71', cursor: (isLongUploading || !longMediaFile || !longMediaForm.title || !longMediaForm.ytLink) ? 'not-allowed' : 'pointer' }}
                                >
                                    {isLongUploading ? '🚀 Uploading & Linking...' : '📤 Link to Client & Notify'}
                                </button>
                            </div>

                        </div>
                    </div>
                )}
                

                {/* 🔴 TAB 4: REVENUE (LIVE MONETIZATION UPDATE) */}
                {/* 🎯 TAB: EVENT QR & AI FACE */}
                {activeTab === 'EVENT_QR' && (
                    <div style={{ padding: '20px', width: '100%', maxWidth: '1100px', margin: '0 auto', boxSizing: 'border-box' }}>
                        <div style={{ marginBottom: '25px' }}>
                            <h2 style={{ color: '#111827', margin: '0 0 5px 0' }}>📸 Event QR & AI Face</h2>
                            <p style={{ color: '#6b7280', fontSize: '13px', margin: 0 }}>Create QR sessions, upload event photos, and notify registered guests.</p>
                        </div>

                        {/* 1. CREATE EVENT QR FORM */}
                        <div style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '16px', boxShadow: '0 4px 20px rgba(0,0,0,0.06)', padding: '24px', marginBottom: '25px', width: '100%', boxSizing: 'border-box' }}>
                            <h3 style={{ color: '#111827', margin: '0 0 15px 0', fontSize: '16px' }}>Create Event QR</h3>
                            <form onSubmit={createQrSession}>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Event Title</label>
                                    <input type="text" required value={qrEventForm.title} onChange={(e) => setQrEventForm({ ...qrEventForm, title: e.target.value })} placeholder="e.g. Sharma Wedding Reception" style={qrInputStyle} {...qrFocusHandlers} />
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Expiry Date</label>
                                    <input type="date" required value={qrEventForm.expiresAt} onChange={(e) => setQrEventForm({ ...qrEventForm, expiresAt: e.target.value })} style={qrInputStyle} {...qrFocusHandlers} />
                                </div>
                                <div style={{ marginBottom: '15px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Max Downloads per Guest</label>
                                    <input type="number" min="1" value={qrEventForm.maxDownloads} onChange={(e) => setQrEventForm({ ...qrEventForm, maxDownloads: e.target.value })} style={qrInputStyle} {...qrFocusHandlers} />
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Event Visibility</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <button type="button" onClick={() => setQrEventForm({ ...qrEventForm, isPublic: false })} style={{ flex: 1, padding: '9px 8px', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', background: qrEventForm.isPublic ? '#f3f4f6' : 'linear-gradient(135deg, #F59E0B, #D97706)', color: qrEventForm.isPublic ? '#374151' : '#ffffff', border: `1px solid ${qrEventForm.isPublic ? '#e5e7eb' : '#D97706'}` }}>🔒 Private (QR Only)</button>
                                        <button type="button" onClick={() => setQrEventForm({ ...qrEventForm, isPublic: true })} style={{ flex: 1, padding: '9px 8px', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', background: qrEventForm.isPublic ? 'linear-gradient(135deg, #F59E0B, #D97706)' : '#f3f4f6', color: qrEventForm.isPublic ? '#ffffff' : '#374151', border: `1px solid ${qrEventForm.isPublic ? '#D97706' : '#e5e7eb'}` }}>🌍 Public (Live Discovery)</button>
                                    </div>
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Venue Name / Address</label>
                                    <input type="text" value={qrEventForm.venueName} onChange={(e) => setQrEventForm({ ...qrEventForm, venueName: e.target.value })} placeholder="e.g. Brilliant Convention Centre, Indore" style={qrInputStyle} {...qrFocusHandlers} />
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Google Maps URL (optional — auto-fills GPS)</label>
                                    <input type="text" value={qrEventForm.mapsUrl} onChange={(e) => {
                                        const url = e.target.value;
                                        const m = url.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/) || url.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*)/);
                                        setQrEventForm(prev => ({ ...prev, mapsUrl: url, latitude: m ? m[1] : prev.latitude, longitude: m ? m[2] : prev.longitude }));
                                    }} placeholder="Paste Google Maps link here" style={qrInputStyle} {...qrFocusHandlers} />
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                    <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Exact Location (GPS) — optional</label>
                                    <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                        <style>{`@keyframes qrSpin { to { transform: rotate(360deg); } }`}</style>
                                        <button type="button" onClick={pinQrLocation} disabled={isLocating} style={{ padding: '8px 14px', background: '#ffffff', color: '#15803d', border: '1px solid #15803d', borderRadius: '10px', fontWeight: 'bold', fontSize: '12px', cursor: isLocating ? 'wait' : 'pointer', opacity: isLocating ? 0.7 : 1, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            {isLocating && <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '2px solid rgba(21,128,61,0.3)', borderTopColor: '#15803d', borderRadius: '50%', animation: 'qrSpin 0.8s linear infinite' }} />}
                                            {isLocating ? 'Detecting location...' : '📍 Use Current Location'}
                                        </button>
                                        {qrEventForm.locationPinned && qrBadge('rgba(21,128,61,0.1)', '#15803d', 'rgba(21,128,61,0.35)', 'Location Pinned ✓')}
                                    </div>
                                    {locationError && <div style={{ color: '#b91c1c', fontSize: '11px', marginBottom: '8px' }}>{locationError}</div>}
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={qrEventForm.latitude} onChange={(e) => setQrEventForm({ ...qrEventForm, latitude: e.target.value, locationPinned: false })} placeholder="Latitude" style={{ ...qrInputStyle, flex: 1 }} {...qrFocusHandlers} />
                                        <input type="text" value={qrEventForm.longitude} onChange={(e) => setQrEventForm({ ...qrEventForm, longitude: e.target.value, locationPinned: false })} placeholder="Longitude" style={{ ...qrInputStyle, flex: 1 }} {...qrFocusHandlers} />
                                    </div>
                                </div>
                                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                                    <div style={{ flex: 1, minWidth: '140px' }}>
                                        <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>Start Date & Time</label>
                                        <input type="datetime-local" value={qrEventForm.startTime} onChange={(e) => setQrEventForm({ ...qrEventForm, startTime: e.target.value })} style={qrInputStyle} {...qrFocusHandlers} />
                                    </div>
                                    <div style={{ flex: 1, minWidth: '140px' }}>
                                        <label style={{ display: 'block', color: '#4b5563', fontSize: '12px', marginBottom: '5px' }}>End Date & Time</label>
                                        <input type="datetime-local" value={qrEventForm.endTime} onChange={(e) => setQrEventForm({ ...qrEventForm, endTime: e.target.value })} style={qrInputStyle} {...qrFocusHandlers} />
                                    </div>
                                </div>
                                <button type="submit" disabled={qrLoading} style={{ ...qrGoldButtonStyle, opacity: qrLoading ? 0.6 : 1 }}>{qrLoading ? 'Creating...' : 'Create QR Session'}</button>
                            </form>
                        </div>

                        {/* 2. EVENT QR HISTORY TABLE */}
                        <div style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '16px', boxShadow: '0 4px 20px rgba(0,0,0,0.06)', padding: '24px', width: '100%', boxSizing: 'border-box' }}>
                        <h3 style={{ color: '#111827', fontSize: '16px', margin: '0 0 15px 0' }}>Event QR History</h3>

                        {/* Filter pills */}
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '15px' }}>
                            {['ALL', 'PENDING', 'UPLOADED', 'EXPIRED'].map((f) => (
                                <button key={f} onClick={() => setQrFilter(f)} style={{ padding: '7px 16px', borderRadius: '20px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', background: qrFilter === f ? 'linear-gradient(135deg, #F59E0B, #D97706)' : '#f3f4f6', color: qrFilter === f ? '#ffffff' : '#374151', border: `1px solid ${qrFilter === f ? '#D97706' : '#e5e7eb'}`, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                    {f === 'ALL' ? 'All' : f === 'PENDING' ? 'Pending Upload' : f === 'UPLOADED' ? 'Uploaded' : 'Expired'}
                                </button>
                            ))}
                        </div>

                        {qrFilteredSessions.length === 0 ? (
                            <p style={{ color: '#6b7280', fontSize: '13px' }}>No QR sessions found.</p>
                        ) : (
                            <div style={{ border: '1px solid #e5e7eb', borderRadius: '12px', overflowX: 'auto', minHeight: '220px' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px' }}>
                                    <thead>
                                        <tr style={{ background: '#f9fafb' }}>
                                            <th style={qrTableThStyle}>Event Name & Created</th>
                                            <th style={qrTableThStyle}>Upload Status</th>
                                            <th style={qrTableThStyle}>Guests Scanned</th>
                                            <th style={qrTableThStyle}>Expiry Status</th>
                                            <th style={qrTableThStyle}>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {qrFilteredSessions.map((session) => {
                                            const expired = session.isActive === false || new Date() > new Date(session.expiresAt);
                                            const photosUploaded = (session.uploadedPhotos || []).length;
                                            const guests = (session.registeredUsers || []).length;
                                            const notified = (session.registeredUsers || []).some(u => u.lastNotifiedAt || (u.reminderCount || 0) > 0);
                                            
                                            return (
                                                <tr key={session.sessionId} style={{ background: '#ffffff' }}>
                                                    <td style={qrTableTdStyle}>
                                                        <div style={{ color: '#111827', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>{session.title} {session.isPublic ? qrBadge('rgba(245,158,11,0.12)', '#B45309', 'rgba(245,158,11,0.4)', '🌍 Public') : qrBadge('rgba(107,114,128,0.1)', '#4b5563', 'rgba(107,114,128,0.35)', '🔒 Private')}</div>
                                                        <div style={{ color: '#6b7280', fontSize: '11px', marginTop: '3px' }}>Created {session.createdAt ? new Date(session.createdAt).toLocaleDateString() : '-'}</div>
                                                    </td>
                                                    <td style={qrTableTdStyle}>
                                                        <div>
                                                            {photosUploaded > 0
                                                                ? qrBadge('rgba(21,128,61,0.08)', '#15803d', 'rgba(21,128,61,0.35)', `Uploaded (${photosUploaded} Photos)`)
                                                                : qrBadge('rgba(245,158,11,0.1)', '#b45309', 'rgba(245,158,11,0.4)', 'Pending Upload')}
                                                        </div>
                                                        {notified && <div style={{ marginTop: '6px' }}>{qrBadge('rgba(29,78,216,0.08)', '#1d4ed8', 'rgba(29,78,216,0.35)', '🔔 Notified')}</div>}
                                                        
                                                    </td>
                                                    <td style={qrTableTdStyle}>{guests}</td>
                                                    <td style={qrTableTdStyle}>
                                                        <div>{qrBadge(expired ? 'rgba(220,38,38,0.08)' : 'rgba(21,128,61,0.08)', expired ? '#b91c1c' : '#15803d', expired ? 'rgba(220,38,38,0.35)' : 'rgba(21,128,61,0.35)', expired ? 'Expired' : 'Active')}</div>
                                                        <div style={{ color: '#6b7280', fontSize: '11px', marginTop: '3px' }}>Exp: {session.expiresAt ? new Date(session.expiresAt).toLocaleDateString() : '-'}</div>
                                                    </td>
                                                    <td style={qrTableTdStyle}>
                                                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                            <button onClick={() => setQrReadySession(session)} style={qrActionButtonStyle('#B45309')}>View QR</button>
                                                            <button onClick={() => openQrUploadModal(session)} style={qrActionButtonStyle('#15803d')}>Upload Photos</button>
                                                            <button onClick={() => notifyQrGuests(session.sessionId)} disabled={photosUploaded === 0} style={{ ...qrActionButtonStyle('#1d4ed8'), opacity: photosUploaded === 0 ? 0.4 : 1, cursor: photosUploaded === 0 ? 'not-allowed' : 'pointer' }}>Notify</button>
                                                            <button onClick={() => deleteQrSession(session.sessionId)} style={qrActionButtonStyle('#DC2626')}>Delete</button>
                                                        </div>
                                                        
                                                        {qrNotifyMsg[session.sessionId] && <div style={{ color: '#6b7280', fontSize: '11px', marginTop: '6px' }}>{qrNotifyMsg[session.sessionId]}</div>}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        </div>

                        {/* 🎯 UPLOAD MANAGER MODAL */}
                        {qrUploadModal && (
                            <div
                                onClick={() => { if (!qrUploadRunning) setQrUploadModal(null); }}
                                style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.45)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}
                            >
                                <div
                                    onClick={(e) => e.stopPropagation()}
                                    style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '20px', boxShadow: '0 20px 60px rgba(0,0,0,0.25)', width: '94%', maxWidth: '640px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
                                >
                                    <style>{`.qr-modal-btn { transition: all 0.25s ease; } .qr-modal-btn:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(245,158,11,0.35); border-color: #FFD700 !important; filter: brightness(1.12); } .qr-modal-btn:disabled { opacity: 0.5; cursor: not-allowed; transform: none !important; box-shadow: none !important; }`}</style>
                                    <div style={{ padding: '18px 24px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                                        <div>
                                            <h3 style={{ margin: 0, color: '#111827', fontSize: '17px' }}>📤 Upload Event Photos</h3>
                                            <p style={{ margin: '4px 0 0', color: '#6b7280', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '380px' }}>{qrUploadModal.title}</p>
                                        </div>
                                        {!qrUploadRunning && (
                                            <button onClick={() => setQrUploadModal(null)} style={{ background: 'none', border: 'none', fontSize: '22px', cursor: 'pointer', color: '#6b7280', lineHeight: 1 }}>✕</button>
                                        )}
                                    </div>

                                    <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
                                        {qrUploadDoneInfo && !qrUploadRunning ? (
                                            <div style={{ textAlign: 'center', padding: '16px 0 8px 0' }}>
                                                <div style={{ fontSize: '56px', marginBottom: '10px', filter: 'drop-shadow(0 6px 16px rgba(46,204,113,0.4))' }}>✅</div>
                                                <h3 style={{ color: '#111827', margin: '0 0 8px 0', fontSize: '20px' }}>Upload Successful!</h3>
                                                <p style={{ color: '#4b5563', fontSize: '13px', margin: '0 0 10px 0' }}>{qrUploadDoneInfo.count} Photos uploaded successfully to {qrUploadModal.title}</p>
                                                {qrUploadDoneInfo.notified && (
                                                    <div style={{ display: 'inline-block', background: 'rgba(21,128,61,0.1)', color: '#15803d', border: '1px solid rgba(21,128,61,0.35)', borderRadius: '20px', padding: '5px 14px', fontSize: '12px', fontWeight: 'bold', marginBottom: '14px' }}>🔔 Registered Guests Notified</div>
                                                )}
                                                {qrUploadFiles.some(f => f.status === 'failed') && (
                                                    <div style={{ marginBottom: '14px' }}>
                                                        <button className="qr-modal-btn" onClick={() => startQrUpload(true)} style={{ padding: '10px 18px', background: '#ffffff', color: '#B45309', border: '1px solid #B45309', borderRadius: '12px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>
                                                            Retry Failed ({qrUploadFiles.filter(f => f.status === 'failed').length})
                                                        </button>
                                                    </div>
                                                )}
                                                <button className="qr-modal-btn" onClick={() => { setQrUploadModal(null); fetchQrSessions(); }} style={{ width: '100%', padding: '14px', background: 'linear-gradient(135deg, #2ecc71, #27ae60)', color: '#ffffff', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '1px' }}>Done</button>
                                            </div>
                                        ) : (
                                            <>

                                        {!qrUploadRunning && (
                                            <div
                                                onDragOver={(e) => e.preventDefault()}
                                                onDrop={(e) => { e.preventDefault(); addQrUploadFiles(e.dataTransfer.files); }}
                                                style={{ border: '2px dashed #d1d5db', borderRadius: '12px', padding: '26px 16px', textAlign: 'center', background: '#f9fafb', marginBottom: '16px' }}
                                            >
                                                <div style={{ fontSize: '30px', marginBottom: '6px' }}>🖼️</div>
                                                <p style={{ margin: '0 0 12px', color: '#374151', fontSize: '13px', fontWeight: 'bold' }}>Drag & drop photos here</p>
                                                <button className="qr-modal-btn" onClick={() => qrUploadModalInputRef.current && qrUploadModalInputRef.current.click()} style={{ ...qrActionButtonStyle('#B45309'), padding: '8px 18px' }}>Select Photos</button>
                                                <input
                                                    ref={qrUploadModalInputRef}
                                                    type="file"
                                                    multiple
                                                    accept="image/*"
                                                    style={{ display: 'none' }}
                                                    onChange={(e) => { addQrUploadFiles(e.target.files); e.target.value = ''; }}
                                                />
                                            </div>
                                        )}

                                        {qrUploadFiles.length > 0 && (
                                            <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                                                <div style={{ flex: 1, background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 14px' }}>
                                                    <div style={{ color: '#111827', fontWeight: 'bold', fontSize: '18px' }}>{qrUploadFiles.length}</div>
                                                    <div style={{ color: '#6b7280', fontSize: '11px' }}>Total Files</div>
                                                </div>
                                                <div style={{ flex: 1, background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 14px' }}>
                                                    <div style={{ color: '#111827', fontWeight: 'bold', fontSize: '18px' }}>{formatQrBytes(qrUploadFiles.reduce((s, f) => s + f.size, 0))}</div>
                                                    <div style={{ color: '#6b7280', fontSize: '11px' }}>Total Size</div>
                                                </div>
                                            </div>
                                        )}

                                        {qrUploadFiles.length > 0 && (
                                            <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: '10px', marginBottom: '16px' }}>
                                                {qrUploadFiles.map((f) => (
                                                    <div key={f.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '10px 12px', borderBottom: '1px solid #f3f4f6' }}>
                                                        <div style={{ minWidth: 0, flex: 1 }}>
                                                            <div style={{ color: '#111827', fontSize: '13px', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{f.name}</div>
                                                            <div style={{ color: '#9ca3af', fontSize: '11px' }}>{formatQrBytes(f.size)}{f.error ? ` — ${f.error}` : ''}</div>
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                                            {f.status === 'done'
                                                                ? qrBadge('rgba(21,128,61,0.1)', '#15803d', 'rgba(21,128,61,0.35)', 'Done ✓')
                                                                : f.status === 'failed'
                                                                    ? qrBadge('rgba(220,38,38,0.1)', '#b91c1c', 'rgba(220,38,38,0.35)', 'Failed ✕')
                                                                    : f.status === 'uploading'
                                                                        ? qrBadge('rgba(29,78,216,0.1)', '#1d4ed8', 'rgba(29,78,216,0.35)', `Uploading ${f.size ? Math.round(((f.progressBytes || 0) / f.size) * 100) : 0}%`)
                                                                        : qrBadge('rgba(107,114,128,0.1)', '#4b5563', 'rgba(107,114,128,0.35)', 'Queued')}
                                                            {!qrUploadRunning && (f.status === 'queued' || f.status === 'failed') && (
                                                                <button onClick={() => removeQrUploadFile(f.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', fontSize: '14px', padding: 0 }}>✕</button>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                        )}

                        {qrUploadRunning && (
                            <div style={{ marginBottom: '16px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#374151', fontSize: '12px', marginBottom: '6px', flexWrap: 'wrap', gap: '6px' }}>
                                    <span style={{ fontWeight: 'bold' }}>{qrUploadStats.percent}% — {qrUploadStats.done} / {qrUploadStats.total} Photos uploaded</span>
                                    <span>{formatQrSpeed(qrUploadStats.speed)}{qrUploadStats.eta > 0 ? ` • ${formatQrEta(qrUploadStats.eta)}` : ''}</span>
                                </div>
                                <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '10px', overflow: 'hidden' }}>
                                    <div style={{ height: '100%', width: `${qrUploadStats.percent}%`, background: 'linear-gradient(135deg, #F59E0B, #D97706)', transition: 'width 0.3s ease' }} />
                                </div>
                            </div>
                        )}

                        <label
                            style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', cursor: qrUploadRunning ? 'default' : 'pointer', userSelect: 'none', opacity: qrUploadRunning ? 0.6 : 1 }}
                            onClick={() => { if (!qrUploadRunning) setQrUploadAutoNotify(!qrUploadAutoNotify); }}
                        >
                            <span style={{ position: 'relative', width: '44px', height: '24px', background: qrUploadAutoNotify ? 'linear-gradient(135deg, #F59E0B, #D97706)' : '#d1d5db', borderRadius: '12px', transition: 'background 0.2s', flexShrink: 0 }}>
                                <span style={{ position: 'absolute', top: '3px', left: qrUploadAutoNotify ? '23px' : '3px', width: '18px', height: '18px', background: '#ffffff', borderRadius: '50%', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                            </span>
                            <span style={{ color: '#374151', fontSize: '13px', fontWeight: 'bold' }}>🔔 Auto-Notify Registered Guests after upload completes</span>
                        </label>

                        {qrUploadModalStatus && (
                            <div style={{ color: '#15803d', fontSize: '13px', fontWeight: 'bold', marginBottom: '12px' }}>{qrUploadModalStatus}</div>
                        )}

                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                            {qrUploadRunning ? (
                                <button className="qr-modal-btn" onClick={cancelQrUpload} style={{ ...qrGoldButtonStyle, background: 'linear-gradient(135deg, #dc2626, #b91c1c)' }}>Cancel Upload</button>
                            ) : (
                                <>
                                    {qrUploadFiles.some(f => f.status === 'failed') && (
                                        <button
                                            className="qr-modal-btn"
                                            onClick={() => startQrUpload(true)}
                                            style={{ padding: '10px 16px', background: '#ffffff', color: '#B45309', border: '1px solid #B45309', borderRadius: '12px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                                        >
                                            Retry Failed ({qrUploadFiles.filter(f => f.status === 'failed').length})
                                        </button>
                                    )}
                                    <button
                                        className="qr-modal-btn"
                                        onClick={() => startQrUpload(false)}
                                        disabled={!qrUploadFiles.some(f => f.status === 'queued' || f.status === 'failed')}
                                        style={{ ...qrGoldButtonStyle, opacity: qrUploadFiles.some(f => f.status === 'queued' || f.status === 'failed') ? 1 : 0.5 }}
                                    >
                                        {qrUploadFiles.length === 0 ? 'Select Photos to Upload' : qrUploadFiles.some(f => f.status === 'queued' || f.status === 'failed') ? 'Start Upload' : 'All Uploaded'}
                                    </button>
                                </>
                            )}
                        </div>
                                            </>
                                        )}
                                    
                    </div>
                </div>
            </div>
        )}

                        {/* 🎯 QR READY MODAL */}
                        {qrReadySession && (
                            <div onClick={() => setQrReadySession(null)} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(6px)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
                                <div onClick={(e) => e.stopPropagation()} style={{ background: 'linear-gradient(145deg, #14141c, #0b0b10)', border: '1px solid rgba(255, 215, 0, 0.3)', borderRadius: '22px', padding: '28px', maxWidth: '460px', width: '92%', maxHeight: '90vh', overflowY: 'auto', textAlign: 'center', boxShadow: '0 20px 60px rgba(0,0,0,0.6)' }}>
                                    <style>{`.qr-modal-btn { transition: all 0.25s ease; } .qr-modal-btn:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(245,158,11,0.35); border-color: #FFD700 !important; filter: brightness(1.12); } .qr-modal-btn:disabled { opacity: 0.5; cursor: not-allowed; transform: none !important; box-shadow: none !important; }`}</style>
                                    <h3 style={{ color: '#FFD700', margin: '0 0 5px 0', fontSize: '20px' }}>🎉 Event QR Ready!</h3>
                                    <p style={{ color: '#aaa', fontSize: '12px', margin: '0 0 15px 0', wordBreak: 'break-word' }}>{qrReadySession.title}</p>
                                    <div ref={(el) => { if (el) qrSvgRefs.current[qrReadySession.sessionId] = el; }} style={{ background: '#ffffff', padding: '14px', borderRadius: '16px', boxShadow: '0 8px 24px rgba(255,215,0,0.18)', display: 'flex', justifyContent: 'center', margin: '10px 0' }}>
                                        <QRCodeSVG value={`${window.location.origin}/?qrSession=${qrReadySession.sessionId}`} size={200} />
                                    </div>
                                    <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,215,0,0.25)', borderRadius: '30px', padding: '8px 14px', color: '#ffd700', fontSize: '11px', marginBottom: '18px', wordBreak: 'break-all' }}>
                                        {window.location.origin}/?qrSession={qrReadySession.sessionId}
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                        <button className="qr-modal-btn" onClick={() => downloadQrImage(qrReadySession.sessionId)} style={{ padding: '12px 8px', background: 'rgba(46,204,113,0.12)', color: '#2ecc71', border: '1px solid rgba(46,204,113,0.4)', borderRadius: '12px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>⬇ QR PNG</button>
                                        <button className="qr-modal-btn" onClick={() => downloadQrEventCard(qrReadySession)} style={{ padding: '12px 8px', background: 'rgba(255,215,0,0.12)', color: '#FFD700', border: '1px solid rgba(255,215,0,0.4)', borderRadius: '12px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>🖼 Event Card</button>
                                    </div>
                                    <button className="qr-modal-btn" onClick={() => copyQrLink(qrReadySession.sessionId)} style={{ width: '100%', padding: '12px', marginTop: '10px', background: 'rgba(100,181,246,0.12)', color: '#64b5f6', border: '1px solid rgba(100,181,246,0.4)', borderRadius: '12px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>{qrLinkCopied ? 'Copied! ✓' : '🔗 Copy Share Link'}</button>
                                    <button className="qr-modal-btn" onClick={() => setQrReadySession(null)} style={{ width: '100%', padding: '14px', marginTop: '10px', background: 'linear-gradient(135deg, #F59E0B, #D97706)', color: '#ffffff', border: 'none', borderRadius: '12px', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '1px' }}>Upload Photos Later (Done)</button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === 'REVENUE' && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>💰 Business Revenue & Wallet</h2></div>
                        <div className="dashboard-stats-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                            <div className="stat-card green" style={{ padding: '30px', textAlign:'center' }}>
                                <p style={{ color: '#555', fontWeight: 'bold', marginBottom: '10px' }}>Total Cash Revenue</p>
                                <h3 style={{ fontSize: '40px', color: '#27ae60', margin: 0 }}>₹ {studioRevenue}</h3>
                                <p style={{ fontSize: '11px', color: '#888', marginTop: '5px' }}>From advance bookings</p>
                            </div>
                            <div className="stat-card blue" style={{ padding: '30px', textAlign:'center', background: '#fffdf5', border: '1px solid #f1c40f' }}>
                                <p style={{ color: '#d4ac0d', fontWeight: 'bold', marginBottom: '10px' }}>Digital Coins Earned</p>
                                <h3 style={{ fontSize: '40px', color: '#f39c12', margin: 0 }}>🪙 {studioCoins}</h3>
                                <p style={{ fontSize: '11px', color: '#888', marginTop: '5px' }}>From premium media unlocks</p>
                            </div>
                        </div>

                        {/* ✅ TRANSACTION HISTORY */}
                        <div style={{ marginTop: '30px', background: '#fff', padding: '20px', borderRadius: '15px', border: '1px solid #eee' }}>
                            <h3 style={{ margin: '0 0 15px 0', color: '#2c3e50', fontSize: '18px' }}>📜 Recent Transactions</h3>
                            {studioHistory.length > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
                                    {studioHistory.map((item, idx) => (
                                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: '#f8f9fa', borderRadius: '8px', borderLeft: item.type === 'credit' ? '4px solid #2ecc71' : '4px solid #e74c3c' }}>
                                            <div>
                                                <p style={{ margin: '0 0 4px 0', fontSize: '14px', fontWeight: 'bold', color: '#333' }}>{item.action}</p>
                                                <p style={{ margin: 0, fontSize: '11px', color: '#888' }}>{item.date}</p>
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                                                <div style={{ fontWeight: 'bold', fontSize: '15px', color: item.type === 'credit' ? '#27ae60' : '#c0392b' }}>
                                                    {item.amount}
                                                </div>
                                                <button onClick={() => downloadInvoice(item)} style={{ background: 'transparent', border: '1px solid #3498db', color: '#3498db', padding: '5px 10px', borderRadius: '5px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>
                                                    🧾 Receipt
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p style={{ textAlign: 'center', color: '#999', fontSize: '13px', padding: '20px 0' }}>No transactions recorded yet.</p>
                            )}
                        </div>

                        <div style={{textAlign:'center', marginTop:'30px'}}>
                            <button onClick={() => setActiveTab('PAYOUTS')} className="global-update-btn" style={{ background: '#e67e22', padding: '15px 40px', fontSize: '16px' }}>➡️ Go to Payouts</button>
                        </div>
                    </div>
                )}

                {/* 🔴 NEW TAB: STUDIO PAYOUTS & WITHDRAWALS */}
                {activeTab === 'PAYOUTS' && (
                    <div className="view-section">
                        <div className="section-header">
                            <h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>💳 Withdrawals & Payouts</h2>
                            <button className="refresh-btn" onClick={fetchMyPayouts} disabled={fetchingPayouts} style={{padding: '8px 15px', background: '#3498db', color: '#fff', border: 'none', borderRadius: '5px', cursor: 'pointer'}}>
                                {fetchingPayouts ? '...' : '🔄 Refresh Status'}
                            </button>
                        </div>
                        <p style={{fontSize: '13px', color: '#666', marginBottom: '20px'}}>Request money to your bank account and track the approval status here.</p>

                        {/* ✅ WITHDRAWAL FORM */}
                        <div style={{ background: '#0f172a', padding: '25px', borderRadius: '15px', border: '1px solid #333', marginBottom: '30px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                                <h3 style={{ margin: 0, color: '#fff', fontSize: '18px' }}>🏦 Request Payout</h3>
                                <span style={{ color: '#2ecc71', fontWeight: 'bold', background: 'rgba(46, 204, 113, 0.2)', padding: '5px 10px', borderRadius: '5px', fontSize: '14px' }}>Balance: ₹{studioRevenue}</span>
                            </div>
                            <form onSubmit={handleWithdraw} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                                <div style={{ display: 'flex', gap: '15px', flexWrap: 'wrap' }}>
                                    <div style={{ flex: 1 }}>
                                        <label style={{ color: '#aaa', fontSize: '12px', fontWeight: 'bold' }}>Withdraw Amount (₹)</label>
                                        <input 
                                            type="number" required placeholder="Min ₹500" 
                                            value={withdrawForm.amount} onChange={e => setWithdrawForm({...withdrawForm, amount: e.target.value})} 
                                            style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #444', background: '#1a1a2e', color: '#fff', marginTop: '5px' }} 
                                        />
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <label style={{ color: '#aaa', fontSize: '12px', fontWeight: 'bold' }}>Your UPI ID</label>
                                        <input 
                                            type="text" required placeholder="e.g. 9876543210@ybl" 
                                            value={withdrawForm.upiId} onChange={e => setWithdrawForm({...withdrawForm, upiId: e.target.value})} 
                                            style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #444', background: '#1a1a2e', color: '#fff', marginTop: '5px' }} 
                                        />
                                    </div>
                                </div>
                                <button type="submit" disabled={loading} style={{ width: '100%', background: '#e67e22', color: '#fff', border: 'none', padding: '15px', borderRadius: '8px', fontWeight: 'bold', cursor: loading ? 'not-allowed' : 'pointer', fontSize: '16px' }}>
                                    {loading ? 'Processing...' : 'Submit Withdrawal Request'}
                                </button>
                            </form>
                        </div>

                        {/* ✅ PAYOUT HISTORY TABLE */}
                        <h3 style={{ padding: '15px 0', color: '#2c3e50', fontWeight: 'bold', borderBottom: '2px solid #eee', margin: 0 }}>📜 Payout History</h3>
                        <div className="data-table-container" style={{ marginTop: '10px' }}>
                            <table className="admin-table">
                                <thead>
                                    <tr><th>Date</th><th>UPI ID</th><th>Amount</th><th>Status</th></tr>
                                </thead>
                                <tbody>
                                    {myPayouts.length > 0 ? myPayouts.map((req, idx) => (
                                        <tr key={idx} style={{ background: req.status === 'Pending' ? '#fffdf5' : 'transparent' }}>
                                            <td>
                                                <strong style={{color: '#2c3e50'}}>{new Date(req.requestedAt).toLocaleDateString()}</strong><br/>
                                                <span style={{fontSize: '10px', color: '#aaa'}}>{new Date(req.requestedAt).toLocaleTimeString()}</span>
                                            </td>
                                            <td><strong style={{ color: '#8e44ad', fontSize: '13px' }}>{req.upiId}</strong></td>
                                            <td><strong style={{ color: '#e67e22', fontSize: '16px' }}>₹{req.amount}</strong></td>
                                            <td>
                                                <span style={{ fontSize: '11px', fontWeight: 'bold', padding: '4px 10px', borderRadius: '15px', color: '#fff', background: req.status === 'Approved' ? '#2ecc71' : (req.status === 'Rejected' ? '#e74c3c' : '#f1c40f') }}>
                                                    {req.status}
                                                </span>
                                                {req.processedAt && <div style={{ fontSize: '9px', color: '#777', marginTop: '4px' }}>Processed on {new Date(req.processedAt).toLocaleDateString()}</div>}
                                            </td>
                                        </tr>
                                    )) : (
                                        <tr><td colSpan="4" style={{textAlign: 'center', padding: '30px', color: '#888'}}>No payouts requested yet.</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                
                {/* 🔴 TAB 5: PROFILE SETTINGS */}
                {activeTab === 'PROFILE' && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>⚙️ Studio Profile Details</h2></div>
                        <div className="update-creation-container" style={{ maxWidth: '600px', margin: '0 auto' }}>
                            <form onSubmit={handleProfileUpdate} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>Studio Name</label>
                                    <input type="text" value={profileEdit.studioName} onChange={e => setProfileEdit({...profileEdit, studioName: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>
                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>Owner Name</label>
                                    <input type="text" value={profileEdit.ownerName} onChange={e => setProfileEdit({...profileEdit, ownerName: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>
                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>Email Address</label>
                                    <input type="email" value={profileEdit.email} onChange={e => setProfileEdit({...profileEdit, email: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>
                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>Location</label>
                                    <input type="text" value={profileEdit.location} onChange={e => setProfileEdit({...profileEdit, location: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>
                                
                                {/* ✅ PORTFOLIO LINK INPUT */}
                                <div style={{ background: '#f4f6f7', padding: '15px', borderRadius: '8px', borderLeft: '4px solid #3498db' }}>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#2980b9'}}>🌐 Portfolio / Website Link</label>
                                    <p style={{ margin: '3px 0 8px 0', fontSize: '11px', color: '#7f8c8d' }}>This link will be shown to users when they view your studio details.</p>
                                    <input type="url" placeholder="https://instagram.com/your_page" value={profileEdit.portfolioUrl} onChange={e => setProfileEdit({...profileEdit, portfolioUrl: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>

                                <div>
                                    <label style={{fontWeight:'bold', fontSize:'13px', color: '#333'}}>New Password</label>
                                    <input type="password" placeholder="Leave blank to keep current password" value={profileEdit.password} onChange={e => setProfileEdit({...profileEdit, password: e.target.value})} className="custom-admin-input" style={{color: '#000', fontWeight: '500'}} onKeyDown={(e) => handleKeyDown(e, handleProfileUpdate)} />
                                </div>
                                
                                <button type="submit" className="global-update-btn" style={{ width: '100%', padding: '15px', background: '#2ecc71', fontSize: '16px', marginTop: '10px' }}>
                                    💾 Save Profile Details
                                </button>
                            </form>
                        </div>
                    </div>
                )}

                {/* 🔴 TAB 6: MY STORAGE VAULT (STUDIO LIMITS) */}
                {activeTab === 'MY_STORAGE' && (
                    <div className="view-section">
                        <div className="section-header"><h2 style={{color: '#2c3e50', fontWeight: 'bold'}}>🗄️ My Storage Vault</h2></div>
                        <p style={{fontSize: '13px', color: '#666', marginBottom: '20px'}}>Track your cloud storage usage and upgrade your plan to upload more cinematic videos and heavy photo albums.</p>

                        <div className="update-creation-container" style={{ maxWidth: '800px', margin: '0 auto', background: '#fff', borderTop: '5px solid #3498db' }}>
                            {/* Current Storage Progress */}
                            <div style={{ marginBottom: '30px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '10px' }}>
                                    <div>
                                        <h3 style={{ margin: '0 0 5px 0', color: '#2c3e50' }}>Current Usage</h3>
                                        <p style={{ margin: 0, fontSize: '12px', color: '#7f8c8d' }}>
                                            <strong style={{color: '#2980b9'}}>{(studioProfile.usedStorageGB || 0).toFixed(2)} GB</strong> used out of <strong>{studioProfile.allocatedStorageGB || 5} GB</strong>
                                        </p>
                                    </div>
                                    <div style={{ background: studioProfile.storagePlan === 'PREMIUM' ? '#8e44ad' : (studioProfile.storagePlan === 'VIP' ? '#e67e22' : '#2980b9'), color: '#fff', padding: '5px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 'bold' }}>
                                        Current Plan: {studioProfile.storagePlan || 'FREE'}
                                    </div>
                                </div>
                                
                                {(() => {
                                    const used = studioProfile.usedStorageGB || 0;
                                    const allocated = studioProfile.allocatedStorageGB || 5;
                                    const percent = Math.min((used / allocated) * 100, 100).toFixed(1);
                                    const isCritical = percent > 90;
                                    
                                    return (
                                        <>
                                            <div style={{ width: '100%', height: '15px', background: '#ecf0f1', borderRadius: '10px', overflow: 'hidden', border: '1px solid #ddd' }}>
                                                <div style={{ width: `${percent}%`, height: '100%', background: isCritical ? '#e74c3c' : 'linear-gradient(90deg, #3498db, #2ecc71)', transition: 'width 0.5s ease' }}></div>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '5px', fontSize: '11px', fontWeight: 'bold' }}>
                                                <span style={{ color: isCritical ? '#e74c3c' : '#7f8c8d' }}>{percent}% Full</span>
                                                {isCritical && <span style={{ color: '#e74c3c' }}>⚠️ Almost full! Upgrade required.</span>}
                                            </div>
                                        </>
                                    );
                                })()}
                            </div>

                            {/* Upgrade Plans Grid (DYNAMIC) */}
                            <h3 style={{ color: '#2c3e50', borderBottom: '1px solid #eee', paddingBottom: '10px', marginBottom: '20px' }}>🚀 Upgrade Your Storage</h3>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '15px' }}>
                                
                                {subPlans.length > 0 ? subPlans.map((plan, index) => {
                                    const isCurrentPlan = studioProfile.storagePlan === plan.planName;
                                    const colors = ['#e67e22', '#8e44ad', '#2980b9', '#27ae60'];
                                    const themeColor = colors[index % colors.length];
                                    
                                    return (
                                        <div key={plan._id} style={{ border: `2px solid ${themeColor}`, borderRadius: '12px', padding: '20px', textAlign: 'center', background: '#fdfdfd', position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                                            
                                            {isCurrentPlan && <div style={{position:'absolute', top:'-10px', left:'50%', transform:'translateX(-50%)', background:themeColor, color:'#fff', padding:'3px 10px', borderRadius:'10px', fontSize:'10px', fontWeight:'bold'}}>CURRENT PLAN</div>}
                                            {plan.offerText && !isCurrentPlan && <div style={{position:'absolute', top:'-10px', right:'-10px', background:'#e74c3c', color:'#fff', padding:'5px 10px', borderRadius:'20px', fontSize:'11px', fontWeight:'bold', transform: 'rotate(5deg)'}}>{plan.offerText}</div>}
                                            
                                            <div>
                                                <h2 style={{ color: themeColor, margin: '0 0 5px 0' }}>{plan.planName}</h2>
                                                <h1 style={{ margin: '10px 0', color: '#333' }}>{plan.storageLimitGB} GB</h1>
                                                
                                                {plan.features && plan.features.length > 0 && (
                                                    <div style={{ margin: '15px 0', background: '#f4f6f7', padding: '10px', borderRadius: '8px', textAlign: 'left', fontSize: '12px', color: '#555' }}>
                                                        <strong style={{color: '#333', display: 'block', marginBottom: '5px'}}>Features Included:</strong>
                                                        <ul style={{ margin: 0, paddingLeft: '15px' }}>
                                                            {plan.features.map((f, i) => <li key={i}>{f}</li>)}
                                                        </ul>
                                                    </div>
                                                )}
                                            </div>

                                            <div style={{marginTop: '15px'}}>
                                                {plan.discountPercentage > 0 ? (
                                                    <div style={{ marginBottom: '15px' }}>
                                                        <span style={{ textDecoration: 'line-through', color: '#999', fontSize: '14px', marginRight: '8px' }}>₹{plan.monthlyPrice}</span>
                                                        <span style={{ fontWeight: 'bold', color: themeColor, fontSize: '20px' }}>₹{(plan.monthlyPrice - (plan.monthlyPrice * plan.discountPercentage / 100)).toFixed(0)} <span style={{fontSize: '12px'}}>/ month</span></span>
                                                    </div>
                                                ) : (
                                                    <p style={{ fontWeight: 'bold', color: themeColor, fontSize: '18px', marginBottom: '15px' }}>₹{plan.monthlyPrice} <span style={{fontSize: '12px'}}>/ month</span></p>
                                                )}

                                                <button 
                                                    disabled={isCurrentPlan || loading}
                                                    onClick={() => handlePlanUpgrade(plan)}
                                                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: 'none', background: isCurrentPlan ? '#bdc3c7' : themeColor, color: '#fff', fontWeight: 'bold', cursor: (isCurrentPlan || loading) ? 'not-allowed' : 'pointer' }}
                                                >
                                                    {loading ? 'Processing...' : (isCurrentPlan ? 'Active Plan' : 'Pay & Upgrade Now')}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                }) : (
                                    <p style={{color: '#888', fontSize: '13px', gridColumn: '1 / -1', textAlign: 'center'}}>No public plans available right now. Please contact admin.</p>
                                )}
                            </div>
                            
                            <div style={{ marginTop: '25px', background: '#fdfefe', padding: '15px', borderRadius: '10px', border: '1px dashed #ccc', textAlign: 'center' }}>
                                <p style={{ fontSize: '12px', color: '#7f8c8d', margin: 0 }}>
                                    Need even more space? <a href="#" onClick={(e) => { e.preventDefault(); window.open(`https://wa.me/91${process.env.ADMIN_MOBILE || '9999999999'}?text=Hi,%20I%20need%20a%20CUSTOM%20storage%20plan%20for%20my%20studio.`, '_blank'); }} style={{ color: '#3498db', fontWeight: 'bold', textDecoration: 'none' }}>Contact Support</a> for Custom Plans (500GB+).
                                </p>
                            </div>

                        </div>
                    </div>
                )}

            </main>
        </div>
    );
};

export default StudioDashboard;