---
title: "Downloads & Offline Reading"
description: "The combined download manager, queue persistence, and offline CBZ reading"
slug: "user/downloads-and-offline"
category: "User"
weight: 4
---

# Downloads & Offline Reading

Downloading works in two stacked paths ("combined manager"), chosen automatically per gallery:

1. **Manual per-page path (first choice)** — pages stream in parallel from the image mirrors into a CBZ archive on disk, with live progress per job. This is usually the fastest route.
2. **Official bulk fallback** — if the manual path fails, the app requests nhentai's official download endpoint (`POST /galleries/{id}/download?format=zip|cbz`), which returns a short-lived CDN link that streams straight to disk. Folder format extracts the bulk ZIP on this path.

Either way you end up with the same library record and the same offline reader.

---

## The download queue

Downloads live on the **Downloads** page (live queue with per-job progress, speed, and aggregate stats) and persist across app restarts: if you quit mid-download, jobs are restored and requeued on next launch; finished jobs drop into your library records. The dedicated Queue page (`Settings`-adjacent, from Downloads) manages concurrency presets and the full job list.

- **Cancel** stops an active job (cancelled is its own neutral state — not a failure).
- **Remove** drops any queued/active/failed/cancelled job from the queue.
- **Retry** restarts failed or cancelled jobs.

## Reading offline

Downloaded galleries open in the reader directly from their CBZ bytes — no extraction to loose page files. The reader supports single-page and double-page modes, fit modes, and a HUD with page navigation; history remembers your last page per gallery and also tracks your progress on online reads.

## Storage settings

Settings → Downloads controls the download folder, format (CBZ/ZIP/folder), concurrency, and per-download speed limits. Changing the folder moves future downloads only; existing files stay where they are.
