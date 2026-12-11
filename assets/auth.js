// ── Supabase 请求头 + 访问密码（四个页面共用）──
//
// 这个文件必须在各页面自己的脚本之前加载：它定义了 KEY 和 H()，
// 四个页面的所有 PostgREST / Storage 请求都靠 H() 拿请求头。
//
// 历史：
// · 2026-08-03 ～ 11-02：真实 Supabase 账号登录，RLS 写 `to authenticated`。
// · 2026-11-02：登录拿掉，RLS 对 anon 全开（嫌每次登录麻烦）。
// · 2026-12-11：加访问密码。每台设备输一次，存的是密码的 SHA-256，
//   每个请求在 `x-hh-pass` 头里带上，数据库 RLS 调 public.hh_ok() 比对。
//   SQL 在 supabase/2026-12-11-password-gate.sql，完整说明见 HANDOFF 第九节。
//
// ⚠️ 真正挡人的是数据库那一层，不是这里的密码框。这个文件是公开的，
// 绕开密码框没有意义——不带对的哈希，数据库什么都不给。

const KEY = 'sb_publishable_al2tSxbN67a8_frUBnEzYg_dmGNU5g5';

const GATE_STORE = 'hh_gate';   // localStorage：密码的 SHA-256（十六进制小写），不存原文
const GATE_RPC   = 'https://mpvsbeghuueffkjdemcr.supabase.co/rest/v1/rpc/hh_ok';

// scripts/verify-gate-logic.js 对下面这段有断言
// ── PURE LOGIC START ──

// 必须和 SQL 里的 encode(sha256(convert_to(pw, 'UTF8')), 'hex') 逐字节一致：
// UTF-8 编码 → SHA-256 → 小写十六进制。中文密码也一样能用。
// 请求头只能放 ASCII，这也是为什么不直接传密码原文。
async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
// ── PURE LOGIC END ──

// ── 网络 / DOM ──

function baseHeaders() {
  return {
    'apikey': KEY,
    'Authorization': 'Bearer ' + KEY,
    'Content-Type': 'application/json',
  };
}

// 问数据库这个哈希对不对。返回 true/false；函数不存在（SQL 第 1 段没跑）或网络错误时抛。
async function gateCheck(hash) {
  const r = await fetch(GATE_RPC, {
    method: 'POST',
    headers: { ...baseHeaders(), 'x-hh-pass': hash },
    body: '{}',
  });
  if (!r.ok) throw new Error('hh_ok ' + r.status);
  return (await r.json()) === true;
}

// 所有 H() 共用同一个 Promise：页面一打开会并发几十个请求，密码框只弹一次。
let gatePromise = null;
function gate() {
  if (!gatePromise) gatePromise = initGate();
  return gatePromise;
}

async function initGate() {
  const saved = localStorage.getItem(GATE_STORE);
  if (saved) {
    // 先放行，后台再核对一次：每次打开页面不用多等一个来回。
    // 对不上（数据库里改了密码）就清掉重来；网络错误不处理，离线时别把人锁外面。
    gateCheck(saved).then(ok => {
      if (!ok) { localStorage.removeItem(GATE_STORE); location.reload(); }
    }).catch(() => {});
    return saved;
  }
  return promptPassword();
}

// 跟着账单页 / 食谱页的语言设置走；购物页和日程页没有英文，默认中文。
const GATE_TXT = {
  zh: { title: '请输入访问密码', go: '进入', wrong: '密码不对', fail: '连不上服务器，稍后再试' },
  en: { title: 'Enter password', go: 'Enter', wrong: 'Wrong password', fail: 'Cannot reach the server, try again later' },
};

async function promptPassword() {
  if (!document.body) await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const txt = GATE_TXT[localStorage.getItem('hh_lang') === 'en' ? 'en' : 'zh'];

  const box = document.createElement('div');
  box.id = 'hh-gate';
  box.innerHTML = `
    <style>
      #hh-gate { position: fixed; inset: 0; z-index: 99999; background: #f5f3ef;
        display: flex; align-items: center; justify-content: center;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
      #hh-gate form { width: min(320px, 86vw); display: flex; flex-direction: column; gap: 12px; }
      #hh-gate h2 { margin: 0 0 4px; font-size: 18px; font-weight: 600; color: #333; }
      #hh-gate input, #hh-gate button { font-size: 16px; padding: 12px 14px; border-radius: 10px; }
      #hh-gate input { border: 1px solid #ccc; background: #fff; }
      #hh-gate button { border: 0; background: #333; color: #fff; }
      #hh-gate button:disabled { opacity: .5; }
      #hh-gate .err { min-height: 1.2em; color: #c0392b; font-size: 14px; }
    </style>
    <form autocomplete="on">
      <h2></h2>
      <input type="password" name="password" autocomplete="current-password" required>
      <button type="submit"></button>
      <div class="err"></div>
    </form>`;
  box.querySelector('h2').textContent = txt.title;
  box.querySelector('button').textContent = txt.go;
  document.body.appendChild(box);

  const form = box.querySelector('form');
  const input = box.querySelector('input');
  const btn = box.querySelector('button');
  const err = box.querySelector('.err');
  input.focus();

  return new Promise(resolve => {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      btn.disabled = true;
      err.textContent = '';
      try {
        const hash = await sha256Hex(input.value);
        if (await gateCheck(hash)) {
          localStorage.setItem(GATE_STORE, hash);
          box.remove();
          resolve(hash);
          return;
        }
        err.textContent = txt.wrong;
        input.select();
      } catch (ex) {
        console.warn('密码校验失败', ex);
        err.textContent = txt.fail;
      }
      btn.disabled = false;
    });
  });
}

// 保持 async 不变：四个页面有几十处 `await H()`，签名一动就得全改。
// apikey 和 Authorization 两个都要带——PostgREST 靠 Authorization 里的
// 令牌决定用哪个数据库角色，只给 apikey 在部分路径上会落不到 anon 上。
// 没输过密码时，这里会一直等到密码框通过为止。
async function H() {
  return { ...baseHeaders(), 'x-hh-pass': await gate() };
}
