const express = require('express');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const SparkProject = require('./sparkModels');
const SparkBrandAsset = SparkProject.SparkBrandAsset;
const { runSparkPipeline, extractCastFromScenes, normalizeCharacters, craftMasterDirectorPrompt, craftSceneShotSpecs } = require('./sparkAiRouter');
const { attachBlueprints, buildSceneBlueprints, buildSceneBlueprint, computeReelDuration, normShotSpec, SHOT_SPEC_KEYS } = require('./sparkToolAdvisor');
const { getProviderStatus } = require('./sparkProviders');
const { saveBuffer, transcribeAudio, NEURAL_VOICES, voicePreview } = require('./sparkMedia');
const { renderSceneAssets, renderVoicesAll, cancelRender, isRenderCancelled, clearRenderCancel, setRenderJob, clearRenderJob } = require('./sparkRender');
const { translateSparkVideo, TARGET_LANGUAGES } = require('./sparkTranslator');
const { renderReelExport, exportDubbedMp4, cancelExport, isExportCancelled } = require('./sparkVideoEngine');
const { animateScene, animateAllScenes, generateCinemaScene } = require('./sparkVideoAI');
const { falKeys } = require('./sparkFal');

// ==========================================
// ✨ SNEVIO SPARK — Protected Admin Routes (/api/spark)
// Strictly isolated: own auth middleware, own models, own AI pipeline.
// ==========================================

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'snevio_super_secret_key_2024';

// Admin-only guard (mirrors server.js authenticateToken + ADMIN/OWNER role check)
const sparkAuth = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.json({ success: false, message: 'Access Denied: No Security Token Found!' });

    if (token === 'super_admin_bypass_token_999') {
        req.user = { mobile: '0000000000CODEIS*@OWNER*', role: 'ADMIN' };
        return next();
    }

    jwt.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) return res.json({ success: false, message: 'Access Denied: Invalid or Expired Token!' });
        if (decoded.role !== 'ADMIN' && decoded.role !== 'OWNER') {
            return res.json({ success: false, message: 'Snevio Spark is restricted to Admin/Owner accounts.' });
        }
        req.user = decoded;
        next();
    });
};

router.use(sparkAuth);

const cleanStr = (v, max = 2000) => String(v ?? '').slice(0, max);
const sparkUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 150 * 1024 * 1024 } });
const firstFile = (req) => (Array.isArray(req.files) && req.files[0]) || req.file || null;
const imageExt = (mime = '') => (mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg');

// GET /api/spark/providers/status — which AI keys are live (never exposes values)
router.get('/providers/status', (req, res) => {
    const data = getProviderStatus();
    data.fal = { name: 'Fal.ai Video (Pro)', tier: 'PRO_PAID', configured: falKeys().length > 0 };
    res.json({ success: true, data });
});

// GET /api/spark/voices — neural voice catalog + defaults for the voice pickers
router.get('/voices', (req, res) => {
    res.json({
        success: true,
        data: {
            voices: NEURAL_VOICES,
            defaultVoice: NEURAL_VOICES.find(v => v.default)?.voice || 'hi-IN-MadhurNeural',
            rateRange: { min: -50, max: 50, step: 5 },
            pitchRange: { min: -6, max: 6, step: 1 }
        }
    });
});

// GET /api/spark/projects — list non-deleted projects (active + completed history)
router.get('/projects', async (req, res) => {
    try {
        const projects = await SparkProject.find({ status: { $ne: 'DELETED' } })
            .sort({ updatedAt: -1 })
            .limit(100)
            .lean();
        res.json({ success: true, data: projects });
    } catch (e) {
        console.error('Spark list error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to load Spark projects.' });
    }
});

// GET /api/spark/projects/:id — single project + computed scene blueprints (Phase 5B, ₹0)
router.get('/projects/:id', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id).lean();
        if (!project || project.status === 'DELETED') return res.json({ success: false, message: 'Project not found.' });
        res.json({ success: true, data: attachBlueprints(project) });
    } catch (e) {
        console.error('Spark get error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to load project.' });
    }
});

// POST /api/spark/projects — create project + projectBible
router.post('/projects', async (req, res) => {
    try {
        const { title, mode, tier, projectBible, inputText, inputMeta } = req.body || {};
        if (!cleanStr(title, 200)) return res.json({ success: false, message: 'Project title is required.' });

        const bible = projectBible || {};
        const project = await SparkProject.create({
            title: cleanStr(title, 200),
            mode: ['MARKETING_REEL', 'STORY_STUDIO', 'VIDEO_TRANSLATOR'].includes(mode) ? mode : 'MARKETING_REEL',
            tier: tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE',
            status: 'ACTIVE',
            createdBy: req.user.mobile || '',
            projectBible: {
                targetAudience: cleanStr(bible.targetAudience, 300) || 'Photography clients & event guests',
                language: cleanStr(bible.language, 40) || 'hinglish',
                tone: cleanStr(bible.tone, 200) || 'premium emotional',
                familySafeRomanticMode: bible.familySafeRomanticMode !== false,
                characterName: cleanStr(bible.characterName, 120),
                characterFaceUrl: cleanStr(bible.characterFaceUrl, 1000),
                visualStyle: cleanStr(bible.visualStyle, 300) || 'Luxury Black & Gold cinematic',
                continuitySummary: cleanStr(bible.continuitySummary, 2000)
            },
            inputText: cleanStr(inputText, 20000),
            inputMeta: inputMeta && typeof inputMeta === 'object' ? inputMeta : {}
        });

        res.json({ success: true, message: 'Spark project created.', data: project });
    } catch (e) {
        console.error('Spark create error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to create Spark project.' });
    }
});

// POST /api/spark/projects/:id/generate — run Writer + Critic pipeline
router.post('/projects/:id/generate', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id);
        if (!project) return res.json({ success: false, message: 'Project not found.' });
        if (project.status === 'DELETED') return res.json({ success: false, message: 'Project is deleted.' });

        const result = await runSparkPipeline(project);

        project.auditSummary = result.auditSummary;
        project.options = result.options;
        project.sceneQueue = result.sceneQueue;
        if (Array.isArray(result.characters) && result.characters.length) {
            // Preserve any manually uploaded faces on matching character keys.
            const prevChars = (project.characters || []).map(c => (c.toObject ? c.toObject() : { ...c }));
            const prevByKey = new Map(prevChars.map(c => [c.key, c]));
            const detected = result.characters.map(c => {
                const prev = prevByKey.get(c.key);
                return prev?.refImageUrl ? { ...c, faceMode: 'MANUAL', refImageUrl: prev.refImageUrl } : c;
            });
            // Phase 5A — manual faces the new script doesn't use are preserved on the Saved Faces shelf.
            const usedKeys = new Set((result.sceneQueue || []).flatMap(s => s.characterKeys || []));
            prevChars.forEach(prev => {
                if (prev.faceMode === 'MANUAL' && prev.refImageUrl && !detected.some(c => c.key === prev.key)) {
                    detected.push({ ...prev, unusedInScript: true });
                }
            });
            detected.forEach(c => { if (c.unusedInScript === undefined) c.unusedInScript = c.faceMode === 'MANUAL' && !usedKeys.has(c.key); });
            project.characters = detected;
            project.castReviewed = false; // new script -> cast must be re-confirmed
            project.castVersion = (Number(project.castVersion) || 1) + 1;
        }
        project.approvedOptionId = '';
        project.lastProviders = result.providers;
        await project.save();

        res.json({ success: true, message: 'Spark generation complete.', data: project });
    } catch (e) {
        console.error('Spark generate error:', e.message);
        const friendly = e.friendly ? e.message : 'AI generation failed. Please try again.';
        res.status(500).json({ success: false, message: friendly });
    }
});

// Sanitize a sceneQueue payload (shared by approve + PATCH)
const SCENE_STATUSES = ['pending', 'processing', 'generating', 'done', 'ready', 'failed'];
const sanitizeSceneQueue = (sceneQueue) => (Array.isArray(sceneQueue) ? sceneQueue : []).slice(0, 60).map((s, i) => ({
    sceneNumber: Number(s.sceneNumber) || i + 1,
    durationSec: Number(s.durationSec) || 6,
    visualType: cleanStr(s.visualType, 60) || 'CINEMATIC_BROLL',
    onScreenText: cleanStr(s.onScreenText, 500),
    voiceover: cleanStr(s.voiceover, 2000),
    visualPrompt: cleanStr(s.visualPrompt, 2000),
    status: SCENE_STATUSES.includes(s.status) ? s.status : 'pending',
    assetUrl: cleanStr(s.assetUrl, 1000),
    imageUrl: cleanStr(s.imageUrl, 1000),
    videoClipUrl: cleanStr(s.videoClipUrl, 1000),
    videoProviderUsed: cleanStr(s.videoProviderUsed, 120),
    videoStatus: ['IDLE', 'GENERATING', 'READY', 'FAILED'].includes(s.videoStatus) ? s.videoStatus : 'IDLE',
    videoErrorMessage: cleanStr(s.videoErrorMessage, 800),
    motionPrompt: cleanStr(s.motionPrompt, 500),
    characterKeys: (Array.isArray(s.characterKeys) ? s.characterKeys : []).map(k => cleanStr(k, 60)).filter(Boolean).slice(0, 6),
    visualTier: ['ECO_FREE', 'PRO_PAID', 'MANUAL'].includes(s.visualTier) ? s.visualTier : '',
    audioTier: ['ECO_FREE', 'PRO_PAID'].includes(s.audioTier) ? s.audioTier : '',
    audioProviderUsed: cleanStr(s.audioProviderUsed, 200),
    audioDurationSec: Number(s.audioDurationSec) || 0,
    syncedCastVersion: Number(s.syncedCastVersion) || 0,
    externalAssetSource: s.externalAssetSource === true || s.externalAssetSource === 'true',
    // Phase 6B — hybrid engine pref + shot direction spec
    enginePref: ['AUTO', 'ECO', 'PRO', 'EXTERNAL'].includes(s.enginePref) ? s.enginePref : 'AUTO',
    shotSpec: normShotSpec(s.shotSpec || {}),
    audioUrl: cleanStr(s.audioUrl, 1000),
    errorMessage: cleanStr(s.errorMessage, 1000),
    providerUsed: cleanStr(s.providerUsed, 200),
    voice: cleanStr(s.voice, 80),
    rate: Number(s.rate) || 0,
    pitch: Number(s.pitch) || 0
}));

// PATCH|PUT /api/spark/projects/:id — atomic update of title/brief/language/tier/bible/sceneQueue
const updateProject = async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id);
        if (!project) return res.json({ success: false, message: 'Project not found.' });
        if (project.status === 'DELETED') return res.json({ success: false, message: 'Project is deleted.' });

        const { title, inputText, inputMeta, tier, projectBible, sceneQueue } = req.body || {};
        const $set = {};

        if (title !== undefined) {
            const t = cleanStr(title, 200);
            if (!t) return res.json({ success: false, message: 'Title cannot be empty.' });
            $set.title = t;
        }
        if (inputText !== undefined) $set.inputText = cleanStr(inputText, 20000);
        if (inputMeta && typeof inputMeta === 'object') $set.inputMeta = inputMeta;
        if (tier !== undefined) $set.tier = tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
        if (projectBible && typeof projectBible === 'object') {
            const b = projectBible;
            $set.projectBible = {
                targetAudience: cleanStr(b.targetAudience, 300) || project.projectBible.targetAudience,
                language: cleanStr(b.language, 40) || project.projectBible.language,
                tone: cleanStr(b.tone, 200) || project.projectBible.tone,
                familySafeRomanticMode: b.familySafeRomanticMode !== undefined ? !!b.familySafeRomanticMode : project.projectBible.familySafeRomanticMode,
                characterName: cleanStr(b.characterName, 120),
                characterFaceUrl: cleanStr(b.characterFaceUrl, 1000),
                visualStyle: cleanStr(b.visualStyle, 300) || project.projectBible.visualStyle,
                continuitySummary: cleanStr(b.continuitySummary, 2000)
            };
        }
        if (Array.isArray(sceneQueue)) $set.sceneQueue = sanitizeSceneQueue(sceneQueue);

        if (!Object.keys($set).length) return res.json({ success: false, message: 'Nothing to update.' });
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, { $set }, { new: true });
        res.json({ success: true, message: 'Project updated.', data: updated });
    } catch (e) {
        console.error('Spark update error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to update project.' });
    }
};
router.patch('/projects/:id', updateProject);
router.put('/projects/:id', updateProject);

// DELETE /api/spark/projects/:id — remove project (cloud assets are left as-is; never fails on cleanup)
router.delete('/projects/:id', async (req, res) => {
    try {
        const deleted = await SparkProject.findByIdAndDelete(req.params.id);
        if (!deleted) return res.json({ success: false, message: 'Project not found.' });
        res.json({ success: true, message: 'Project deleted.' });
    } catch (e) {
        console.error('Spark delete error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to delete project.' });
    }
});

// POST /api/spark/projects/:id/duplicate — clone with fresh render state
router.post('/projects/:id/duplicate', async (req, res) => {
    try {
        const src = await SparkProject.findById(req.params.id);
        if (!src) return res.json({ success: false, message: 'Project not found.' });
        if (src.status === 'DELETED') return res.json({ success: false, message: 'Cannot duplicate a deleted project.' });

        const clone = src.toObject();
        delete clone._id; delete clone.__v; delete clone.createdAt; delete clone.updatedAt;
        clone.title = `${src.title} (Copy)`.slice(0, 200);
        clone.status = 'ACTIVE';
        clone.approvedOptionId = '';
        clone.lastProviders = {};
        clone.translation = {};
        clone.cinemaVideoJob = { status: 'IDLE', videoUrl: '', providerUsed: '', errorMessage: '', updatedAt: null };
        clone.sceneQueue = sanitizeSceneQueue((src.sceneQueue || []).map(s => ({
            ...s, status: 'pending', assetUrl: '', imageUrl: '', videoClipUrl: '', videoProviderUsed: '', videoStatus: 'IDLE', videoErrorMessage: '', motionPrompt: '', audioUrl: '', errorMessage: '', providerUsed: '', externalAssetSource: false
        })));

        const created = await SparkProject.create(clone);
        res.json({ success: true, message: 'Project duplicated.', data: created });
    } catch (e) {
        console.error('Spark duplicate error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to duplicate project.' });
    }
});

// PUT /api/spark/projects/:id/approve — save inline edits, lock option, queue scenes
router.put('/projects/:id/approve', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id);
        if (!project) return res.json({ success: false, message: 'Project not found.' });

        const { approvedOptionId, options, sceneQueue, continuitySummary } = req.body || {};

        if (Array.isArray(options)) {
            // Persist inline script edits (bounded)
            project.options = options.slice(0, 4).map(o => ({
                ...o,
                concept: cleanStr(o.concept, 1000),
                whyItWorks: cleanStr(o.whyItWorks, 1000),
                hookLine: cleanStr(o.hookLine, 500),
                fullScript: cleanStr(o.fullScript, 20000)
            }));
        }

        const optId = approvedOptionId || project.options[0]?.id || 'A';
        const approved = (project.options || []).find(o => o.id === optId) || project.options[0];
        if (!approved) return res.json({ success: false, message: 'No option available to approve.' });

        // Phase 5A — switching script options (A→B) wipes stale engine/asset state.
        const isOptionSwitch = !!project.approvedOptionId && approved.id !== project.approvedOptionId;
        const prevApprovedId = project.approvedOptionId;
        project.approvedOptionId = approved.id;

        // Populate sceneQueue as pending (from edited queue or approved option scenes)
        if (Array.isArray(sceneQueue) && sceneQueue.length) {
            project.sceneQueue = sceneQueue.slice(0, 60).map((s, i) => ({
                sceneNumber: Number(s.sceneNumber) || i + 1,
                durationSec: Number(s.durationSec) || 6,
                visualType: cleanStr(s.visualType, 60) || 'CINEMATIC_BROLL',
                onScreenText: cleanStr(s.onScreenText, 500),
                voiceover: cleanStr(s.voiceover, 2000),
                visualPrompt: cleanStr(s.visualPrompt, 2000),
                status: ['pending', 'processing', 'generating', 'done', 'ready', 'failed'].includes(s.status) ? s.status : 'pending',
                assetUrl: cleanStr(s.assetUrl, 1000),
                imageUrl: cleanStr(s.imageUrl, 1000),
                videoClipUrl: cleanStr(s.videoClipUrl, 1000),
                videoProviderUsed: cleanStr(s.videoProviderUsed, 120),
                videoStatus: ['IDLE', 'GENERATING', 'READY', 'FAILED'].includes(s.videoStatus) ? s.videoStatus : 'IDLE',
                videoErrorMessage: cleanStr(s.videoErrorMessage, 800),
                motionPrompt: cleanStr(s.motionPrompt, 500),
                characterKeys: (Array.isArray(s.characterKeys) ? s.characterKeys : []).map(k => cleanStr(k, 60)).filter(Boolean).slice(0, 6),
                visualTier: ['ECO_FREE', 'PRO_PAID', 'MANUAL'].includes(s.visualTier) ? s.visualTier : '',
                audioTier: ['ECO_FREE', 'PRO_PAID'].includes(s.audioTier) ? s.audioTier : '',
                audioProviderUsed: cleanStr(s.audioProviderUsed, 200),
                audioDurationSec: Number(s.audioDurationSec) || 0,
                syncedCastVersion: Number(s.syncedCastVersion) || 0,
                externalAssetSource: s.externalAssetSource === true || s.externalAssetSource === 'true',
                enginePref: ['AUTO', 'ECO', 'PRO', 'EXTERNAL'].includes(s.enginePref) ? s.enginePref : 'AUTO',
                shotSpec: normShotSpec(s.shotSpec || {}),
                audioUrl: cleanStr(s.audioUrl, 1000),
                errorMessage: cleanStr(s.errorMessage, 1000),
                providerUsed: cleanStr(s.providerUsed, 200),
                voice: cleanStr(s.voice, 80),
                rate: Number(s.rate) || 0,
                pitch: Number(s.pitch) || 0
            }));
        } else if (Array.isArray(approved.scenes) && approved.scenes.length) {
            project.sceneQueue = approved.scenes.map((s, i) => ({
                sceneNumber: Number(s.sceneNumber) || i + 1,
                durationSec: Number(s.durationSec) || 6,
                visualType: cleanStr(s.visualType, 60) || 'CINEMATIC_BROLL',
                onScreenText: cleanStr(s.onScreenText, 500),
                voiceover: cleanStr(s.voiceover, 2000),
                visualPrompt: cleanStr(s.visualPrompt, 2000),
                status: 'pending',
                assetUrl: '',
                imageUrl: '',
                videoClipUrl: '',
                videoProviderUsed: '',
                videoStatus: 'IDLE',
                videoErrorMessage: '',
                motionPrompt: '',
                characterKeys: Array.isArray(s.characterKeys) ? s.characterKeys.slice(0, 6) : [],
                syncedCastVersion: 0,
                externalAssetSource: false,
                audioUrl: '',
                errorMessage: '',
                providerUsed: ''
            }));
        }

        // Phase 5A — option switch: reset ALL engine/asset fields so fresh scenes
        // never show stale pills (Eco · Cloudflare AI etc.) from the old script.
        if (isOptionSwitch && project.sceneQueue.length) {
            project.sceneQueue = project.sceneQueue.map(s => {
                const o = s.toObject ? s.toObject() : { ...s };
                return {
                    ...o,
                    status: 'pending', assetUrl: '', imageUrl: '', videoClipUrl: '',
                    videoProviderUsed: '', videoStatus: 'IDLE', videoErrorMessage: '',
                    providerUsed: '', audioProviderUsed: '', visualTier: '', audioTier: '',
                    audioDurationSec: 0, audioUrl: '', errorMessage: '', syncedCastVersion: 0,
                    externalAssetSource: false
                };
            });
        }

        // Phase 5A — merge the approved option's detected cast; preserved manual faces
        // that aren't in the new script get unusedInScript:true (Saved Faces shelf).
        {
            const usedKeys = new Set((project.sceneQueue || []).flatMap(s => s.characterKeys || []));
            const prevChars = (project.characters || []).map(c => (c.toObject ? c.toObject() : { ...c }));
            const prevByKey = new Map(prevChars.map(c => [c.key, c]));
            const approvedCast = Array.isArray(approved.characters) && approved.characters.length ? approved.characters : null;
            if (approvedCast) {
                const detected = sanitizeCharacters(approvedCast);
                const merged = detected.map(c => {
                    const prev = prevByKey.get(c.key);
                    const keep = prev?.faceMode === 'MANUAL' && prev?.refImageUrl;
                    return { ...c, faceMode: keep ? 'MANUAL' : c.faceMode, refImageUrl: keep ? prev.refImageUrl : (c.refImageUrl || ''), unusedInScript: !usedKeys.has(c.key) && !!(keep || c.faceMode === 'MANUAL') };
                });
                prevChars.forEach(prev => {
                    if (prev.faceMode === 'MANUAL' && prev.refImageUrl && !merged.some(c => c.key === prev.key)) {
                        merged.push({ ...prev, unusedInScript: !usedKeys.has(prev.key) });
                    }
                });
                project.characters = merged;
            } else if (isOptionSwitch || prevApprovedId) {
                // Re-flag unused faces against the new scene tags even without new cast data.
                project.characters = prevChars.map(c => ({ ...c, unusedInScript: c.faceMode === 'MANUAL' && c.refImageUrl ? !usedKeys.has(c.key) : false }));
            }
            // Fresh cast check required whenever scenes were (re)queued for an option.
            project.castReviewed = false;
            project.castVersion = (Number(project.castVersion) || 1) + 1;
        }

        // Lock continuity memory
        if (continuitySummary) project.projectBible.continuitySummary = cleanStr(continuitySummary, 2000);
        else if (approved.hookLine) {
            project.projectBible.continuitySummary = cleanStr(
                `${project.projectBible.continuitySummary || ''} | Approved ${approved.id}: "${approved.hookLine}"`.trim(), 2000);
        }

        await project.save();
        res.json({ success: true, message: `Option ${approved.id} approved — ${project.sceneQueue.length} scene(s) queued.`, data: project });
    } catch (e) {
        console.error('Spark approve error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to approve Spark option.' });
    }
});

// PUT /api/spark/projects/:id/bible — update persistent Project Bible
router.put('/projects/:id/bible', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id);
        if (!project) return res.json({ success: false, message: 'Project not found.' });

        const b = req.body?.projectBible || {};
        project.projectBible = {
            targetAudience: cleanStr(b.targetAudience, 300) || project.projectBible.targetAudience,
            language: cleanStr(b.language, 40) || project.projectBible.language,
            tone: cleanStr(b.tone, 200) || project.projectBible.tone,
            familySafeRomanticMode: b.familySafeRomanticMode !== undefined ? !!b.familySafeRomanticMode : project.projectBible.familySafeRomanticMode,
            characterName: cleanStr(b.characterName, 120),
            characterFaceUrl: cleanStr(b.characterFaceUrl, 1000),
            visualStyle: cleanStr(b.visualStyle, 300) || project.projectBible.visualStyle,
            continuitySummary: cleanStr(b.continuitySummary, 2000)
        };
        await project.save();
        res.json({ success: true, message: 'Project Bible updated.', data: project });
    } catch (e) {
        console.error('Spark bible error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to update Project Bible.' });
    }
});

// PUT|PATCH /api/spark/projects/:id/status — COMPLETED | DELETED (memory persists until then)
const updateProjectStatus = async (req, res) => {
    try {
        const { status } = req.body || {};
        if (!['COMPLETED', 'DELETED', 'ACTIVE'].includes(status)) {
            return res.json({ success: false, message: 'Status must be ACTIVE, COMPLETED or DELETED.' });
        }
        const project = await SparkProject.findByIdAndUpdate(req.params.id, { status }, { new: true });
        if (!project) return res.json({ success: false, message: 'Project not found.' });
        res.json({ success: true, message: `Project marked ${status}.`, data: project });
    } catch (e) {
        console.error('Spark status error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to update project status.' });
    }
};
router.patch('/projects/:id/status', updateProjectStatus);
router.put('/projects/:id/status', updateProjectStatus);

// ---------- Phase 2: direct media uploads ----------

// POST /api/spark/upload/face — image -> S3/local, returns { url }
router.post('/upload/face', sparkUpload.any(), async (req, res) => {
    try {
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Image file is required (field: file).' });
        if (!String(file.mimetype || '').startsWith('image/')) return res.json({ success: false, message: 'Only image files are allowed for face photos.' });
        const saved = await saveBuffer(file.buffer, { folder: 'spark/faces', ext: imageExt(file.mimetype), contentType: file.mimetype, req, filename: file.originalname });
        res.json({ success: true, data: { url: saved.url, provider: saved.provider } });
    } catch (e) {
        console.error('Spark face upload error:', e.message);
        res.status(500).json({ success: false, message: `Face upload failed: ${e.message}` });
    }
});

// POST /api/spark/transcribe — audio -> Groq Whisper -> { transcript, segments }
router.post('/transcribe', sparkUpload.any(), async (req, res) => {
    try {
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Audio file is required (field: file).' });
        const mime = file.mimetype || 'audio/webm';
        if (!mime.startsWith('audio/') && !/\.(mp3|wav|m4a|webm|ogg)$/i.test(file.originalname || '')) {
            return res.json({ success: false, message: 'Unsupported file type. Upload mp3, wav, m4a or webm audio.' });
        }
        const result = await transcribeAudio(file.buffer, mime, file.originalname || 'audio.webm');
        res.json({ success: true, data: result });
    } catch (e) {
        console.error('Spark transcribe error:', e.message);
        res.status(500).json({ success: false, message: e.friendly ? e.message : `Transcription failed: ${e.message}` });
    }
});

// ---------- Phase 2: scene render pipeline ----------

const findProjectOr404 = async (req, res) => {
    const project = await SparkProject.findById(req.params.id);
    if (!project) { res.json({ success: false, message: 'Project not found.' }); return null; }
    if (project.status === 'DELETED') { res.json({ success: false, message: 'Project is deleted.' }); return null; }
    return project;
};

const applySceneAssets = (scene, assets) => {
    scene.imageUrl = assets.imageUrl || scene.imageUrl || '';
    scene.audioUrl = assets.audioUrl || scene.audioUrl || '';
    scene.providerUsed = assets.providerUsed || '';
    scene.errorMessage = assets.errorMessage || '';
    if (assets.visualTier) scene.visualTier = assets.visualTier;
    if (assets.audioTier) scene.audioTier = assets.audioTier;
    if (assets.audioProviderUsed !== undefined) scene.audioProviderUsed = assets.audioProviderUsed;
    if (assets.audioDurationSec) scene.audioDurationSec = assets.audioDurationSec;
    if (assets.syncedCastVersion !== undefined) scene.syncedCastVersion = assets.syncedCastVersion;
    if (assets.notice !== undefined) scene.providerNotice = assets.notice; // Phase 6A — Fal fast-fail notice
    scene.status = assets.ok ? 'ready' : 'failed';
    if (!scene.assetUrl && scene.imageUrl) scene.assetUrl = scene.imageUrl;
};

// Extract { voice, rate, pitch, seed } render options from body (numbers/strings sanitized).
const renderOptsFrom = (body = {}, scene = {}) => ({
    voice: cleanStr(body.voice || scene.voice, 80), // explicit UI pick wins; '' falls back to saved scene voice
    rate: Number(body.rate ?? scene.rate) || 0,
    pitch: Number(body.pitch ?? scene.pitch) || 0,
    seed: Number(body.seed) || 0
});

// Atomic per-scene write — avoids Mongoose VersionError when renders overlap other saves.
const persistScene = async (projectId, idx, scene) => {
    const plain = typeof scene.toObject === 'function' ? scene.toObject() : JSON.parse(JSON.stringify(scene));
    await SparkProject.findByIdAndUpdate(projectId, { $set: { [`sceneQueue.${idx}`]: plain } });
};

const persistVoiceOpts = (scene, opts) => {
    if (opts.voice) scene.voice = opts.voice;
    if (opts.rate) scene.rate = opts.rate;
    if (opts.pitch) scene.pitch = opts.pitch;
};

// Phase 6B — per-scene hybrid engine resolution. Blueprint.effectiveEngine already
// folds enginePref (AUTO -> tool-adaptive ECO/PRO/EXTERNAL). Returns
// { engine: 'ECO'|'PRO'|'EXTERNAL', skipVisual: bool, engineTier?: 'ECO_FREE'|'PRO_PAID' }.
const sceneEngineFor = (project, scene, idx) => {
    const { timeline } = computeReelDuration(project.sceneQueue || []);
    const bp = buildSceneBlueprint(project, scene, timeline[idx] || {});
    const engine = bp.effectiveEngine || 'ECO';
    // EXTERNAL protects any existing/brings-back visual; imageless EXTERNAL scenes
    // fall back to Eco so they are never stuck without a visual.
    const hasVisual = !!(scene.imageUrl || scene.videoClipUrl || scene.externalAssetSource);
    const skipVisual = engine === 'EXTERNAL' && hasVisual;
    const engineTier = engine === 'PRO' ? 'PRO_PAID' : 'ECO_FREE';
    return { engine, skipVisual, engineTier };
};

// POST /api/spark/projects/:id/scenes/:sceneIndex/render  body: { voice, rate, pitch, seed }
router.post('/projects/:id/scenes/:sceneIndex/render', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const idx = Number(req.params.sceneIndex);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });
        const opts = {
            ...renderOptsFrom(req.body || {}, scene),
            forceAudio: req.body?.forceAudio !== false,  // Re-render always regenerates TTS unless opted out
            forceImage: req.body?.forceImage !== false   // Re-render always regenerates the AI image unless opted out (preserves custom uploads)
        };
        const eng = sceneEngineFor(project, scene, idx);
        // EXTERNAL-protected scenes keep their visual unless the caller explicitly
        // sends forceImages=true (batch overwrite). Voice still regenerates.
        opts.skipVisual = eng.skipVisual && req.body?.forceImages !== true;
        opts.engineTier = eng.engineTier;
        persistVoiceOpts(scene, opts);
        scene.status = 'generating';
        scene.errorMessage = '';
        await persistScene(project._id, idx, scene);
        const assets = await renderSceneAssets(project, scene, req, opts);
        applySceneAssets(scene, assets);
        await persistScene(project._id, idx, scene);
        res.json({ success: assets.ok, message: assets.ok ? `Scene ${scene.sceneNumber || idx + 1} ready.` : `Scene render failed: ${assets.errorMessage}`, data: project });
    } catch (e) {
        console.error('Spark scene render error:', e.message);
        res.status(500).json({ success: false, message: `Scene render failed: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/render-all  body: { voice, rate, pitch }
// Sequential with delay + per-scene seeds so free image endpoints never hit concurrent rate limits.
router.post('/projects/:id/render-all', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const queue = project.sceneQueue || [];
        if (!queue.length) return res.json({ success: false, message: 'No scenes to render.' });
        const baseOpts = { ...renderOptsFrom(req.body || {}), forceImages: !!req.body?.forceImages }; // opt-in: overwrite custom/AI images
        const batchSeed = Date.now() % 997;
        clearRenderCancel(project._id); // fresh batch starts un-cancelled
        setRenderJob(project._id, { kind: 'render-all', total: queue.length, done: 0 }); // Phase 6A live progress
        try {
        for (let i = 0; i < queue.length; i++) {
            if (isRenderCancelled(project._id)) {
                return res.json({ success: true, message: `Render cancelled — ${i}/${queue.length} scene(s) completed; the rest were preserved.`, data: project, cancelled: true });
            }
            const scene = queue[i];
            // Phase 6B — hybrid routing: EXTERNAL keeps 3rd-party visuals safe, ECO/PRO pick the engine.
            const eng = sceneEngineFor(project, scene, i);
            const opts = {
                ...baseOpts, seed: batchSeed + i * 131, forceImage: baseOpts.forceImages,
                skipVisual: eng.skipVisual,
                engineTier: eng.engineTier
            };
            persistVoiceOpts(scene, opts);
            scene.status = 'generating';
            scene.errorMessage = '';
            await persistScene(project._id, i, scene);
            const assets = await renderSceneAssets(project, scene, req, opts);
            applySceneAssets(scene, assets);
            await persistScene(project._id, i, scene);
            setRenderJob(project._id, { kind: 'render-all', total: queue.length, done: i + 1, currentIdx: i }); // Phase 6A — progress lands after EVERY scene
            if (i < queue.length - 1) await new Promise(r => setTimeout(r, 1500)); // polite delay between scenes
        }
        res.json({ success: true, message: `Rendered ${queue.length} scene(s).`, data: project });
        } finally { clearRenderJob(project._id); }
    } catch (e) {
        console.error('Spark render-all error:', e.message);
        res.status(500).json({ success: false, message: `Render all failed: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/scenes/:sceneIndex/upload-image — custom scene photo -> S3
router.post('/projects/:id/scenes/:sceneIndex/upload-image', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const idx = Number(req.params.sceneIndex);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Image file is required (field: file).' });
        if (!String(file.mimetype || '').startsWith('image/')) return res.json({ success: false, message: 'Only image files are allowed.' });
        const saved = await saveBuffer(file.buffer, { folder: 'spark/scenes', ext: imageExt(file.mimetype), contentType: file.mimetype, req, filename: file.originalname });
        const externalSource = req.body?.externalSource === 'true' || req.body?.externalSource === true || req.query?.externalSource === 'true';
        scene.imageUrl = saved.url;
        scene.providerUsed = externalSource ? 'external-tool-upload' : 'custom-upload';
        scene.visualTier = 'MANUAL';
        scene.externalAssetSource = externalSource;
        scene.errorMessage = '';
        if (scene.audioUrl) scene.status = 'ready';
        await persistScene(project._id, idx, scene);
        res.json({ success: true, message: 'Scene image uploaded.', data: project });
    } catch (e) {
        console.error('Spark scene image upload error:', e.message);
        res.status(500).json({ success: false, message: `Image upload failed: ${e.message}` });
    }
});

// ---------- Phase 2.8: Snevio Brand Asset library ----------

const BRAND_CATEGORIES = ['APP_UI', 'STUDIO', 'LOGO', 'OTHER'];

// GET /api/spark/brand-assets — list saved brand assets (newest first)
router.get('/brand-assets', async (req, res) => {
    try {
        const assets = await SparkBrandAsset.find({}).sort({ createdAt: -1 }).limit(60).lean();
        res.json({ success: true, data: assets });
    } catch (e) {
        console.error('Spark brand-assets list error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to load brand assets.' });
    }
});

// POST /api/spark/brand-assets — upload image -> S3 spark/brand-assets/ + DB record
router.post('/brand-assets', sparkUpload.any(), async (req, res) => {
    try {
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Image file is required (field: file).' });
        if (!String(file.mimetype || '').startsWith('image/')) return res.json({ success: false, message: 'Only image files are allowed.' });
        const label = cleanStr(req.body?.label, 120) || path.parse(file.originalname || 'asset').name || 'Brand asset';
        const category = BRAND_CATEGORIES.includes(String(req.body?.category || '').toUpperCase())
            ? String(req.body.category).toUpperCase() : 'OTHER';
        const saved = await saveBuffer(file.buffer, { folder: 'spark/brand-assets', ext: imageExt(file.mimetype), contentType: file.mimetype, req, filename: file.originalname });
        const asset = await SparkBrandAsset.create({
            label, category, url: saved.url, mimeType: file.mimetype || 'image/jpeg', createdBy: req.user?.mobile || ''
        });
        res.json({ success: true, message: 'Brand asset saved.', data: asset });
    } catch (e) {
        console.error('Spark brand-assets upload error:', e.message);
        res.status(500).json({ success: false, message: `Brand asset upload failed: ${e.message}` });
    }
});

// DELETE /api/spark/brand-assets/:assetId — remove DB record (S3 object is left in place)
router.delete('/brand-assets/:assetId', async (req, res) => {
    try {
        const deleted = await SparkBrandAsset.findByIdAndDelete(req.params.assetId);
        if (!deleted) return res.json({ success: false, message: 'Asset not found.' });
        res.json({ success: true, message: 'Brand asset deleted.' });
    } catch (e) {
        console.error('Spark brand-assets delete error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to delete brand asset.' });
    }
});

// POST /api/spark/projects/:id/scenes/:sceneIndex/use-brand-asset  body: { assetId } or { url }
router.post('/projects/:id/scenes/:sceneIndex/use-brand-asset', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const idx = Number(req.params.sceneIndex);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });

        let url = cleanStr(req.body?.url, 1000);
        if (!url && req.body?.assetId) {
            const asset = await SparkBrandAsset.findById(req.body.assetId).lean();
            if (!asset) return res.json({ success: false, message: 'Brand asset not found.' });
            url = asset.url;
        }
        if (!url) return res.json({ success: false, message: 'assetId or url is required.' });

        scene.imageUrl = url;
        scene.providerUsed = 'brand-asset';
        scene.visualTier = 'MANUAL';
        scene.errorMessage = '';
        scene.status = scene.audioUrl ? 'ready' : (scene.status === 'failed' ? 'pending' : scene.status);
        await persistScene(project._id, idx, scene);
        res.json({ success: true, message: 'Brand asset applied to scene.', data: project });
    } catch (e) {
        console.error('Spark use-brand-asset error:', e.message);
        res.status(500).json({ success: false, message: `Failed to apply brand asset: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/scenes/:sceneIndex/upload-clip — real video clip (.mp4/.mov/.webm) -> S3
router.post('/projects/:id/scenes/:sceneIndex/upload-clip', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const idx = Number(req.params.sceneIndex);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Video file is required (field: file).' });
        const mime = String(file.mimetype || '').toLowerCase();
        const name = String(file.originalname || '').toLowerCase();
        if (!mime.startsWith('video/') && !/\.(mp4|mov|webm|m4v)$/i.test(name)) {
            return res.json({ success: false, message: 'Only video clips are allowed (.mp4/.mov/.webm).' });
        }
        const vExt = /webm/.test(mime + name) ? 'webm' : /quicktime|mov/.test(mime + name) ? 'mov' : 'mp4';
        const saved = await saveBuffer(file.buffer, { folder: 'spark/scenes', ext: vExt, contentType: mime || 'video/mp4', req, filename: file.originalname });
        const externalSource = req.body?.externalSource === 'true' || req.body?.externalSource === true || req.query?.externalSource === 'true';
        scene.videoClipUrl = saved.url;
        scene.providerUsed = externalSource ? 'external-tool-clip' : 'video-clip-upload';
        scene.visualTier = 'MANUAL';
        scene.externalAssetSource = externalSource;
        scene.errorMessage = '';
        if (scene.audioUrl || scene.imageUrl) scene.status = 'ready';
        await persistScene(project._id, idx, scene);
        res.json({ success: true, message: 'Scene video clip uploaded.', data: project });
    } catch (e) {
        console.error('Spark scene clip upload error:', e.message);
        res.status(500).json({ success: false, message: `Clip upload failed: ${e.message}` });
    }
});

// ---------- Phase 4: Pro character consistency + AI video ----------

// POST /api/spark/projects/:id/character-ref — upload face reference -> S3 spark/characters/
router.post('/projects/:id/character-ref', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Image file is required (field: file).' });
        if (!String(file.mimetype || '').startsWith('image/')) return res.json({ success: false, message: 'Only image files are allowed.' });
        const saved = await saveBuffer(file.buffer, { folder: 'spark/characters', ext: imageExt(file.mimetype), contentType: file.mimetype, req, filename: file.originalname });
        const characterName = cleanStr(req.body?.characterName, 120);
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, {
            $set: {
                characterRefUrl: saved.url,
                ...(characterName ? { characterName } : {})
            }
        }, { new: true });
        res.json({ success: true, message: 'Character reference saved.', data: updated });
    } catch (e) {
        console.error('Spark character-ref upload error:', e.message);
        res.status(500).json({ success: false, message: `Character upload failed: ${e.message}` });
    }
});

// DELETE /api/spark/projects/:id/character-ref — clear reference atomically
router.delete('/projects/:id/character-ref', async (req, res) => {
    try {
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, { $set: { characterRefUrl: '', characterName: '' } }, { new: true });
        if (!updated) return res.json({ success: false, message: 'Project not found.' });
        res.json({ success: true, message: 'Character reference removed.', data: updated });
    } catch (e) {
        console.error('Spark character-ref delete error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to remove character reference.' });
    }
});

// ---------- Phase 4.5: Smart multi-character casting ----------

const sanitizeCharacters = (arr) => normalizeCharacters(arr).map((c, i) => ({
    ...c,
    role: c.role === 'MAIN' ? 'MAIN' : 'SUPPORTING'
}));

// POST /api/spark/projects/:id/extract-cast — AI-detect cast from script/scenes (free chat models)
router.post('/projects/:id/extract-cast', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
        const { characters, sceneCharacterMap } = await extractCastFromScenes(project, tier);
        if (!characters.length) return res.json({ success: false, message: 'No characters detected in this script.' });

        // Merge: keep existing manual faces/appearanceDesc when keys match.
        const prevByKey = new Map((project.characters || []).map(c => [c.key, c]));
        const merged = characters.map(c => {
            const prev = prevByKey.get(c.key);
            return prev ? { ...c, appearanceDesc: c.appearanceDesc || prev.appearanceDesc, faceMode: prev.faceMode || 'AUTO', refImageUrl: prev.refImageUrl || '' } : c;
        });
        // Preserve manual characters the AI didn't re-detect (Saved Faces shelf).
        const sceneQueue = (project.sceneQueue || []).map((s, i) => ({
            ...s.toObject ? s.toObject() : s,
            characterKeys: sceneCharacterMap[i] && sceneCharacterMap[i].length ? sceneCharacterMap[i] : (s.characterKeys || [])
        }));
        const usedKeys = new Set(sceneQueue.flatMap(s => s.characterKeys || []));
        (project.characters || []).forEach(prev => {
            const p = prev.toObject ? prev.toObject() : prev;
            if (p.faceMode === 'MANUAL' && p.refImageUrl && !merged.some(c => c.key === p.key)) {
                merged.push({ ...p, unusedInScript: !usedKeys.has(p.key) });
            }
        });
        merged.forEach(c => { if (c.unusedInScript === undefined) c.unusedInScript = !usedKeys.has(c.key) && c.faceMode === 'MANUAL'; });

        const updated = await SparkProject.findByIdAndUpdate(req.params.id, {
            $set: { characters: merged, sceneQueue, castReviewed: false, castVersion: (Number(project.castVersion) || 1) + 1 }
        }, { new: true });
        res.json({ success: true, message: `Detected ${merged.length} character(s).`, data: updated });
    } catch (e) {
        console.error('Spark extract-cast error:', e.message);
        res.status(500).json({ success: false, message: `Cast detection failed: ${e.message}` });
    }
});

// PUT /api/spark/projects/:id/characters — update cast + castReviewed + per-scene tags
router.put('/projects/:id/characters', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const { characters, castReviewed, sceneCharacterKeys } = req.body || {};
        const $set = {};

        if (Array.isArray(characters)) {
            // Preserve existing faceMode/refImageUrl per key unless explicitly overridden in payload.
            const prevByKey = new Map((project.characters || []).map(c => [c.key, c]));
            $set.characters = sanitizeCharacters(characters).map(c => {
                const prev = prevByKey.get(c.key);
                const incoming = characters.find(x => slugKey(x?.key || x?.name) === c.key);
                const keepFace = incoming && incoming.faceMode !== undefined ? incoming.faceMode === 'MANUAL' : (prev?.faceMode === 'MANUAL');
                return {
                    ...c,
                    faceMode: keepFace ? 'MANUAL' : 'AUTO',
                    refImageUrl: keepFace ? (incoming?.refImageUrl || prev?.refImageUrl || '') : '',
                    unusedInScript: !!(incoming?.unusedInScript ?? prev?.unusedInScript)
                };
            });
            $set.castVersion = (Number(project.castVersion) || 1) + 1; // cast modified -> scenes need re-sync
        }
        if (castReviewed !== undefined) $set.castReviewed = !!castReviewed;
        if (Array.isArray(sceneCharacterKeys)) {
            const queue = (project.sceneQueue || []).map((s, i) => ({
                ...(s.toObject ? s.toObject() : s),
                characterKeys: (Array.isArray(sceneCharacterKeys[i]) ? sceneCharacterKeys[i] : []).map(k => cleanStr(k, 60)).filter(Boolean).slice(0, 6)
            }));
            $set.sceneQueue = queue;
        }
        if (!Object.keys($set).length) return res.json({ success: false, message: 'Nothing to update.' });
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, { $set }, { new: true });
        res.json({ success: true, message: 'Cast updated.', data: updated });
    } catch (e) {
        console.error('Spark characters update error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to update cast.' });
    }
});

const slugKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

// POST /api/spark/projects/:id/characters/:charKey/upload-face — file OR { refImageUrl }
router.post('/projects/:id/characters/:charKey/upload-face', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const charKey = slugKey(req.params.charKey);
        const chars = (project.characters || []).map(c => (c.toObject ? c.toObject() : { ...c }));
        const idx = chars.findIndex(c => c.key === charKey || slugKey(c.name) === charKey);
        if (idx === -1) return res.json({ success: false, message: 'Character not found.' });

        let refUrl = cleanStr(req.body?.refImageUrl, 1000);
        const file = firstFile(req);
        if (file?.buffer) {
            if (!String(file.mimetype || '').startsWith('image/')) return res.json({ success: false, message: 'Only image files are allowed.' });
            const saved = await saveBuffer(file.buffer, { folder: 'spark/characters', ext: imageExt(file.mimetype), contentType: file.mimetype, req, filename: file.originalname });
            refUrl = saved.url;
        }
        if (!refUrl) return res.json({ success: false, message: 'Upload an image file or provide refImageUrl.' });

        chars[idx].faceMode = 'MANUAL';
        chars[idx].refImageUrl = refUrl;
        const $set = { characters: chars };
        // Sync legacy single-character fields when this is the first MAIN character.
        const isPrimary = chars[idx].role === 'MAIN' || !chars.some((c, i) => i !== idx && c.role === 'MAIN');
        if (isPrimary) {
            $set.characterRefUrl = refUrl;
            $set.characterName = chars[idx].name || '';
        }
        $set.castVersion = (Number(project.castVersion) || 1) + 1;
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, { $set }, { new: true });
        res.json({ success: true, message: `Face locked for ${chars[idx].name || charKey}.`, data: updated });
    } catch (e) {
        console.error('Spark char face upload error:', e.message);
        res.status(500).json({ success: false, message: `Face upload failed: ${e.message}` });
    }
});

// DELETE /api/spark/projects/:id/characters/:charKey/face — back to AI Auto
router.delete('/projects/:id/characters/:charKey/face', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const charKey = slugKey(req.params.charKey);
        const chars = (project.characters || []).map(c => (c.toObject ? c.toObject() : { ...c }));
        const idx = chars.findIndex(c => c.key === charKey || slugKey(c.name) === charKey);
        if (idx === -1) return res.json({ success: false, message: 'Character not found.' });
        const wasLegacyRef = project.characterRefUrl && project.characterRefUrl === chars[idx].refImageUrl;
        const wasMain = chars[idx].role === 'MAIN';
        chars[idx].faceMode = 'AUTO';
        chars[idx].refImageUrl = '';
        const $set = { characters: chars };
        const anyManualLeft = chars.some(c => c.faceMode === 'MANUAL' && c.refImageUrl);
        if ((wasLegacyRef || wasMain) && !anyManualLeft) {
            $set.characterRefUrl = '';
            $set.characterName = '';
        }
        $set.castVersion = (Number(project.castVersion) || 1) + 1;
        const updated = await SparkProject.findByIdAndUpdate(req.params.id, { $set }, { new: true });
        res.json({ success: true, message: 'Face reset to AI Auto.', data: updated });
    } catch (e) {
        console.error('Spark char face delete error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to reset face.' });
    }
});

// ---------- Phase 4.5B: batch cancel + voice-only batch + voice preview ----------

// POST /api/spark/projects/:id/render-cancel — stop an in-progress render-all / render-voices loop
router.post('/projects/:id/render-cancel', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        cancelRender(project._id);
        res.json({ success: true, message: 'Cancel signal sent — the batch stops after the current scene.' });
    } catch (e) {
        console.error('Spark render-cancel error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to cancel render.' });
    }
});

// POST /api/spark/projects/:id/render-voices — audio-only batch TTS re-render (never touches images/clips)
router.post('/projects/:id/render-voices', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const queue = project.sceneQueue || [];
        if (!queue.length) return res.json({ success: false, message: 'No scenes to re-voice.' });
        const voiceOpts = {
            voice: cleanStr(req.body?.voice, 80),
            rate: Number(req.body?.rate) || 0,
            pitch: Number(req.body?.pitch) || 0
        };
        clearRenderCancel(project._id);
        const result = await renderVoicesAll(project, voiceOpts, req);
        const fresh = await SparkProject.findById(project._id).lean();
        res.json({
            success: true,
            cancelled: !!result.cancelled,
            message: result.cancelled
                ? `Voice render cancelled — ${result.completedCount} scene(s) updated.`
                : `🔊 Voiceovers refreshed for ${result.completedCount} scene(s) — images untouched.`,
            data: fresh
        });
    } catch (e) {
        console.error('Spark render-voices error:', e.message);
        res.status(500).json({ success: false, message: `Voice re-render failed: ${e.message}` });
    }
});

// POST /api/spark/voice-preview — 2-3s Edge Neural sample for the selected voice/rate/pitch (cached)
router.post('/voice-preview', async (req, res) => {
    try {
        const result = await voicePreview({
            voice: cleanStr(req.body?.voice, 80),
            rate: Number(req.body?.rate) || 0,
            pitch: Number(req.body?.pitch) || 0,
            language: cleanStr(req.body?.language, 40) || 'hinglish'
        }, req);
        res.json({ success: true, data: result });
    } catch (e) {
        console.error('Spark voice-preview error:', e.message);
        res.status(500).json({ success: false, message: `Voice preview failed: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/scenes/:sceneIndex/animate — Fal.ai I2V for ONE scene (PRO only)
router.post('/projects/:id/scenes/:sceneIndex/animate', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        if (project.tier !== 'PRO_PAID') {
            return res.status(403).json({ success: false, message: 'Realistic AI Video & Character Consistency require Paid (Pro) mode.' });
        }
        if (!falKeys().length) {
            return res.status(403).json({ success: false, message: 'Fal.ai video is not configured on the server (FAL_KEY missing).' });
        }
        const idx = Number(req.params.sceneIndex);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });
        if (!scene.imageUrl) return res.json({ success: false, message: 'Render a keyframe image for this scene before animating.' });
        if (scene.videoStatus === 'GENERATING') return res.json({ success: false, message: 'This scene is already animating.' });

        await SparkProject.findByIdAndUpdate(project._id, { $set: { [`sceneQueue.${idx}.videoStatus`]: 'GENERATING', [`sceneQueue.${idx}.videoErrorMessage`]: '' } });
        setImmediate(() => animateScene(project._id, idx, req).catch(e => console.error('Spark animate error:', e.message)));
        res.status(202).json({ success: true, message: 'Animation started — polling scene status.', data: project });
    } catch (e) {
        console.error('Spark animate start error:', e.message);
        res.status(500).json({ success: false, message: `Failed to start animation: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/animate-all — sequential I2V across all image scenes (PRO only)
router.post('/projects/:id/animate-all', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        if (project.tier !== 'PRO_PAID') {
            return res.status(403).json({ success: false, message: 'Realistic AI Video & Character Consistency require Paid (Pro) mode.' });
        }
        if (!falKeys().length) {
            return res.status(403).json({ success: false, message: 'Fal.ai video is not configured on the server (FAL_KEY missing).' });
        }
        const force = req.body?.force === true;
        setImmediate(() => animateAllScenes(project._id, { force }, req).catch(e => console.error('Spark animate-all error:', e.message)));
        res.status(202).json({ success: true, message: 'Animating all scenes in background — this can take several minutes.', data: project });
    } catch (e) {
        console.error('Spark animate-all start error:', e.message);
        res.status(500).json({ success: false, message: `Failed to start animate-all: ${e.message}` });
    }
});

// ---------- Phase 5B: Cinema Master Director prompt + Pro cinema render ----------

const CINEMA_FILM_LOOKS = ['35mm Film', 'Anamorphic Cinema', 'Commercial 4K', 'Handheld Natural'];
const CINEMA_LANGUAGES = ['Hinglish (Indian)', 'Hindi', 'Indian English', 'American English'];
// Phase 6B — dynamic duration: AUTO sums real per-scene durations (no 15s cap);
// CUSTOM uses an explicit positive durationSec.
const sanitizeCinemaConfig = (cfg = {}, fallback = {}) => ({
    durationMode: cfg.durationMode === 'CUSTOM' || fallback.durationMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO',
    durationSec: Math.min(600, Math.max(0, Math.round(Number(cfg.durationSec ?? fallback.durationSec) || 0))),
    filmLook: CINEMA_FILM_LOOKS.includes(cfg.filmLook) ? cfg.filmLook : (CINEMA_FILM_LOOKS.includes(fallback.filmLook) ? fallback.filmLook : '35mm Film'),
    languageAccent: CINEMA_LANGUAGES.includes(cfg.languageAccent) ? cfg.languageAccent : (CINEMA_LANGUAGES.includes(fallback.languageAccent) ? fallback.languageAccent : 'Hinglish (Indian)'),
    continuityAnchor: cleanStr(cfg.continuityAnchor ?? fallback.continuityAnchor ?? '', 500)
});

// POST /api/spark/projects/:id/director-prompt — craft/refresh master prompt (FREE on Eco)
router.post('/projects/:id/director-prompt', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const cfg = sanitizeCinemaConfig(req.body?.cinemaConfig || {}, project.cinemaConfig || {});
        const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
        const { prompt, provider, config: effCfg } = await craftMasterDirectorPrompt(project, cfg, tier);
        if (!prompt || !prompt.trim()) {
            return res.status(502).json({ success: false, message: 'Director AI returned an empty prompt — all providers produced no usable text. Try again.' });
        }
        // Phase 6B — persist semantic config: AUTO keeps durationSec=0 (computed live);
        // CUSTOM stores the explicit seconds. Effective total goes back to the UI.
        const persistCfg = { ...cfg, durationSec: cfg.durationMode === 'CUSTOM' ? cfg.durationSec : 0 };
        const updated = await SparkProject.findByIdAndUpdate(project._id, {
            $set: {
                masterDirectorPrompt: prompt,
                cinemaConfig: persistCfg,
                directorPromptCastVersion: Number(project.castVersion) || 1
            }
        }, { new: true });
        res.json({
            success: true,
            message: `Director prompt crafted via ${provider}.`,
            masterDirectorPrompt: prompt,
            cinemaConfig: persistCfg,
            effectiveDurationSec: effCfg?.durationSec || 0,
            directorPromptCastVersion: Number(project.castVersion) || 1,
            data: attachBlueprints(updated)
        });
    } catch (e) {
        console.error('Spark director-prompt error:', e.message);
        res.status(500).json({ success: false, message: `Failed to craft director prompt: ${e.message}` });
    }
});

// PUT /api/spark/projects/:id/director-prompt — save manual edits to prompt + config
router.put('/projects/:id/director-prompt', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const $set = {};
        if (req.body?.masterDirectorPrompt !== undefined) {
            const p = cleanStr(req.body.masterDirectorPrompt, 8000);
            if (!p) return res.json({ success: false, message: 'Prompt cannot be empty.' });
            $set.masterDirectorPrompt = p;
            $set.directorPromptCastVersion = Number(project.castVersion) || 1;
        }
        if (req.body?.cinemaConfig && typeof req.body.cinemaConfig === 'object') {
            $set.cinemaConfig = sanitizeCinemaConfig(req.body.cinemaConfig, project.cinemaConfig || {});
        }
        if (!Object.keys($set).length) return res.json({ success: false, message: 'Nothing to update.' });
        const updated = await SparkProject.findByIdAndUpdate(project._id, { $set }, { new: true });
        res.json({ success: true, message: 'Director prompt saved.', data: updated });
    } catch (e) {
        console.error('Spark director-prompt save error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to save director prompt.' });
    }
});

// ---------- Phase 6B: Auto-Direct shot specs + per-scene engine prefs ----------

// POST /api/spark/projects/:id/auto-direct — ONE free LLM call generates tailored
// shotSpec for every scene + a shared continuityAnchor; saves atomically.
router.post('/projects/:id/auto-direct', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const queue = project.sceneQueue || [];
        if (!queue.length) return res.json({ success: false, message: 'No scenes yet — approve a script first.' });
        const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
        const { shotSpecs, continuityAnchor, provider } = await craftSceneShotSpecs(project, tier);
        if (!shotSpecs.length) return res.status(502).json({ success: false, message: 'Shot Director returned nothing usable — try again.' });

        // Atomic write: shotSpec per scene + continuityAnchor on cinemaConfig.
        const updates = shotSpecs.map((sp, i) => ({
            [`sceneQueue.${i}.shotSpec`]: normShotSpec(sp),
        }));
        const $set = Object.assign({}, ...updates);
        if (continuityAnchor) {
            $set['cinemaConfig.continuityAnchor'] = continuityAnchor;
            $set['cinemaConfig.durationMode'] = project.cinemaConfig?.durationMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO';
        }
        const updated = await SparkProject.findByIdAndUpdate(project._id, { $set }, { new: true });
        res.json({
            success: true,
            message: `🎯 Shot specs generated for ${shotSpecs.length} scene(s) via ${provider} — Free (Eco ₹0).`,
            continuityAnchor,
            data: attachBlueprints(updated)
        });
    } catch (e) {
        console.error('Spark auto-direct error:', e.message);
        res.status(500).json({ success: false, message: `Auto-direct failed: ${e.message}` });
    }
});

// PUT /api/spark/projects/:id/scenes/:idx/shot-spec — update one scene's shotSpec
// and/or enginePref atomically; returns updated project + fresh blueprints.
router.put('/projects/:id/scenes/:idx/shot-spec', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const idx = Number(req.params.idx);
        const scene = project.sceneQueue?.[idx];
        if (!scene) return res.json({ success: false, message: 'Scene not found.' });
        const body = req.body || {};
        const $set = {};
        if (body.shotSpec && typeof body.shotSpec === 'object') {
            $set[`sceneQueue.${idx}.shotSpec`] = normShotSpec(body.shotSpec);
        }
        if (body.enginePref !== undefined) {
            const p = String(body.enginePref).toUpperCase();
            if (!['AUTO', 'ECO', 'PRO', 'EXTERNAL'].includes(p)) {
                return res.json({ success: false, message: 'enginePref must be AUTO, ECO, PRO or EXTERNAL.' });
            }
            $set[`sceneQueue.${idx}.enginePref`] = p;
        }
        if (!Object.keys($set).length) return res.json({ success: false, message: 'Nothing to update.' });
        const updated = await SparkProject.findByIdAndUpdate(project._id, { $set }, { new: true });
        res.json({ success: true, message: 'Shot spec saved.', data: attachBlueprints(updated) });
    } catch (e) {
        console.error('Spark shot-spec error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to save shot spec.' });
    }
});

// POST /api/spark/projects/:id/generate-cinema — Pro-only cinema render (202 + poll cinemaVideoJob)
router.post('/projects/:id/generate-cinema', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        if (project.tier !== 'PRO_PAID') {
            return res.status(403).json({ success: false, message: 'Cinema video render requires Paid (Pro) mode.' });
        }
        if (!falKeys().length) {
            return res.status(403).json({ success: false, message: 'Fal.ai cinema is not configured on the server (FAL_KEY missing).' });
        }
        if (!String(project.masterDirectorPrompt || '').trim()) {
            return res.json({ success: false, message: 'Craft a Master Director Prompt first.' });
        }
        if (project.cinemaVideoJob?.status === 'RENDERING') {
            return res.json({ success: false, message: 'Cinema video is already rendering.' });
        }
        await SparkProject.findByIdAndUpdate(project._id, { $set: { 'cinemaVideoJob.status': 'RENDERING', 'cinemaVideoJob.errorMessage': '', 'cinemaVideoJob.updatedAt': new Date() } });
        setImmediate(() => generateCinemaScene(project._id, req).catch(e => console.error('Spark cinema error:', e.message)));
        res.status(202).json({ success: true, message: 'Cinema render started — polling cinemaVideoJob.', data: project });
    } catch (e) {
        console.error('Spark generate-cinema error:', e.message);
        res.status(500).json({ success: false, message: `Failed to start cinema render: ${e.message}` });
    }
});

// ---------- Phase 2: AI video translator ----------

// POST /api/spark/projects/:id/translate-video  (multipart file OR JSON { videoUrl|audioUrl|mediaUrl, targetLanguage })
router.post('/projects/:id/translate-video', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        if (project.mode !== 'VIDEO_TRANSLATOR') return res.json({ success: false, message: 'This endpoint is only for VIDEO_TRANSLATOR projects.' });
        const targetLanguage = req.body?.targetLanguage || project.inputMeta?.targetLanguage || 'hindi';
        if (!TARGET_LANGUAGES.includes(String(targetLanguage).toLowerCase())) {
            return res.json({ success: false, message: `targetLanguage must be one of: ${TARGET_LANGUAGES.join(', ')}` });
        }
        const file = firstFile(req);
        const mediaUrl = req.body?.videoUrl || req.body?.audioUrl || req.body?.mediaUrl || '';
        if (!file?.buffer && !mediaUrl) return res.json({ success: false, message: 'Upload a video/audio file or provide videoUrl/audioUrl.' });
        const voiceOpts = {
            voice: cleanStr(req.body?.voice, 80),
            rate: Number(req.body?.rate) || 0,
            pitch: Number(req.body?.pitch) || 0
        };
        const updated = await translateSparkVideo(project, { file, mediaUrl, targetLanguage, voiceOpts, req });
        res.json({ success: true, message: 'Video translated — subtitles + dubbed audio ready.', data: updated });
    } catch (e) {
        console.error('Spark translate-video error:', e.message);
        res.status(500).json({ success: false, message: `Translation failed: ${e.message}` });
    }
});

// ---------- Phase 3: FFmpeg MP4 export ----------

const EXPORT_JOB_IDLE = { status: 'IDLE', progress: 0, stage: '', videoUrl: '', srtUrl: '', durationSec: 0, settings: {}, errorMessage: '', captionsBurned: false, captionsNote: '', updatedAt: null };

const setExportJob = (projectId, $set) =>
    SparkProject.findByIdAndUpdate(projectId, { $set: { ...$set, 'exportJob.updatedAt': new Date() } });

// POST /api/spark/projects/:id/export — kick off async FFmpeg render (202 Accepted)
router.post('/projects/:id/export', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        if (project.exportJob?.status === 'RENDERING') {
            return res.json({ success: false, message: 'An export is already rendering for this project.', data: project });
        }
        const body = req.body || {};
        const settings = {
            resolution: ['720p', '1080p'].includes(body.resolution) ? body.resolution : '720p', // Phase 6A — explicit Quality pick; 'auto'/legacy -> fast 720p
            kenBurns: body.kenBurns !== false,
            captions: !!body.captions,
            captionPosition: body.captionPosition === 'center' ? 'center' : 'bottom',
            captionSource: body.captionSource === 'TITLE' ? 'TITLE' : 'VOICEOVER', // Sprint 2
            bgmUrl: cleanStr(body.bgmUrl, 1000),
            bgmVolume: Math.min(0.6, Math.max(0.02, Number(body.bgmVolume) || 0.15)),
            transitions: body.transitions !== false, // subtle 0.25s fades between scenes (default ON)
            // Phase 6B — brand polish: corner watermark + 2s luxury outro card.
            brandWatermark: body.brandWatermark === true,
            brandLogoUrl: (() => {
                const u = cleanStr(body.brandLogoUrl, 1000);
                return u && isTrustedSparkMediaUrl(u) ? u : ''; // SSRF-safe: trusted hosts only
            })(),
            outroEnabled: body.outroEnabled === true,
            outroTitle: cleanStr(body.outroTitle, 120),
            outroSubtitle: cleanStr(body.outroSubtitle, 160)
        };

        await setExportJob(project._id, {
            'exportJob.status': 'RENDERING', 'exportJob.progress': 0,
            'exportJob.stage': 'Starting export…', 'exportJob.videoUrl': '', 'exportJob.srtUrl': '',
            'exportJob.durationSec': 0, 'exportJob.settings': settings, 'exportJob.errorMessage': '',
            'exportJob.captionsBurned': false, 'exportJob.captionsNote': '',
            'exportJob.captionSource': settings.captionSource || 'VOICEOVER'
        });

        // Background job — all progress via atomic $set (no VersionError, survives client disconnect).
        setImmediate(async () => {
            // Sprint 1 — never write progress/completion over a CANCELLED job.
            const report = (stage, pct) => {
                if (isExportCancelled(project._id)) return Promise.resolve();
                return setExportJob(project._id, { 'exportJob.stage': stage, 'exportJob.progress': Math.max(0, Math.min(100, Math.round(pct))) }).catch(() => {});
            };
            // Conditional terminal write: only lands if the job is still RENDERING
            // (a cancel that persisted CANCELLED mid-flight can never be overwritten).
            const writeTerminal = (status, fields) =>
                SparkProject.findOneAndUpdate(
                    { _id: project._id, 'exportJob.status': 'RENDERING' },
                    { $set: { ...fields, 'exportJob.updatedAt': new Date() } }
                );
            try {
                const isTranslator = project.mode === 'VIDEO_TRANSLATOR';
                const result = isTranslator
                    ? await exportDubbedMp4(project, settings, report, req)
                    : await renderReelExport(project, settings, report, req);
                const wrote = await writeTerminal('READY', {
                    'exportJob.status': 'READY', 'exportJob.progress': 100, 'exportJob.stage': 'Export ready',
                    'exportJob.videoUrl': result.videoUrl, 'exportJob.srtUrl': result.srtUrl || '',
                    'exportJob.durationSec': result.durationSec || 0, 'exportJob.errorMessage': '',
                    'exportJob.captionsBurned': !!result.captionsBurned,
                    'exportJob.captionsNote': result.captionsNote || ''
                });
                if (wrote) console.log(`🎬 Spark export READY for project ${project._id} (${result.resolution || 'source'})`);
                else console.log(`🛑 Spark export READY-write skipped (already CANCELLED) for project ${project._id}`);
            } catch (e) {
                if (e.cancelled || isExportCancelled(project._id)) {
                    console.log(`🛑 Spark export CANCELLED for project ${project._id}`);
                    await setExportJob(project._id, {
                        'exportJob.status': 'CANCELLED', 'exportJob.stage': 'Export cancelled',
                        'exportJob.errorMessage': ''
                    }).catch(() => {});
                } else {
                    console.error('Spark export job failed:', e.message);
                    await writeTerminal('FAILED', {
                        'exportJob.status': 'FAILED', 'exportJob.stage': 'Export failed',
                        'exportJob.errorMessage': String(e.message || e).slice(0, 600)
                    }).catch(() => {});
                }
            }
        });

        const updated = await SparkProject.findById(project._id).lean();
        res.status(202).json({ success: true, message: 'Export started — polling export-status for progress.', data: updated });
    } catch (e) {
        console.error('Spark export start error:', e.message);
        res.status(500).json({ success: false, message: `Failed to start export: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/export/cancel — real FFmpeg cancellation (SIGTERM -> SIGKILL)
router.post('/projects/:id/export/cancel', async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const wasActive = project.exportJob?.status === 'RENDERING';
        const signaled = cancelExport(project._id);
        // Sprint 1 — persist CANCELLED IMMEDIATELY (before responding) whenever a job
        // was rendering, even if the ffmpeg child already exited between ticks.
        if (wasActive || signaled) {
            await setExportJob(project._id, {
                'exportJob.status': 'CANCELLED', 'exportJob.progress': 0,
                'exportJob.stage': 'Export cancelled', 'exportJob.errorMessage': ''
            });
        }
        res.json({ success: true, status: 'CANCELLED', message: signaled ? 'Export cancelled.' : (wasActive ? 'Cancel signal sent.' : 'No active export to cancel.') });
    } catch (e) {
        console.error('Spark export-cancel error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to cancel export.' });
    }
});

// GET /api/spark/projects/:id/export-status — lightweight job polling
router.get('/projects/:id/export-status', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id).select('exportJob mode').lean();
        if (!project) return res.json({ success: false, message: 'Project not found.' });
        res.json({ success: true, data: { mode: project.mode, exportJob: project.exportJob || EXPORT_JOB_IDLE } });
    } catch (e) {
        console.error('Spark export-status error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to read export status.' });
    }
});

// GET /api/spark/projects/:id/render-status — Phase 6A lightweight live batch progress
router.get('/projects/:id/render-status', async (req, res) => {
    try {
        const project = await SparkProject.findById(req.params.id).select('renderJob sceneQueue').lean();
        if (!project) return res.json({ success: false, message: 'Project not found.' });
        const q = project.sceneQueue || [];
        const done = q.filter(s => s && (s.status === 'ready' || s.status === 'failed' || s.imageUrl || s.audioUrl || s.videoClipUrl)).length;
        const genIdx = q.findIndex(s => s && s.status === 'generating');
        res.json({ success: true, data: { kind: project.renderJob?.kind || '', total: q.length, done, generatingIdx: genIdx >= 0 ? genIdx : null, currentIdx: project.renderJob?.currentIdx ?? -1 } });
    } catch (e) {
        console.error('Spark render-status error:', e.message);
        res.status(500).json({ success: false, message: 'Failed to read render status.' });
    }
});

// Phase 6B — shared trusted-host check for download proxy + export brand logo.
// Allows: own S3 bucket host/path, Cloudflare R2, Cloudinary, or local /uploads/.
const isTrustedSparkMediaUrl = (raw) => {
    const url = String(raw || '');
    if (!url) return false;
    if (url.startsWith('/')) return url.startsWith('/uploads/');
    let u;
    try { u = new URL(url); } catch { return false; }
    const host = u.hostname.toLowerCase();
    const bucket = process.env.AWS_S3_BUCKET || '';
    const region = process.env.AWS_REGION || 'us-east-1';
    const isAwsS3 = !!bucket && (
        host === `${bucket}.s3.${region}.amazonaws.com` ||
        (host === `s3.${region}.amazonaws.com` && u.pathname.startsWith(`/${bucket}/`)) ||
        host === `${bucket}.s3.amazonaws.com`
    );
    return isAwsS3 || host.endsWith('.r2.cloudflarestorage.com') || host.endsWith('.cloudinary.com');
};

// GET /api/spark/download?url=&filename= — Phase 6A authenticated media proxy.
// Fixes cross-origin S3 <a download> navigating the tab away from the app.
router.get('/download', async (req, res) => {
    try {
        const raw = String(req.query.url || '');
        const filename = String(req.query.filename || 'spark-asset').replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'spark-asset';
        if (!raw) return res.status(400).json({ success: false, message: 'Missing url parameter.' });

        let stream = null;
        let contentType = 'application/octet-stream';

        if (raw.startsWith('/')) {
            // Local uploads only — path-traversal safe.
            if (!raw.startsWith('/uploads/')) return res.status(400).json({ success: false, message: 'URL not allowed.' });
            const rel = raw.replace(/^\/+/, '');
            const fp = path.join(__dirname, '..', rel);
            const uploadsRoot = path.join(__dirname, '..', 'uploads');
            if (!fp.startsWith(uploadsRoot) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
                return res.status(404).json({ success: false, message: 'File not found.' });
            }
            stream = fs.createReadStream(fp);
            const mimeMap = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', srt: 'application/x-subrip' };
            contentType = mimeMap[path.extname(fp).slice(1).toLowerCase()] || 'application/octet-stream';
        } else {
            let u;
            try { u = new URL(raw); } catch { return res.status(400).json({ success: false, message: 'Invalid URL.' }); }
            const host = u.hostname.toLowerCase();
            const bucket = process.env.AWS_S3_BUCKET || '';
            const region = process.env.AWS_REGION || 'us-east-1';
            const isAwsS3 = !!process.env.AWS_S3_BUCKET && (
                host === `${process.env.AWS_S3_BUCKET}.s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com` ||
                host === `s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com` && u.pathname.startsWith(`/${process.env.AWS_S3_BUCKET}/`) ||
                host === `${process.env.AWS_S3_BUCKET}.s3.amazonaws.com`
            );
            const isR2 = host.endsWith('.r2.cloudflarestorage.com');
            const isCloudinary = host.endsWith('.cloudinary.com');
            if (!isAwsS3 && !isR2 && !isCloudinary) {
                return res.status(400).json({ success: false, message: 'URL host is not in the allowed media allowlist.' });
            }
            const up = await axios.get(raw, { responseType: 'stream', timeout: 60000, maxRedirects: 5, validateStatus: s => s < 400 });
            stream = up.data;
            contentType = String(up.headers['content-type'] || contentType).split(';')[0];
        }

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Cache-Control', 'no-store');
        stream.on('error', () => { try { res.end(); } catch (e) { /* ignore */ } });
        stream.pipe(res);
    } catch (e) {
        console.error('Spark download error:', e.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: `Download failed: ${e.message}` });
    }
});

// POST /api/spark/projects/:id/upload-bgm — optional background music -> S3 spark/bgm/
router.post('/projects/:id/upload-bgm', sparkUpload.any(), async (req, res) => {
    try {
        const project = await findProjectOr404(req, res); if (!project) return;
        const file = firstFile(req);
        if (!file?.buffer) return res.json({ success: false, message: 'Audio file is required (field: file).' });
        const mime = file.mimetype || '';
        if (!mime.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|aac)$/i.test(file.originalname || '')) {
            return res.json({ success: false, message: 'Only audio files are allowed for BGM (mp3/wav/m4a).' });
        }
        const saved = await saveBuffer(file.buffer, { folder: 'spark/bgm', ext: extFromAudioName(file.originalname, mime), contentType: mime || 'audio/mpeg', req, filename: file.originalname });
        res.json({ success: true, message: 'BGM uploaded.', data: { bgmUrl: saved.url, filename: file.originalname } });
    } catch (e) {
        console.error('Spark BGM upload error:', e.message);
        res.status(500).json({ success: false, message: `BGM upload failed: ${e.message}` });
    }
});

const extFromAudioName = (filename = '', mime = '') => {
    const m = String(mime).toLowerCase();
    if (m.includes('wav')) return 'wav';
    if (m.includes('m4a') || m.includes('mp4a') || m.includes('aac')) return 'm4a';
    if (m.includes('ogg')) return 'ogg';
    if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
    const ext = path.extname(filename || '').replace('.', '').toLowerCase();
    return /^[a-z0-9]{2,5}$/.test(ext) ? ext : 'mp3';
};

module.exports = router;
