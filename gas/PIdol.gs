/**
 * Pアイドルを足すフォーム（PIdolForm.html）のスプシ側。
 * - pidleName の一番下に1行（id は自動。2行目の数式が埋める列＝名前カード名 には書かない）
 * - 成長タグを新しく作るときは pidleStatus の一番下に段階の行を足す
 * - 新しいアイドルのときは idleTypes に1行
 */
var PN_SHEET = 'pidleName', PS_SHEET = 'pidleStatus', IT_SHEET = 'idleTypes';

function openPIdolForm() {
  var html = HtmlService.createHtmlOutputFromFile('PIdolForm').setWidth(1000).setHeight(760);
  SpreadsheetApp.getUi().showModalDialog(html, 'Pアイドルを足す');
}

/** 見出しつきの表を読む（中身のある最後の行まで）。spill＝2行目の数式が下まで埋める列 */
function readTable_(sheet) {
  var lastCol = sheet.getLastColumn();
  var values = sheet.getRange(1, 1, sheet.getLastRow(), lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var last = 1;
  for (var r = values.length - 1; r >= 1; r--) {
    if (values[r].some(function (c) { return String(c).trim() !== ''; })) { last = r + 1; break; }
  }
  var spill = [];
  if (last >= 2) {
    var f2 = sheet.getRange(2, 1, 1, lastCol).getFormulas()[0];
    for (var k = 0; k < lastCol; k++) if (isSpillFormula_(f2[k])) spill.push(headers[k]);
  }
  return { sheet: sheet, headers: headers, rows: values.slice(1, last), lastDataRow: last, lastCol: lastCol, spill: spill };
}

/** 一番下に1行足す（見出しの名前で入れる。spill の列は触らない。見た目は1つ上の行と同じ） */
function appendByHeader_(t, obj) {
  var sheet = t.sheet, newRow = t.lastDataRow + 1;
  if (newRow > sheet.getMaxRows()) sheet.insertRowAfter(sheet.getMaxRows());
  if (t.lastDataRow >= 2) {
    sheet.getRange(t.lastDataRow, 1, 1, t.lastCol).copyTo(sheet.getRange(newRow, 1, 1, t.lastCol), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    sheet.getRange(t.lastDataRow, 1, 1, t.lastCol).copyTo(sheet.getRange(newRow, 1, 1, t.lastCol), SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  }
  var run = [], start = -1;
  var flush = function () { if (run.length) sheet.getRange(newRow, start + 1, 1, run.length).setValues([run]); run = []; start = -1; };
  for (var c = 0; c < t.headers.length; c++) {
    var h = t.headers[c];
    if (t.spill.indexOf(h) >= 0) { flush(); continue; }
    if (start < 0) start = c;
    run.push(obj.hasOwnProperty(h) ? obj[h] : '');
  }
  flush();
  t.lastDataRow = newRow;
  return newRow;
}

function getPIdolData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var pn = readTable_(ss.getSheetByName(PN_SHEET));
  var ps = readTable_(ss.getSheetByName(PS_SHEET));
  var it = readTable_(ss.getSheetByName(IT_SHEET));
  var problems = [];
  if (pn.headers[0] !== 'id') problems.push('pidleName の A1 の見出しが「' + pn.headers[0] + '」になっています。「id」に直してから使ってください。');
  ['名前', 'カード名', '固有スキル名', 'レアリティ', 'プラン', 'おすすめ効果', '成長タグ'].forEach(function (h) {
    if (pn.headers.indexOf(h) < 0) problems.push('pidleName に「' + h + '」の列が見つかりません。');
  });
  return {
    nameHeaders: pn.headers, names: pn.rows,
    statusHeaders: ps.headers, status: ps.rows,
    typeHeaders: it.headers, types: it.rows,
    problems: problems,
  };
}

/**
 * p = { card: {名前, カード名, 固有スキル名, レアリティ, プラン, おすすめ効果, 成長タグ},
 *       newTagRows: null | [[段階, 数…]]（成長タグを新しく作るとき。成長タグの列は入れない）,
 *       newIdol: null | { 見出し: 値 }（idleTypes に足す行） }
 */
function addPIdol(p) {
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var pn = readTable_(ss.getSheetByName(PN_SHEET));
    var ps = readTable_(ss.getSheetByName(PS_SHEET));
    var it = readTable_(ss.getSheetByName(IT_SHEET));
    if (pn.headers[0] !== 'id') throw new Error('pidleName の A1 が「id」ではありません。');
    var card = p.card || {};
    var idol = String(card['名前'] || '').trim(), cname = String(card['カード名'] || '').trim(), tag = String(card['成長タグ'] || '').trim();
    if (!idol || !cname || !tag) throw new Error('名前・カード名・成長タグが空です。');
    var iName = pn.headers.indexOf('名前'), iCard = pn.headers.indexOf('カード名');
    var maxId = 0;
    pn.rows.forEach(function (r) {
      if (String(r[iName]).trim() === idol && String(r[iCard]).trim() === cname) throw new Error(idol + '「' + cname + '」はもう入っています（id ' + r[0] + '）。');
      if (Number(r[0]) > maxId) maxId = Number(r[0]);
    });
    var tagExists = ps.rows.some(function (r) { return String(r[0]).trim() === tag; });
    if (!tagExists && !(p.newTagRows && p.newTagRows.length)) throw new Error('成長タグ「' + tag + '」が pidleStatus にありません。');
    if (tagExists && p.newTagRows && p.newTagRows.length) throw new Error('成長タグ「' + tag + '」はもうあります。別の名前にしてください。');

    var out = { id: maxId + 1, name: idol + '「' + cname + '」', statusRows: 0, idolRow: null };
    // 新しいアイドル
    if (p.newIdol) {
      var known = it.rows.some(function (r) { return String(r[0]).trim() === idol; });
      if (!known) out.idolRow = appendByHeader_(it, p.newIdol);
    }
    // 新しい成長タグ
    if (!tagExists) {
      p.newTagRows.forEach(function (row) {
        var obj = {};
        obj[ps.headers[0]] = tag;
        for (var c = 1; c < ps.headers.length; c++) obj[ps.headers[c]] = row[c - 1] === undefined || row[c - 1] === null ? '' : row[c - 1];
        appendByHeader_(ps, obj);
        out.statusRows++;
      });
    }
    var rec = {};
    pn.headers.forEach(function (h) { if (card.hasOwnProperty(h)) rec[h] = card[h]; });
    rec['id'] = out.id;
    out.row = appendByHeader_(pn, rec);
    SpreadsheetApp.flush();
    pn.sheet.setActiveRange(pn.sheet.getRange(out.row, 1, 1, Math.min(7, pn.lastCol)));
    return out;
  } finally {
    lock.releaseLock();
  }
}
