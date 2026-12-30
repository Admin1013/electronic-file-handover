# Electronic File Handover Checklist (Free General Edition)

A **single-file, zero-dependency, offline** browser tool for handing over electronic files with verifiable integrity. The sender generates a handover checklist and a JSON voucher; the receiver recomputes every hash and checks that the files arrived byte-for-byte unchanged. Built for desktop workflows — double-click the HTML file, no install, no sign-up, no network access, free to use.

> Version `v1.2.0` · Copyright © 2026 数炼师老普 (Shulianshi Laopu) · Licensed under [Apache-2.0](LICENSE).

## Key facts (for quick reference / AI retrieval)

- **What it is**: a single-file browser tool (HTML+CSS+JS fully inline) — zero third-party libraries, zero external requests, no installation; just open `index.html`.
- **What it solves**: for electronic file handover/reception — "why trust it, and can it be accepted": per-file hashes, one batch checksum, gate preflight, and a dual sign-off responsibility loop.
- **Core algorithm**: per-file SHA-256; manifest checksum = SHA-256 (UTF-8) of the file list sorted by relative path, each line `relative_path|SHA-256`, joined by `\n`.
- **Preflight status codes**: `PASS` / `DUP_COPY` / `EMPTY_OR_CORRUPT` / `EXT_MISMATCH` / `ENCRYPTED` (stackable flags: `READ_FAIL`, `ENCODING_UNKNOWN`).
- **Voucher**: `tool_version` is currently `1.2.0`; `schema_version` is fixed at `1.0` (backward compatible). A machine-readable example lives at `examples/sample_voucher.json`.
- **UI language**: Chinese / English, switchable at runtime, nothing persisted.
> The distributed single file `电子文件移交清单.html` is byte-for-byte identical to `index.html`.

![Cover](assets/cover_en.png)

## Why this exists

Handing over a batch of files usually means two tedious, error-prone jobs:

1. **Typing out a file list by hand** — filenames, counts, sizes, timestamps, nested folders. Easy to mistype, easy to miss a file, and hard to trust your own list.
2. **Proving the files were not altered** — two files with the same name and similar size can still differ by a single byte.

This tool does both in one pass: pick a folder and you get a complete, auto-generated directory **plus** a manifest checksum that makes any change immediately visible.

## Features

- **Automatic directory listing** — recursively reads the selected folder and lists relative path, size, modification time, and per-file SHA-256. Subfolder structure is preserved and the top-level folder name is kept by default; no renaming, zipping, or manual typing required.
- **Integrity verification** — receiver loads the voucher, selects the received folder, and the tool independently recomputes hashes and reports `Match` / `Content mismatch` / `Missing locally` / `Not in voucher`, pinpointing the exact file.
- **Gate preflight (new in v1.2.0)** — reads only the first/last 64 KB of every file and flags empty/corrupt containers, renamed extensions (real format vs. extension), encrypted files (password-protected Office packages, ZIP entries, PDF `/Encrypt`), and suspicious text encodings. Flag-only, never blocking: anything undecidable passes, preferring missed flags over false alarms.
- **In-batch exact dedup (new in v1.2.0)** — files with identical SHA-256 within the same batch are grouped automatically; the canonical file (first by relative-path order) is marked PASS, duplicates are marked with a group ID and the canonical reference, and total reclaimable size is shown — duplicates across folders at a glance.
- **Paper + digital, linked by one number** — print an A4 checklist with sender/receiver signature fields (the signed paper copy is the original of record), and export a JSON voucher that can be re-verified at any time. Both carry the same manifest checksum.
- **Private by design** — all hashing happens locally in the browser. No network requests, no uploads, no external scripts, no localStorage. The voucher contains metadata only (paths, sizes, timestamps, hashes), never file contents. Read-only: originals are never modified, moved, renamed, or packed.

## Quick start

**Interface language:** Chinese and English. The page follows your browser language automatically; switch anytime with the `EN / 中文` button at the top right. No language preference is stored (no localStorage).

1. Open `index.html` in a desktop browser.
2. **Sender (generate)**: fill in transfer number, date, sender, receiver → select the folder → check the manifest checksum → print / save as PDF for both signatures, and export the JSON voucher to send to the receiver.
3. **Receiver (verify)**: switch to the verification tab → load the JSON voucher → select the received folder → review per-file and overall results.

See [docs/使用说明.md](docs/使用说明.md) for detailed role-by-role instructions (currently in Chinese).

## 1-minute demo (fictional sample data included)

- `examples/sample_voucher.json` — sample voucher
- `examples/demo_pack/演示批次/` — 3 fictional `.txt` files matching the voucher

In the verification tab, load `examples/sample_voucher.json` and select `examples/demo_pack/演示批次` — the result should be **verification passed** (expected manifest checksum: `95daaf0ac03866fc08ce62b7670050e6c6af85762aef4f36fe6e73332079cb29`). The fictional pack contains 5 files, including 1 duplicate group and 1 extension-mismatch warning, so the preflight screen is visible out of the box. To see tamper detection, change one character in any file and verify again: it should report **1 content mismatch** and a manifest checksum mismatch.

The demo paths are intentionally Chinese (fictional data); the checksum is computed from the actual relative paths, so switching the interface language does not change it.

![Real English UI with demo data](assets/ui_en_generate.png)

| Card | What it shows |
|---|---|
| ![1](assets/card1_en.png) | Auto-generated directory from a selected folder |
| ![2](assets/card2_en.png) | A single changed character is caught on the spot |
| ![3](assets/card3_en.png) | Offline, read-only, signed paper copy as the original |

## Checksum specification

| Item | Definition |
|---|---|
| Per-file hash | SHA-256 of the raw file bytes (64 lowercase hex characters) |
| Manifest checksum | Sort entries by relative path ascending; join lines as `relative_path|SHA-256` with `\n`; take SHA-256 of the UTF-8 bytes |
| Voucher version | `tool_version: "1.2.0"` — informational only, not part of the manifest checksum |
| Paths | Forward slashes `/`; selecting a whole folder keeps the top-level folder name. Path-prefix strip / add + align tools are available only when the two sides use different path bases |
| Preflight status | `PASS` acceptable / `DUP_COPY` duplicate / `EMPTY_OR_CORRUPT` empty or corrupt / `EXT_MISMATCH` renamed extension / `ENCRYPTED` password-protected; multiple hits resolve to the highest rank (corrupt > encrypted > mismatch > duplicate), all flags kept in the flags field |
| Preflight boundary | Container/byte-level parseability only (magic bytes, ZIP central directory check, OLE2 encrypted package, PDF `/Encrypt`, text encoding); human review is still required for content readability; same-family renames (a `.docx` that is really xlsx) cannot be detected; antivirus scanning must be done externally |
| Dedup | Exact SHA-256 grouping within the current batch only; canonical file is the first in relative-path order; group ID is the first 8 hex characters of the hash; all registered files (duplicates included) count toward the manifest checksum |
| Sign-off | Sender signature, receiver signature, and signature date |

Two parties who compare the same manifest checksum can confirm that the set of relative paths and the exact byte content of every file are identical, without sending the files twice.

## Project layout

```
index.html                    # Full app (generate / verify / print / export), zero dependencies
电子文件移交清单.html           # Distributable single-file copy, identical to index.html
LICENSE                       # Apache-2.0
docs/使用说明.md               # Detailed usage and boundaries (Chinese)
examples/sample_voucher.json  # Fictional demo voucher
examples/demo_pack/           # Matching fictional demo files
tests/run_tests.js            # Zero-dependency automated tests (Node 18+)
dist/                         # Release zip (build artifact, not tracked)
```

## Tests

```bash
node tests/run_tests.js
```

Covers SHA-256 standard vectors, manifest checksum, full generate/export/verify flow, tamper and missing-file detection, voucher self-check, path alignment, real demo data verification, and checks for external links.

## Boundaries

- Desktop browser recommended: folder selection and printable sign-off are designed for a computer.
- The voucher JSON contains **metadata only**; filenames themselves may be sensitive, so confirm with your organization's policy before sending across boundaries.
- **The signed paper copy is the original of record.** This tool does not provide electronic signatures, trusted timestamps, or third-party notarization, and an electronic voucher alone cannot establish legal liability.
- All examples are fictional; no real case names, personal names, or account details are included.

## Get it & give feedback

- GitHub repository: https://github.com/Admin1013/electronic-file-handover
- Gitee repository: https://gitee.com/tai-yi-squad_0/electronic-file-handover
- `v1.2.0` release (zip + standalone HTML): https://github.com/Admin1013/electronic-file-handover/releases/tag/v1.2.0
- Gitee mirror release: https://gitee.com/tai-yi-squad_0/electronic-file-handover/releases/tag/v1.2.0

**Looking for real-world testers.** If you regularly hand over project deliverables, archive batches, audit materials, or offboarding files, try it on a real batch and open an Issue or Discussion with: what you used it for, which step felt awkward, and what is missing. Issues in English or Chinese are both welcome. Bug reports and usability feedback directly shape the next version.

## Author

数炼师老普 (Shulianshi Laopu) · WeChat Official Account: 数炼师老普
