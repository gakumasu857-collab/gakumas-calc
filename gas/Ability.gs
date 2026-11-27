/**
 * アビリティの効果量（abilityValues / abilityNames）を足す・直すフォーム、
 * プロデュース（発動回数とスケジュールの列）を足すフォーム、スプシの点検。
 * readTable_ / isSpillFormula_ は PIdol.gs / Code.gs のものを使う。
 */
var AV_SHEET = 'abilityValues', AN_SHEET = 'abilityNames';
var SCENARIOS = [
  { key: 'HIF', label: 'H.I.F', counts: 'abilityCountsHIF', schedule: 'scheduleHIF' },
  { key: 'NIA', label: 'N.I.A', counts: 'abilityCountsNIA', schedule: 'scheduleNIA' },
  { key: 'Hajime', label: '初', counts: 'abilityCountsHajime', schedule: 'scheduleHajime' },
];

function openAbilityForm() {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('AbilityForm').setWidth(900).setHeight(680), 'アビリティの効果量');
}
function openSetForm() {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('SetForm').setWidth(700).setHeight(520), 'プロデュースを足す');
}

/** 効果量の列（level1, level2, …）の位置 */
function levelCols_(headers) {
  var out = [];
  headers.forEach(function (h, i) { if (/^level\d+$/i.test(h)) out.push(i); });
  return out;
}

function getAbilityData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var av = readTable_(ss.getSheetByName(AV_SHEET));
  var an = readTable_(ss.getSheetByName(AN_SHEET));
  return {
    headers: av.headers, rows: av.rows, levels: levelCols_(av.headers),
    nameCol: av.headers.indexOf('アビリティ名'), rarityCol: av.headers.indexOf('レアリティ'),
    names: an.rows.map(function (r) { return [String(r[0]).trim(), String(r[1] === undefined ? '' : r[1]).trim()]; }),
  };
}

/**
 * p = { name, isNew, tag（新しい名前のときだけ使う）, rows: { レアリティ: [level1..] } }
 * 今ある行は数字を入れ替え、無いレアリティの行は足す（そのレアリティのまとまりの「何もなし」の上）。
 */
function saveAbility(p) {
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var name = String(p.name || '').trim();
    if (!name) throw new Error('アビリティ名が空です。');
    var out = { name: name, updated: 0, added: 0, nameAdded: false };
    var rarities = Object.keys(p.rows || {});
    rarities.forEach(function (rar) {
      var vals = p.rows[rar];
      if (!vals || vals.every(function (v) { return v === '' || v === null || v === undefined; })) return;
      var av = readTable_(ss.getSheetByName(AV_SHEET));
      var lv = levelCols_(av.headers), iN = av.headers.indexOf('アビリティ名'), iR = av.headers.indexOf('レアリティ');
      var line = vals.slice(0, lv.length).map(function (v) { return v === null || v === undefined ? '' : v; });
      while (line.length < lv.length) line.push('');
      // 表はレアリティごとにまとまっている。同じレアリティの「何もなし」の上（無ければそのレアリティの最後の行の下）に入れる
      var found = -1, nothing = -1, lastRar = -1;
      av.rows.forEach(function (r, i) {
        var n = String(r[iN]).trim(), rr = String(r[iR]).trim();
        if (n === name && rr === rar) found = i;
        if (rr === rar) { lastRar = i; if (n === '何もなし') nothing = i; }
      });
      var sheet = av.sheet, rowNo;
      if (found >= 0) {
        rowNo = found + 2;
        out.updated++;
      } else {
        var after = nothing >= 0 ? nothing + 1 : (lastRar >= 0 ? lastRar + 2 : av.lastDataRow);
        sheet.insertRowAfter(after);
        rowNo = after + 1;
        sheet.getRange(after, 1, 1, av.lastCol).copyTo(sheet.getRange(rowNo, 1, 1, av.lastCol), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
        sheet.getRange(rowNo, iN + 1).setValue(name);
        sheet.getRange(rowNo, iR + 1).setValue(rar);
        out.added++;
      }
      // level の列は続いているので、まとめて書く
      sheet.getRange(rowNo, lv[0] + 1, 1, lv.length).setValues([line]);
    });
    var an = readTable_(ss.getSheetByName(AN_SHEET));
    if (!an.rows.some(function (r) { return String(r[0]).trim() === name; })) {
      var s = an.sheet, row = an.lastDataRow + 1;
      // 「何もなし」が最後にあれば、その上に入れる
      var lastName = String(an.rows[an.rows.length - 1][0]).trim();
      if (lastName === '何もなし') { s.insertRowBefore(an.lastDataRow); row = an.lastDataRow; }
      s.getRange(row, 1, 1, 2).setValues([[name, String(p.tag || '').trim()]]);
      out.nameAdded = true;
    }
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- プロデュースを足す（発動回数とスケジュールに列を足す） ---------------- */
function getSetData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return SCENARIOS.map(function (sc) {
    var c = ss.getSheetByName(sc.counts);
    var head = c.getRange(1, 1, 2, c.getLastColumn()).getValues();
    var sets = [];
    for (var i = 1; i < head[0].length; i++) if (String(head[1][i]).trim() !== '') sets.push({ col: i + 1, plan: String(head[0][i]).trim(), name: String(head[1][i]).trim() });
    return { key: sc.key, label: sc.label, sets: sets };
  });
}

/** p = { scenario: 'HIF', fromCol: 発動回数タブでの写す元の列, plan, name } */
function addSet(p) {
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sc = SCENARIOS.filter(function (s) { return s.key === p.scenario; })[0];
    if (!sc) throw new Error('シナリオが選ばれていません。');
    var name = String(p.name || '').trim(), plan = String(p.plan || '').trim();
    if (!name || !plan) throw new Error('プランと名前を入れてください。');
    var c = ss.getSheetByName(sc.counts), s = ss.getSheetByName(sc.schedule);
    var ch = c.getRange(1, 1, 2, c.getLastColumn()).getValues();
    for (var i = 1; i < ch[0].length; i++) {
      if (String(ch[0][i]).trim() === plan && String(ch[1][i]).trim() === name) throw new Error(plan + '「' + name + '」はもうあります。');
    }
    var srcPlan = String(ch[0][p.fromCol - 1]).trim(), srcName = String(ch[1][p.fromCol - 1]).trim();
    // スケジュールのタブは「プラン＋名前」が同じ列を探す（列の位置は1つずれているが、名前で合わせる）
    var sh = s.getRange(1, 1, 2, s.getLastColumn()).getValues(), sFrom = -1;
    for (var k = 0; k < sh[0].length; k++) if (String(sh[0][k]).trim() === srcPlan && String(sh[1][k]).trim() === srcName) { sFrom = k + 1; break; }
    if (sFrom < 0) throw new Error(sc.schedule + ' に、写す元の列（' + srcPlan + '「' + srcName + '」）が見つかりません。');
    var copyCol = function (sheet, from) {
      var to = sheet.getLastColumn() + 1;
      if (to > sheet.getMaxColumns()) sheet.insertColumnAfter(sheet.getMaxColumns());
      var rows = sheet.getLastRow();
      sheet.getRange(1, from, rows, 1).copyTo(sheet.getRange(1, to, rows, 1));
      sheet.getRange(1, to, 2, 1).setValues([[plan], [name]]);
      return to;
    };
    var out = { countsCol: copyCol(c, p.fromCol), scheduleCol: copyCol(s, sFrom), name: plan + '「' + name + '」', counts: sc.counts, schedule: sc.schedule };
    SpreadsheetApp.flush();
    ss.setActiveSheet(c);
    c.setActiveRange(c.getRange(1, out.countsCol, 2, 1));
    return out;
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- 点検（何も変えない。おかしいところを一覧にする） ---------------- */
function kanaKey_(s) {
  return String(s).replace(/[\s　]/g, '').replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); }).replace(/﨑/g, '崎');
}

function checkSheetList_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = [];
  var t = function (n) { return readTable_(ss.getSheetByName(n)); };
  var sup = t('supMaster'), av = t(AV_SHEET), an = t(AN_SHEET), pn = t('pidleName'), ps = t('pidleStatus'), it = t('idleTypes'), se = t('supSearch');
  var H = function (tb, h) { return tb.headers.indexOf(h); };
  // id
  [['supMaster', sup], ['pidleName', pn]].forEach(function (x) {
    if (x[1].headers[0] !== 'id') out.push(x[0] + ': A1 が「id」ではありません（今は「' + x[1].headers[0] + '」）');
    var seen = {};
    x[1].rows.forEach(function (r, i) {
      var v = r[0];
      if (!(Number(v) > 0)) out.push(x[0] + ' ' + (i + 2) + '行目: id が空か数字ではありません');
      else if (seen[v]) out.push(x[0] + ' ' + (i + 2) + '行目: id ' + v + ' が ' + seen[v] + '行目と同じです');
      else seen[v] = i + 2;
    });
  });
  // サポカのアビリティに効果量の行があるか（名前×レアリティ）
  var key = {};
  av.rows.forEach(function (r) { key[String(r[H(av, 'アビリティ名')]).trim() + '|' + String(r[H(av, 'レアリティ')]).trim()] = true; });
  var iRar = H(sup, 'レアリティ'), iName = H(sup, 'サポカ名');
  var miss = {};
  sup.rows.forEach(function (r) {
    for (var n = 1; n <= 6; n++) {
      var a = String(r[H(sup, n + 'アビ')]).trim(), k = a + '|' + String(r[iRar]).trim();
      if (a && !key[k]) (miss[k] = miss[k] || []).push(String(r[iName]));
    }
  });
  Object.keys(miss).forEach(function (k) {
    var p = k.split('|');
    out.push('abilityValues に「' + p[0] + '」の ' + p[1] + ' の行がありません（使っているカード: ' + miss[k].slice(0, 3).join('、') + (miss[k].length > 3 ? ' ほか' : '') + '）');
  });
  // abilityValues の名前が abilityNames にあるか
  var names = {};
  an.rows.forEach(function (r, i) { var n = String(r[0]).trim(); if (n) { if (names[n]) out.push('abilityNames: 「' + n + '」が2回あります（' + names[n] + '行目と ' + (i + 2) + '行目）'); else names[n] = i + 2; } });
  var seenAv = {};
  av.rows.forEach(function (r) { var n = String(r[H(av, 'アビリティ名')]).trim(); if (n && !names[n] && !seenAv[n]) { seenAv[n] = 1; out.push('abilityNames に「' + n + '」がありません'); } });
  // 同じ名前のサポカ
  var cn = {};
  sup.rows.forEach(function (r, i) { var n = String(r[iName]).trim(); if (cn[n]) out.push('supMaster: 「' + n + '」が2回あります（' + cn[n] + '行目と ' + (i + 2) + '行目）'); else cn[n] = i + 2; });
  // 検索ワードの行（supSearch）
  var sn = {};
  se.rows.forEach(function (r) { var n = String(r[0]).trim(); if (n) sn[n] = true; });
  Object.keys(cn).forEach(function (n) { if (!sn[n]) out.push('supSearch に「' + n + '」の行がありません（検索ワードが空になります）'); });
  Object.keys(sn).forEach(function (n) { if (!cn[n]) out.push('supSearch の「' + n + '」は supMaster にありません（名前の書き方が違う？）'); });
  // Pアイドル
  var tags = {}, idols = {};
  ps.rows.forEach(function (r) { tags[String(r[0]).trim()] = true; });
  it.rows.forEach(function (r) { idols[String(r[0]).trim()] = true; });
  pn.rows.forEach(function (r, i) {
    var tg = String(r[H(pn, '成長タグ')]).trim(), id = String(r[H(pn, '名前')]).trim();
    if (!tags[tg]) out.push('pidleName ' + (i + 2) + '行目: 成長タグ「' + tg + '」が pidleStatus にありません');
    if (!idols[id]) out.push('pidleName ' + (i + 2) + '行目: アイドル「' + id + '」が idleTypes にありません');
  });
  // 発動回数とスケジュールの列がそろっているか、3つのタブで行の名前が同じか
  var rowNames = {};
  SCENARIOS.forEach(function (sc) {
    var c = ss.getSheetByName(sc.counts), s = ss.getSheetByName(sc.schedule);
    var ch = c.getRange(1, 1, 2, c.getLastColumn()).getValues(), sh = s.getRange(1, 1, 2, s.getLastColumn()).getValues();
    var a = [], b = [];
    for (var i = 1; i < ch[0].length; i++) if (String(ch[1][i]).trim()) a.push(String(ch[0][i]).trim() + '「' + String(ch[1][i]).trim() + '」');
    for (var k = 2; k < sh[0].length; k++) if (String(sh[1][k]).trim()) b.push(String(sh[0][k]).trim() + '「' + String(sh[1][k]).trim() + '」');
    if (a.join('|') !== b.join('|')) out.push(sc.counts + ' と ' + sc.schedule + ' で、プロデュースの列の並びが違います');
    rowNames[sc.counts] = c.getRange(3, 1, Math.max(1, c.getLastRow() - 2), 1).getValues().map(function (r) { return String(r[0]).trim(); }).filter(String);
  });
  var base = rowNames[SCENARIOS[0].counts];
  SCENARIOS.slice(1).forEach(function (sc) {
    var cur = rowNames[sc.counts];
    base.forEach(function (n) { if (cur.indexOf(n) < 0) out.push(sc.counts + ' に「' + n + '」の行がありません（' + SCENARIOS[0].counts + ' にはあります）'); });
    cur.forEach(function (n) { if (base.indexOf(n) < 0) out.push(SCENARIOS[0].counts + ' に「' + n + '」の行がありません（' + sc.counts + ' にはあります）'); });
  });
  return out;
}

function checkSheet() {
  var list = checkSheetList_();
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
  var body = list.length
    ? '<p style="font-weight:bold;color:#b91c1c">' + list.length + ' 件、気になるところがあります。</p><ol>' + list.map(function (x) { return '<li style="margin-bottom:6px">' + esc(x) + '</li>'; }).join('') + '</ol>'
    : '<p style="font-weight:bold;color:#047857">おかしいところは見つかりませんでした。</p>';
  var html = HtmlService.createHtmlOutput('<div style="font-family:Meiryo,sans-serif;font-size:13px;line-height:1.6">' + body + '<p style="color:#64748b;font-size:11px">点検は何も変えません。id・名前の重なり、効果量の行の抜け、検索ワードの行の抜け、成長タグ、発動回数とスケジュールの列を見ています。</p></div>').setWidth(760).setHeight(520);
  SpreadsheetApp.getUi().showModalDialog(html, '点検');
  return list;
}

/** 「スプシを整える」の続き（tidySheet から呼ぶ）: 表記のゆれとごみを直す。何をしたかの一覧を返す */
function tidyMore_(ss) {
  var done = [];
  var se = ss.getSheetByName('supSearch'), sup = ss.getSheetByName('supMaster'), it = ss.getSheetByName('idleTypes');
  if (se && sup && se.getLastRow() >= 2) {
    // アイドル名を idleTypes の書き方にそろえる（姫崎 → 姫﨑 など）
    var canon = {};
    if (it && it.getLastRow() >= 2) it.getRange(2, 1, it.getLastRow() - 1, 1).getValues().forEach(function (r) { var n = String(r[0]).trim(); if (n) canon[kanaKey_(n)] = n; });
    var rng = se.getRange(2, SEARCH_IDOL_COL, se.getLastRow() - 1, SEARCH_IDOL_N), v = rng.getValues(), fixed = 0;
    for (var r = 0; r < v.length; r++) for (var c = 0; c < v[r].length; c++) {
      var cur = String(v[r][c]).trim();
      if (cur && canon[kanaKey_(cur)] && canon[kanaKey_(cur)] !== cur) { v[r][c] = canon[kanaKey_(cur)]; fixed++; }
    }
    if (fixed) { rng.setValues(v); done.push('supSearch のアイドル名 ' + fixed + ' マスを idleTypes の書き方にそろえた'); }
    // supSearch のサポカ名が supMaster と少しだけ違うもの（空白・カタカナひらがな）を supMaster の名前に合わせる
    var supNames = sup.getRange(2, 2, sup.getLastRow() - 1, 1).getValues().map(function (x) { return String(x[0]).trim(); }).filter(String);
    var have = {};
    var sv = se.getRange(2, 1, se.getLastRow() - 1, 1).getValues();
    sv.forEach(function (x) { have[String(x[0]).trim()] = true; });
    var byKey = {};
    supNames.forEach(function (n) { if (!have[n]) (byKey[kanaKey_(n)] = byKey[kanaKey_(n)] || []).push(n); });
    for (var i = 0; i < sv.length; i++) {
      var n = String(sv[i][0]).trim();
      if (!n || supNames.indexOf(n) >= 0) continue;
      var cand = byKey[kanaKey_(n)];
      if (cand && cand.length === 1) { se.getRange(i + 2, 1).setValue(cand[0]); done.push('supSearch の「' + n + '」を「' + cand[0] + '」に直した'); }
    }
  }
  // abilityNames: 名前と tag の2列だけにする（右に残っていた貼り付けのごみを消す）、同じ名前の2回目を消す
  var an = ss.getSheetByName(AN_SHEET);
  if (an && an.getLastRow() >= 2) {
    if (an.getLastColumn() > 2) {
      var junk = an.getRange(1, 3, an.getLastRow(), an.getLastColumn() - 2);
      if (junk.getValues().some(function (row) { return row.some(function (c) { return String(c).trim() !== ''; }); })) { junk.clearContent(); done.push('abilityNames の3列目より右のごみを消した'); }
    }
    var names = an.getRange(2, 1, an.getLastRow() - 1, 1).getValues(), seen = {};
    for (var k = names.length - 1; k >= 0; k--) {
      var nm = String(names[k][0]).trim();
      if (!nm) continue;
      var first = -1;
      for (var m = 0; m < k; m++) if (String(names[m][0]).trim() === nm) { first = m; break; }
      if (first >= 0) { an.deleteRow(k + 2); done.push('abilityNames の「' + nm + '」の2回目を消した'); }
    }
  }
  return done;
}
