const mongoose = require('mongoose');

// ==========================================
// ✨ SNEVIO SPARK — Autonomous AI Growth & Video Studio Engine (Phase 1)
// Strictly isolated module — does NOT touch existing Snevio schemas.
// ==========================================

const sparkSceneSchema = new mongoose.Schema({
    sceneNumber: { type: Number },
    durationSec: { type: Number, default: 6 },
    visualType: { type: String, default: 'CINEMATIC_BROLL' }, // CINEMATIC_BROLL | TEXT_CARD | FACE_SHOT | PRODUCT_SHOT
    onScreenText: { type: String, default: '' },
    voiceover: { type: String, default: '' },
    visualPrompt: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'processing', 'generating', 'done', 'ready', 'failed'], default: 'pending' },
    assetUrl: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    videoClipUrl: { type: String, default: '' }, // optional real video clip (eco-friendly footage or Fal.ai I2V)
    videoProviderUsed: { type: String, default: '' }, // 'fal-wan-i2v' | 'fal-kling' | 'custom-clip' | ''
    videoStatus: { type: String, enum: ['IDLE', 'GENERATING', 'READY', 'FAILED'], default: 'IDLE' },
    videoErrorMessage: { type: String, default: '' },
    motionPrompt: { type: String, default: '' }, // camera + subject action for image-to-video
    characterKeys: { type: [String], default: [] }, // Phase 4.5 — cast members in this scene (ordered by prominence)
    // Phase 4.5B — per-scene engine origin tracking (survives later tier switches)
    visualTier: { type: String, enum: ['ECO_FREE', 'PRO_PAID', 'MANUAL', ''], default: '' },
    audioTier: { type: String, enum: ['ECO_FREE', 'PRO_PAID', ''], default: '' },
    audioProviderUsed: { type: String, default: '' },
    audioDurationSec: { type: Number, default: 0 },
    audioUrl: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    providerUsed: { type: String, default: '' },
    syncedCastVersion: { type: Number, default: 0 }, // Phase 5A — cast version this scene's visual was rendered against
    externalAssetSource: { type: Boolean, default: false }, // Phase 5B — asset brought back from a 3rd-party AI tool
    providerNotice: { type: String, default: '' }, // Phase 6A — visible notice e.g. "Fal.ai skipped (HTTP 403) — Eco engine used"
    // Phase 6B — per-scene hybrid engine routing + shot direction spec
    enginePref: { type: String, enum: ['AUTO', 'ECO', 'PRO', 'EXTERNAL'], default: 'AUTO' },
    shotSpec: {
        framing: { type: String, default: '' },
        angle: { type: String, default: '' },
        movement: { type: String, default: '' },
        lens: { type: String, default: '' },
        lighting: { type: String, default: '' },
        microAction: { type: String, default: '' },
        mood: { type: String, default: '' }
    },
    // Phase 2.5 — neural voice settings for the voiceover
    voice: { type: String, default: '' },   // e.g. hi-IN-MadhurNeural
    rate: { type: Number, default: 0 },     // speech rate % (-50..+50), 0 = default
    pitch: { type: Number, default: 0 }     // pitch semitones (-6..+6), 0 = default
}, { _id: false });

const sparkOptionSchema = new mongoose.Schema({
    id: { type: String }, // 'A' | 'B'
    label: { type: String, default: '' }, // 'Studio B2B' | 'Guest B2C'
    concept: { type: String, default: '' },
    whyItWorks: { type: String, default: '' },
    hookLine: { type: String, default: '' }, // mandatory 3-second scroll-stopper
    fullScript: { type: String, default: '' },
    qualityScore: { type: Number, default: 0 },
    criticNotes: { type: String, default: '' },
    scenes: { type: [sparkSceneSchema], default: [] },
    socialMediaKit: {
        instagramReels: { type: Object, default: {} },   // hook, caption, hashtags, pinnedComment, cta
        youtubeShorts: { type: Object, default: {} },    // titles[], description, tags[]
        whatsappBroadcast: { type: Object, default: {} },// message
        facebookLinkedIn: { type: Object, default: {} }, // post text
        thumbnail: { type: Object, default: {} }         // headline, subtext
    }
}, { _id: false });

const sparkProjectSchema = new mongoose.Schema({
    title: { type: String, required: true },
    mode: { type: String, enum: ['MARKETING_REEL', 'STORY_STUDIO', 'VIDEO_TRANSLATOR'], default: 'MARKETING_REEL' },
    tier: { type: String, enum: ['ECO_FREE', 'PRO_PAID'], default: 'ECO_FREE' },
    status: { type: String, enum: ['ACTIVE', 'COMPLETED', 'DELETED'], default: 'ACTIVE' },
    createdBy: { type: String, default: '' }, // admin mobile/role

    // 🧠 Persistent Project Bible — full memory/context until Completed/Deleted
    projectBible: {
        targetAudience: { type: String, default: 'Photography clients & event guests' },
        language: { type: String, default: 'hinglish' }, // hinglish | hindi | english
        tone: { type: String, default: 'premium emotional' },
        familySafeRomanticMode: { type: Boolean, default: true },
        characterName: { type: String, default: '' },
        characterFaceUrl: { type: String, default: '' },
        visualStyle: { type: String, default: 'Luxury Black & Gold cinematic' },
        continuitySummary: { type: String, default: '' }
    },

    // Phase 4 — Pro character consistency reference (Fal.ai Kontext)
    characterRefUrl: { type: String, default: '' },
    characterName: { type: String, default: '' },

    // Phase 4.5 — Smart multi-character cast (auto-detected + manual face locks)
    characters: [{
        key: { type: String, default: '' },              // slug/id e.g. 'studio_owner', 'bride'
        name: { type: String, default: '' },             // 'Studio Owner', 'Priya (Bride)'
        role: { type: String, enum: ['MAIN', 'SUPPORTING'], default: 'SUPPORTING' },
        appearanceDesc: { type: String, default: '' },   // concise visual anchor for prompt consistency
        faceMode: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' },
        refImageUrl: { type: String, default: '' },      // permanent S3 URL when MANUAL
        unusedInScript: { type: Boolean, default: false } // Phase 5A — preserved face from a previous script option
    }],
    castReviewed: { type: Boolean, default: false },    // true once user confirms cast before rendering
    castVersion: { type: Number, default: 1 },          // Phase 5A — bumps on every cast mutation; scenes track syncedCastVersion

    // Phase 5B — 15s Cinema Master Director prompt + optional Pro cinema render
    masterDirectorPrompt: { type: String, default: '' },
    directorPromptCastVersion: { type: Number, default: 0 }, // castVersion the director prompt was crafted against
    // Phase 6B — dynamic-duration cinema config (AUTO sums real per-scene durations; no 15s cap)
    cinemaConfig: {
        durationMode: { type: String, enum: ['AUTO', 'CUSTOM'], default: 'AUTO' },
        durationSec: { type: Number, default: 0 }, // 0 = auto-computed; >0 used only when CUSTOM
        filmLook: { type: String, default: '35mm Film' },
        languageAccent: { type: String, default: 'Hinglish (Indian)' },
        continuityAnchor: { type: String, default: '' } // shared wardrobe/lighting/color-grade note across all scenes
    },
    cinemaVideoJob: {
        status: { type: String, enum: ['IDLE', 'RENDERING', 'READY', 'FAILED'], default: 'IDLE' },
        videoUrl: { type: String, default: '' },
        providerUsed: { type: String, default: '' },
        errorMessage: { type: String, default: '' },
        updatedAt: { type: Date, default: null }
    },

    // Raw user input (story text, translator target lang, etc.)
    inputText: { type: String, default: '' },
    inputMeta: { type: Object, default: {} }, // e.g. { targetLanguage, videoUrl }

    auditSummary: { type: String, default: '' }, // Writer AI's Snevio platform audit
    options: { type: [sparkOptionSchema], default: [] },
    approvedOptionId: { type: String, default: '' },
    sceneQueue: { type: [sparkSceneSchema], default: [] },

    // Provider usage metadata (no secrets)
    lastProviders: { type: Object, default: {} },

    // Phase 6A — live batch-render progress (render-all / render-voices)
    renderJob: {
        kind: { type: String, default: '' },        // 'render-all' | 'render-voices' | ''
        total: { type: Number, default: 0 },
        done: { type: Number, default: 0 },
        currentIdx: { type: Number, default: -1 },
        updatedAt: { type: Date, default: null }
    },

    // Phase 3 — async MP4 export job state (reel stitch / dubbed video)
    exportJob: {
        status: { type: String, enum: ['IDLE', 'RENDERING', 'READY', 'FAILED', 'CANCELLED'], default: 'IDLE' },
        progress: { type: Number, default: 0 },
        stage: { type: String, default: '' },
        videoUrl: { type: String, default: '' },
        srtUrl: { type: String, default: '' },
        durationSec: { type: Number, default: 0 },
        settings: { type: Object, default: {} },
        errorMessage: { type: String, default: '' },
        captionsBurned: { type: Boolean, default: false },
        captionsNote: { type: String, default: '' },
        captionSource: { type: String, enum: ['VOICEOVER', 'TITLE'], default: 'VOICEOVER' },
        // Phase 6B — optional brand polish on the exported MP4
        brandWatermark: { type: Boolean, default: false },
        brandLogoUrl: { type: String, default: '' },
        outroEnabled: { type: Boolean, default: false },
        outroTitle: { type: String, default: '' },
        outroSubtitle: { type: String, default: '' },
        updatedAt: { type: Date, default: null }
    },

    // Phase 2 — AI Video Translator output (original/translated transcript, subtitles, dub, kit)
    translation: {
        sourceLanguage: { type: String, default: '' },
        targetLanguage: { type: String, default: '' },
        originalTranscript: { type: String, default: '' },
        translatedTranscript: { type: String, default: '' },
        originalSegments: { type: [Object], default: [] },
        translatedSegments: { type: [Object], default: [] },
        srt: { type: String, default: '' },
        vtt: { type: String, default: '' },
        dubbedAudioUrl: { type: String, default: '' },
        dubbedAudioProvider: { type: String, default: '' },
        socialKit: { type: Object, default: {} },
        errorMessage: { type: String, default: '' },
        createdAt: { type: Date, default: null }
    }
}, { timestamps: true });

sparkProjectSchema.index({ status: 1, updatedAt: -1 });

// ==========================================
// Phase 2.8 — Reusable Snevio Brand Asset library
// Real app screenshots / studio photos applied to scenes in 1 click.
// ==========================================
const sparkBrandAssetSchema = new mongoose.Schema({
    label: { type: String, default: '', maxlength: 120 },
    category: { type: String, enum: ['APP_UI', 'STUDIO', 'LOGO', 'OTHER'], default: 'OTHER' },
    url: { type: String, required: true },
    mimeType: { type: String, default: 'image/jpeg' },
    createdBy: { type: String, default: '' }
}, { timestamps: true });

const SparkProject = mongoose.models.SparkProject || mongoose.model('SparkProject', sparkProjectSchema);
SparkProject.SparkBrandAsset = mongoose.models.SparkBrandAsset || mongoose.model('SparkBrandAsset', sparkBrandAssetSchema);

module.exports = SparkProject;
