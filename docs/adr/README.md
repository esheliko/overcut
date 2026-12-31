# Architecture decision records

Format: Context, Decision, Consequences, Status (`proposed` -> `accepted` -> maybe `superseded by NNNN`). A decision that changes module boundaries, the file format, a platform strategy or a licence needs an ADR in the same PR.

| # | Title | Status |
|---|---|---|
| [0001](0001-rust-engine.md) | One Rust engine for web and native | proposed (accept at M0 exit) |
| [0002](0002-shells.md) | PWA + Tauri 2 shells, one UI | proposed (accept at M0 exit) |
| [0003](0003-gpu.md) | GPU: wgpu, WebGPU first, WebGL2 fallback, linear-light pipeline | **accepted** (2026-11-24; device frame times: M2 field validation) |
| [0004](0004-media-io.md) | Media I/O per platform; codec and patent policy | **accepted** (2026-11-24; device encode speed/drift: M2 field validation) |
| [0005](0005-local-first.md) | Local-first, no backend | proposed (accept at M0 exit) |
| [0006](0006-edit-operations.md) | Edits are serializable operations with inverses | accepted (S7 passed) |
| [0007](0007-ui-and-extensibility.md) | React UI, canvas timeline, effects as data | proposed |
| [0008](0008-on-device-ai.md) | AI runs on-device, models on demand | accepted (S6) |
| [0009](0009-license.md) | Licence | **accepted** (GPL-3.0-or-later apps, MIT OR Apache-2.0 engine, DCO) |
| [0010](0010-time.md) | Time as integer ticks | proposed |
| [0011](0011-distribution-costs.md) | Distribution, signing and the real costs of "free" | **accepted** (as recommended, 2026-11-22) |
| [0012](0012-name.md) | Name and trademark check | decided for now 2026-12-04 (owner: keep OverCut while the app is web-only on Vercel; revisit before store listings or a domain launch; findings in `docs/m3/name-check.md`) |
| [0013](0013-reference-devices.md) | Reference devices for budgets | **accepted** (owner's devices; low-end Android via proxy) |
| [0014](0014-governance-funding.md) | Governance and funding | accepted 2026-12-04 (owner, M3 kickoff) |
| [0015](0015-keyframes.md) | Keyframes and animatable properties (spike S9, M2-001) | **accepted** (bars met: wasm = native over 1M samples, ~100 ns per bezier eval) |
| [0016](0016-proxies.md) | Proxies: codec, resolution, storage, resume (S10, M2-020) | accepted 2026-11-30 (M2.1 T1-01, measured in the app; device bars are calibrated estimates until a device run) |
| [0017](0017-drift-vfr.md) | A/V drift measurement and VFR policy (S11, M2-021) | **accepted** 2026-12-01 (M2.1 T1-03; bars met in tests and the container; the 2 h device playback run is pending) |
| [0018](0018-export-queue.md) | Export queue and resume (S12, M2-022) | **accepted** (web; bar met: reload mid-export -> resumed file byte-identical to an uninterrupted one; desktop not resumable yet) |
| [0019](0019-crash-report-endpoint.md) | Optional crash-report endpoint ("Send report", XT-06b, M2-053) | **accepted** 2026-12-18 (owner: a report button on every error, posting to one tiny `/api/report` function that opens a GitHub issue; never automatic) |
| [0020](0020-op-patches.md) | Edits report what they changed (op patches, M2 UX P-4) | **accepted** (engineering; additive, no ABI bump; bars met in UX round 10) |
| [0021](0021-media-copies.md) | Keeping copies of imported media on the device (UX r16 F) | **accepted** (owner approved: within a 2 GB / half-quota budget, with a way to free space) |
| [0022](0022-effect-format.md) | Effect and transition format (EF-20) and the golden-frame harness (M4 spike S-EF) | accepted 2026-12-05 by the M4 lead (owner may overrule; bars met: 2/255 on Vulkan, GL, WebGL2, WebGPU) |
| [0023](0023-mobile-shell.md) | Mobile shell: the web engine inside the system webview | proposed (M5 lead, 2026-12-12) |
| [0025](0025-usage-upload.md) | Usage log upload: each time the app is left, on by default, to a private repository (XT-06c) | **accepted** 2026-12-30 (owner: "Yes, separate log repo"); on by default 2026-12-31 |
| [0024](0024-interchange.md) | Interchange: importing other editors' projects (CapCut first), crate `app-interchange` | accepted (engineering, 2026-12-18; additive) |

## Open decisions (do not silently pick one)
0012: kept for now (owner 2026-12-04), revisit before store listings. 0014 accepted 2026-12-04 at the M3 kickoff. 0009, 0011 and 0013 accepted 2026-11-22 (0013: Mac and Windows specs assumed; low-end Android is an emulator-based calibrated proxy). Proposed 2026-11-24 for M2 (files are written by the spike named in each row, [IMPLEMENTATION_PLAN.md](../IMPLEMENTATION_PLAN.md) section 4b.3): 0015 accepted by S9; 0020 accepted 2026-11-27; 0016-0018 are engineering decisions with a recommendation; 0019 accepted 2026-12-18 (owner). Each file ends with options and a recommendation.
