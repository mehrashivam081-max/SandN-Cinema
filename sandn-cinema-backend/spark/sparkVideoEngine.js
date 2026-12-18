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
const renderSceneClip = async ({ imgPath, clipPath, audioPath, captionText, outPath, W, H, fps, durationSec, kenBurns, captions, captionPosition, transitions, tmpDir, idx, caps = null, job = null }) => {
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

    const drawtextVf = () => {
        fs.writeFileSync(capFile, String(captionText).slice(0, 140), 'utf8');
        const fontOpt = CAPTION_FONT ? `fontfile='${escFilter(CAPTION_FONT)}':` : '';
        return `${vf},drawtext=${fontOpt}textfile='${escFilter(capFile)}':expansion=none:fontsize=${fontSize}:fontcolor=white:` +
            `borderw=2:bordercolor=black@0.65:box=1:boxcolor=black@0.38:boxborderw=14:x=(w-text_w)/2:${yExpr}`;
    };

    // Styled .ass — bold white on semi-transparent dark box, bottom/center safe area.
    const writeAss = () => {
        const align = captionPosition === 'center' ? 5 : 2; // ASS: 5=center, 2=bottom-center
        const marginV = captionPosition === 'center' ? Math.round(H * 0.42) : SAFE_BOTTOM;
        const esc = String(captionText).slice(0, 140).replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\n/g, ' ');
        const ass = `[Script Info]\nTitle: Spark caption\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nScaledBorderAndShadow: yes\n\n` +
            `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
            `Style: Cap,DejaVu Sans,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,3,0,0,${align},20,20,${marginV},1\n\n` +
            `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
            `Dialogue: 0,0:00:00.00,${assTime(dur)},Cap,,0,0,0,,${esc}\n`;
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
            '-t', String(dur), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', outPath];
        await runFfmpeg(args, { job });
    };

    if (!(captions && captionText)) {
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
        const text = captionTextFor(s, captionSource).replace(/\n/g, ' ');
        if (text) blocks.push(`${blocks.length + 1}\n${t(cursor)} --> ${t(cursor + dur)}\n${text}\n`);
        cursor += dur;
    });
    return blocks.join('\n');
};

const resolutionFor = (settings = {}, tier = 'ECO_FREE') => {
    const want1080 = settings.resolution === '1080p' || (settings.resolution === 'auto' && tier === 'PRO_PAID');
    return want1080 ? { W: 1080, H: 1920, fps: 25, preset: 'fast', crf: 20 } : { W: 720, H: 1280, fps: 24, preset: 'veryfast', crf: 24 };
};

/**
 * Phase 3 — stitch sceneQueue into a 9:16 MP4 reel.
 * onProgress(stage, pct0to100) is called for live UI polling.
 * Returns { videoUrl, srtUrl, durationSec }.
 */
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

module.exports = { renderReelExport, exportDubbedMp4, renderSceneClip, probeDuration, ffmpegBin, cancelExport, isExportCancelled, probeFilters };
