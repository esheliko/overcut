#!/bin/sh
# Regenerates the format-matrix fixtures (docs/features/media-io.md "Format support matrix", tests/smoke/formats.spec.ts). One tiny file per matrix row the
# headless container can exercise; each < 100 KB. Needs ffmpeg with libx264, libx265, libvpx-vp9, libaom, libopus, libwebp and the ProRes encoder.
# Rows that already have a fixture in crates/media/tests/fixtures (MP4/MOV H.264, WebM VP9, MP3, WAV, PNG, JPG) reuse it. Run from this directory: ./make.sh
set -e
V="-f lavfi -i testsrc=size=160x90:rate=30:duration=1"
A="-f lavfi -i sine=frequency=440:sample_rate=48000:duration=1"
Q="-y -hide_banner -loglevel error -bitexact"
# Matroska (.mkv): VP9 + Opus, and H.264 + AAC (what OBS writes)
ffmpeg $Q $V $A -c:v libvpx-vp9 -b:v 60k -g 15 -c:a libopus -b:a 24k vp9_opus.mkv
ffmpeg $Q $V $A -c:v libx264 -g 15 -pix_fmt yuv420p -c:a aac -b:a 32k h264_aac.mkv
# AV1 in MP4 (decoded by the browser, dav1d in Chromium)
ffmpeg $Q $V -c:v libaom-av1 -cpu-used 8 -crf 50 -g 15 -pix_fmt yuv420p av1.mp4
# H.265 (HEVC) in MP4, tagged hvc1 like an iPhone clip: refused where the browser has no HEVC decoder (this container's Chromium)
ffmpeg $Q $V -c:v libx265 -x265-params log-level=error -crf 40 -g 15 -pix_fmt yuv420p -tag:v hvc1 hevc.mp4
# ProRes 422 HQ (fourcc apch) in MOV: no browser decodes it
ffmpeg $Q $V -c:v prores_ks -profile:v 3 -vendor apl0 -pix_fmt yuv422p10le -f mov prores_hq.mov
# Animated GIF, 1 s at 10 fps (imports as a still, with a note)
ffmpeg $Q -f lavfi -i "testsrc=size=160x90:rate=10:duration=1" -vf "split[a][b];[a]palettegen=max_colors=32[p];[b][p]paletteuse" -loop 0 anim.gif
# Stills: WebP, AVIF, BMP; SVG is text (refused: no browser path for it through the engine yet)
ffmpeg $Q -f lavfi -i "color=c=green:size=160x90:duration=0.04" -frames:v 1 -c:v libwebp still.webp
ffmpeg $Q -f lavfi -i "color=c=green:size=160x90:duration=0.04" -frames:v 1 -c:v libaom-av1 -still-picture 1 -pix_fmt yuv420p still.avif
ffmpeg $Q -f lavfi -i "color=c=green:size=160x90:duration=0.04" -frames:v 1 still.bmp
printf '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="green"/></svg>\n' > drawing.svg
# HEIC: no free encoder in ffmpeg. A file with a real HEIC head (ftyp heic) is enough for the "this browser cannot open HEIC" row; Safari is a device check.
printf '\000\000\000\030ftypheic\000\000\000\000mif1heic\000\000\000\010free' > photo.heic
# Audio: AAC in M4A
ffmpeg $Q $A -c:a aac -b:a 32k audio.m4a
# Containers OverCut does not read (each must be named in the message): AVI, FLAC, Ogg Vorbis. Ogg Opus (a voice note) opens (M5 lane AL).
ffmpeg $Q $V -c:v mpeg4 -q:v 20 clip.avi
ffmpeg $Q $A -c:a flac sound.flac
ffmpeg $Q $A -c:a libopus -b:a 24k sound.ogg
ffmpeg $Q $A -c:a libvorbis -q:a 0 sound-vorbis.ogg
# H.264 picture with a Dolby AC-3 sound track (FF-1): no browser decodes AC-3, so the clip imports muted with a note naming the codec
ffmpeg $Q $V $A -c:v libx264 -g 15 -pix_fmt yuv420p -c:a ac3 -b:a 96k -ac 2 h264_ac3.mp4
