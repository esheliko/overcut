#!/bin/sh
# Regenerates tests/fixtures/longgop.mp4 and uhd4k.mp4 (needs ffmpeg with libx264). Output is checked in.
# Long-GOP phone-style footage for the scrub strip (docs/features/preview.md "Smooth scrubbing"): 1280x720, 10 s at 30 fps, one keyframe every 150 frames,
# 2 B-frames, light grain so the picture is not trivially compressible. Run from this directory: ./make.sh
set -e
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=10,noise=alls=10:allf=t" \
  -c:v libx264 -preset veryfast -crf 30 -g 150 -keyint_min 150 -sc_threshold 0 -bf 2 -pix_fmt yuv420p -movflags +faststart longgop.mp4
# 4K-class footage for proxies (docs/features/proxies.md): 3840x2160, 12 s at 15 fps (three 4 s proxy segments), GOP 60 with 2 B-frames, a 440 Hz tone.
# A 640x360 patch of 2-px vertical stripes at (160, 1640) survives a 1080p downscale of the original but not of a 720p proxy: the smoke test uses it to
# prove export reads the original. Synthetic and compressible so the checked-in file stays under 5 MB.
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "testsrc2=size=3840x2160:rate=15:duration=12" \
  -f lavfi -i "nullsrc=size=640x360:rate=15:duration=12,geq=lum='if(mod(floor(X/2)\,2)\,235\,16)':cb=128:cr=128" -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=12" \
  -filter_complex "[0:v][1:v]overlay=x=160:y=1640:shortest=1,format=yuv420p[v]" -map "[v]" -map 2:a \
  -c:v libx264 -preset veryfast -crf 38 -g 60 -keyint_min 60 -sc_threshold 0 -bf 2 -pix_fmt yuv420p -c:a aac -b:a 32k -movflags +faststart uhd4k.mp4
# VFR phone-style clip for ADR 0017 / docs/features/vfr-drift.md (tests/smoke/vfr-step.spec.ts, crates/media/tests/vfr.rs): 320x180, 30 fps for 5 s (pictures
# 0-149) then 18.75 fps for 5 s (pictures 150-243), millisecond timescale (1/30 s is stored as 33, 67, 100 ms: the rounding behind audit FMT-5).
# Each picture carries its number in binary: 8 vertical stripes of 40 px, bit 0 on the left, white = 1. A 1 kHz tone keeps it an A/V file.
# vfr-step.json is ffprobe's view of it (picture pts and durations in ms, stream duration): the Rust test checks the pts-to-frame table against it.
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "nullsrc=size=320x180:rate=30:duration=8.1333,format=gray,geq=lum='if(bitand(N\,pow(2\,floor(X/40)))\,235\,16)',settb=1/1000,setpts='round(1000*if(lt(N\,150)\,N/30\,5+(N-150)*16/300))',format=yuv420p" \
  -f lavfi -i "sine=frequency=1000:sample_rate=48000:duration=10" -fps_mode vfr -enc_time_base:v 1/1000 -video_track_timescale 1000 \
  -c:v libx264 -preset veryfast -crf 20 -g 30 -bf 0 -pix_fmt yuv420p -c:a aac -b:a 32k -shortest -movflags +faststart vfr-step.mp4
ffprobe -v error -select_streams v:0 -show_entries packet=pts,duration -show_entries stream=duration,time_base -of json vfr-step.mp4 \
  | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));const p=j.packets.map(x=>[+x.pts,+x.duration]).sort((a,b)=>a[0]-b[0]);process.stdout.write(JSON.stringify({time_base:j.streams[0].time_base,duration:+j.streams[0].duration,pts_ms:p.map(x=>x[0]),dur_ms:p.map(x=>x[1])})+"\n")' > vfr-step.json
# Phone-shot clip for the phone playback check (tests/smoke/phone-clip-play.spec.ts, PH-01): coded 1920x1080 with a 90-degree display rotation (a
# 1080x1920 portrait picture, as a phone stores it), 60 fps with every 17th picture missing (VFR, 8 s), GOP 60, no B-frames (phone encoders), AAC sound.
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "testsrc2=size=1920x1080:rate=60:duration=8" -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=8" \
  -vf "select='not(eq(mod(n\,17)\,5))',format=yuv420p" -fps_mode vfr -c:v libx264 -preset veryfast -crf 34 -g 60 -keyint_min 60 -sc_threshold 0 -bf 0 \
  -c:a aac -b:a 32k -shortest -movflags +faststart phone-tmp.mp4
ffmpeg -y -hide_banner -loglevel error -display_rotation 90 -i phone-tmp.mp4 -c copy -movflags +faststart phone-portrait60.mp4
rm phone-tmp.mp4
# Two solid-colour clips for the transition pixel check (tests/smoke/transition-pixels.spec.ts): 160x120, 2 s at 30 fps, no sound.
for c in red blue; do
  ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "color=c=$c:size=160x120:rate=30:duration=2" -c:v libx264 -preset veryfast -crf 30 -g 30 -bf 0 -pix_fmt yuv420p -movflags +faststart solid-$c.mp4
done
# An iPhone-style portrait HEVC clip (M5 lane AL): coded 160x96 landscape, "hvc1" tag, display rotation -90 (shown 96x160 with red on top,
# blue at the bottom). Headless Linux Chromium cannot decode HEVC; the Android emulator run (scripts/android-app-smoke.mjs) can.
ffmpeg -y -hide_banner -loglevel error -f lavfi -i "color=c=gray:s=96x160:r=30:d=1,drawbox=x=0:y=0:w=iw:h=40:c=red:t=fill,drawbox=x=0:y=120:w=iw:h=40:c=blue:t=fill,transpose=2" \
  -c:v libx265 -preset medium -crf 30 -pix_fmt yuv420p -tag:v hvc1 -x265-params log-level=error -an hevc-tmp.mp4
ffmpeg -y -hide_banner -loglevel error -display_rotation:v:0 -90 -i hevc-tmp.mp4 -c copy -movflags +faststart hevc-portrait-rot90.mp4
rm hevc-tmp.mp4
# A phone photo turned by EXIF (M5 lane AL): stored 64x48 with orientation 6; shown 48x64, red on top, blue at the bottom (tests/smoke/home-videos.spec.ts).
python3 - <<'PY'
from PIL import Image, ImageDraw
P = Image.new("RGB", (48, 64), (128, 128, 128)); d = ImageDraw.Draw(P)
d.rectangle([0, 0, 47, 15], fill=(255, 0, 0)); d.rectangle([0, 48, 47, 63], fill=(0, 0, 255))
e = Image.Exif(); e[0x0112] = 6
P.transpose(Image.Transpose.ROTATE_90).save("exif6-portrait.jpg", quality=92, exif=e.tobytes())
PY

# Lane AL round 2: an HDV-style anamorphic clip (non-square pixels, MP4 `pasp` 4:3): 96x72 coded, shown 128x72 (16:9).
ffmpeg -v error -y -f lavfi -i "color=c=red:s=96x72:r=30:d=0.2" -vf "setsar=4/3" -c:v libx264 -pix_fmt yuv420p -preset veryfast -movflags +faststart hdv-anamorphic.mp4

# Lane AL round 2: Ogg Opus at a music rate with packets split across pages (pages of 25 lacing values), as music encoders write them.
# ogg-split.py is /mnt/project-files/m5/wave8/al/harness/ogg-split.py (re-paginates an Ogg Opus file; CRCs recomputed).
ffmpeg -v error -y -f lavfi -i "sine=f=440:d=1:sample_rate=48000" -ac 1 -c:a libopus -b:a 128k -frame_duration 20 /tmp/src.ogg
python3 ogg-split.py /tmp/src.ogg formats/sound-split.ogg 25
# Split into scenes / Remove silent parts (M5 lane AQ, docs/features/scenes-silence.md, tests/smoke/scenes-silence.spec.ts): 320x180, 30 fps, 9 s, three 3 s
# shots with hard cuts at 3 s and 6 s (a moving test card, a slow pan over a fractal, grainy colour bars); a talk-like tone with quiet stretches at
# 2.5-4.5 s and 6.5-9 s over faint room noise.
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "testsrc2=size=320x180:rate=30:duration=3" \
  -f lavfi -i "mandelbrot=size=640x180:rate=30,trim=duration=3,crop=320:180:'t*40':0" -f lavfi -i "smptehdbars=size=320x180:rate=30:duration=3,noise=alls=6:allf=t" \
  -f lavfi -i "aevalsrc='(between(t\,0\,2.5)+between(t\,4.5\,6.5))*0.25*sin(2*PI*170*t)*(0.55+0.45*sin(2*PI*3.7*t)):s=48000:d=9'" -f lavfi -i "anoisesrc=d=9:c=pink:a=0.004:r=48000:seed=7" \
  -filter_complex "[0:v]settb=1/30,setpts=N/30/TB[a];[1:v]settb=1/30,setpts=N/30/TB[b];[2:v]settb=1/30,setpts=N/30/TB[c];[a][b][c]concat=n=3:v=1:a=0,format=yuv420p[v];[3:a][4:a]amix=inputs=2:normalize=0[s]" \
  -map "[v]" -map "[s]" -c:v libx264 -preset veryfast -crf 30 -g 30 -bf 0 -pix_fmt yuv420p -c:a aac -b:a 32k -movflags +faststart scenes-talk.mp4
# Cut to the beat (AI-12, tests/smoke/beat-edit.spec.ts): a 16 s 120 BPM beat (a low kick on every half second, a high tick between), mono MP3.
ffmpeg -y -hide_banner -loglevel error -bitexact -f lavfi -i "aevalsrc='0.8*sin(2*PI*55*t)*exp(-18*mod(t,0.5))+0.3*sin(2*PI*880*t)*exp(-40*mod(t+0.25,0.5))':s=22050:d=16" \
  -ac 1 -c:a libmp3lame -b:a 24k beat120.mp3
