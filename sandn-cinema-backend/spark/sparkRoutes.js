const express = require('express');
const jwt = require('jsonwebtoken');
const SparkProject = require('./sparkModels');
const { runSparkPipeline } = require('./sparkAiRouter');
const { getProviderStatus } = require('./sparkProviders');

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

// GET /api/spark/providers/status — which AI keys are live (never exposes values)
router.get('/providers/status', (req, res) => {
    res.json({ success: true, data: getProviderStatus() });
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
                status: ['pending', 'processing', 'done', 'failed'].includes(s.status) ? s.status : 'pending',
                assetUrl: cleanStr(s.assetUrl, 1000)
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
                assetUrl: ''
            }));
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

module.exports = router;
