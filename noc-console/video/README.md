# Local video (go2rtc)

`VideoSlot` plays a camera's go2rtc WebRTC stream when the camera has a `streamUrl`, and keeps the
striped placeholder when it doesn't (`docs/API-CONTRACT.md` §7). To try it without real cameras, run a
local go2rtc that plays one video file, looped, as every seeded camera.

You need two binaries, neither of which goes in the repo:

- **go2rtc** 1.9.x, from <https://github.com/AlexxIT/go2rtc/releases> (`go2rtc_linux_amd64` etc.)
- **ffmpeg**, on `PATH` or anywhere (set `NOC_FFMPEG` to its path)

## 1. A test clip

Any H.264 `.mp4` works. Or make one from ffmpeg's built-in test pattern (20 s, 720p, a keyframe every second, like the sub streams):

```bash
ffmpeg -f lavfi -i "testsrc2=size=1280x720:rate=25" -t 20 \
  -c:v libx264 -pix_fmt yuv420p -profile:v baseline -g 25 -keyint_min 25 -sc_threshold 0 -an /tmp/cam.mp4
```

## 2. go2rtc

```bash
NOC_VIDEO_FILE=/tmp/cam.mp4 NOC_FFMPEG=$(which ffmpeg) go2rtc -config video/go2rtc.yaml
```

`video/go2rtc.yaml` defines `cam<id>` and `cam<id>_sub` for every seeded camera with a signal (offline
camera 19 has none, so it keeps the placeholder), plus `slow`: the same file re-encoded at 2 fps, under
the 3 fps "degraded" threshold. go2rtc's own UI is at <http://localhost:1984>.

## 3. The console

```bash
VITE_GO2RTC_URL=http://localhost:1984 npm run dev                   # in-browser mock
NOC_GO2RTC_URL=http://localhost:1984 npm run stub                   # or: over http, stub side
VITE_GO2RTC_URL=http://localhost:1984 npm run dev:http                #     and the app
```

Without the variable, no camera gets a stream URL and everything looks exactly as before.

Cameras get the same URLs as from the real NOC: `/api/video/ws?src=cam<id>` (go2rtc's WebSocket
signalling) and `/api/video/frame.jpeg?src=cam<id>_sub` (its still), same origin. The dev server
forwards `/api/video/*` to go2rtc's `/api/*` (`vite.config.ts`), as the NOC does in production after
checking the session (`docs/API-CONTRACT.md` §7a). With the stub (`dev:http`), start the app with
`VITE_GO2RTC_URL` too, so the dev server knows where go2rtc is:
`VITE_GO2RTC_URL=http://localhost:1984 npm run dev:http`.

Only the signalling and stills go through `/api/video`. The video itself flows from go2rtc's WebRTC
port (8555) straight to the browser, so that port must be reachable (here: `127.0.0.1`).

## Measuring the first frame

```bash
VITE_GO2RTC_URL=http://localhost:1984 npm run measure:first-frame                 # 8 fresh lane opens
VITE_GO2RTC_URL=http://localhost:1984 npm run measure:first-frame -- --wall-first  # still already loaded
```

Prints, per run and as a median, the time from opening a lane to its first picture (still or video)
and to its first live frame. To match real cameras, keep every stream running (a real NVR pulls them all
the time); otherwise go2rtc starts the file at a keyframe and the keyframe wait never shows. One reader
per stream does it:

```bash
for s in cam07 cam07_sub cam05 cam05_sub; do   # … every stream in go2rtc.yaml
  ffmpeg -loglevel quiet -rtsp_transport tcp -i rtsp://127.0.0.1:8554/$s -c copy -f null - &
done
```

Results of 7 Dec: `docs/API-CONTRACT.md` §7a.

## Camera wall

With go2rtc running, each wall tile (press `W`) shows a still from `/api/frame.jpeg?src=cam<id>_sub`,
refreshed every 10 s while the wall is open, and the cameras that matter (open lane, waiting alert,
motion; at most 8) play their sub stream live instead (`docs/API-CONTRACT.md` §7b). go2rtc's log shows
the stills being requested a few at a time, not all at once.

## Player states

`useGo2rtcStream` reads decoded frames from the WebRTC stats every 500 ms
(`src/domain/video.ts#classifyPlayer`):

| State | When | Shown |
|---|---|---|
| `connecting` | handshake running, no frame yet | "Reconnecting…", greyed |
| `live` | frames arriving, ≥ 3 fps, no gap over 900 ms | the picture, detection boxes, latency |
| `degraded` | under 3 fps, or a frame gap over 900 ms | "Degraded", greyed |
| `lost` | no frame for 5 s (or none within 10 s of connecting), or the connection failed | "Paused · offline"; retries after 3 s |

To see each one: stop go2rtc (→ `lost`, then retries), start it again (→ `live`). For `degraded`, point
`cam07` at the `slow` source in a copy of the config.
