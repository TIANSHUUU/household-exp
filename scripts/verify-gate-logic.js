// assets/auth.js 的 PURE LOGIC 段断言。必须从仓库根目录跑：
//   node scripts/verify-gate-logic.js
//
// 盯的是 sha256Hex：网页算出的哈希必须和 SQL 里
//   encode(sha256(convert_to(pw, 'UTF8')), 'hex')
// 逐字节一致，否则密码永远「不对」。两边都是 UTF-8 → SHA-256 → 小写 hex。
// 期望值是用 `printf '%s' '...' | shasum -a 256` 独立算出来的，不是拿函数自己的输出回填。
const fs   = require('fs');
const src  = fs.readFileSync('assets/auth.js', 'utf8');
const pure = src.split('// ── PURE LOGIC START ──')[1].split('// ── PURE LOGIC END ──')[0];
eval(pure);

const assert = require('assert');

(async () => {
  // NIST 标准测试向量
  assert.strictEqual(await sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'abc');

  // 中文 + 数字：确认走的是 UTF-8 而不是 UTF-16 或别的编码
  assert.strictEqual(await sha256Hex('我们家2026'),
    'a90279c2b245648fef0d8d0889a96291710effabca53e84454600683b1f5b7b5', '中文必须按 UTF-8 编码');

  // 必须是 64 位小写 hex：SQL 那边 lower() 了请求头，存的也是 encode(...,'hex') 的小写
  assert.match(await sha256Hex(''), /^[0-9a-f]{64}$/, '空串也要是 64 位小写 hex');

  console.log('✅ gate sha256Hex OK');
})().catch(e => { console.error('❌', e.message); process.exit(1); });
