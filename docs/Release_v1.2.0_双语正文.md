**电子文件移交清单 v1.2.0** —— 单文件、零依赖、离线可用的电子文件移交与接收核验工具。双击 `index.html` 即用，无需安装、无需联网。

- **在线试用**（GitHub Pages）：https://admin1013.github.io/electronic-file-handover/
- **完整更新日志**：v1.1.0...v1.2.0

## 这个版本新增了什么

在 v1.1.0「逐件 SHA-256 + 整体核对号 + 双方签收」的主线上，新增两件能力（只读、不拦截、不影响核对号口径）：

1. **门禁预检（辅助初筛）**：逐件只读文件头/尾 64KB，标出——
   - `EMPTY_OR_CORRUPT`：0 字节或容器损坏（ZIP 目录校验失败）
   - `EXT_MISMATCH`：后缀与实际格式不符（跨家族魔数比对 + 纯文本伪装二进制后缀）
   - `ENCRYPTED`：OLE2 加密包 / ZIP 条目加密位 / PDF `/Encrypt`
   - `ENCODING_UNKNOWN`：文本类文件编码非 UTF-8（仅提示）
2. **本批内精确去重**：同 SHA-256 文件自动分组，字典序首件为基准件，组号取哈希前 8 位，`duplicate_of` 指向基准件路径；重复组简表含份数、可省体积、涉及路径，支持单独导出 CSV。

## 定位与边界

预检是**辅助初筛**：只判容器与字节可解析，把重复的、有问题的标出来供人工点开确认——不拦截、不代删、不代签内容可读性（人工打开确认）、不查病毒（外部核验）、不做相似去重、不接历史库。判不了的一律放行：宁可漏标、不可误标。**带异常件照常出清单、签收、核验通过**——异常如实留证，处置由双方决定。

## 兼容性

- 整体核对号口径不变（预检字段不参与），v1.0.0 / v1.1.0 凭证照常导入核验
- 老凭证缺失字段自动回落兼容；`schema_version` 保持 `1.0`

## 质量

- 零依赖自动化测试 42 项全绿（含二进制魔数、三类加密、去重、状态叠加、篡改检出、中英切换）
- 真实磁盘文件端到端冒烟：生成 → 判定 → 导出凭证 → 接收方核验 → 防篡改检出，全流程通过
- 界面双语（中文 / English），运行时切换

## 下载

- 附件：`electronic-file-handover-v1.2.0.zip`（单文件工具 + LICENSE + 中英使用说明 + 虚构演示数据）
- 源码归档：页面下方 Source code (zip / tar.gz)

---

## English

**Electronic File Handover Checklist v1.2.0** — a single-file, zero-dependency, offline browser tool for electronic file handover and reception verification. Just open `index.html`; no installation, no network.

- **Try online** (GitHub Pages): https://admin1013.github.io/electronic-file-handover/

### What's new

On top of the v1.1.0 mainline (per-file SHA-256 + manifest checksum + dual sign-off), two capabilities are added (read-only, never blocking, checksum unchanged):

1. **Gate preflight (assistive first-pass screen)**: reads only the first/last 64 KB of each file and flags `EMPTY_OR_CORRUPT` (zero byte / corrupt container), `EXT_MISMATCH` (extension vs. real format), `ENCRYPTED` (OLE2 / ZIP / PDF), `ENCODING_UNKNOWN` (non-UTF-8 text, hint only).
2. **In-batch exact dedup**: identical-SHA-256 files are grouped; canonical file = first by relative-path order; group ID = first 8 hex of the hash; `duplicate_of` references the canonical path. A duplicate-group summary (count, reclaimable size, paths) is exportable as CSV.

### Positioning & boundaries

Preflight is an **assistive first-pass screen**: container/byte-level parseability only, flagged for human review — never blocks, never deletes, never signs off content readability, no antivirus (external), no similarity dedup, no historical database. Indeterminate cases pass silently: flag sparingly, never mislabel. **Flagged items can still be listed, signed and verified as-is.**

### Compatibility

- Manifest checksum algorithm unchanged (preflight fields excluded); v1.0.0 / v1.1.0 vouchers import and verify as before; `schema_version` stays `1.0`

### Quality

- 42 zero-dependency automated tests, all green; real-disk end-to-end smoke test passed; bilingual UI (Chinese / English), runtime switch

### Download

- Attachment: `electronic-file-handover-v1.2.0.zip` (single-file tool + LICENSE + user guide + fictional demo data)
