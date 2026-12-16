const { chatJSON } = require('./sparkProviders');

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

const WRITER_SYSTEM = `You are the Snevio Spark Creative Director — a world-class short-video scriptwriter for India's premium photography platform "Snevio".
${SNEVIO_CONTEXT}
${GUARDRAILS}
You write scroll-stopping Instagram Reels / YouTube Shorts scripts (15-30 seconds).`;

const CRITIC_SYSTEM = `You are the Snevio Spark Viral Critic — a ruthless-but-kind quality editor for short-video scripts.
Review the draft against ALL 5 guardrail rules. Rewrite anything weak. Ensure the hook lands in the first 3 seconds, the CTA says snevio.com, and the tone stays warm Hinglish.
If qualityScore < 8, improve it until it deserves >= 8/10. Keep everything family-safe and claim-accurate.
Always respond with STRICT valid JSON only — no markdown, no commentary.`;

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
      "scenes": [{"sceneNumber":1,"durationSec":6,"visualType":"CINEMATIC_BROLL","onScreenText":"...","voiceover":"...","visualPrompt":"..."}],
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
- Each scene gets: sceneNumber, durationSec, visualType, onScreenText, voiceover (in bible language), visualPrompt (image-gen ready, consistent character/style)
- If story has non-family-friendly romantic content, transform it into tasteful cinematic family-safe emotion per guardrails.
- ALSO produce ONE marketing option card summarizing the story's hook for socials.

STORY TEXT:
"""${String(storyText || '').slice(0, 12000)}"""

Return STRICT JSON:
{
  "auditSummary": "1-2 line summary of the story arc",
  "options": [{"id":"A","label":"Story Cut","concept":"...","whyItWorks":"...","hookLine":"...","fullScript":"full narrated script","qualityScore":8,"scenes":[...same scene shape...],"socialMediaKit":{...same kit shape...}}],
  "sceneQueue": [{"sceneNumber":1,"durationSec":6,"visualType":"...","onScreenText":"...","voiceover":"...","visualPrompt":"...","status":"pending","assetUrl":""}]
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

const CRITIC_USER_PROMPT = (writerJson, tier) => `
TIER: ${tier}
Here is the Writer AI's draft JSON. Review it against ALL 5 guardrail rules (zero fake claims, simple Hinglish, benefit-first + 3s hook + snevio.com CTA, human storytelling, family-safe romantic filter).

- Fix any rule violations.
- Ensure every option has qualityScore >= 8 (integer 8-10) and criticNotes explaining the score.
- For MARKETING_REEL mode keep exactly 2 options (A=Studio B2B, B=Guest B2C).
- Ensure socialMediaKit is complete for every option.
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

    // Step 1 — Writer / Director AI
    const writerPrompt = buildWriterUserPrompt(project);
    const writerRes = await chatJSON(tier, WRITER_SYSTEM, writerPrompt);
    const writerJson = parseJsonSafe(writerRes.data);

    // Step 2 — Viral Critic & Polisher AI (different provider preferred for diversity)
    let criticJson = writerJson;
    let criticProvider = 'skipped';
    try {
        const criticRes = await chatJSON(tier, CRITIC_SYSTEM, CRITIC_USER_PROMPT(writerJson, tier));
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

    return {
        auditSummary: criticJson.auditSummary || writerJson.auditSummary || '',
        options,
        sceneQueue,
        providers: { writer: writerRes.provider, critic: criticProvider }
    };
};

module.exports = { runSparkPipeline, SNEVIO_CONTEXT, GUARDRAILS };
