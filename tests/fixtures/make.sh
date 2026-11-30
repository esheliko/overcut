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
