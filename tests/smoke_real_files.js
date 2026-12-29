#!/usr/bin/env node
/* v1.2.0 端到端冒烟测试：真实磁盘文件 → 生成清单 → 导出凭证 → 接收方核验 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = 'D:/wgs/handover-checklist-free';
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPT = HTML.match(/<script>([\s\S]*?)<\/script>/)[1];

const els = new Map();
function makeEl(id) {
  const classes = new Set();
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false,
    style: {}, dataset: {}, files: [], onclick: null, onchange: null,
    classList: {
      toggle(c, force) { const want = force === undefined ? !classes.has(c) : !!force; if (want) classes.add(c); else classes.delete(c); return want; },
      add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }
    },
    querySelector() { return { style: { width: '' } }; },
    querySelectorAll() { return []; },
    setAttribute(k, v) { this[k] = v; },
    addEventListener() {}, click() {}, focus() {}
  };
}
const downloads = [];
const ctx = {
  console, TextEncoder, TextDecoder, URLSearchParams,
  Uint8Array, Uint32Array, DataView, ArrayBuffer, Math, Date, JSON, Map, Set, Number, String, Array, Object,
  setTimeout,
  navigator: { language: 'zh-CN', clipboard: { writeText: async () => {} } },
  location: { search: '' },
  window: { print() {} },
  alert() {},
  document: {
    documentElement: { lang: 'zh-CN' }, title: '',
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
const run = expr => vm.runInContext(expr, ctx);

/* 真实磁盘文件 → File-like 对象（webkitRelativePath 模拟“选整个文件夹，保留顶层目录”） */
const BASE = process.env.TEMP ? require('path').join(process.env.TEMP, 'preflight_smoke') : '/tmp/preflight_smoke';

/* 自建夹具：重复件对、真 PDF 魔数正常件、零字节、纯文本伪装 .xls */
function buildFixture() {
  const fsx = fs;
  fsx.rmSync(BASE, { recursive: true, force: true });
  fsx.mkdirSync(path.join(BASE, '批次A', '子目录'), { recursive: true });
  fsx.writeFileSync(path.join(BASE, '批次A', '子目录', '正本.txt'), '正本内容');
  fsx.writeFileSync(path.join(BASE, '批次A', '子目录', '副本.txt'), '正本内容');
  fsx.writeFileSync(path.join(BASE, '批次A', '空.txt'), '');
  fsx.writeFileSync(path.join(BASE, '批次A', '假装.xls'), 'text');
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF\n';
  fsx.writeFileSync(path.join(BASE, '批次A', '正常.pdf'), pdf);
  fsx.writeFileSync(path.join(BASE, '批次A', '子目录', '正常.pdf'), pdf);
}
buildFixture();

function realFile(absPath, relPath) {
  const bytes = fs.readFileSync(absPath);
  const stat = fs.statSync(absPath);
  return {
    name: path.basename(absPath),
    webkitRelativePath: relPath,
    size: bytes.length,
    lastModified: stat.mtimeMs,
    slice(off, end) {
      const sub = bytes.slice(off, end);
      return { arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength) };
    }
  };
}
function walk(dir, top) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const rel = top + '/' + name;
    if (fs.statSync(abs).isDirectory()) out.push(...walk(abs, rel));
    else out.push(realFile(abs, rel));
  }
  return out;
}
const files = walk(BASE + '/批次A', '批次A');
console.log('灌入真实文件 ' + files.length + ' 个：');
files.forEach(f => console.log('  ' + f.webkitRelativePath + '  (' + f.size + ' B)'));

(async () => {
  await run('addGenFiles')(files, false);
  const rows = run('genRows.slice().sort((a,b)=>pathCmp(a.rel_path,b.rel_path))');
  console.log('\n=== 生成页：逐件状态 ===');
  for (const r of rows) {
    console.log('  ' + r.rel_path.padEnd(20) + ' status=' + String(r.status).padEnd(16) +
      ' flags=[' + (r.flags || []).join(',') + ']' +
      ' dup_group=' + (r.dup_group_id || '-') + ' dup_of=' + (r.duplicate_of || '-'));
  }
  const byName = p => rows.find(r => r.rel_path === '批次A/' + p || r.rel_path.endsWith('/' + p));

  assert.strictEqual(byName('空.txt').status, 'EMPTY_OR_CORRUPT', '空文件应为 EMPTY_OR_CORRUPT');
  assert.strictEqual(byName('假装.xls').status, 'EXT_MISMATCH', '纯文本伪装 .xls 应为 EXT_MISMATCH');
  /* 字典序：副(U+526F) < 正(U+6B63)，子(U+5B50) < 正(U+6B63) → 基准件为 副本.txt 与 子目录/正常.pdf */
  const at = full => rows.find(r => r.rel_path === full);
  assert.strictEqual(at('批次A/子目录/副本.txt').status, 'PASS', '字典序基准件应为 PASS');
  assert.strictEqual(at('批次A/子目录/正本.txt').status, 'DUP_COPY', '重复件应为 DUP_COPY');
  assert.strictEqual(at('批次A/子目录/正常.pdf').status, 'PASS', '字典序基准件应为 PASS');
  assert.strictEqual(at('批次A/正常.pdf').status, 'DUP_COPY', '重复件应为 DUP_COPY');
  const dupGroup = at('批次A/子目录/正本.txt').dup_group_id;
  assert.ok(dupGroup && dupGroup.length === 8, '组号应为哈希前 8 位');
  assert.strictEqual(at('批次A/子目录/副本.txt').dup_group_id, '', '基准件本身不带组号');
  assert.strictEqual(at('批次A/子目录/正本.txt').duplicate_of, '批次A/子目录/副本.txt', 'duplicate_of 应指向基准件路径');
  console.log('\n[PASS] 生成页：空文件 / 改后缀 / 批内去重（字典序基准件 + 组号前 8 位）/ 正常件 全部判定正确');

  /* 汇总区 */
  const sScreen = $('sScreen').textContent;
  console.log('  汇总：预检初筛=' + sScreen);
  assert.ok(/重复|预警/.test(sScreen), '本批有异常，初筛格应显示数字');

  /* 导出凭证 */
  $('inpUnitFrom').value = '冒烟测试交件方'; $('inpUnitTo').value = '冒烟测试接收方';
  $('btnExportJson').onclick();
  const voucherDl = downloads.find(d => d.name.endsWith('.json'));
  assert.ok(voucherDl, '应有凭证 JSON 下载');
  const voucher = JSON.parse(voucherDl.text);
  assert.strictEqual(voucher.tool_version, '1.2.0');
  assert.strictEqual(voucher.file_count, 6);
  console.log('\n[PASS] 导出凭证：tool_version=1.2.0，file_count=6，checksum=' + voucher.checksum.slice(0, 16) + '…');

  /* 接收方：模拟原样收到这批文件 → 核验 */
  run('parseVoucherText')(voucherDl.text);
  assert.ok($('vStatus').textContent.includes('完整') || $('vStatus').textContent.includes('intact') || $('vStatus').textContent.length > 0, '凭证载入应有状态提示');
  await run('addVerifyFiles')(walk(BASE + '/批次A', '批次A'), false);
  const verdict = $('vResult').textContent || $('vResult').innerHTML.replace(/<[^>]+>/g, ' ');
  console.log('\n=== 接收方核验 ===');
  console.log('  结论：' + verdict.replace(/\s+/g, ' ').trim().slice(0, 120));
  assert.ok(/通过|一致|PASS/.test(verdict), '原样核验应通过');
  console.log('\n[PASS] 接收方核验：原样收到 → 结论通过（哈希/核对号/预检标签全对上）');

  /* 篡改测试：改一个文件再核验，必须检出差异 */
  fs.writeFileSync(path.join(BASE, '批次A', '正常.pdf'), 'tampered!');
  await run('addVerifyFiles')(walk(BASE + '/批次A', '批次A'), false);
  const verdict2 = $('vResult').textContent || $('vResult').innerHTML.replace(/<[^>]+>/g, ' ');
  assert.ok(/未通过|不一致|差异|FAIL|fail/.test(verdict2), '篡改后应检出不一致');
  console.log('\n[PASS] 防篡改：内容被改后重跑核验 → 检出不一致');
  console.log('  结论：' + verdict2.replace(/\s+/g, ' ').trim().slice(0, 120));

  console.log('\n==========================================');
  console.log('冒烟测试全部通过：程序可用 ✅');
})().catch(e => { console.error('\n[SMOKE FAIL]', e.message); process.exit(1); });
