# Speech fixtures

| File | What | Source, licence |
|---|---|---|
| `jfk.wav`, `jfk.json` | 11 s of John F. Kennedy's inaugural address, hand-labelled word times (captions smoke) | US government work, public domain |
| `ftu-clip.mp4` | `jfk.wav` over a plain dark 640x360 picture, H.264 + AAC (FTU smoke) | same; picture made with ffmpeg |
| `librispeech-60s.wav` | 61.3 s, 7 utterances, 16 kHz mono (CAP CI check) | LibriSpeech test-clean, V. Panayotov et al., openslr.org/12, CC BY 4.0 |
| `librispeech-10min.m4a` | 600.1 s, 64 utterances from 40 speakers, AAC 48 kbit/s (in-app CAP check; fetched from this repository, never shipped in the app) | same |

The LibriSpeech clips are built by `make-librispeech.mjs` (S6 method, `docs/m3/s6-stt.md`); their reference text, size and SHA-256 are in
`apps/web/src/diagnostics/cap-clips.json`. Changes to the audio change the checksums: rebuild both and commit them together.

`ftu-clip.mp4`:
```sh
ffmpeg -y -bitexact -f lavfi -i "color=c=0x1d2b3a:s=640x360:r=30:d=11" -i jfk.wav -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 30 -g 60 \
  -c:a aac -b:a 64k -ac 1 -shortest -movflags +faststart -fflags +bitexact ftu-clip.mp4
```
