# Sample media (onboarding, M3 T1-10)

Made for OverCut from synthetic sources with ffmpeg: no third-party footage, music or samples. Dedicated to the public domain under
**CC0 1.0** (https://creativecommons.org/publicdomain/zero/1.0/); anyone may use, change and redistribute them for any purpose.

| File | What | Size |
|---|---|---|
| `sample-clip.mp4` | 8 s, 640x360, 30 fps, H.264 High + AAC mono 48 kHz: a moving colour gradient with a sliding square, a soft surf-like sound | 117 KB |
| `sample-music.m4a` | 16 s AAC mono 48 kHz, 64 kbit/s: a two-chord synth pad with fades | 137 KB |

Fetched only when someone presses "Use the sample", "Add sample music" or "Try the sample" (never at start-up, never precached).

Regenerate (ffmpeg with libx264):

```sh
ffmpeg -y -bitexact -f lavfi -i "gradients=size=640x360:rate=30:duration=8:c0=0xff7a59:c1=0x5b2a86:c2=0x1fb5c9:nb_colors=3:speed=0.015,drawbox=x='iw/2-40+200*sin(t)':y=ih/2-40:w=80:h=80:color=white@0.85:t=fill" \
  -f lavfi -i "anoisesrc=color=brown:amplitude=0.35:sample_rate=48000:duration=8,lowpass=f=900,volume='0.6+0.4*sin(2*PI*t/4)':eval=frame" \
  -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 28 -preset slow -g 60 -c:a aac -b:a 64k -ac 1 -movflags +faststart -shortest sample-clip.mp4
ffmpeg -y -bitexact -f lavfi -i "aevalsrc='0.12*(sin(2*PI*if(lt(mod(t,8),4),220,174.61)*t)+sin(2*PI*if(lt(mod(t,8),4),277.18,220)*t)+sin(2*PI*if(lt(mod(t,8),4),329.63,261.63)*t))*(0.6+0.4*sin(2*PI*t*2))':s=48000:d=16,afade=t=in:d=1,afade=t=out:st=14:d=2" \
  -c:a aac -b:a 64k -ac 1 sample-music.m4a
```
