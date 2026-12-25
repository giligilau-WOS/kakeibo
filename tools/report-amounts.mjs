// 驗收報告（reports/*.md）的金額掃描：報告只寫項目、結果、版本，不寫金額；沒有千分位的寫法也擋。
// 回傳 ['行號 命中的字', …]。沒有單位的純數字（項數、版本、種子）不擋，寫報告的人要自己注意。
export function reportAmounts(text) {
  return text.split('\n').flatMap((line, i) => {
    const hits = line.match(/\d[\d,.]*\s*(?:元|圓|塊|萬|千元)|(?:NT)?\$\s?\d+|(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g);
    return hits ? [`${i + 1} ${hits.join(' ')}`] : [];
  });
}
