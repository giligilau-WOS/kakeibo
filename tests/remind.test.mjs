// 資金提醒（試算表「App提醒」表）：顯示期間、分組排序、打勾往返還原、改金額的限制。
// 全程只用假試算表；金額全部是亂數編的，和家裡的實際金額無關。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';

const plain = x => JSON.parse(JSON.stringify(x));
const pad = n => String(n).padStart(2, '0');
const ds = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); };
const addDays = (s, k) => { const [y, m, d] = s.split('-').map(Number); return ds(y, m, d + k); };
// 日期在試算表裡可能是 Date（真的試算表會轉）或文字（2026/12/5、2026-12-05）
// Date 要用 .gs 所在 vm 的 Date 建立，否則 instanceof Date 認不出來（真的 Apps Script 沒有這個問題）
function cellDate(g, R, s) {
  const [y, m, d] = s.split('-').map(Number);
  return R.pick(['date', 'dash', 'slash']) === 'date' ? new g.ctx.Date(y, m - 1, d) : R.bool() ? s : y + '/' + m + '/' + d;
}
const snap = sh => JSON.stringify([[...sh.cells].sort(), [...sh.notes].sort()]);

function setup(seed, todayS) {
  const R = rng(seed), g = loadGas({ props: { TOKEN: 't' }, now: todayS + 'T10:00:00+08:00' });
  const [ty] = todayS.split('-').map(Number);
  const years = [ty - 1, ty].filter(y => g.get('CONFIG').files[y]);
  const rows = [];   // 標準答案用的獨立紀錄
  years.forEach(y => {
    const sh = g.book(y).sheet('App提醒');
    g.get('REMIND_HEAD').forEach((h, i) => sh.set(1, i + 1, h));
    const n = R.int(0, 12);
    for (let r = 2; r < 2 + n; r++) {
      if (R.bool(0.1)) continue;   // 空白列
      const date = addDays(todayS, R.int(-30, 30));
      const text = R.bool(0.08) ? '' : '步驟' + r;
      const from = R.bool(0.3) ? addDays(date, -R.int(0, 20)) : '', to = R.bool(0.3) ? addDays(date, R.int(0, 30)) : '';
      const amt = R.bool(0.2) ? '' : R.amount();
      const edit = R.bool(0.4), formula = R.bool(0.2) && amt !== '';
      const done = R.bool(0.3) ? addDays(todayS, -R.int(0, 5)) : '';
      sh.set(r, 1, cellDate(g, R, date)).set(r, 2, '段' + R.int(1, 3)).set(r, 3, text).set(r, 6, edit ? '是' : R.pick(['', '否']));
      if (formula) sh.put(r, 4, { v: amt, f: '=' + amt }); else sh.set(r, 4, amt);
      if (from) sh.set(r, 7, cellDate(g, R, from));
      if (to) sh.set(r, 8, cellDate(g, R, to));
      if (done) sh.set(r, 9, cellDate(g, R, done));
      if (R.bool(0.3)) sh.set(r, 5, '備註' + r);
      rows.push({ y, row: r, date, text, from: from || addDays(date, -7), to: to || addDays(date, 14), amt, edit: edit && !formula, done });
    }
  });
  return { g, R, rows };
}
function randomToday(R) {
  return R.pick([ds(2026, R.int(1, 12), R.int(1, 28)), '2026-12-31', '2027-01-01', ds(2027, 1, R.int(1, 31)), ds(2027, R.int(2, 12), R.int(1, 28)), '2026-02-28']);
}

test('顯示期間與排序：剛好列出今天在「顯示起～顯示到」之間、有日期和步驟的列（預設前 7 天、後 14 天）；1 月也讀去年；依日期排序', () => {
  let shown = 0;
  for (let i = 0; i < RUNS; i++) {
    const R0 = rng(31000 + i), todayS = randomToday(R0);
    const { g, rows } = setup(31000 + i, todayS);
    const [, tm] = todayS.split('-').map(Number), ty = +todayS.slice(0, 4);
    const got = plain(g.call('getReminders_', todayS));
    const expect = rows.filter(r => r.text && todayS >= r.from && todayS <= r.to && (r.y === ty || (tm === 1 && r.y === ty - 1)))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.y - b.y) || (a.row - b.row)));
    assert.deepEqual(got.map(x => [x.y, x.row]), expect.map(x => [x.y, x.row]), todayS + ' 列出的提醒不對');
    got.forEach((x, k) => {
      const e = expect[k];
      assert.equal(x.date, e.date); assert.equal(x.text, e.text);
      assert.equal(x.amount, e.amt === '' ? null : Math.round(e.amt), '金額空白要是 null');
      assert.equal(x.edit, e.edit, '只有 F 欄「是」而且不是公式才能在 App 改');
      assert.equal(x.done, e.done, '完成日期');
    });
    shown += got.length;
  }
  assert.ok(shown > RUNS, '亂數要真的產生會顯示的提醒（避免測試形同沒測）');
});

test('打勾往返還原：打勾寫 I 欄今天、取消後整張表回到原樣；重送同一個請求結果一樣（冪等）；其他格子都不動', () => {
  let n = 0;
  for (let i = 0; i < RUNS; i++) {
    const R0 = rng(32000 + i), todayS = randomToday(R0);
    const { g, R, rows } = setup(32000 + i, todayS);
    const cand = rows.filter(r => r.text && !r.done); if (!cand.length) continue;
    const r = R.pick(cand), sh = g.book(r.y).getSheetByName('App提醒'), before = snap(sh);
    const others = g.get('CONFIG').files[r.y + 1] ? snap(g.book(r.y + 1).getSheetByName('App提醒') || g.book(r.y + 1).sheet('x')) : '';
    const a = plain(g.call('setRemindDone_', { y: r.y, row: r.row, done: true }));
    assert.equal(sh.val(r.row, 9), todayS);
    const s1 = snap(sh);
    g.call('setRemindDone_', { y: r.y, row: r.row, done: true });
    assert.equal(snap(sh), s1, '重送不會改出不同結果');
    const hit = a.remind.find(x => x.y === r.y && x.row === r.row);
    if (hit) assert.equal(hit.done, todayS, '回傳的清單已經是打勾後的狀態');
    g.call('setRemindDone_', { y: r.y, row: r.row, done: false });
    assert.equal(snap(sh), before, '取消打勾後整張表回到原樣');
    if (others) assert.equal(snap(g.book(r.y + 1).getSheetByName('App提醒') || g.book(r.y + 1).sheet('x')), others, '別年的表不動');
    n++;
  }
  assert.ok(n > RUNS / 2);
});

test('改金額：只有 F 欄「是」且不是公式的列能改；金額要大於 0；舊值寫進儲存格備註；改同樣的金額不動', () => {
  let ok = 0, bad = 0;
  for (let i = 0; i < RUNS; i++) {
    const R0 = rng(33000 + i), todayS = randomToday(R0);
    const { g, R, rows } = setup(33000 + i, todayS);
    const cand = rows.filter(r => r.text); if (!cand.length) continue;
    const r = R.pick(cand), sh = g.book(r.y).getSheetByName('App提醒'), before = snap(sh);
    const v = R.pick([0, -R.int(1, 999), R.amount(), R.amount(), 'abc', r.amt === '' ? 1 : r.amt]);
    const valid = r.edit && Number(v) > 0;
    if (!valid) { assert.throws(() => g.call('setRemindAmt_', { y: r.y, row: r.row, amount: v })); assert.equal(snap(sh), before, '失敗時不改任何格子'); bad++; continue; }
    g.call('setRemindAmt_', { y: r.y, row: r.row, amount: v });
    assert.equal(sh.val(r.row, 4), Math.round(Number(v)));
    if (Number(r.amt) === Math.round(Number(v))) assert.equal(snap(sh), before, '同樣的金額不改');
    else assert.match(sh.notes.get(r.row + ',4'), new RegExp('原本是 ' + r.amt + '$'), '舊值寫在備註，可以照著還原');
    // 除了 D 欄這一格，其他格子都沒動
    const keep = s => JSON.stringify(JSON.parse(s)[0].filter(([k]) => k !== r.row + ',4'));
    assert.equal(keep(snap(sh)), keep(before));
    ok++;
  }
  assert.ok(ok > 50 && bad > 50, '能改和不能改的情況都要測到');
});

test('防呆：列號錯誤、空白列、沒有「App提醒」表都報錯不寫入；今日看板在沒有這張表時回傳空清單', () => {
  const g = loadGas({ props: { TOKEN: 't' }, now: '2026-12-18T10:00:00+08:00' });
  assert.throws(() => g.call('setRemindDone_', { y: 2026, row: 2, done: true }), /找不到「App提醒」表/);
  assert.deepEqual(plain(g.call('getReminders_', '2026-12-18')), []);
  const sh = g.book(2026).sheet('App提醒');
  g.get('REMIND_HEAD').forEach((h, i) => sh.set(1, i + 1, h));
  sh.set(2, 1, '2026-12-18').set(2, 3, '轉帳').set(2, 4, 1234).set(4, 1, '2026-12-18').set(4, 3, '另一步');
  const before = snap(sh);
  for (const row of [0, 1, 3, 5, 2.5, 'x', -1]) assert.throws(() => g.call('setRemindDone_', { y: 2026, row, done: true }), String(row));
  assert.equal(snap(sh), before);
  assert.deepEqual(plain(g.call('getReminders_', '2026-12-18')).map(x => x.row), [2, 4]);
});
