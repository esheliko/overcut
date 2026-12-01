// M2-034 perf fixtures (docs/features/vfr-drift.md, PERFORMANCE.md E3/E4): synthetic media and the edit ops that build the two exit projects.
// Nothing here is committed as media: `makeMedia` renders short sources with ffmpeg at run time and the projects repeat them on the timeline.
//   E3: a 30 min 4K project (V1: 180 x 10 s cuts of a 4K long-GOP source, V2: a 5 s 40% overlay every minute, A1: the sound under V1).
//   E4: a 2 h drift project (V1 + A1: 720 x 10 s cuts of a click-and-flash source: a white frame and a 1 kHz click on every whole second).
// Both are built in the running app through `window.__overcutStore.apply` (the same ops the UI sends), so they are real projects with real media.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TICKS = 705_600_000;
const id = (n) => n.toString(16).padStart(32, '0');

/** The two exit projects: clip length and count, and what the media file must be. */
export const PROJECTS = {
  e3: { name: 'e3-30min-4k', clipSeconds: 10, clips: 180, overlayEvery: 60, overlaySeconds: 5, media: 'e3-uhd-longgop.mp4' },
  e4: { name: 'e4-drift-2h', clipSeconds: 10, clips: 720, media: 'e4-flash-click.mp4' },
};

/** ffmpeg arguments for each source (10 s each, so the generated files stay small: about 6 MB and 1 MB). */
export const MEDIA = {
  // 3840x2160 30 fps, GOP 60 with B-frames (phone-like long GOP), light noise so the decoder works, 48 kHz tone.
  'e3-uhd-longgop.mp4': ['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=30:duration=10,noise=alls=6:allf=t', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=10',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '32', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-bf', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart'],
  // 1280x720 30 fps: black, one white frame at every whole second and a 20 ms 1 kHz click starting at the same instant (S11 click-and-flash).
  'e4-flash-click.mp4': ['-f', 'lavfi', '-i', "color=c=black:size=1280x720:rate=30:duration=10,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='lt(mod(t\\,1)\\,0.03)'",
    '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t\\,1)\\,0.02)\\,0.8*sin(2*PI*1000*t)\\,0)':s=48000:d=10",
    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart'],
};

/** Render the sources into `dir` (skips files that exist). Needs ffmpeg with libx264 and aac on PATH. Returns the paths. */
export function makeMedia(dir, names = Object.keys(MEDIA)) {
  mkdirSync(dir, { recursive: true });
  return Object.fromEntries(names.map((n) => {
    const out = join(dir, n);
    if (!existsSync(out)) execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...MEDIA[n], out], { stdio: 'inherit' });
    return [n, out];
  }));
}

/**
 * Edit ops that turn a sequence with one imported clip into the exit project. `seq`, `v1`, `a1` are ids from the project after import; the
 * imported clips are replaced (their ids in `remove`). Every time is integer ticks (ADR 0010).
 */
export function projectOps(which, { seq, media, v1, a1, remove = [] }) {
  const p = PROJECTS[which];
  const len = p.clipSeconds * TICKS;
  const ops = remove.map((clip) => ({ op: 'delete', clip }));
  ops.push({ op: 'set_canvas', sequence: seq, frame_rate: { num: 30, den: 1 }, resolution: which === 'e3' ? { width: 3840, height: 2160 } : { width: 1280, height: 720 }, size_fixed: true, rate_fixed: true });
  for (let i = 0; i < p.clips; i++) {
    ops.push({ op: 'insert_clip', track: v1, clip: { id: id(0x10000 + i), media, start: i * len, source_in: 0, duration: len } });
    ops.push({ op: 'insert_clip', track: a1, clip: { id: id(0x20000 + i), media, start: i * len, source_in: 0, duration: len } });
  }
  if (p.overlayEvery) {
    const v2 = id(0x30000);
    ops.push({ op: 'add_track', sequence: seq, index: 1, track: { id: v2, kind: 'video', name: 'V2', muted: false, locked: false, clips: [] } });
    for (let i = 0; i * p.overlayEvery < p.clips * p.clipSeconds; i++) {
      ops.push({ op: 'insert_clip', track: v2, clip: { id: id(0x30001 + i), media, start: i * p.overlayEvery * TICKS, source_in: 2 * TICKS, duration: p.overlaySeconds * TICKS } });
    }
  }
  return ops;
}

/** Timeline length of a project in ticks. */
export const projectTicks = (which) => PROJECTS[which].clips * PROJECTS[which].clipSeconds * TICKS;

/** Where generated media goes by default (outside the repository). */
export const MEDIA_DIR = join(tmpdir(), 'overcut-perf-media');

// `node tests/perf/projects.mjs [dir]`: render the media into dir (default: MEDIA_DIR) for a manual or device run.
if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? MEDIA_DIR;
  console.log(JSON.stringify(makeMedia(dir), null, 2));
}
