# v1.2.0 发布正文（双语，Gitee / GitHub Release 通用）

> 使用说明：本文件是 v1.2.0 Release 页的正文底稿，中文段与英文段内容一致，可整段粘贴，也可按平台习惯只取其一。附件统一用 `electronic-file-handover-v1.2.0.zip`（ASCII 附件名，避免中文截断）。

---

## 中文

**电子文件移交清单 v1.2.0** —— 单文件、零依赖、离线可用的电子文件移交与接收核验工具。双击 `index.html` 即用，无需安装、无需联网。

### 这个版本新增了什么

在 v1.1.0「逐件 SHA-256 + 整体核对号 + 双方签收」的主线上，新增两件能力（只读、不拦截、不影响核对号口径）：

1. **门禁预检（辅助初筛）**：逐件只读文件头/尾 64KB，标出——
   - `EMPTY_OR_CORRUPT`：0 字节或容器损坏（ZIP 目录校验失败）
   - `EXT_MISMATCH`：后缀与实际格式不符（跨家族魔数比对 + 纯文本伪装二进制后缀）
   - `ENCRYPTED`：OLE2 加密包 / ZIP 条目加密位 / PDF `/Encrypt`
   - `ENCODING_UNKNOWN`：文本类文件编码非 UTF-8（仅提示）
2. **本批内精确去重**：同 SHA-256 文件自动分组，字典序首件为基准件，组号取哈希前 8 位，`duplicate_of` 指向基准件路径；重复组简表含份数、可省体积、涉及路径，支持单独导出 CSV。

### 定位与边界

预检是**辅助初筛**：只判容器与字节可解析，把重复的、有问题的标出来供人工点开确认——不拦截、不代删、不代签内容可读性（人工打开确认）、不查病毒（外部核验）、不做相似去重、不接历史库。判不了的一律放行：宁可漏标、不可误标。**带异常件照常出清单、签收、核验通过**——异常如实留证，处置由双方决定。

### 兼容性

- 整体核对号口径不变（预检字段不参与），v1.0.0 / v1.1.0 凭证照常导入核验
- 老凭证缺失字段自动回落兼容；`schema_version` 保持 `1.0`

### 质量

- 零依赖自动化测试 42 项全绿（含二进制魔数、三类加密、去重、状态叠加、篡改检出、中英切换）
- 真实磁盘文件端到端冒烟：生成 → 判定 → 导出凭证 → 接收方核验 → 防篡改检出，全流程通过
- 界面双语（中文 / English），运行时切换

### 下载

- 附件：`electronic-file-handover-v1.2.0.zip`（单文件工具 + LICENSE + 使用说明 + 虚构演示数据）
- 单文件副本：`电子文件移交清单.html`（与 `index.html` 逐字节一致）

---

## English

**Electronic File Handover Checklist v1.2.0** — a single-file, zero-dependency, offline browser tool for electronic file handover and reception verification. Just open `index.html`; no installation, no network.

### What's new in this version

On top of the v1.1.0 mainline (per-file SHA-256 + manifest checksum + dual sign-off), two capabilities are added (read-only, never blocking, checksum unchanged):

1. **Gate preflight (assistive first-pass screen)**: reads only the first/last 64 KB of each file and flags —
   - `EMPTY_OR_CORRUPT`: zero-byte files or corrupt containers (ZIP central-directory check)
   - `EXT_MISMATCH`: extension vs. real format mismatch (cross-family magic comparison + plain text disguised with binary extensions)
   - `ENCRYPTED`: OLE2 encrypted packages / ZIP entry encryption bits / PDF `/Encrypt`
   - `ENCODING_UNKNOWN`: text files not encoded in UTF-8 (hint only)
2. **In-batch exact dedup**: files with identical SHA-256 are grouped; the canonical file is the first by relative-path order; group ID = first 8 hex of the hash; `duplicate_of` references the canonical path. A duplicate-group summary (count, reclaimable size, paths) is shown and exportable as CSV.

### Positioning & boundaries

Preflight is an **assistive first-pass screen**: it judges container/byte-level parseability only, flags items for human review — never blocks, never deletes, never signs off content readability (human opens the file), no antivirus (external), no similarity dedup, no historical database. Indeterminate cases pass silently: flag sparingly, never mislabel. **Flagged items can still be listed, signed and verified as-is** — anomalies are recorded as evidence; disposal is decided by both parties.

### Compatibility

- Manifest checksum algorithm unchanged (preflight fields excluded); v1.0.0 / v1.1.0 vouchers import and verify as before
- Missing fields in older vouchers fall back gracefully; `schema_version` stays `1.0`

### Quality

- 42 zero-dependency automated tests, all green (binary magic vectors, three encryption families, dedup, status stacking, tamper detection, bilingual UI)
- Real-disk end-to-end smoke test: generate → flag → export voucher → receiver verification → tamper detection
- Bilingual UI (Chinese / English), runtime switch

### Download

- Attachment: `electronic-file-handover-v1.2.0.zip` (single-file tool + LICENSE + user guide + fictional demo data)
- Standalone copy: `电子文件移交清单.html` (byte-identical to `index.html`)

---

## 附：AI/检索友好性自查清单（维护备忘）

- [x] 两份 README 互相链接、结构对称，开头各有一段「关键事实速览」（是什么/解决什么/核心算法/状态码/凭证/语言）
- [x] 状态码、核对号算法、凭证 schema 在 README 与 Release 正文中**以文字枚举**（可被检索与引用），且提供机器可读示例 `examples/sample_voucher.json`
- [x] 工具页 `<title>` 与 `<meta name="description">` 双语，关键词含中英文功能词
- [x] 术语统一：UI「预检」/ 文档「门禁预检」，英文 "gate preflight (preflight)"；`EMPTY_OR_CORRUPT` 等状态码全大写下划线，全库一致
- [x] Release 附件名 ASCII（`electronic-file-handover-v1.2.0.zip`），中文副本名仅用于站内分发
- [x] 版本号、版权、许可证在 HTML 头注释、README、LICENSE 三处一致
