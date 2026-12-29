#!/usr/bin/env node
/**
 * 电子文件移交清单 · 零依赖自动化测试
 * 运行：node tests/run_tests.js
 * 做法：用轻量 DOM stub 在 Node 中加载 index.html 的完整脚本，直接测试算法与
 *       生成 / 导出 / 核验 / 篡改检测 / 路径对齐等端到端逻辑。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPT = HTML.match(/<script>([\s\S]*?)<\/script>/)[1];

const results = [];
function test(name, fn) {
  try { fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, err: e.message }); }
}
async function testAsync(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, err: e.message }); }
}

/* ---------- 轻量 DOM stub ---------- */
const els = new Map();
function makeEl(id) {
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false,
    style: {}, dataset: {}, files: [], onclick: null, onchange: null,
    classList: { toggle() {}, add() {}, remove() {} },
    querySelector() { return { style: { width: '' } }; },
    querySelectorAll() { return []; },
    setAttribute(k, v) { this[k] = v; },
    addEventListener() {}, click() {}, focus() {}
  };
}
const downloads = [];
const alerts = [];
const ctx = {
  console,
  TextEncoder, URLSearchParams,
  Uint8Array, Uint32Array, DataView, ArrayBuffer, Math, Date, JSON, Map, Set, Number, String, Array, Object,
  setTimeout,
  navigator: { language: 'zh-CN', clipboard: { writeText: async () => {} } },
  location: { search: '' },
  window: { print() {} },
  alert: m => alerts.push(m),
  document: {
    documentElement: { lang: 'zh-CN' },
    title: '',
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    createElement(tag) { return makeEl(tag); },
    querySelectorAll() { return []; },
    body: { appendChild() {} }
  },
  URL: { createObjectURL: () => 'blob:stub', revokeObjectURL() {} },
  Blob: class { constructor(parts) { this.parts = parts; } }
};
vm.createContext(ctx);
vm.runInContext(SCRIPT, ctx);
ctx.download = (name, text, mime) => downloads.push({ name, text, mime });

const $ = id => ctx.document.getElementById(id);
const get = expr => vm.runInContext(expr, ctx);
const enc = new TextEncoder();
function makeFile(relPath, text, mtime = '2026-12-28T09:00:00.000Z') {
  const bytes = enc.encode(text);
  return {
    name: relPath.split('/').pop(),
    webkitRelativePath: relPath,
    size: bytes.length,
    lastModified: Date.parse(mtime),
    slice(off, end) {
      const sub = bytes.slice(off, end);
      return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) };
    }
  };
}
const DEMO = [
  ['演示批次/目录A/资料_01.txt', '虚构演示内容-甲'],
  ['演示批次/目录A/资料_02.txt', '虚构演示内容-乙'],
  ['演示批次/目录B/资料_03.txt', '虚构演示内容-丙']
];
const demoFiles = () => DEMO.map(([p, t]) => makeFile(p, t));

async function main() {
  /* T1 标准哈希向量 */
  await testAsync('T1 SHA-256 标准向量（空串 / abc / 中文 / 100KB）与 Node crypto 一致', async () => {
    const cases = ['', 'abc', '虚构演示内容-甲', 'a'.repeat(100000), '中文路径/资料 (1).xlsx'];
    assert.strictEqual(ctx.sha256Utf8('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    for (const c of cases) {
      const want = crypto.createHash('sha256').update(c, 'utf8').digest('hex');
      assert.strictEqual(ctx.sha256Utf8(c), want, 'SHA mismatch: ' + c.slice(0, 20));
    }
    const big = makeFile('big.bin', 'x'.repeat(5 * 1024 * 1024 + 17));
    const wantBig = crypto.createHash('sha256').update('x'.repeat(5 * 1024 * 1024 + 17), 'utf8').digest('hex');
    assert.strictEqual(await ctx.sha256File(big), wantBig, '分块大文件 SHA mismatch');
  });

  /* T2 整体核对号口径 */
  test('T2 整体核对号与内部口径（路径|指纹 排序后 \\n 拼接）逐字节一致', () => {
    const pairs = [
      { rel_path: '演示批次/目录B/资料_03.txt', sha256: 'c'.repeat(64) },
      { rel_path: '演示批次/目录A/资料_01.txt', sha256: 'a'.repeat(64) },
      { rel_path: '演示批次/目录A/资料_02.txt', sha256: 'b'.repeat(64) }
    ];
    const lines = ['演示批次/目录A/资料_01.txt|' + 'a'.repeat(64),
                   '演示批次/目录A/资料_02.txt|' + 'b'.repeat(64),
                   '演示批次/目录B/资料_03.txt|' + 'c'.repeat(64)];
    const want = crypto.createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');
    assert.strictEqual(want, '7416fdcf34577ab10e8843c75555aafd9282fe1071b7addfdd26b56cdeae4c2b');
    assert.strictEqual(ctx.manifestChecksum(pairs), want);
  });

  /* T3 生成流程 */
  await testAsync('T3 生成流程：逐件指纹 / 件数 / 大小 / 整体核对号 / 渲染', async () => {
    $('gNo').value = 'TR-TEST-001'; $('gFrom').value = '示例交件人'; $('gTo').value = '示例接收人';
    await ctx.addGenFiles(demoFiles(), false);
    assert.strictEqual(get('genRows').length, 3);
    assert.strictEqual($('sCount').textContent, 3);
    assert.strictEqual($('sFlag').textContent, '0 件');
    for (const [, t] of DEMO) {
      const want = crypto.createHash('sha256').update(t, 'utf8').digest('hex');
      assert.ok(get('genRows').some(r => r.sha256 === want), '缺少逐件指纹');
    }
    const ck = ctx.manifestChecksum(get('genRows'));
    assert.strictEqual($('sChecksum').textContent, ck);
    assert.strictEqual($('ckText').textContent, ck);
    assert.ok($('genBody').innerHTML.includes('资料_01.txt'));
  });

  /* T4 导出凭证 */
  test('T4 导出凭证 JSON：字段完整、checksum 与 file_count 正确', () => {
    downloads.length = 0;
    ctx.exportVoucher();
    assert.strictEqual(downloads.length, 1);
    const d = JSON.parse(downloads[0].text);
    assert.strictEqual(d.schema_version, '1.0');
    assert.strictEqual(d.transfer_no, 'TR-TEST-001');
    assert.strictEqual(d.file_count, 3);
    assert.strictEqual(d.checksum, ctx.manifestChecksum(get('genRows')));
    assert.strictEqual(d.files.length, 3);
    assert.strictEqual(d.from, '示例交件人');
    ctx._voucher = d;
  });

  /* T5 核验通过 */
  await testAsync('T5 核验流程：凭证自校验通过 + 相同文件逐件一致', async () => {
    ctx.parseVoucherText(JSON.stringify(ctx._voucher));
    assert.ok($('vStatus').textContent.includes('自校验通过'));
    await ctx.addVerifyFiles(demoFiles(), false);
    assert.ok($('vResult').innerHTML.includes('核验通过：整体核对号一致，逐件字节未变'));
    assert.ok($('vResult').innerHTML.includes('一致 3 件 · 内容不符 0 件 · 本地缺失 0 件 · 凭证未列 0 件'));
  });

  /* T6 篡改检测 */
  await testAsync('T6 篡改检测：改一个字节即报「内容不符」且整体核对号变化', async () => {
    const changed = DEMO.map(([p, t], i) => makeFile(p, i === 1 ? t + '!' : t));
    await ctx.addVerifyFiles(changed, false);
    assert.ok($('vResult').innerHTML.includes('核验未通过'));
    assert.ok($('vResult').innerHTML.includes('内容不符 1 件'));
    assert.ok($('vBody').innerHTML.includes('内容不符'));
  });

  /* T7 缺失与多余 */
  await testAsync('T7 缺失 / 凭证未列检测', async () => {
    $('btnClearVerify').onclick();
    await ctx.addVerifyFiles(demoFiles().concat([makeFile('演示批次/目录C/多余.txt', '多余内容')]).slice(1), false);
    assert.ok($('vResult').innerHTML.includes('本地缺失 1 件'));
    assert.ok($('vResult').innerHTML.includes('凭证未列 1 件'));
  });

  /* T8 凭证自校验 */
  test('T8 凭证防篡改：改动凭证整体核对号即报自校验不通过', () => {
    const bad = Object.assign({}, ctx._voucher, { checksum: '0'.repeat(64) });
    ctx.parseVoucherText(JSON.stringify(bad));
    assert.ok($('vStatus').textContent.includes('自校验不通过'));
  });

  /* T9 路径对齐 */
  test('T9 路径对齐：去除/补齐前缀，已移除一次性去首层按钮', () => {
    assert.strictEqual(ctx.stripPrefix('批次/目录A/资料_01.txt', '批次/'), '目录A/资料_01.txt');
    assert.strictEqual(ctx.stripPrefix('批次/目录A/资料_01.txt', ''), '批次/目录A/资料_01.txt');
    assert.strictEqual(ctx.alignVerifyRel('目录A/资料_01.txt', '', '演示批次'), '演示批次/目录A/资料_01.txt');
    assert.strictEqual(ctx.alignVerifyRel('演示批次/目录A/资料_01.txt', '', '演示批次'), '演示批次/目录A/资料_01.txt');
    assert.ok(!HTML.includes('btnStrip'), '不应保留一次性禁用的去首层目录按钮');
  });

  /* T10 演示样例与示例凭证一致 */
  test('T10 演示样例与 examples/sample_voucher.json 逐件指纹及整体核对号一致', () => {
    ctx.loadDemo();
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'sample_voucher.json'), 'utf8'));
    assert.strictEqual(ctx.manifestChecksum(get('genRows')), sample.checksum);
    const got = get('genRows').slice().sort((a, b) => ctx.pathCmp(a.rel_path, b.rel_path)).map(r => [r.rel_path, r.sha256, r.size]);
    const want = sample.files.slice().sort((a, b) => ctx.pathCmp(a.rel_path, b.rel_path)).map(r => [r.rel_path, r.sha256, r.size]);
    assert.strictEqual(JSON.stringify(got), JSON.stringify(want));
  });

  /* T11 真实演示数据：无纸校验通过 */
  await testAsync('T11 磁盘演示数据 examples/demo_pack 与示例凭证无纸核验通过', async () => {
    ctx.parseVoucherText(fs.readFileSync(path.join(ROOT, 'examples', 'sample_voucher.json'), 'utf8'));
    $('btnClearVerify').onclick();
    const files = ['演示批次/目录A/资料_01.txt', '演示批次/目录A/资料_02.txt', '演示批次/目录B/资料_03.txt']
      .map(rel => {
        const bytes = fs.readFileSync(path.join(ROOT, 'examples', 'demo_pack', rel.replace(/\//g, path.sep)));
        return {
          name: rel.split('/').pop(), webkitRelativePath: rel, size: bytes.length, lastModified: Date.parse('2026-12-28T09:00:00.000Z'),
          slice(off, end) { const sub = bytes.subarray(off, end); return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) }; }
        };
      });
    await ctx.addVerifyFiles(files, false);
    assert.ok($('vResult').innerHTML.includes('核验通过：整体核对号一致，逐件字节未变'));
  });

  /* T12 篡改检出：内存改一字，不额外占用演示数据包 */
  await testAsync('T12 篡改检出：改一字即报「内容不符」，仅保留一份演示数据', async () => {
    assert.ok(!fs.existsSync(path.join(ROOT, 'examples', 'demo_pack_tampered')), '不应保留第二份演示数据包');
    $('btnClearVerify').onclick();
    const files = ['演示批次/目录A/资料_01.txt', '演示批次/目录A/资料_02.txt', '演示批次/目录B/资料_03.txt']
      .map(rel => {
        let bytes = fs.readFileSync(path.join(ROOT, 'examples', 'demo_pack', rel.replace(/\//g, path.sep)));
        if (rel.endsWith('资料_02.txt')) bytes = Buffer.concat([bytes, Buffer.from('（已篡改）', 'utf8')]);
        return {
          name: rel.split('/').pop(), webkitRelativePath: rel, size: bytes.length, lastModified: Date.parse('2026-12-28T09:00:00.000Z'),
          slice(off, end) { const sub = bytes.subarray(off, end); return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) }; }
        };
      });
    await ctx.addVerifyFiles(files, false);
    assert.ok($('vResult').innerHTML.includes('内容不符 1 件'));
    assert.ok($('vResult').innerHTML.includes('核验未通过'));
  });

  /* T13 零外链与敏感扫描 */
  test('T13 零外链 / 无内部代号或真实标识', () => {
    assert.ok(!/https?:\/\//i.test(HTML), 'HTML 含外部链接');
    const all = ['index.html', 'README.md', 'README_CN.md', 'docs/使用说明.md', 'examples/sample_voucher.json']
      .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    // 拆分拼接，避免词表自身触发整包敏感扫描
    const banned = ['YJ' + '-', 'RAW' + '-', 'archive' + '.db', 'data-' + 'factory',
                    '兵' + '工厂', '条' + '令', '收' + '件站', '绿' + '化中心',
                    'D:/' + 'work', 'D:\\' + 'work', 'census' + '.db', 'JF' + '-'];
    const hit = banned.filter(b => all.includes(b));
    assert.deepStrictEqual(hit, [], '敏感命中: ' + hit.join(', '));
  });

  /* T14 纯离线保证 */
  test('T14 纯离线：零联网调用、无外部脚本依赖', () => {
    for (const kw of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon']) {
      assert.ok(!HTML.includes(kw), '不应出现联网调用: ' + kw);
    }
    assert.ok(!/<script[^>]+src=/i.test(HTML), '不应引用外部脚本');
  });

  /* T15 自动移交编号格式与随机后缀 */
  test('T15 自动移交编号：TR-YYYYMMDD-HHMM-XXXX 且后缀随机不重号', () => {
    const re = /^TR-\d{8}-\d{4}-[0-9A-F]{4}$/;
    const tags = new Set();
    for (let i = 0; i < 20; i++) {
      const no = get('autoNo()');
      assert.ok(re.test(no), 'autoNo 格式不符: ' + no);
      tags.add(no.slice(-4));
    }
    assert.ok(tags.size >= 15, '随机后缀重复率过高: ' + tags.size + '/20');
  });

  /* T16 无剪贴板依赖，核对号可手工选中 */
  test('T16 已移除复制按钮：无剪贴板 API 依赖，核对号两处显示一致', () => {
    assert.ok(!HTML.includes('btnCopyChecksum'), '不应保留复制核对号按钮');
    assert.ok(!HTML.includes('navigator.clipboard'), '不应依赖剪贴板 API');
    assert.strictEqual($('ckText').textContent, $('sChecksum').textContent);
  });

  /* T17 导出凭证可见兜底：下载被拦时仍可取文本 */
  test('T17 导出凭证：可见文本框兜底，内容与下载 JSON 逐字节一致', () => {
    downloads.length = 0;
    ctx.exportVoucher();
    assert.strictEqual(downloads.length, 1);
    assert.strictEqual($('voucherText').value, downloads[0].text);
    assert.strictEqual(JSON.parse($('voucherText').value).checksum, ctx.manifestChecksum(get('genRows')));
    assert.ok($('genStatus').textContent.includes('凭证已生成'));
  });

  /* T18 打印排版：无强制前置分页、页边距与跨页表头 */
  test('T18 打印排版：无强制空白首页，跨页表头重复', () => {
    assert.ok(!HTML.includes('page-break-before'), '不应强制前置分页导致空白首页');
    assert.ok(HTML.includes('@page{margin:10mm}'), '应设定打印页边距');
    assert.ok(HTML.includes('thead{display:table-header-group}'), '跨页应重复表头');
    assert.ok(HTML.includes('tr{break-inside:avoid}'), '表格行不应被拆断');
  });

  /* T19 路径补齐对齐：本地少一层目录时一键对齐且幂等 */
  await testAsync('T19 补齐前缀对齐路径：本地缺失/凭证未列转为全部一致，重复点不叠加', async () => {
    ctx.parseVoucherText(JSON.stringify(ctx._voucher));
    const stripped = demoFiles().map(f => Object.assign({}, f, {webkitRelativePath: ctx.stripFirst(f.webkitRelativePath)}));
    await ctx.addVerifyFiles(stripped, false);
    assert.ok($('vResult').innerHTML.includes('本地缺失'), '路径未对齐时应报本地缺失');
    assert.ok($('vResult').innerHTML.includes('凭证未列'), '路径未对齐时应报凭证未列');
    $('vAddPrefix').value = '演示批次/';
    $('btnAlignV').onclick();
    assert.ok($('vResult').innerHTML.includes('核验通过'), '补齐前缀后应核验通过');
    assert.ok($('vResult').innerHTML.includes('一致 3 件'));
    $('btnAlignV').onclick();
    assert.ok($('vResult').innerHTML.includes('核验通过'), '重复对齐不应叠加前缀');
    $('vAddPrefix').value = '';
  });

  /* T20 选文件夹保留顶层目录名，生成页前缀对齐可反复修改 */
  test('T20 生成页/核验页选文件夹保留顶层目录，前缀去除幂等', () => {
    assert.ok(HTML.includes('addGenFiles(e.target.files, false)'), '生成页选文件夹不应自动去顶层');
    assert.ok(HTML.includes('addVerifyFiles(e.target.files, false)'), '核验页选文件夹不应自动去顶层');
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'sample_voucher.json'), 'utf8'));
    assert.ok(sample.files.every(r => r.rel_path.startsWith('演示批次/')), '示例凭证应保留顶层目录名');
    ctx.genRows = [{rel_path: '演示批次/目录A/资料_01.txt', sha256: 'a'.repeat(64), size: 10, mtime: '', flag: ''}];
    $('gPrefix').value = '演示批次';
    $('btnAlignG').onclick();
    assert.strictEqual(get('genRows')[0].rel_path, '目录A/资料_01.txt');
    $('btnAlignG').onclick();
    assert.strictEqual(get('genRows')[0].rel_path, '目录A/资料_01.txt', '重复对齐不应叠加');
    $('gPrefix').value = '';
  });

  /* T21 核验结论按实际差异精确表述 */
  await testAsync('T21 核验结论：内容不符时不再笼统提示尚缺文件', async () => {
    ctx.parseVoucherText(JSON.stringify(ctx._voucher));
    const changed = demoFiles().map(f => f.webkitRelativePath.endsWith('资料_02.txt')
      ? makeFile(f.webkitRelativePath, '虚构演示内容-乙（已篡改）') : f);
    await ctx.addVerifyFiles(changed, false);
    const html = $('vResult').innerHTML;
    assert.ok(html.includes('核验未通过：内容不符 1 件、整体核对号不一致'), html.slice(0, 120));
    assert.ok(!html.includes('尚缺文件'));
  });

  /* T22 抬头 / 页脚 / 版本号 / 版权声明一致且不改变核对号 */
  test('T22 抬头、页脚、版本号与版权标识一致，tool_version 不参与核对号', () => {
    const v = vm.runInContext('APP_VERSION', ctx);
    const name = vm.runInContext('APP_NAME', ctx);
    assert.strictEqual(v, '1.1.0');
    assert.strictEqual(name, '电子文件移交清单');
    assert.ok(HTML.includes('<title>' + name + '</title>'), '标题未同步');
    assert.ok(HTML.includes('<h1 data-i18n="appName">' + name + '</h1>'), '主抬头未同步');
    assert.ok(HTML.includes('Copyright © 2026 数炼师老普. 保留所有权利。'), '顶部版权声明缺失');
    assert.ok(HTML.includes(name + ' v{v} · © 2026 数炼师老普 · 纸质签字版为正本'), '页脚版本/版权模板缺失');
    assert.ok(HTML.includes('逐件 SHA-256 指纹 · 整体核对号 · 双方签收'), '抬头副标缺失');
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'sample_voucher.json'), 'utf8'));
    assert.strictEqual(sample.tool_version, v, '示例凭证版本未同步');
    assert.strictEqual(sample.checksum, ctx.manifestChecksum(sample.files), '示例凭证核对号不应受版本字段影响');
    ctx.loadDemo();
    ctx.exportVoucher();
    const exported = JSON.parse($('voucherText').value);
    assert.strictEqual(exported.tool_version, v, '导出凭证未带版本号');
    assert.strictEqual(exported.checksum, sample.checksum, '导出凭证核对号不应受版本字段影响');
    $('btnPrintGen').onclick();
    assert.ok($('printMeta').textContent.includes(name + ' ' + v), '打印页脚元信息未带版本');
    $('btnClearGen').onclick();
  });

  /* T23 公众号联系方式只放文档，不进工具页面 */
  test('T23 公众号联系方式仅在文档，页面零推广信息', () => {
    for (const f of ['README_CN.md', 'docs/使用说明.md']) {
      const doc = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.ok(doc.includes('作者：数炼师老普'), f + ' 缺作者署名');
      assert.ok(doc.includes('微信公众号：数炼师老普'), f + ' 缺公众号信息');
    }
    const enReadme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.ok(enReadme.includes('Shulianshi Laopu') && enReadme.includes('WeChat Official Account'), '英文 README 缺作者署名');
    for (const kw of ['公众号', '二维码', '微信', '联系作者']) {
      assert.ok(!HTML.includes(kw), '工具页面不应含推广/联系方式: ' + kw);
    }
  });

  /* T24 定位为电脑端工作场景，不宣称手机端可用 */
  test('T24 电脑端工作场景口径一致', () => {
    assert.ok(HTML.includes('电脑端浏览器离线可用'), '页面副标未标明电脑端');
    for (const f of ['README_CN.md', 'docs/使用说明.md']) {
      const doc = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.ok(doc.includes('电脑端'), f + ' 未标明电脑端');
      assert.ok(!doc.includes('手机'), f + ' 不应宣称手机端可用');
    }
    const enDoc = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.ok(enDoc.includes('Desktop browser recommended'), '英文 README 未标明桌面端');
    assert.ok(!HTML.includes('手机'), '页面不应宣称手机端可用');
  });

  /* T25 发布包：Apache-2.0 许可证、中文名副本一致、Gitee 入口、页面仍零外链 */
  test('T25 发布就绪：LICENSE、中文名副本与 Gitee 入口一致且页面零外链', () => {
    const lic = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
    assert.ok(lic.includes('Apache License') && lic.includes('Version 2.0'), 'LICENSE 非 Apache-2.0');
    assert.ok(lic.includes('Copyright 2026 数炼师老普'), 'LICENSE 版权署名缺失');
    const pub = fs.readFileSync(path.join(ROOT, '电子文件移交清单.html'));
    assert.deepStrictEqual(pub, Buffer.from(HTML, 'utf8'), '分发副本与 index.html 不一致');
    assert.ok(!/https?:\/\//i.test(pub.toString('utf8')), '分发副本含外部链接');
    const repo = 'https://gitee.com/tai-yi-squad_0/electronic-file-handover';
    const readme = fs.readFileSync(path.join(ROOT, 'README_CN.md'), 'utf8');
    assert.ok(readme.includes(repo), 'README_CN 缺仓库地址');
    assert.ok(readme.includes(repo + '/releases/tag/v1.1.0'), 'README_CN 缺 Release 地址');
    assert.ok(readme.includes('[LICENSE](LICENSE)'), 'README_CN 缺许可证链接');
    const enReadme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.ok(enReadme.includes('[Apache-2.0](LICENSE)'), '英文 README 缺许可证链接');
    assert.ok(enReadme.includes('https://github.com/Admin1013/electronic-file-handover'), '英文 README 缺 GitHub 地址');
  });

  /* T26 中英双语：字典键完整、切换生效、零 localStorage */
  test('T26 中英双语字典完整、可一键切换且不写本地存储', () => {
    const I18N = vm.runInContext('I18N', ctx);
    const zhKeys = Object.keys(I18N.zh).sort();
    const enKeys = Object.keys(I18N.en).sort();
    assert.deepStrictEqual(enKeys, zhKeys, '中英字典键不一致');
    for (const k of zhKeys) {
      assert.ok(I18N.zh[k] && I18N.en[k], '空文案: ' + k);
    }
    const used = [...HTML.matchAll(/data-i18n(?:-html|-ph)?="([^"]+)"/g)].map(m => m[1]);
    for (const k of used) assert.ok(zhKeys.includes(k), '页面引用了未定义文案键: ' + k);
    assert.ok(!/\b(?:localStorage|sessionStorage)\b\s*[.\[]/.test(HTML), '不应读写本地存储');
    ctx.applyLang('en');
    assert.strictEqual(vm.runInContext('curLang', ctx), 'en');
    assert.strictEqual(ctx.document.documentElement.lang, 'en');
    assert.strictEqual(ctx.t('appName'), 'Electronic File Handover Checklist');
    assert.strictEqual($('btnLang').textContent, '中文');
    ctx.loadDemo();
    assert.ok($('sFlag').textContent.includes('files'), '英文模式件数单位未切换');
    assert.ok($('genBody').innerHTML.includes('Remove'), '英文模式表格操作列未切换');
    assert.ok($('genBody').innerHTML.includes('演示批次/目录A/资料_01.txt'), '演示路径不应随界面语言变化');
    ctx.applyLang('zh');
    assert.strictEqual(vm.runInContext('curLang', ctx), 'zh');
    assert.strictEqual(ctx.t('appName'), '电子文件移交清单');
    assert.strictEqual($('btnLang').textContent, 'EN');
  });

  /* T27 英文模式核验结论与核对号口径一致 */
  await testAsync('T27 英文模式下核验通过与篡改检出一致，核对号不受界面语言影响', async () => {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'sample_voucher.json'), 'utf8'));
    ctx.applyLang('en');
    ctx.parseVoucherText(JSON.stringify(sample));
    await ctx.addVerifyFiles(demoFiles(), false);
    assert.ok($('vResult').innerHTML.includes('Verification passed'), '英文模式核验通过文案缺失');
    assert.ok($('vResult').innerHTML.includes(sample.checksum), '英文模式核对号显示异常');
    await ctx.addVerifyFiles([makeFile('演示批次/目录A/资料_01.txt', '虚构演示内容-甲X')], false);
    assert.ok($('vResult').innerHTML.includes('1 content mismatch'), '英文模式篡改检出文案缺失');
    assert.ok($('vResult').innerHTML.includes('manifest checksum mismatch'), '英文模式核对号不一致文案缺失');
    ctx.applyLang('zh');
  });

  /* 汇总 */
  const pass = results.filter(r => r.ok).length;
  console.log('\n电子文件移交清单 · 测试报告');
  console.log('='.repeat(56));
  for (const r of results) console.log((r.ok ? '  [PASS] ' : '  [FAIL] ') + r.name + (r.err ? '\n         ' + r.err : ''));
  console.log('='.repeat(56));
  console.log(`  合计 ${results.length} 项：${pass} PASS / ${results.length - pass} FAIL`);
  process.exitCode = pass === results.length ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
