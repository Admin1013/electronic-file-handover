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
  const classes = new Set();
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false,
    style: {}, dataset: {}, files: [], onclick: null, onchange: null,
    classList: {
      toggle(c, force) {
        const want = force === undefined ? !classes.has(c) : !!force;
        if (want) classes.add(c); else classes.delete(c);
        return want;
      },
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); }
    },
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
  TextEncoder, TextDecoder, URLSearchParams,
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
  ['演示批次/目录B/资料_03.txt', '虚构演示内容-丙'],
  ['演示批次/目录B/资料_01_副本.txt', '虚构演示内容-甲'],
  ['演示批次/目录B/表格_实为文本.xls', '虚构演示内容-表格']
];
const demoFiles = () => DEMO.map(([p, t]) => makeFile(p, t));
function makeBinFile(relPath, bytes, mtime = '2026-12-28T09:00:00.000Z') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    name: relPath.split('/').pop(),
    webkitRelativePath: relPath,
    size: u8.length,
    lastModified: Date.parse(mtime),
    slice(off, end) {
      const sub = u8.subarray(off, end);
      return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) };
    }
  };
}
/* 构造单条目最小 ZIP：mode='ok'|'corrupt'(无EOCD)|'badcd'(EOCD指向错) ；gpf bit0=1 表示加密 */
function buildZip({ name = 'a.txt', gpf = 0, mode = 'ok' } = {}) {
  const nb = new TextEncoder().encode(name);
  const lfh = new Uint8Array(30 + nb.length);
  const dvL = new DataView(lfh.buffer);
  lfh.set([0x50, 0x4B, 0x03, 0x04], 0);
  dvL.setUint16(6, gpf, true);
  lfh.set(nb, 30);
  const cdOff = lfh.length;
  const cd = new Uint8Array(46 + nb.length);
  const dvC = new DataView(cd.buffer);
  cd.set([0x50, 0x4B, 0x01, 0x02], 0);
  dvC.setUint16(8, gpf, true);
  dvC.setUint16(28, nb.length, true);
  dvC.setUint32(42, cdOff, true);
  cd.set(nb, 46);
  const eocd = new Uint8Array(22);
  const dvE = new DataView(eocd.buffer);
  eocd.set([0x50, 0x4B, 0x05, 0x06], 0);
  dvE.setUint16(10, 1, true);
  dvE.setUint32(12, cd.length, true);
  dvE.setUint32(16, mode === 'badcd' ? cdOff + 1 : cdOff, true);
  if (mode === 'corrupt') return new Uint8Array([...lfh, ...cd]);
  return new Uint8Array([...lfh, ...cd, ...eocd]);
}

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
    assert.strictEqual(get('genRows').length, 5);
    assert.strictEqual($('sCount').textContent, 5);
    assert.strictEqual($('sScreen').textContent, '重复 1 · 预警 1 · 可省 22 B');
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
    assert.strictEqual(d.file_count, 5);
    assert.strictEqual(d.checksum, ctx.manifestChecksum(get('genRows')));
    assert.strictEqual(d.files.length, 5);
    assert.strictEqual(d.from, '示例交件人');
    ctx._voucher = d;
  });

  /* T5 核验通过 */
  await testAsync('T5 核验流程：凭证自校验通过 + 相同文件逐件一致', async () => {
    ctx.parseVoucherText(JSON.stringify(ctx._voucher));
    assert.ok($('vStatus').textContent.includes('自校验通过'));
    await ctx.addVerifyFiles(demoFiles(), false);
    assert.ok($('vResult').innerHTML.includes('核验通过：整体核对号一致，逐件字节未变'));
    assert.ok($('vResult').innerHTML.includes('一致 5 件 · 内容不符 0 件 · 本地缺失 0 件 · 凭证未列 0 件'));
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
    const files = DEMO.map(([rel]) => rel)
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
    const files = DEMO.map(([rel]) => rel)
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
    assert.ok($('vResult').innerHTML.includes('一致 5 件'));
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
    assert.strictEqual(v, '1.2.0');
    assert.strictEqual(name, '电子文件移交清单');
    assert.ok(HTML.includes('<title>' + name + ' · Electronic File Handover Checklist</title>'), '标题未同步');
    assert.ok(HTML.includes('<meta name="description"'), '双语 meta description 缺失');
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
    assert.ok(readme.includes(repo + '/releases/tag/v1.2.0'), 'README_CN 缺 Release 地址');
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
    assert.strictEqual($('sScreen').textContent, 'dup 1 · flags 1 · save 22 B', '英文模式初筛格未切换');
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

  /* T28 门禁预检：空文件 */
  await testAsync('T28 空文件：EMPTY_OR_CORRUPT，哈希与核对号照常生成', async () => {
    ctx.loadDemo(); $('btnClearGen').onclick();
    await ctx.addGenFiles([makeBinFile('空文件.txt', new Uint8Array(0))], false);
    const row = get('genRows')[0];
    assert.ok(row.flags.includes('EMPTY_OR_CORRUPT'), '空文件未标 EMPTY_OR_CORRUPT');
    assert.strictEqual(row.status, 'EMPTY_OR_CORRUPT');
    assert.strictEqual(row.sha256, crypto.createHash('sha256').update('', 'utf8').digest('hex'));
    assert.ok($('sChecksum').textContent.length === 64, '空文件仍应参与核对号');
    assert.ok($('sScreen').textContent.includes('1'), '初筛格应显示预警 1');
    $('btnClearGen').onclick();
  });

  /* T29 门禁预检：改后缀（zip 内容伪装 .xls） */
  await testAsync('T29 格式不符：PK 头 zip 伪装 .xls → EXT_MISMATCH；正常 zip → PASS', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([makeBinFile('假流水.xls', buildZip({ name: 'a.txt' })), makeBinFile('正常.zip', buildZip({ name: 'b.txt' }))], false);
    const rows = get('genRows');
    const fake = rows.find(r => r.rel_path === '假流水.xls');
    const ok = rows.find(r => r.rel_path === '正常.zip');
    assert.ok(fake.flags.includes('EXT_MISMATCH'), '改后缀未检出 EXT_MISMATCH');
    assert.strictEqual(ok.flags.length, 0, '正常 zip 不应误标: ' + JSON.stringify(ok.flags));
    assert.strictEqual(ok.status, 'PASS');
    $('btnClearGen').onclick();
  });

  /* T30 门禁预检：容器损坏 */
  await testAsync('T30 容器损坏：PK 头但 EOCD 缺失/指向错误 → EMPTY_OR_CORRUPT', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([makeBinFile('截断.zip', buildZip({ mode: 'corrupt' })), makeBinFile('目录错.zip', buildZip({ mode: 'badcd' }))], false);
    for (const r of get('genRows')) {
      assert.ok(r.flags.includes('EMPTY_OR_CORRUPT'), r.rel_path + ' 未判损坏: ' + JSON.stringify(r.flags));
      assert.strictEqual(r.status, 'EMPTY_OR_CORRUPT');
    }
    $('btnClearGen').onclick();
  });

  /* T31 门禁预检：Office OLE2 加密 */
  await testAsync('T31 加密检出：OLE2 头含 EncryptedPackage → ENCRYPTED', async () => {
    $('btnClearGen').onclick();
    const head = [0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1];
    const enc = 'EncryptedPackage'.split('').flatMap(c => [c.charCodeAt(0), 0]);
    await ctx.addGenFiles([makeBinFile('加密文档.xlsx', new Uint8Array([...head, ...enc, ...new Array(64).fill(0)]))], false);
    const r = get('genRows')[0];
    assert.ok(r.flags.includes('ENCRYPTED'), 'OLE2 加密未检出');
    assert.strictEqual(r.status, 'ENCRYPTED');
    $('btnClearGen').onclick();
  });

  /* T32 门禁预检：ZIP 条目加密标志位 */
  await testAsync('T32 加密检出：ZIP 中央目录条目加密位 → ENCRYPTED', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([makeBinFile('加密包.xlsx', buildZip({ name: 'a.txt', gpf: 1 }))], false);
    const r = get('genRows')[0];
    assert.ok(r.flags.includes('ENCRYPTED'), 'ZIP 加密位未检出');
    assert.strictEqual(r.flags.filter(f => f === 'EMPTY_OR_CORRUPT').length, 0, '加密包不应误判损坏');
    $('btnClearGen').onclick();
  });

  /* T33 门禁预检：PDF /Encrypt（小文件全文扫描） */
  await testAsync('T33 加密检出：PDF 尾部 /Encrypt → ENCRYPTED', async () => {
    $('btnClearGen').onclick();
    const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj\nendobj\ntrailer\n/Encrypt 2 0 R\n%%EOF');
    await ctx.addGenFiles([makeBinFile('加密.pdf', pdf)], false);
    assert.ok(get('genRows')[0].flags.includes('ENCRYPTED'), 'PDF /Encrypt 未检出');
    const pdfOk = new TextEncoder().encode('%PDF-1.4\n1 0 obj\nendobj\ntrailer\n/Root 1 0 R\n%%EOF');
    await ctx.addGenFiles([makeBinFile('正常.pdf', pdfOk)], false);
    assert.strictEqual(get('genRows').find(r => r.rel_path === '正常.pdf').flags.length, 0, '正常 PDF 不应误标');
    $('btnClearGen').onclick();
  });

  /* T34 门禁预检：编码需确认（GBK 字节流 .csv，仅 flags 不影响 status） */
  await testAsync('T34 编码需确认：GBK 字节流 .csv → ENCODING_UNKNOWN 且 status 仍 PASS', async () => {
    $('btnClearGen').onclick();
    const gbk = new Uint8Array([0xD6, 0xD0, 0xCE, 0xC4, 0x2C, 0x31, 0x0D, 0x0A]); /* 「中文,1」GBK */
    await ctx.addGenFiles([makeBinFile('名单.csv', gbk)], false);
    const r = get('genRows')[0];
    assert.ok(r.flags.includes('ENCODING_UNKNOWN'), 'GBK 未标编码需确认');
    assert.strictEqual(r.status, 'PASS', '编码提示不应改变 status');
    $('btnClearGen').onclick();
  });

  /* T35 门禁预检：正常文本/演示件 → PASS 且老接口 flag 为空 */
  await testAsync('T35 正常件：演示 txt 全部 PASS', async () => {
    await ctx.addGenFiles(DEMO.slice(0, 3).map(([p, txt]) => makeFile(p, txt)), false);
    for (const r of get('genRows')) {
      assert.strictEqual(r.status, 'PASS');
      assert.strictEqual(r.flags.length, 0);
    }
  });

  /* T36 精确去重：字典序基准件、组号=哈希前 8 位、duplicate_of、可省体积 */
  await testAsync('T36 批内去重：同内容三件 → 首现 PASS + 两件 DUP_COPY，组号/基准件/可省体积正确', async () => {
    $('btnClearGen').onclick();
    const content = '同内容重复文件';
    const files = ['批次/b_副本.txt', '批次/a_正本.txt', '批次/c_副本2.txt']
      .map(p => makeBinFile(p, new TextEncoder().encode(content)));
    await ctx.addGenFiles(files, false);
    const rows = get('genRows');
    const canon = rows.find(r => r.rel_path === '批次/a_正本.txt');
    const dupes = rows.filter(r => r.rel_path !== '批次/a_正本.txt');
    assert.strictEqual(canon.status, 'PASS', '字典序首件应为基准件 PASS');
    assert.strictEqual(rows.filter(r => r.status === 'DUP_COPY').length, 2);
    const gid = crypto.createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 8).toUpperCase();
    for (const d of dupes) {
      assert.strictEqual(d.dup_group_id, gid);
      assert.strictEqual(d.duplicate_of, '批次/a_正本.txt');
    }
    assert.ok($('sScreen').textContent.includes(fmtDupSave(rows)), '初筛格应含可省体积');
    assert.ok(!$('dupBox').classList.contains('hidden'), '重复组简表应显示');
    assert.ok($('dupBody').innerHTML.includes(gid), '简表应含组号');
    downloads.length = 0;
    ctx.exportDupCsv();
    assert.strictEqual(downloads.length, 1, '重复组简表未导出');
    assert.ok(downloads[0].text.includes(gid) && downloads[0].text.includes('批次/a_正本.txt'));
    $('btnClearGen').onclick();
    assert.ok($('dupBox').classList.contains('hidden'), '清空后简表应隐藏');
  });
  function fmtDupSave(rows) {
    const size = new TextEncoder().encode('同内容重复文件').length * 2;
    return size < 1024 ? size + ' B' : (size/1024).toFixed(1) + ' KB';
  }

  /* T37 状态叠加：DUP_COPY 与 ENCRYPTED 共存（status 取最高级 ENCRYPTED，重复信息不丢） */
  await testAsync('T37 状态叠加：加密 zip 两份 → status=ENCRYPTED 且第二件带重复组信息', async () => {
    $('btnClearGen').onclick();
    const files = ['批次/甲/加密包.xlsx', '批次/乙/加密包副本.xlsx'].map(p => makeBinFile(p, buildZip({ name: 'a.txt', gpf: 1 })));
    await ctx.addGenFiles(files, false);
    const [first, second] = get('genRows').slice().sort((a,b) => ctx.pathCmp(a.rel_path, b.rel_path));
    assert.strictEqual(first.status, 'ENCRYPTED');
    assert.strictEqual(second.status, 'ENCRYPTED', '加密优先级应高于 DUP_COPY');
    assert.ok(second.dup_group_id && second.duplicate_of === first.rel_path, '第二件应保留重复组信息');
    assert.strictEqual(second.dup_group_id, first.sha256.slice(0, 8).toUpperCase());
    $('btnClearGen').onclick();
  });

  /* T38 老凭证兼容：v1.1.0 口径（flag 单值、无新字段）解析与核对号不变 */
  test('T38 兼容：老凭证 flag 映射 flags、核对号与 v1.1.0 口径逐字节一致', () => {
    const legacy = {
      schema_version: '1.0', tool_version: '1.1.0',
      checksum: crypto.createHash('sha256').update('演示批次/资料_01.txt|' + 'a'.repeat(64), 'utf8').digest('hex'),
      files: [{ rel_path: '演示批次/资料_01.txt', sha256: 'a'.repeat(64), size: 10, mtime: '', flag: '零字节' }]
    };
    ctx.parseVoucherText(JSON.stringify(legacy));
    assert.ok($('vStatus').textContent.includes('自校验通过'), '老凭证自校验应通过');
    assert.strictEqual(JSON.stringify(voucherFile(0).flags), JSON.stringify(['EMPTY_OR_CORRUPT']), 'flag 应映射为 flags');
    const same = [{ rel_path: 'x.txt', sha256: 'b'.repeat(64), size: 1, mtime: '', flag: '', status: 'PASS', flags: [], dup_group_id: '', duplicate_of: '' }];
    const old = [{ rel_path: 'x.txt', sha256: 'b'.repeat(64), size: 1, mtime: '', flag: '' }];
    assert.strictEqual(ctx.manifestChecksum(same), ctx.manifestChecksum(old), '新字段不得影响核对号');
  });
  function voucherFile(i) { return vm.runInContext('voucher', ctx).files[i]; }

  /* T39 异常不中断：坏件与好件同批全登记 */
  await testAsync('T39 异常不中断：空文件 + 损坏 zip + 正常件同批全部登记', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([
      makeBinFile('空.txt', new Uint8Array(0)),
      makeBinFile('坏.zip', buildZip({ mode: 'corrupt' })),
      makeFile('好.txt', '正常内容')
    ], false);
    assert.strictEqual(get('genRows').length, 3, '异常件不应中断扫描');
    assert.strictEqual($('sCount').textContent, 3);
    assert.strictEqual(get('genRows').filter(r => r.status === 'PASS').length, 1);
    $('btnClearGen').onclick();
  });

  /* T40 状态优先级与单件=批量同构 */
  test('T40 status 优先级锁死：EMPTY_OR_CORRUPT > ENCRYPTED > EXT_MISMATCH > DUP_COPY > PASS', () => {
    const sf = ctx.statusFromFlags;
    assert.strictEqual(sf([]), 'PASS');
    assert.strictEqual(sf(['EXT_MISMATCH']), 'EXT_MISMATCH');
    assert.strictEqual(sf(['EXT_MISMATCH', 'ENCRYPTED']), 'ENCRYPTED');
    assert.strictEqual(sf(['ENCRYPTED', 'EMPTY_OR_CORRUPT']), 'EMPTY_OR_CORRUPT');
    assert.strictEqual(sf(['READ_FAIL']), 'EMPTY_OR_CORRUPT');
    assert.strictEqual(sf(['ENCODING_UNKNOWN']), 'PASS', '编码提示不影响 status');
    assert.ok(HTML.includes('addGenFiles(e.target.files, false)'), '单件与批量共用同一入口');
  });

  /* T41 门禁预检：纯文本伪装二进制容器后缀 */
  await testAsync('T41 纯文本伪装二进制后缀（.xls/.pdf）→ EXT_MISMATCH；文本后缀与 BOM 不误伤', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([
      makeBinFile('假流水.xls', enc.encode('姓名,金额\n张三,100')),   // 纯文本挂 .xls
      makeBinFile('假报告.pdf', enc.encode('这是文本不是 PDF')),      // 纯文本挂 .pdf
      makeBinFile('说明.txt', enc.encode('这是正常文本')),            // 文本后缀 → PASS
      makeBinFile('带BOM.xls', new Uint8Array([0xEF, 0xBB, 0xBF].concat(Array.from(enc.encode('内容'))))) // UTF-8 BOM 文本挂 .xls
    ], false);
    const rows = get('genRows');
    const st = p => rows.find(r => r.rel_path === p).status;
    assert.strictEqual(st('假流水.xls'), 'EXT_MISMATCH');
    assert.strictEqual(st('假报告.pdf'), 'EXT_MISMATCH');
    assert.strictEqual(st('说明.txt'), 'PASS');
    assert.strictEqual(st('带BOM.xls'), 'EXT_MISMATCH', '带 BOM 的文本伪装也判出');
    $('btnClearGen').onclick();
  });

  /* T42 空文件不成重复组：零字节哈希恒同，但已标 EMPTY_OR_CORRUPT，不制造假重复 */
  await testAsync('T42 空文件不成组：多个空文件不进重复组简表，正常重复仍成组', async () => {
    $('btnClearGen').onclick();
    await ctx.addGenFiles([
      makeBinFile('空1.txt', new Uint8Array(0)),
      makeBinFile('空2.txt', new Uint8Array(0)),
      makeBinFile('空3.txt', new Uint8Array(0)),
      makeBinFile('实重1.txt', enc.encode('真实内容')),
      makeBinFile('实重2.txt', enc.encode('真实内容'))
    ], false);
    const rows = get('genRows');
    for (const r of rows) {
      if (r.rel_path.startsWith('空')) {
        assert.strictEqual(r.status, 'EMPTY_OR_CORRUPT');
        assert.strictEqual(r.dup_group_id, '', '空文件不应有重复组号');
        assert.strictEqual(r.duplicate_of, '');
      }
    }
    const dups = rows.filter(r => r.status === 'DUP_COPY');
    assert.strictEqual(dups.length, 1, '只有真实内容重复的一件应为 DUP_COPY');
    assert.strictEqual(dups[0].dup_group_id, crypto.createHash('sha256').update('真实内容', 'utf8').digest('hex').slice(0, 8).toUpperCase());
    assert.ok($('dupBody').innerHTML.includes('实重'), '简表只含真实重复组');
    assert.ok(!$('dupBody').innerHTML.toUpperCase().includes('E3B0C442'), '空串哈希组不应出现');
    $('btnClearGen').onclick();
  });

  /* T43 演示样例自带异常：一键看到预检列、初筛格与重复组简表 */
  test('T43 演示样例含异常：1 组重复 + 1 件改后缀，初筛格与重复组简表直接可见', () => {
    ctx.loadDemo();
    const rows = get('genRows');
    assert.strictEqual(rows.length, 5, '演示样例应为 5 件');
    assert.strictEqual(rows.filter(r => r.status === 'PASS').length, 3);
    const dup = rows.find(r => r.status === 'DUP_COPY');
    assert.ok(dup && dup.rel_path === '演示批次/目录B/资料_01_副本.txt', '副本应标 DUP_COPY');
    assert.strictEqual(dup.duplicate_of, '演示批次/目录A/资料_01.txt');
    assert.strictEqual(dup.dup_group_id, dup.sha256.slice(0, 8).toUpperCase());
    const bad = rows.find(r => r.status === 'EXT_MISMATCH');
    assert.ok(bad && bad.rel_path === '演示批次/目录B/表格_实为文本.xls', '纯文本伪装 .xls 应标 EXT_MISMATCH');
    assert.deepStrictEqual(Array.from(bad.flags), ['EXT_MISMATCH']);
    assert.ok($('sScreen').textContent.includes('重复 1') && $('sScreen').textContent.includes('预警 1'), '初筛格应显示异常数字');
    assert.ok(!$('dupBox').classList.contains('hidden'), '重复组简表应展开');
    assert.ok(!$('btnExportDup').classList.contains('hidden'), '重复组简表导出按钮应出现');
    assert.ok($('genBody').innerHTML.includes('EXT_MISMATCH') === false, '明细显示中文标签而非状态码');
    assert.ok($('genBody').innerHTML.includes('格式不符'), '明细应显示格式不符标签');
    $('btnClearGen').onclick();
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
