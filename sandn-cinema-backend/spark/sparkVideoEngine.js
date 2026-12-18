const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const axios = require('axios');
const { saveBuffer } = require('./sparkMedia');

// ==========================================
// ✨ SNEVIO SPARK — Phase 3 FFmpeg Video Engine
// Native child_process spawn, ffmpeg-static binary with system fallback.
// Every job runs in a unique temp dir that is ALWAYS cleaned up in finally.
// ==========================================

let ffmpegBin = null;
try { const p = require('ffmpeg-static'); if (p && fs.existsSync(p)) ffmpegBin = p; } catch (e) { /* fall through */ }
if (!ffmpegBin) {
    try { const p = require('@ffmpeg-installer/ffmpeg').path; if (p && fs.existsSync(p)) ffmpegBin = p; } catch (e) { /* fall through */ }
}
if (!ffmpegBin) ffmpegBin = 'ffmpeg';

// Bundled OFL bold font first (Render Linux has no fonts), then system fallbacks.
const CAPTION_FONT_CANDIDATES = [
    path.join(__dirname, 'fonts', 'DejaVuSans-Bold.ttf'),
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
    'C:\\Windows\\Fonts\\arial.ttf'
];
const resolveCaptionFont = () => CAPTION_FONT_CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || '';
const CAPTION_FONT = resolveCaptionFont();
if (CAPTION_FONT) console.log(`🎬 Spark caption font: ${CAPTION_FONT}`);

// ---------- Phase 4.5B: active export registry + real cancellation ----------
// Keyed by projectId -> { proc, cancelled }. cancelExport() SIGTERMs the live
// ffmpeg child (SIGKILL fallback) and the job unwinds via the 'close' handler.
const activeExports = new Map();
const cancelError = () => Object.assign(new Error('Export cancelled by user'), { cancelled: true });
const isCancelled = (job) => !!job?.cancelled;

const cancelExport = (projectId) => {
    const job = activeExports.get(String(projectId));
    if (!job) return false;
    job.cancelled = true;
    const proc = job.proc;
    if (proc && !proc.killed) {
        try { proc.kill('SIGTERM'); } catch (e) { /* ignore */ }
        setTimeout(() => { try { if (!proc.killed) proc.kill('SIGKILL'); } catch (e) { /* ignore */ } }, 1000).unref?.();
    }
    return true;
};

// Sprint 1 — lets the route layer check cancellation before EVERY exportJob DB write
// so a late progress tick / completion can never resurrect CANCELLED -> RENDERING/READY.
const isExportCancelled = (projectId) => !!activeExports.get(String(projectId))?.cancelled;

const runFfmpeg = (args, { timeoutMs = 10 * 60 * 1000, job = null } = {}) => new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { windowsHide: true });
    if (job) job.proc = proc;
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { proc.kill('SIGKILL'); } catch (e) { /* ignore */ }
        reject(new Error(`ffmpeg timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    proc.stderr.on('data', d => { stderr += d.toString(); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    proc.stdout.on('data', () => {});
    proc.on('error', (e) => { if (settled) return; settled = true; clearTimeout(timer); reject(new Error(`ffmpeg spawn failed (${ffmpegBin}): ${e.message}`)); });
    proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (job?.cancelled) return reject(cancelError());
        if (code === 0) resolve(stderr);
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1200)}`));
    });
});

// ---------- Phase 4.5B: ffmpeg filter capability probe (cached once) ----------
let filterCaps = null;
const probeFilters = () => {
    if (filterCaps) return Promise.resolve(filterCaps);
    filterCaps = new Promise((resolve) => {
        try {
            const proc = spawn(ffmpegBin, ['-hide_banner', '-filters'], { windowsHide: true });
            let out = '';
            proc.stdout.on('data', d => { out += d.toString(); if (out.length > 400000) out = out.slice(-400000); });
            proc.on('close', () => {
                resolve({
                    drawtext: /^\s*\.?T?C?S?\s+drawtext\s/m.test(out) || /\sdrawtext\s/.test(out),
                    ass: /\s(ass|subtitles)\s/.test(out)
                });
            });
            proc.on('error', () => resolve({ drawtext: false, ass: false }));
        } catch (e) { resolve({ drawtext: false, ass: false }); }
    });
    return filterCaps;
};

// Parse "Duration: HH:MM:SS.xx" from `ffmpeg -i` stderr.
const probeDuration = async (file) => {
    try {
        const err = await new Promise((resolve) => {
            const proc = spawn(ffmpegBin, ['-i', file], { windowsHide: true });
            let out = '';
            proc.stderr.on('data', d => { out += d.toString(); });
            proc.on('close', () => resolve(out));
            proc.on('error', () => resolve(out));
        });
        const m = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    } catch (e) { /* fall through */ }
    return 0;
};

const downloadToFile = async (url, dest) => {
    const res = await axios.get(url, { responseType: 'stream', timeout: 180000, maxRedirects: 5 });
    await pipeline(res.data, fs.createWriteStream(dest));
    return dest;
};

// Escape a filesystem path for use inside an ffmpeg filtergraph string.
const escFilter = (p) => String(p).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:');

const sanitizeName = (v, max = 60) => String(v || 'clip').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, max);

/**
 * Render one scene clip: cover-crop 9:16, optional Ken Burns zoom, optional burned caption,
 * voiceover audio (or silence). Returns the clip path.
 */
const renderSceneClip = async ({ imgPath, clipPath, audioPath, captionText, captionChunks, crf = 24, outPath, W, H, fps, durationSec, kenBurns, captions, captionPosition, transitions, tmpDir, idx, caps = null, job = null }) => {
    const dur = Math.max(1, Number(durationSec) || 4);
    const fadeDur = 0.25;
    const doFades = transitions !== false && dur > fadeDur * 2.5;

    // Video clip scene: loop real footage, cover-crop, mute (voiceover stays separate).
    // Image scene: looped still + optional Ken Burns zoom.
    const inputs = ['-y'];
    let vf;
    if (clipPath) {
        inputs.push('-stream_loop', '-1', '-i', clipPath);
        vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`;
    } else {
        inputs.push('-loop', '1', '-framerate', String(fps), '-t', String(dur), '-i', imgPath);
        if (kenBurns) {
            const zIn = idx % 2 === 0; // even scenes zoom in, odd zoom out
            const zExpr = zIn
                ? `min(1.0+on*0.0011,1.28)`
                : `max(1.28-on*0.0011,1.0)`;
            vf = `scale=${W * 3}:${H * 3}:force_original_aspect_ratio=increase,crop=${W * 3}:${H * 3},` +
                `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps},format=yuv420p`;
        } else {
            vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`;
        }
    }
    if (doFades) {
        vf += `,fade=t=in:st=0:d=${fadeDur},fade=t=out:st=${(dur - fadeDur).toFixed(2)}:d=${fadeDur}`;
    }
    if (audioPath) inputs.push('-i', audioPath);
    else inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');

    // Burned-in caption — 2-tier pipeline so captions NEVER silently skip:
    //   1) drawtext + textfile (no escaping bugs) with bundled fontfile
    //   2) libass subtitles filter with a styled .ass file (fontsdir = bundled fonts)
    //   3) clean no-caption retry (export never fails over text)
    const capFile = path.join(tmpDir, `cap-${idx}.txt`);
    const assFile = path.join(tmpDir, `cap-${idx}.ass`);
    const fontSize = Math.max(18, Math.round(H * 0.042));
    // Sprint 2 — raise burned captions into the Reel/Shorts safe zone (~16% above bottom)
    // so player controls + Instagram UI chrome never cover the text.
    const SAFE_BOTTOM = Math.round(H * 0.16);
    const yExpr = captionPosition === 'center' ? 'y=(h-text_h)/2' : `y=h-text_h-${SAFE_BOTTOM}`;

    // Phase 6A — timed caption chunks [{text,start,end}] (single chunk = legacy behavior).
    const capChunks = (Array.isArray(captionChunks) && captionChunks.length)
        ? captionChunks
        : (captionText ? [{ text: wrapCaption(captionText), start: 0, end: dur }] : []);
    const hasCaps = !!(captions && capChunks.length && capChunks.some(c => c.text));

    const drawtextVf = () => {
        const parts = capChunks.map((c, ci) => {
            const f = path.join(tmpDir, `cap-${idx}-${ci}.txt`);
            fs.writeFileSync(f, String(c.text || '').slice(0, 140), 'utf8');
            const fontOpt = CAPTION_FONT ? `fontfile='${escFilter(CAPTION_FONT)}':` : '';
            return `drawtext=${fontOpt}textfile='${escFilter(f)}':expansion=none:fontsize=${fontSize}:fontcolor=white:` +
                `borderw=2:bordercolor=black@0.65:box=1:boxcolor=black@0.38:boxborderw=14:x=(w-text_w)/2:${yExpr}:enable='between(t,${Number(c.start) || 0},${Number(c.end) || dur})'`;
        });
        return `${vf},${parts.join(',')}`;
    };

    // Styled .ass — bold white on semi-transparent dark box, bottom/center safe area.
    // Phase 6A — one Dialogue event per timed chunk (\N = line break inside a cue).
    const writeAss = () => {
        const align = captionPosition === 'center' ? 5 : 2; // ASS: 5=center, 2=bottom-center
        const marginV = captionPosition === 'center' ? Math.round(H * 0.42) : SAFE_BOTTOM;
        const events = capChunks
            .filter(c => c.text)
            .map(c => {
                const esc = String(c.text).slice(0, 140).replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, '\\N');
                return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Cap,,0,0,0,,${esc}`;
            }).join('\n');
        const ass = `[Script Info]\nTitle: Spark caption\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nScaledBorderAndShadow: yes\n\n` +
            `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
            `Style: Cap,DejaVu Sans,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,3,0,0,${align},20,20,${marginV},1\n\n` +
            `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
            `${events}\n`;
        fs.writeFileSync(assFile, ass, 'utf8');
    };
    const assTime = (sec) => {
        const cs = Math.max(0, Math.round((Number(sec) || 0) * 100));
        const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
        return `${String(h).padStart(1, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
    };

    const assVf = () => {
        writeAss();
        const fontsDir = CAPTION_FONT ? escFilter(path.dirname(CAPTION_FONT)) : '';
        const fontOpt = fontsDir ? `:fontsdir='${fontsDir}'` : '';
        return `${vf},ass='${escFilter(assFile)}'${fontOpt}`;
    };

    const af = 'aresample=44100,aformat=channel_layouts=stereo,apad';
    const tryRender = async (vfOverride) => {
        const args = [...inputs, '-vf', vfOverride, '-af', af, '-map', '0:v', '-map', '1:a:0',
            '-t', String(dur), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', outPath];
        await runFfmpeg(args, { job });
    };

    if (!hasCaps) {
        await tryRender(vf);
        return { clipPath: outPath, captionsBurned: false, captionsNote: '' };
    }

    // Tier 1 — drawtext (only if the binary actually ships the filter)
    if (!caps || caps.drawtext !== false) {
        try {
            await tryRender(drawtextVf());
            return { clipPath: outPath, captionsBurned: true, captionsNote: '' };
        } catch (e) {
            if (job?.cancelled) throw e;
            console.warn(`⚠️ Spark drawtext captions failed for scene ${idx + 1}, trying libass:`, String(e.message).slice(-160));
        }
    }
    // Tier 2 — libass subtitles filter with styled .ass file
    if (caps?.ass) {
        try {
            await tryRender(assVf());
            return { clipPath: outPath, captionsBurned: true, captionsNote: '' };
        } catch (e) {
            if (job?.cancelled) throw e;
            console.warn(`⚠️ Spark ass captions failed for scene ${idx + 1}:`, String(e.message).slice(-160));
        }
    }
    // Tier 3 — never fail the export over captions; report honestly
    try {
        await tryRender(vf);
    } catch (e) {
        throw e;
    }
    return { clipPath: outPath, captionsBurned: false, captionsNote: 'caption filters unavailable on this ffmpeg build' };
};

// Sprint 2 — word-wrap caption text into crisp readable lines (max 3 lines).
const wrapCaption = (text, maxChars = 34, maxLines = 3) => {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return '';
    const lines = [];
    let cur = '';
    for (const w of words) {
        const next = cur ? `${cur} ${w}` : w;
        if (next.length <= maxChars || !cur) { cur = next; continue; }
        lines.push(cur); cur = w;
        if (lines.length === maxLines) break;
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    else if (lines.length === maxLines && cur) lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, maxChars - 1)}…`;
    return lines.join('\n').slice(0, 220);
};

// Sprint 2 — captionSource: 'VOICEOVER' (default, spoken dialogue) vs 'TITLE' (scene headline).
const captionTextFor = (scene, captionSource = 'VOICEOVER') => {
    const vo = String(scene.voiceover || '').trim();
    const title = String(scene.onScreenText || '').trim();
    const raw = captionSource === 'TITLE'
        ? (title || vo)
        : (vo || title);
    if (!raw) return '';
    return wrapCaption(raw);
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Phase 6A — multi-chunk timed captions: long VOICEOVER dialogue is split into
// ~10-12 word / ≤2-line chunks distributed proportionally across the scene's
// exact duration, so ZERO words truncate with '…'. TITLE/short text stays one chunk.
const captionChunksFor = (scene, captionSource = 'VOICEOVER', durSec = 4) => {
    const source = captionSource === 'TITLE' ? 'TITLE' : 'VOICEOVER';
    const vo = String(scene.voiceover || '').trim();
    const title = String(scene.onScreenText || '').trim();
    const raw = source === 'TITLE' ? (title || vo) : (vo || title);
    if (!raw) return [];
    const dur = Math.max(0.5, Number(durSec) || 4);
    const words = raw.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

    if (source !== 'VOICEOVER' || words.length <= 14) {
        const text = wrapCaption(raw);
        return text ? [{ text, start: 0, end: dur }] : [];
    }

    // Greedy chunking: ≤12 words AND ≤64 chars (~2 crisp 32-char lines).
    const parts = [];
    let cur = [];
    for (const w of words) {
        const test = [...cur, w];
        if (cur.length && (test.length > 12 || test.join(' ').length > 64)) {
            parts.push(cur.join(' '));
            cur = [w];
        } else cur = test;
    }
    if (cur.length) parts.push(cur.join(' '));
    // Cap at 8 timed cues for filtergraph sanity; fold overflow into the last cue.
    const chunks = parts.slice(0, 8);
    if (parts.length > chunks.length) chunks[chunks.length - 1] = parts.slice(chunks.length - 1).join(' ');

    // Proportional timing by character count across the full scene duration.
    const totalChars = chunks.reduce((a, c) => a + c.length, 0) || 1;
    let t = 0;
    return chunks.map((c, i) => {
        const frac = c.length / totalChars;
        const start = i === 0 ? 0 : t;
        t += dur * frac;
        const end = i === chunks.length - 1 ? dur : t;
        return { text: wrapCaption(c, 32, 2), start: round2(start), end: round2(end) };
    }).filter(c => c.text);
};

const buildSrt = (scenes, durations, captionSource = 'VOICEOVER') => {
    const pad = (n) => String(n).padStart(2, '0');
    const t = (sec) => {
        const ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
        return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${String(ms % 1000).padStart(3, '0')}`;
    };
    let cursor = 0;
    const blocks = [];
    scenes.forEach((s, i) => {
        const dur = durations[i] || Number(s.durationSec) || 4;
        const chunks = captionChunksFor(s, captionSource, dur);
        chunks.forEach(c => {
            blocks.push(`${blocks.length + 1}\n${t(cursor + c.start)} --> ${t(cursor + c.end)}\n${c.text.replace(/\n/g, ' ')}\n`);
        });
        cursor += dur;
    });
    return blocks.join('\n');
};

const resolutionFor = (settings = {}, tier = 'ECO_FREE') => {
    // Phase 6A — explicit Quality pick only: '1080p' HD final, everything else (incl. legacy 'auto') = fast 720p.
    const want1080 = settings.resolution === '1080p';
    return want1080
        ? { W: 1080, H: 1920, fps: 25, preset: 'veryfast', crf: 21 }
        : { W: 720, H: 1280, fps: 24, preset: 'veryfast', crf: 23 };
};

/**
 * Phase 3 — stitch sceneQueue into a 9:16 MP4 reel.
 * onProgress(stage, pct0to100) is called for live UI polling.
 * Returns { videoUrl, srtUrl, durationSec }.
 */
// ---------- Phase 6B: 2-second luxury brand outro card ----------
// Crisp 9:16 dark end-card (#09090d) with optional centered logo + title/subtitle
// text (same bundled font as captions) + silent stereo audio matching export specs.
const renderOutroCard = async ({ outPath, W, H, fps, crf, logoPath, title, subtitle, tmpDir, job }) => {
    const dur = 2.0;
    const inputs = ['-y',
        '-f', 'lavfi', '-i', `color=c=0x09090d:s=${W}x${H}:d=${dur}:r=${fps}`,
        '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'];
    const fc = [];
    let cur = '0:v';
    let n = 0;
    const tag = (base) => `${base}${n++}`;

    if (logoPath) {
        inputs.push('-i', logoPath);
        const lg = tag('lg');
        const ov = tag('ov');
        fc.push(`[2:v]scale=${Math.round(W * 0.30)}:-1,format=rgba[${lg}]`);
        fc.push(`[${cur}][${lg}]overlay=(W-w)/2:${Math.round(H * 0.14)}[${ov}]`);
        cur = ov;
    }

    const fontOpt = CAPTION_FONT ? `fontfile='${escFilter(CAPTION_FONT)}':` : '';
    const drawLine = (text, fsPx, yPx, name) => {
        const f = path.join(tmpDir, `outro-${name}.txt`);
        fs.writeFileSync(f, String(text || '').replace(/[\r\n]+/g, ' ').slice(0, 90), 'utf8');
        const dt = tag('dt');
        fc.push(`[${cur}]drawtext=${fontOpt}textfile='${escFilter(f)}':expansion=none:fontsize=${fsPx}:fontcolor=white:` +
            `borderw=2:bordercolor=black@0.6:x=(w-text_w)/2:y=${yPx}[${dt}]`);
        cur = dt;
    };

    if (title) drawLine(title, Math.max(24, Math.round(H * 0.052)), Math.round(H * 0.56), 'title');
    if (subtitle) drawLine(subtitle, Math.max(18, Math.round(H * 0.032)), Math.round(H * 0.66), 'sub');

    const args = [...inputs];
    if (fc.length) args.push('-filter_complex', fc.join(';'));
    args.push('-map', `[${cur}]`, '-map', '1:a', '-t', String(dur),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf || 23), '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
        '-movflags', '+faststart', outPath);
    await runFfmpeg(args, { job });
};

const renderReelExport = async (project, settings = {}, onProgress = () => {}, req) => {
    const tier = project.tier === 'PRO_PAID' ? 'PRO_PAID' : 'ECO_FREE';
    const { W, H, fps, preset, crf } = resolutionFor(settings, tier);
    const scenes = (project.sceneQueue || []).filter(s => s && (s.imageUrl || s.videoClipUrl || s.audioUrl));

    // Fail cleanly if any scene has audio but NO visual (image or video clip).
    const missingVisual = (project.sceneQueue || [])
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => s && !s.imageUrl && !s.videoClipUrl && (s.audioUrl || s.voiceover || s.onScreenText))
        .map(({ s, i }) => `Scene ${s.sceneNumber || i + 1}`);
    if (missingVisual.length) {
        throw new Error(`${missingVisual.join(', ')} missing a visual — render an image, upload a video clip (🎬), pick a Brand Asset, or Upload first.`);
    }
    if (!scenes.length) throw new Error('No rendered scenes to export. Render scenes first.');

    const job = { proc: null, cancelled: false };
    activeExports.set(String(project._id), job);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `spark-render-${project._id}-`));
    try {
        const caps = await probeFilters();
        onProgress('Downloading scene assets…', 4);
        // 1) Download assets + probe durations
        const items = [];
        for (let i = 0; i < scenes.length; i++) {
            const s = scenes[i];
            const imgPath = path.join(tmpDir, `img-${i}.${path.extname(new URL(s.imageUrl || 'x.jpg').pathname).slice(1) || 'jpg'}`);
            if (s.imageUrl) await downloadToFile(s.imageUrl, imgPath);
            let clipPath = '';
            if (s.videoClipUrl) {
                clipPath = path.join(tmpDir, `clip-${i}.${path.extname(new URL(s.videoClipUrl).pathname).slice(1) || 'mp4'}`);
                await downloadToFile(s.videoClipUrl, clipPath);
            }
            let audioPath = '';
            if (s.audioUrl) {
                audioPath = path.join(tmpDir, `aud-${i}.mp3`);
                await downloadToFile(s.audioUrl, audioPath);
            }
            const audioDur = audioPath ? await probeDuration(audioPath) : 0;
            // +0.25s breathing pad so voiceover never clips abruptly; silent scenes use durationSec.
            const dur = audioDur ? audioDur + 0.25 : Math.max(1, Number(s.durationSec) || 4);
            items.push({ s, i, imgPath, clipPath, audioPath, dur });
        }

        // 2) Per-scene clips (low peak RAM)
        const clipPaths = [];
        let anyCaptions = false;
        const captionNotes = new Set();
        for (let i = 0; i < items.length; i++) {
            if (isCancelled(job)) throw cancelError();
            const it = items[i];
            onProgress(`Rendering scene ${i + 1}/${items.length}…`, 6 + Math.round((i / items.length) * 68));
            const outPath = path.join(tmpDir, `clip-${i}.mp4`);
            const res = await renderSceneClip({
                imgPath: it.imgPath, clipPath: it.clipPath, audioPath: it.audioPath,
                captionText: settings.captions ? captionTextFor(it.s, settings.captionSource) : '',
                captionChunks: settings.captions ? captionChunksFor(it.s, settings.captionSource, it.dur) : [],
                crf,
                outPath, W, H, fps, durationSec: it.dur,
                kenBurns: settings.kenBurns !== false,
                captions: !!settings.captions,
                captionPosition: settings.captionPosition === 'center' ? 'center' : 'bottom',
                transitions: settings.transitions !== false,
                tmpDir, idx: i, caps, job
            });
            anyCaptions = anyCaptions || res.captionsBurned;
            if (res.captionsNote) captionNotes.add(res.captionsNote);
            clipPaths.push(outPath);
        }

        // 3) Concat demuxer -> single MP4 (video copy, audio normalized)
        if (isCancelled(job)) throw cancelError();
        onProgress('Stitching final MP4…', 78);
        const listPath = path.join(tmpDir, 'concat.txt');
        fs.writeFileSync(listPath, clipPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
        const stitchedPath = path.join(tmpDir, 'stitched.mp4');
        await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath,
            '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', stitchedPath], { job });

        // 4) Optional BGM mix (looped, quiet, voice stays clear)
        let finalPath = stitchedPath;
        if (settings.bgmUrl) {
            onProgress('Mixing background music…', 86);
            const bgmPath = path.join(tmpDir, 'bgm.audio');
            await downloadToFile(settings.bgmUrl, bgmPath);
            finalPath = path.join(tmpDir, 'final-bgm.mp4');
            const vol = Math.min(0.6, Math.max(0.02, Number(settings.bgmVolume) || 0.15));
            await runFfmpeg(['-y', '-i', stitchedPath, '-stream_loop', '-1', '-i', bgmPath,
                '-filter_complex', `[1:a]volume=${vol.toFixed(2)}[bg];[0:a]volume=1.0[voice];[voice][bg]amix=inputs=2:duration=first:dropout_transition=3[a]`,
                '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', finalPath], { job });
        }

        // 4.5) Phase 6B — optional corner brand watermark (top-right, ~13% width, 0.85 opacity).
        // Logo fetch failure degrades gracefully — export NEVER crashes over branding.
        let logoPath = '';
        const wantLogo = settings.brandWatermark && settings.brandLogoUrl;
        const wantOutro = settings.outroEnabled === true;
        // Outro card also centers the logo when a brandLogoUrl was supplied.
        const needLogo = wantLogo || (wantOutro && !!settings.brandLogoUrl);
        if (needLogo) {
            if (settings.brandLogoUrl) {
                try {
                    const ext = path.extname(new URL(settings.brandLogoUrl).pathname).slice(0, 8) || '.png';
                    logoPath = path.join(tmpDir, `logo${ext}`);
                    await downloadToFile(settings.brandLogoUrl, logoPath);
                } catch (e) {
                    console.warn('⚠️ Spark brand logo download failed — watermark/outro logo skipped:', e.message);
                    logoPath = '';
                }
            }
            if (wantLogo && logoPath) {
                onProgress('Applying brand watermark…', 88);
                const wmPath = path.join(tmpDir, 'watermarked.mp4');
                await runFfmpeg(['-y', '-i', finalPath, '-i', logoPath,
                    '-filter_complex', `[1:v]scale=${Math.max(48, Math.round(W * 0.13))}:-1,format=rgba,colorchannelmixer=aa=0.85[lg];[0:v][lg]overlay=W-w-36:48[v]`,
                    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf),
                    '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', wmPath], { job });
                finalPath = wmPath;
            }
            // 4.6) Phase 6B — 2s luxury brand outro card concatenated at the end.
            if (wantOutro) {
                onProgress('Adding brand outro card…', 90);
                const outroPath = path.join(tmpDir, 'outro.mp4');
                await renderOutroCard({
                    outPath: outroPath, W, H, fps, crf, logoPath,
                    title: settings.outroTitle || project.title || '',
                    subtitle: settings.outroSubtitle || '', tmpDir, job
                });
                const list2 = path.join(tmpDir, 'concat-outro.txt');
                fs.writeFileSync(list2,
                    `file '${finalPath.replace(/'/g, "'\\''")}'\nfile '${outroPath.replace(/'/g, "'\\''")}'`, 'utf8');
                const withOutro = path.join(tmpDir, 'final-outro.mp4');
                await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list2,
                    '-c', 'copy', '-movflags', '+faststart', withOutro], { job });
                finalPath = withOutro;
            }
        }

        // 5) SRT captions (always generated from scene timings)
        const durations = items.map(it => it.dur);
        const srt = buildSrt(items.map(it => it.s), durations, settings.captionSource);

        // 6) Upload MP4 + SRT permanently to S3 spark/exports/
        onProgress('Uploading to S3…', 92);
        const mp4Buf = fs.readFileSync(finalPath);
        const mp4Saved = await saveBuffer(mp4Buf, { folder: 'spark/exports', ext: 'mp4', contentType: 'video/mp4', req, filename: `reel-${project._id}` });
        const srtSaved = await saveBuffer(Buffer.from(srt, 'utf8'), { folder: 'spark/exports', ext: 'srt', contentType: 'application/x-subrip', req, filename: `reel-${project._id}` });

        const totalDur = durations.reduce((a, b) => a + b, 0);
        // Cancel may have landed during the S3 upload — never report success after it.
        if (isCancelled(job)) throw cancelError();
        onProgress('Export ready', 100);
        return {
            videoUrl: mp4Saved.url,
            srtUrl: srtSaved.url,
            durationSec: Math.round(totalDur),
            captionsBurned: anyCaptions,
            captionsNote: anyCaptions ? '' : (settings.captions ? ([...captionNotes][0] || 'captions unavailable') : ''),
            resolution: `${W}x${H}`
        };
    } finally {
        activeExports.delete(String(project._id));
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* best-effort cleanup */ }
    }
};

/**
 * Phase 3 — VIDEO_TRANSLATOR dubbed MP4 export.
 * Muxes the original source video with the translated neural dub audio.
 */
const exportDubbedMp4 = async (project, settings = {}, onProgress = () => {}, req) => {
    const sourceUrl = project.inputMeta?.sourceVideoUrl || project.inputMeta?.videoUrl || '';
    const dubUrl = project.translation?.dubbedAudioUrl || '';
    if (!sourceUrl) throw new Error('Source video URL is missing — re-run the translation with the original video file/URL so it can be stored.');
    if (!dubUrl) throw new Error('No dubbed audio yet — run the translation pipeline first.');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `spark-dub-${project._id}-`));
    const job = { proc: null, cancelled: false };
    activeExports.set(String(project._id), job);
    try {
        onProgress('Downloading source video…', 8);
        const srcPath = path.join(tmpDir, 'source' + (path.extname(new URL(sourceUrl).pathname) || '.mp4'));
        await downloadToFile(sourceUrl, srcPath);

        onProgress('Downloading dubbed audio…', 30);
        const dubPath = path.join(tmpDir, 'dub.mp3');
        await downloadToFile(dubUrl, dubPath);

        // Optional translated SRT upload
        let srtUrl = '';
        if (project.translation?.srt) {
            onProgress('Saving subtitle file…', 45);
            const saved = await saveBuffer(Buffer.from(project.translation.srt, 'utf8'), { folder: 'spark/exports', ext: 'srt', contentType: 'application/x-subrip', req, filename: `dub-${project._id}` });
            srtUrl = saved.url;
        }

        onProgress('Muxing dubbed MP4…', 55);
        const outPath = path.join(tmpDir, 'dubbed.mp4');
        const muxArgs = ['-y', '-i', srcPath, '-i', dubPath,
            '-map', '0:v:0', '-map', '1:a:0',
            '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
            '-af', 'apad', '-shortest', '-movflags', '+faststart', outPath];
        try {
            await runFfmpeg(muxArgs, { job });
        } catch (e) {
            if (job?.cancelled) throw e;
            // Video codec may not be mp4-safe for stream copy — re-encode video as fallback.
            console.warn('⚠️ Spark dub mux stream-copy failed, re-encoding video:', String(e.message).slice(-200));
            await runFfmpeg(['-y', '-i', srcPath, '-i', dubPath,
                '-map', '0:v:0', '-map', '1:a:0',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
                '-af', 'apad', '-shortest', '-movflags', '+faststart', outPath], { job });
        }

        onProgress('Uploading to S3…', 90);
        const buf = fs.readFileSync(outPath);
        const saved = await saveBuffer(buf, { folder: 'spark/exports', ext: 'mp4', contentType: 'video/mp4', req, filename: `dubbed-${project._id}` });
        const dur = await probeDuration(outPath);
        if (isCancelled(job)) throw cancelError();
        onProgress('Export ready', 100);
        return { videoUrl: saved.url, srtUrl, durationSec: Math.round(dur), captionsBurned: false, captionsNote: '', resolution: 'source' };
    } finally {
        activeExports.delete(String(project._id));
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* best-effort cleanup */ }
    }
};

module.exports = { renderReelExport, exportDubbedMp4, renderSceneClip, renderOutroCard, probeDuration, ffmpegBin, cancelExport, isExportCancelled, probeFilters, captionChunksFor, buildSrt };
