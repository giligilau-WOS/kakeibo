// 驗收報告（reports/*.md）的金額掃描：報告只寫項目、結果、版本，不寫金額；沒有千分位的寫法也擋。
// 回傳 ['行號 命中的字', …]。沒有單位的純數字（項數、版本、種子）不擋，寫報告的人要自己注意。
export function reportAmounts(text) {
  return text.split('\n').flatMap((line, i) => {
    const hits = line.match(/\d[\d,.]*\s*(?:元|圓|塊|萬|千元)|(?:NT)?\$\s?\d+|(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g);
    return hits ? [`${i + 1} ${hits.join(' ')}`] : [];
  });
}

// 測試檔（tests/**/*.mjs）的金額掃描：假資料要用整百以上的數字，「尾數很具體」的多半是從真實試算表抄來的。
// 擋兩種寫法：五～六位數（1 萬～99 萬）且不是整百、有千分位且不是整百。
// 不擋：明顯是編的（同一個數字重複、連號，例如 99999、12345）、門檻上限（結尾 999）、開頭是 0 的代號、七位數以上（日期、亂數常數）。
// 擋不到：整百以上的真實金額，以及沒有千分位的四位數（和版本號、年份、尺寸、亂數種子分不開，實測誤判太多）。
// 只回傳行號，不附數字：執行紀錄也是公開的。
const obviouslyFake = s => { const step = [...s].slice(1).map((c, i) => c - s[i]); return [0, 1, -1].some(k => step.every(x => x === k)); };
export function testAmounts(text) {
  return text.split('\n').flatMap((line, i) => {
    const hits = (line.match(/(?<![\w.#])[1-9]\d{4,5}(?!\w|\.\d)|(?<![\d,.])\d{1,3}(?:,\d{3})+(?![\d,])/g) || [])
      .map(h => h.replace(/,/g, '')).filter(s => +s % 100 !== 0 && +s % 1000 !== 999 && !obviouslyFake(s));
    return hits.length ? [i + 1] : [];
  });
}
