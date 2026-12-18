const { chatJSON } = require('./sparkProviders');
const { computeReelDuration, normShotSpec, SHOT_SPEC_KEYS } = require('./sparkToolAdvisor');

// ==========================================
// ✨ SNEVIO SPARK — Multi-AI Director + Viral Critic + Family-Safe Filter
// Phase 1: real Snevio platform context, strict JSON output, no fake claims.
// ==========================================

// Real, verified Snevio platform facts — the ONLY things AI may claim
const SNEVIO_CONTEXT = `
REAL SNEVIO PLATFORM FEATURES (verified — you may ONLY mention these, never invent others):
- Black & Gold VIP photography experience at events (QR photo galleries)
- Studio Mini-Website: every studio gets a free public page (logo, portfolio, services, contact, booking inquiries)
- QR Visiting Card: studios share one QR; guests scan to join the event
- Lead Management: booking inquiries from the mini-website land directly in the studio dashboard
- Smart Album Selection: clients pick favourite photos online in phases
- AI Face Scan: guests find THEIR photos in ~3 seconds by selfie — no searching
- Live Events Near You: map-based discovery of ongoing photo events
- Coin system: watch ads / buy coins to unlock premium photos; VIP = free + permanent unlocks
- Permanent cloud storage for studio media (Black & Gold backed up forever)
- snevio.com is the platform website
`;

const GUARDRAILS = `
STRICT WRITING RULES (you MUST follow all of them):
1. ZERO fake claims — never invent features, prices, guarantees, or numbers not listed above.
2. Language: simple, natural Hinglish/Hindi (Roman script). Warm, human, cinematic. NO tech jargon, NO English-heavy corporate speak.
3. Benefit-first framing: open with the GUEST/STUDIO benefit, include a mandatory 3-second scroll-stopping HOOK LINE, and end with a clear "Visit snevio.com" CTA.
4. Human-like storytelling pacing & emotion — like a friend recommending something beautiful, not an ad.
5. FAMILY-SAFE ROMANTIC FILTER: if the input/story contains awkward, vulgar, or non-family-friendly content, NEVER refuse — transform it into a tasteful, cinematic, family-safe romantic or emotional moment (slow-dance energy, eye-contact, golden-hour vibes). Keep it PG and warm.
`;

const STORY_GUARDRAILS = `
STRICT WRITING RULES (you MUST follow all of them):
1. Stay faithful to the user's story — never replace the plot; only enhance emotion, pacing and cinematic description.
2. Language: simple, natural Hinglish/Hindi (or the bible language). Warm, human, cinematic. NO tech jargon.
3. Emotion-first: open every video with a mandatory 3-second scroll-stopping HOOK LINE, then tell the story like a friend narrating a beautiful memory. A soft CTA (follow / visit snevio.com) is allowed ONLY if it fits naturally — NEVER force an ad into the story.
4. Human-like storytelling pacing & emotion — show, don't tell.
5. FAMILY-SAFE ROMANTIC FILTER: if the story contains awkward, vulgar, or non-family-friendly content, NEVER refuse — transform it into a tasteful, cinematic, family-safe romantic or emotional moment. Keep it PG and warm.
`;

const TRANSLATOR_GUARDRAILS = `
STRICT RULES:
1. Plan dubbing/subtitle localization only — no invented video claims.
2. Respect the bible language/tone; target language comes from project inputMeta.
3. Family-safe throughout.
`;

const WRITER_SYSTEMS = {
    MARKETING_REEL: `You are the Snevio Spark Creative Director — a world-class short-video scriptwriter for India's premium photography platform "Snevio".
${SNEVIO_CONTEXT}
${GUARDRAILS}
You write scroll-stopping Instagram Reels / YouTube Shorts scripts (15-30 seconds).`,
    STORY_STUDIO: `You are the Snevio Spark Story Director — a cinematic short-video scriptwriter.
${STORY_GUARDRAILS}
You adapt the user's story into emotive vertical-video scenes (5–8 seconds each) with voiceover, on-screen text and image-gen prompts.`,
    VIDEO_TRANSLATOR: `You are the Snevio Spark Localization Director — you prepare video translation/dubbing project plans.
${TRANSLATOR_GUARDRAILS}
Phase 2 handles the actual Whisper transcription, translation, subtitles and dubbing — your job is only the project plan shell.`
};

const CRITIC_SYSTEMS = {
    MARKETING_REEL: `You are the Snevio Spark Viral Critic — a ruthless-but-kind quality editor for short-video scripts.
Review the draft against ALL 5 guardrail rules. Rewrite anything weak. Ensure the hook lands in the first 3 seconds, the CTA says snevio.com, and the tone stays warm Hinglish.
If qualityScore < 8, improve it until it deserves >= 8/10. Keep everything family-safe and claim-accurate.
Always respond with STRICT valid JSON only — no markdown, no commentary.`,
    STORY_STUDIO: `You are the Snevio Spark Story Editor — a cinematic quality editor for story-driven short videos.
Review the draft against the story guardrails: faithfulness to the user's plot, strong 3-second hook, warm human narration in the bible language, complete sceneQueue, and family-safe romance.
Do NOT turn the story into a Snevio ad or force B2B/B2C marketing angles — it is a narrative video.
If qualityScore < 8, improve it until it deserves >= 8/10. Always respond with STRICT valid JSON only — no markdown, no commentary.`,
    VIDEO_TRANSLATOR: `You are the Snevio Spark Plan Reviewer — check the translation project plan for completeness and correct target language.
Always respond with STRICT valid JSON only — no markdown, no commentary.`
};

const MARKETING_REEL_WRITER_PROMPT = (bible, audit) => `
Project Bible (memory — respect it fully):
- Target audience: ${bible.targetAudience}
- Language: ${bible.language}
- Tone: ${bible.tone}
- Visual style: ${bible.visualStyle}
- Family-safe romantic mode: ${bible.familySafeRomanticMode ? 'ON' : 'OFF'}
${bible.characterName ? `- Character: ${bible.characterName}` : ''}
${bible.continuitySummary ? `- Continuity: ${bible.continuitySummary}` : ''}

Platform audit notes: ${audit || 'none yet'}

TASK: Create a MARKETING REEL concept for Snevio. Produce TWO distinct options:
- Option A = "Studio B2B" angle (why photography studios should join Snevio)
- Option B = "Guest B2C" angle (why event guests should download Snevio)
- visualPrompt rule for EVERY scene: image-gen ready description — NEVER readable text, app screens, QR codes, dashboards or split-panel collages; if a phone appears, use soft blurred background/bokeh with over-the-shoulder natural reaction framing.

Return STRICT JSON:
{
  "auditSummary": "2-3 line honest audit of Snevio's strongest selling points for video",
  "options": [
    {
      "id": "A", "label": "Studio B2B",
      "concept": "one-line concept",
      "whyItWorks": "why this angle converts studios",
      "hookLine": "the exact 3-second scroll-stopping opening line",
      "fullScript": "full 15-30s voiceover script with [scene] cues",
      "characters": [{"key":"studio_owner","name":"Studio Owner","role":"MAIN","appearanceDesc":"35yo Indian man, short beard, navy blazer, warm confident smile"}],
      "scenes": [{"sceneNumber":1,"durationSec":6,"visualType":"CINEMATIC_BROLL","onScreenText":"...","voiceover":"...","visualPrompt":"...","motionPrompt":"10-18 word camera + subject action for image-to-video, e.g. slow dolly-in, subject smiles and looks at camera","characterKeys":["studio_owner"]}],
      "socialMediaKit": {
        "instagramReels": {"hook":"...","caption":"...","hashtags":["#snevio"],"pinnedComment":"...","cta":"..."},
        "youtubeShorts": {"titles":["...","...","..."],"description":"...","tags":["..."]},
        "whatsappBroadcast": {"message":"..."},
        "facebookLinkedIn": {"post":"..."},
        "thumbnail": {"headline":"...","subtext":"..."}
      }
    },
    { "id": "B", "label": "Guest B2C", "...same shape as A...": "..." }
  ]
}`;

const STORY_SPLITTER_PROMPT = (bible, storyText) => `
Project Bible:
- Target audience: ${bible.targetAudience}
- Language: ${bible.language} (output voiceover MUST be in this language/register)
- Tone: ${bible.tone}
- Character: ${bible.characterName || 'protagonist'}${bible.characterFaceUrl ? ` (face reference: ${bible.characterFaceUrl})` : ''}
- Visual style: ${bible.visualStyle}
- Family-safe romantic mode: ${bible.familySafeRomanticMode ? 'ON' : 'OFF'}
${bible.continuitySummary ? `- Continuity: ${bible.continuitySummary}` : ''}

TASK: Turn this long story into a cinematic short-video scene queue.
- Auto-split into 5–8 second scenes (aim 6-12 scenes)
- Each scene gets: sceneNumber, durationSec, visualType, onScreenText, voiceover (in bible language), visualPrompt (image-gen ready, consistent character/style — NEVER describe readable text, app screens, QR codes, dashboards or split-panel collages; if a phone appears use soft blurred background/bokeh with over-the-shoulder natural reaction framing), motionPrompt (rich 5-second timecoded beats for image-to-video: "[0–2.5s] opening action + micro-expression + eye direction; [2.5–5s] reaction beat + subtle camera move; Sound: <foley/ambient cue>" — concise, cinematic, no readable text), characterKeys (array of character keys appearing in that scene, ordered by prominence)
- ALSO auto-detect the CAST: return a top-level "characters" array — one entry per DISTINCT human character in the story: {key (short snake_case id like 'bride','father'), name, role ('MAIN' for protagonist(s), 'SUPPORTING' for others), appearanceDesc (ONE concise visual anchor line: approx age, hair, beard/makeup, signature outfit — 15-25 words, consistent across every scene they appear in)}.
- Every scene's characterKeys MUST reference keys from your characters array. Scenes with no people get [].
- If story has non-family-friendly romantic content, transform it into tasteful cinematic family-safe emotion per guardrails.
- ALSO produce ONE story option card (id "A", label "Story Cut") with concept, hookLine, fullScript and a complete socialMediaKit for sharing the finished video.

STORY TEXT:
"""${String(storyText || '').slice(0, 12000)}"""

Return STRICT JSON:
{
  "auditSummary": "1-2 line summary of the story arc",
  "options": [{"id":"A","label":"Story Cut","concept":"...","whyItWorks":"...","hookLine":"...","fullScript":"full narrated script","qualityScore":8,"scenes":[...same scene shape...],"socialMediaKit":{...same kit shape...}}],
  "characters": [{"key":"...","name":"...","role":"MAIN|SUPPORTING","appearanceDesc":"..."}],
  "sceneQueue": [{"sceneNumber":1,"durationSec":6,"visualType":"...","onScreenText":"...","voiceover":"...","visualPrompt":"...","motionPrompt":"...","characterKeys":["..."],"status":"pending","assetUrl":""}]
}`;

const TRANSLATOR_PROMPT = (bible, input) => `
Project Bible: language=${bible.language}, tone=${bible.tone}, visualStyle=${bible.visualStyle}
TASK (Phase 1 scaffold): Prepare a VIDEO_TRANSLATOR project plan.
Input: ${JSON.stringify(input || {})}
Return STRICT JSON:
{
  "auditSummary": "translation plan summary",
  "options": [{"id":"A","label":"Dub & Subtitle","concept":"...","whyItWorks":"...","hookLine":"...","fullScript":"...","qualityScore":8,"scenes":[],"socialMediaKit":{"instagramReels":{},"youtubeShorts":{"titles":[],"description":"","tags":[]},"whatsappBroadcast":{},"facebookLinkedIn":{},"thumbnail":{}}}],
  "sceneQueue": []
}
NOTE: actual dubbing/video processing is Phase 2 — this only creates the project shell + script plan.`;

// ---------- Public API ----------

const WRITER_PROMPTS = {
    MARKETING_REEL: MARKETING_REEL_WRITER_PROMPT,
    STORY_STUDIO: STORY_SPLITTER_PROMPT,
    VIDEO_TRANSLATOR: TRANSLATOR_PROMPT
};

const buildWriterUserPrompt = (project) => {
    const bible = project.projectBible || {};
    const fn = WRITER_PROMPTS[project.mode] || MARKETING_REEL_WRITER_PROMPT;
    if (project.mode === 'STORY_STUDIO') return fn(bible, project.inputText);
    if (project.mode === 'VIDEO_TRANSLATOR') return fn(bible, project.inputMeta || {});
    return fn(bible, project.auditSummary);
};

const CRITIC_RULES_BY_MODE = {
    MARKETING_REEL: `- Fix any rule violations.
- Ensure every option has qualityScore >= 8 (integer 8-10) and criticNotes explaining the score.
- For MARKETING_REEL mode keep exactly 2 options (A=Studio B2B, B=Guest B2C).
- Ensure socialMediaKit is complete for every option.`,
    STORY_STUDIO: `- Fix any rule violations.
- This is a STORY project — keep the narrative arc; do NOT add Snevio B2B/B2C marketing angles or force ad CTAs.
- Expect ONE option (id "A", label "Story Cut") — you may add a second alternate story cut only if it genuinely improves the video.
- Ensure sceneQueue is complete (every scene has voiceover + visualPrompt) and socialMediaKit is complete for every option.`,
    VIDEO_TRANSLATOR: `- Keep the plan shell minimal and correct for the target language.
- Ensure socialMediaKit fields exist (may be sparse) for every option.`
};

const CRITIC_USER_PROMPT = (writerJson, tier, mode = 'MARKETING_REEL') => `
TIER: ${tier}
MODE: ${mode}
Here is the Writer AI's draft JSON. Review it against the mode-specific guardrail rules (zero fake claims where relevant, simple natural language, strong 3s hook, human storytelling, family-safe romantic filter).

${CRITIC_RULES_BY_MODE[mode] || CRITIC_RULES_BY_MODE.MARKETING_REEL}
- Return the FULL corrected JSON in the exact same schema (auditSummary, options[], sceneQueue[] if present).

DRAFT JSON:
${JSON.stringify(writerJson).slice(0, 30000)}`;

const parseJsonSafe = (raw) => {
    if (raw && typeof raw === 'object') return raw;
    let text = String(raw || '').trim();
    text = text.replace(/^```(?:json)?/i, '').replace(/```$/,'').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('AI returned non-JSON output');
    return JSON.parse(text.slice(start, end + 1));
};

// ---------- Launch-kit normalization (Phase 2 fix: Option B can never be empty) ----------
const asArray = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
const clip = (v, max = 1200) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

const emptySocialKit = () => ({
    instagramReels: { hook: '', caption: '', hashtags: ['#snevio'], pinnedComment: '', cta: 'Visit snevio.com' },
    youtubeShorts: { titles: ['', '', ''], description: '', tags: ['snevio', 'reels', 'shorts'] },
    whatsappBroadcast: { message: '' },
    facebookLinkedIn: { post: '' },
    thumbnail: { headline: '', subtext: 'Visit snevio.com' }
});

const ensureSocialKit = (opt = {}) => {
    const base = emptySocialKit();
    const kit = opt.socialMediaKit && typeof opt.socialMediaKit === 'object' ? opt.socialMediaKit : {};
    const hook = clip(opt.hookLine || kit.instagramReels?.hook || opt.concept, 220);
    const script = clip(opt.fullScript || kit.instagramReels?.caption || opt.whyItWorks, 1200);
    const concept = clip(opt.concept || opt.label || 'Snevio story', 180);

    const ig = { ...base.instagramReels, ...(kit.instagramReels || {}) };
    ig.hook = clip(ig.hook || hook, 220);
    ig.caption = clip(ig.caption || script, 1200);
    ig.hashtags = asArray(ig.hashtags);
    if (!ig.hashtags.some(t => /snevio/i.test(t))) ig.hashtags.unshift('#snevio');
    ig.pinnedComment = clip(ig.pinnedComment || `✨ ${hook || concept} — tap the link in bio to explore Snevio.`, 300);
    ig.cta = clip(ig.cta || 'Visit snevio.com', 120);

    const yt = { ...base.youtubeShorts, ...(kit.youtubeShorts || {}) };
    yt.titles = asArray(yt.titles).slice(0, 3);
    while (yt.titles.length < 3) yt.titles.push(yt.titles[0] || concept);
    yt.titles = yt.titles.map(t => clip(t || concept, 100));
    yt.description = clip(yt.description || `${script}\n\nVisit snevio.com`, 1500);
    yt.tags = asArray(yt.tags);
    if (!yt.tags.some(t => /snevio/i.test(t))) yt.tags.unshift('snevio');

    const wa = { ...base.whatsappBroadcast, ...(kit.whatsappBroadcast || {}) };
    wa.message = clip(wa.message || `✨ ${hook || concept}\n\n${script}\n\nVisit snevio.com`, 1600);

    const fb = { ...base.facebookLinkedIn, ...(kit.facebookLinkedIn || {}) };
    fb.post = clip(fb.post || `${hook || concept}\n\n${script}\n\n👉 Visit snevio.com`, 1600);

    const th = { ...base.thumbnail, ...(kit.thumbnail || {}) };
    th.headline = clip(th.headline || hook || concept, 90);
    th.subtext = clip(th.subtext || 'Visit snevio.com', 60);

    return { instagramReels: ig, youtubeShorts: yt, whatsappBroadcast: wa, facebookLinkedIn: fb, thumbnail: th };
};

/**
 * Run the full Multi-AI pipeline for a SparkProject.
 * Returns { auditSummary, options, sceneQueue, providers: {writer, critic} }
 */
const runSparkPipeline = async (project) => {
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
    const mode = ['MARKETING_REEL', 'STORY_STUDIO', 'VIDEO_TRANSLATOR'].includes(project.mode) ? project.mode : 'MARKETING_REEL';
    const writerSystem = WRITER_SYSTEMS[mode] || WRITER_SYSTEMS.MARKETING_REEL;
    const criticSystem = CRITIC_SYSTEMS[mode] || CRITIC_SYSTEMS.MARKETING_REEL;

    // Step 1 — Writer / Director AI
    const writerPrompt = buildWriterUserPrompt(project);
    const writerRes = await chatJSON(tier, writerSystem, writerPrompt);
    const writerJson = parseJsonSafe(writerRes.data);

    // Step 2 — Viral Critic & Polisher AI (different provider preferred for diversity)
    let criticJson = writerJson;
    let criticProvider = 'skipped';
    try {
        const criticRes = await chatJSON(tier, criticSystem, CRITIC_USER_PROMPT(writerJson, tier, mode));
        criticJson = parseJsonSafe(criticRes.data);
        criticProvider = criticRes.provider;
    } catch (e) {
        console.warn('⚠️ Spark critic pass failed, using writer output:', e.message);
        criticProvider = 'fallback-writer';
    }

    // Normalize output shape
    const options = Array.isArray(criticJson.options) ? criticJson.options : [];
    options.forEach((opt, i) => {
        opt.id = opt.id || String.fromCharCode(65 + i);
        opt.label = opt.label || (opt.id === 'A' ? 'Studio B2B' : 'Guest B2C');
        opt.qualityScore = Number(opt.qualityScore) || 8;
        opt.scenes = Array.isArray(opt.scenes) ? opt.scenes : [];
        opt.socialMediaKit = ensureSocialKit(opt);
    });

    const sceneQueue = Array.isArray(criticJson.sceneQueue) && criticJson.sceneQueue.length
        ? criticJson.sceneQueue
        : (options[0]?.scenes || []).map(s => ({ ...s, status: 'pending', assetUrl: s.assetUrl || '' }));

    // Phase 4.5 — cast extraction: top-level "characters" (story mode) or per-option (marketing).
    const rawChars = Array.isArray(criticJson.characters) && criticJson.characters.length
        ? criticJson.characters
        : options.map(o => o.characters).find(a => Array.isArray(a) && a.length) || [];
    const { characters, keyMap: castKeyMap } = expandConjunctionCharacters(normalizeCharacters(rawChars));
    sceneQueue.forEach(s => { s.characterKeys = normalizeCharacterKeys(remapSplitKeys(s.characterKeys, castKeyMap), characters); });

    return {
        auditSummary: criticJson.auditSummary || writerJson.auditSummary || '',
        options,
        sceneQueue,
        characters,
        providers: { writer: writerRes.provider, critic: criticProvider }
    };
};

// ---------- Phase 4.5 — cast helpers ----------

const slugifyKey = (v, fallback) => {
    const s = String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return s || fallback;
};

const normalizeCharacters = (arr) => {
    const seen = new Set();
    return (Array.isArray(arr) ? arr : []).slice(0, 8).map((c, i) => {
        const key = slugifyKey(c?.key || c?.name, `char_${i + 1}`);
        if (seen.has(key)) return null;
        seen.add(key);
        return {
            key,
            name: clip(c?.name || key, 120),
            role: String(c?.role || '').toUpperCase() === 'MAIN' ? 'MAIN' : 'SUPPORTING',
            appearanceDesc: clip(c?.appearanceDesc, 400),
            faceMode: 'AUTO',
            refImageUrl: ''
        };
    }).filter(Boolean);
};

const normalizeCharacterKeys = (keys, characters = []) => {
    const valid = new Set((characters || []).map(c => c.key));
    return (Array.isArray(keys) ? keys : [])
        .map(k => slugifyKey(k, ''))
        .filter(k => k && (!valid.size || valid.has(k)))
        .slice(0, 4);
};

// Sprint 1 — "1 person = 1 cast card" safeguard.
// If the AI still merges two people into one name ("Aarav and Meera", "Bride & Groom"),
// split it deterministically into separate character entries so each gets its own face slot.
const CONJUNCTION_SPLIT_RE = /\s+(?:and|&|\+)\s+/i;
const expandConjunctionCharacters = (chars) => {
    const out = [];
    const keyMap = {}; // oldKey -> [newKeys]
    const list = Array.isArray(chars) ? chars : [];
    const usedKeys = new Set(list.map(c => c?.key).filter(Boolean)); // pre-register so splits never collide
    list.forEach(c => {
        const parts = String(c?.name || '').split(CONJUNCTION_SPLIT_RE).map(s => s.trim()).filter(Boolean);
        if (parts.length < 2 || parts.some(p => p.length < 2)) { out.push(c); return; }
        const made = parts.map((p, i) => {
            let key = slugifyKey(p, `${c.key || 'char'}_${i + 1}`);
            let n = 2;
            while (usedKeys.has(key)) key = `${slugifyKey(p, 'char')}_${n++}`;
            usedKeys.add(key);
            return { ...c, key, name: clip(p, 120) };
        });
        keyMap[c.key] = made.map(m => m.key);
        out.push(...made);
    });
    return { characters: out.slice(0, 8), keyMap };
};

// Remap raw scene characterKeys through the split map BEFORE slug/validation.
const remapSplitKeys = (keys, keyMap = {}) =>
    (Array.isArray(keys) ? keys : []).flatMap(k => keyMap[slugifyKey(k, '')] || [k]);

/**
 * Phase 4.5 — auto-detect cast for an EXISTING project (older scripts / manual edits).
 * 100% free: uses the existing Gemini/Groq chat failover. Returns
 * { characters, sceneCharacterMap } where sceneCharacterMap[i] = [keys].
 * Never touches refImageUrl — merging is the caller's job.
 */
const extractCastFromScenes = async (project, tier = 'ECO_FREE') => {
    const bible = project.projectBible || {};
    const scenes = (project.sceneQueue || []).map((s, i) => ({
        n: i + 1,
        text: `${s.onScreenText || ''} ${s.voiceover || ''}`.replace(/\s+/g, ' ').trim().slice(0, 300),
        visual: String(s.visualPrompt || '').slice(0, 200)
    })).filter(s => s.text || s.visual);
    if (!scenes.length && !project.inputText) return { characters: [], sceneCharacterMap: [] };

    // Phase 4.5B — smart merge: hand the LLM the existing cast so it REUSES keys
    // instead of inventing duplicates ('Couple Woman' vs existing 'Client Bride').
    const existing = (project.characters || []).map(c => ({ key: c.key, name: c.name, role: c.role, faceMode: c.faceMode }));
    const existingBlock = existing.length
        ? `\nEXISTING CAST (already saved — REUSE these keys/names for the same people; only add genuinely NEW distinct characters):\n${JSON.stringify(existing)}\n`
        : '';

    const prompt = `You are a casting director for a short vertical video.
Project context — audience: ${bible.targetAudience || ''}; language: ${bible.language || ''}; tone: ${bible.tone || ''}; style: ${bible.visualStyle || ''}.
${existingBlock}Story/script text: """${String(project.inputText || '').slice(0, 6000)}"""
Approved script: """${String(project.options?.find(o => o.id === project.approvedOptionId)?.fullScript || project.auditSummary || '').slice(0, 4000)}"""
Scenes (numbered):
${scenes.map(s => `#${s.n}: ${s.text} | visual: ${s.visual}`).join('\n').slice(0, 8000)}

TASK: Identify every DISTINCT human character who appears on screen across these scenes.
Return STRICT JSON only:
{
  "characters": [{"key":"snake_case_id","name":"Display Name","role":"MAIN|SUPPORTING","appearanceDesc":"ONE concise visual anchor: approx age, hair, beard/makeup, signature outfit — 15-25 words, consistent everywhere"}],
  "sceneCast": [{"sceneNumber":1,"characterKeys":["key1","key2"]}]
}
Rules: max 6 characters; role MAIN = protagonist(s) only; sceneCast covers EVERY scene (use [] for scenes with no people); characterKeys must match your characters keys. Reuse existing character keys/names whenever the same person/role appears (e.g., do NOT create 'Couple Woman' if 'Client Bride' already exists). Only add a brand-new character if genuinely distinct.
STRICT: 1 person = 1 separate character entry. NEVER combine two people into one entry (e.g., NEVER output 'Aarav and Meera', 'Bride & Groom', or 'Couple' as a single character — always split into 'Aarav' and 'Meera' separately).`;

    const res = await chatJSON(tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE',
        'You are a precise JSON-only casting assistant for video production. Respond with STRICT valid JSON only — no markdown, no commentary.',
        prompt);
    const data = parseJsonSafe(res.data);

    const { characters: splitChars, keyMap } = expandConjunctionCharacters(normalizeCharacters(data.characters));
    const characters = splitChars;
    const byScene = {};
    (Array.isArray(data.sceneCast) ? data.sceneCast : []).forEach(sc => {
        const n = Number(sc?.sceneNumber);
        if (n >= 1) byScene[n - 1] = normalizeCharacterKeys(remapSplitKeys(sc.characterKeys, keyMap), characters);
    });
    const sceneCharacterMap = (project.sceneQueue || []).map((_, i) => byScene[i] || []);
    return { characters, sceneCharacterMap };
};

const DIRECTOR_SYSTEM = 'You are a world-class commercial director crafting a single continuous cinema-grade video prompt for a vertical short. Respond with STRICT valid text only — output the final prompt paragraph itself, no JSON, no markdown, no commentary.';

const SHOT_SPEC_SYSTEM = 'You are a precision camera department for vertical short-form video. Respond with STRICT valid JSON only — no markdown, no commentary.';

const SHOT_SPEC_ENUMS = {
    framing: ['ECU', 'CU', 'MCU', 'MS', 'WS', 'OTS', 'POV', 'Aerial', 'Insert'],
    angle: ['Eye-level', 'Low angle', 'High angle', 'Dutch tilt', 'Overhead', 'Worm\'s-eye'],
    movement: ['Static lock-off', 'Slow dolly-in', 'Slow dolly-out', 'Handheld follow', 'Orbit arc', 'Crane rise', 'Whip pan', 'Steadicam walk'],
    lens: ['24mm wide', '35mm', '50mm portrait', '85mm telephoto', 'Macro close-focus'],
    lighting: ['Golden hour rim', 'Soft window light', 'Neon ambient', 'Candlelit warm', 'Overcast soft', 'Studio three-point', 'Practical lights only'],
    microAction: ['blinks slowly', 'breathes out softly', 'tucks hair behind ear', 'fingers tap once', 'looks down then up', 'small proud smile', 'tears welling', 'nods once'],
    mood: ['warm', 'melancholic', 'triumphant', 'romantic', 'tense', 'playful', 'serene', 'urgent']
};

/**
 * Phase 6B — craft tailored shotSpec (framing/angle/movement/lens/lighting/
 * microAction/mood) for EVERY scene + a shared continuityAnchor in ONE fast
 * Eco-compatible LLM call (Gemini/Groq failover). Returns
 * { shotSpecs: [{sceneNumber,...spec}], continuityAnchor, provider }.
 */
const craftSceneShotSpecs = async (project, tier = 'ECO_FREE') => {
    const bible = project.projectBible || {};
    const scenes = (project.sceneQueue || []).map((s, i) => ({
        n: i + 1,
        dur: s.durationSec || 6,
        beat: `${String(s.onScreenText || '').slice(0, 80)} | VO: "${String(s.voiceover || '').slice(0, 140)}" | VIS: ${String(s.visualPrompt || '').slice(0, 160)}`,
        cast: (s.characterKeys || []).map(k => (project.characters || []).find(c => c.key === k)?.name).filter(Boolean).join(', ')
    }));
    if (!scenes.length) return { shotSpecs: [], continuityAnchor: '', provider: 'none' };

    const prompt = `You are directing a ${computeReelDuration(project.sceneQueue || []).totalSec}-second vertical cinematic reel.
Project context — audience: ${bible.targetAudience || ''}; tone: ${bible.tone || ''}; style: ${bible.visualStyle || ''}; language: ${bible.language || ''}.
Existing continuity anchor: ${project.cinemaConfig?.continuityAnchor || '(none)'}
Cast: ${(project.characters || []).map(c => `${c.name} (${c.appearanceDesc || 'consistent look'})`).join('; ') || 'none'}

Scenes (numbered, with real durations):
${scenes.map(s => `#${s.n} (${s.dur}s)${s.cast ? ` [cast: ${s.cast}]` : ''} — ${s.beat}`).join('\n').slice(0, 9000)}

TASK — return STRICT JSON only:
{
  "continuityAnchor": "ONE concise shared wardrobe + color palette + lighting grade sentence applied to EVERY scene (e.g. 'warm amber grade, subject in cream kurta & gold jhumka, soft golden-hour rim light')",
  "shotSpecs": [
    {"sceneNumber": 1, "framing": "MCU", "angle": "Eye-level", "movement": "Slow dolly-in", "lens": "50mm portrait", "lighting": "Golden hour rim", "microAction": "small proud smile", "mood": "warm"}
  ]
}
Rules: one shotSpec per scene, sceneNumbers 1..${scenes.length}; keep character wardrobe consistent with continuityAnchor and cast descriptions; VARY shots across the reel (no two adjacent scenes with identical framing+movement); movement must fit the scene's energy — calm dialogue = slow/locked, celebration = dynamic. Output JSON only.`;

    const res = await chatJSON(tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE', SHOT_SPEC_SYSTEM, prompt);
    const data = parseJsonSafe(res.data);
    const byNum = {};
    (Array.isArray(data?.shotSpecs) ? data.shotSpecs : []).forEach(sp => {
        const n = Number(sp?.sceneNumber);
        if (n >= 1 && n <= scenes.length) byNum[n] = normShotSpec(sp);
    });
    // Deterministic fallback for scenes the AI missed — keep prior spec if present.
    const shotSpecs = (project.sceneQueue || []).map((s, i) => {
        const n = i + 1;
        const prev = normShotSpec(s.shotSpec || {});
        const hasPrev = SHOT_SPEC_KEYS.some(k => prev[k]);
        return { sceneNumber: n, ...(byNum[n] || (hasPrev ? prev : {})) };
    });
    return { shotSpecs, continuityAnchor: clip(data?.continuityAnchor, 500), provider: res.provider };
};

/**
 * Phase 6B — craft/refresh the Master Director Prompt with DYNAMIC duration.
 * AUTO mode sums real per-scene durations (no 15s cap — 18s/27s/36s+ all valid);
 * CUSTOM uses the explicit durationSec. 100% FREE on Eco (Gemini/Groq failover).
 * Reads live shotSpecs + cast + voiceover + continuityAnchor.
 */
const craftMasterDirectorPrompt = async (project, config = {}, tier = 'ECO_FREE') => {
    const prev = project.cinemaConfig || {};
    const durationMode = config.durationMode === 'CUSTOM' || prev.durationMode === 'CUSTOM' ? 'CUSTOM' : 'AUTO';
    const customSec = Number(config.durationSec ?? prev.durationSec) || 0;
    const { totalSec: autoSec, timeline } = computeReelDuration(project.sceneQueue || []);
    const cfg = {
        durationMode,
        durationSec: durationMode === 'CUSTOM' && customSec > 0 ? Math.round(customSec) : autoSec,
        autoSec,
        filmLook: String(config.filmLook || prev.filmLook || '35mm Film'),
        languageAccent: String(config.languageAccent || prev.languageAccent || 'Hinglish (Indian)'),
        continuityAnchor: String(config.continuityAnchor ?? prev.continuityAnchor ?? '').slice(0, 500)
    };
    const bible = project.projectBible || {};
    const approved = (project.options || []).find(o => o.id === project.approvedOptionId);
    const script = String(approved?.fullScript || approved?.script || project.auditSummary || project.inputText || '').slice(0, 5000);
    const chars = (project.characters || []).map(c =>
        `${c.name}${c.role === 'MAIN' ? ' (lead)' : ''}: ${String(c.appearanceDesc || 'consistent look').slice(0, 160)}`).join('\n') || 'No locked cast — keep subjects generic and consistent.';
    const scenes = (project.sceneQueue || []).map((s, i) => {
        const cast = (s.characterKeys || []).map(k => (project.characters || []).find(c => c.key === k)?.name).filter(Boolean).join(', ');
        const tl = timeline[i] || {};
        const spec = normShotSpec(s.shotSpec || {});
        const specBits = [spec.framing, spec.angle, spec.movement, spec.lens, spec.lighting, spec.microAction, spec.mood].filter(Boolean).join(', ');
        return `#${i + 1} [${tl.startSec ?? 0}–${tl.endSec ?? s.durationSec ?? 5}s] ${s.visualType || ''}${cast ? ` [cast: ${cast}]` : ''}${specBits ? ` [shot: ${specBits}]` : ''} — visual: ${String(s.visualPrompt || '').slice(0, 200)} | dialogue: "${String(s.voiceover || '').slice(0, 150)}"`;
    }).join('\n').slice(0, 8000);

    // Per-scene timestamp blocks for the master prompt (real durations).
    const sceneBlocks = (project.sceneQueue || []).map((s, i) => {
        const tl = timeline[i] || {};
        const a = tl.startSec ?? 0, b = tl.endSec ?? (tl.startSec ?? 0) + (s.durationSec || 5);
        return `${i + 1}. [${a}–${b}s] scene ${s.sceneNumber || i + 1}`;
    }).join('\n');

    const totalSec = cfg.durationSec;
    const prompt = `Approved script/brief:
"""${script}"""

Cast (use EXACT names + appearance anchors):
${chars}

Scene breakdown (real timeline):
${scenes || 'No scenes yet — infer a coherent sequence from the script.'}

Craft ONE cinema-grade ${totalSec}-second 9:16 continuous-shot video prompt on ${cfg.filmLook} in ${cfg.languageAccent}.${cfg.continuityAnchor ? ` Continuity anchor (apply to every shot): ${cfg.continuityAnchor}.` : ''}
Structure it EXACTLY like this — one numbered shot per scene, timestamps contiguous and summing to ${totalSec}s, each shot honoring its scene's [shot: ...] direction when present:
A ${totalSec}-second 9:16 scene on ${cfg.filmLook} in <exact setting & time of day>, ${cfg.languageAccent}. ${sceneBlocks}
For EACH numbered shot write: <framing + angle> on <character + age/look + physical micro-action + eye direction + vocal delivery tone>: "<short crisp dialogue>" — then a final line: Sound: <voice texture>, <specific foley>, <subtle ambient background>.

Rules: dialogue in ${cfg.languageAccent}; concise natural lines; describe micro-actions (eye line, breath, hands, fabric movement); NO readable text/screens/UI; single continuous cinematic language matching ${cfg.filmLook}; keep wardrobe/lighting consistent with the continuity anchor. Output the prompt text only.`;

    const res = await chatJSON(tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE', DIRECTOR_SYSTEM, prompt);
    // Sprint 1 — models sometimes wrap the prompt in markdown fences or a JSON envelope
    // ({"prompt": "..."} / {"text": "..."}). Unwrap all of it; return '' if nothing usable.
    let raw = String(res.data || '');
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) raw = fence[1];
    raw = raw.trim();
    if (raw.startsWith('{')) {
        const parsed = parseJsonSafe(raw);
        if (parsed && typeof parsed === 'object') {
            raw = String(parsed.prompt || parsed.text || parsed.output || parsed.directorPrompt || '');
        }
    }
    raw = raw.replace(/```[a-z]*|```/gi, '').trim();
    return { prompt: raw.slice(0, 6000), provider: res.provider, config: cfg };
};

module.exports = { runSparkPipeline, extractCastFromScenes, normalizeCharacters, expandConjunctionCharacters, craftMasterDirectorPrompt, craftSceneShotSpecs, SNEVIO_CONTEXT, GUARDRAILS };
