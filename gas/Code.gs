/**
 * ほぺマスのスプシ用の入力フォーム（Google Apps Script）。
 * スプシの「拡張機能 → Apps Script」に、このファイル（Code.gs）と CardForm.html を貼って使う。
 * 手順は docs/SHEET_FORM.md。
 *
 * 入れる先は supMaster。列は「見出しの名前」で探して入れるので、列の並びを変えても壊れない。
 * 数式が入っている列は、フォームの値ではなく1つ上の行の数式をそのまま写す。
 */

var SUP_SHEET = 'supMaster';

/** スプシを開いたときにメニューを足す */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ほぺマス入力')
    .addItem('サポカを足す', 'openCardForm')
    .addToUi();
}

function openCardForm() {
  var html = HtmlService.createHtmlOutputFromFile('CardForm').setWidth(1000).setHeight(760);
  SpreadsheetApp.getUi().showModalDialog(html, 'サポカを足す');
}

/** 見出しと全部の行を読む（日付は yyyy-MM-dd の文字にする） */
function readSup_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SUP_SHEET);
  if (!sheet) throw new Error('「' + SUP_SHEET + '」のタブが見つかりません');
  var tz = ss.getSpreadsheetTimeZone();
  var lastCol = sheet.getLastColumn();
  var lastRow = sheet.getLastRow();
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  // 中身のある最後の行（サポカ名か id が入っている行）
  var nameCol = headers.indexOf('サポカ名');
  var last = 1;
  for (var r = values.length - 1; r >= 1; r--) {
    var hasName = nameCol >= 0 && String(values[r][nameCol]).trim() !== '';
    if (hasName || String(values[r][0]).trim() !== '') { last = r + 1; break; }
  }
  var rows = [];
  for (var i = 1; i < last; i++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var v = values[i][c];
      if (v instanceof Date) v = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      obj[headers[c]] = v;
    }
    rows.push(obj);
  }
  return { sheet: sheet, headers: headers, rows: rows, lastDataRow: last, lastCol: lastCol };
}

/** フォームが最初に呼ぶ: 見出し・今ある行・数式の列・気づいた問題 */
function getFormData() {
  var d = readSup_();
  var problems = [];
  if (d.headers[0] !== 'id') {
    problems.push('A1 の見出しが「' + d.headers[0] + '」になっています。「id」に直してから使ってください（id が無いと、みんなの所持状況がカードと結び付かなくなります）。');
  }
  if (d.headers.indexOf('サポカ名') < 0) problems.push('「サポカ名」の列が見つかりません。');
  var seen = {};
  d.headers.forEach(function (h) {
    if (h === '') return;
    if (seen[h]) problems.push('見出し「' + h + '」が2つあります。');
    seen[h] = true;
  });
  // 最後の行に数式が入っている列（フォームでは入力させず、数式を写す）
  var formulaCols = [];
  if (d.lastDataRow >= 2) {
    var f = d.sheet.getRange(d.lastDataRow, 1, 1, d.lastCol).getFormulas()[0];
    for (var c = 0; c < f.length; c++) if (f[c]) formulaCols.push(d.headers[c]);
  }
  return { headers: d.headers, rows: d.rows, formulaCols: formulaCols, problems: problems };
}

/** フォームの「この内容で入れる」: 1行足す。card は { 見出し: 値 } */
function addCard(card) {
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var d = readSup_();
    if (d.headers[0] !== 'id') throw new Error('A1 の見出しが「id」ではありません。直してからもう一度押してください。');
    var name = String(card['サポカ名'] || '').trim();
    if (!name) throw new Error('サポカ名が空です。');
    var maxId = 0;
    d.rows.forEach(function (r) {
      if (String(r['サポカ名']).trim() === name) throw new Error('「' + name + '」はもう入っています（id ' + r['id'] + '）。');
      var n = Number(r['id']);
      if (n > maxId) maxId = n;
    });
    var newId = maxId + 1;
    var newRow = d.lastDataRow + 1;
    var sheet = d.sheet;
    if (newRow > sheet.getMaxRows()) sheet.insertRowAfter(sheet.getMaxRows());
    var prev = sheet.getRange(d.lastDataRow, 1, 1, d.lastCol);
    var target = sheet.getRange(newRow, 1, 1, d.lastCol);
    // 見た目と入力規則は1つ上の行と同じに
    if (d.lastDataRow >= 2) {
      prev.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      prev.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    }
    var formulas = d.lastDataRow >= 2 ? prev.getFormulasR1C1()[0] : [];
    var out = [];
    for (var c = 0; c < d.headers.length; c++) {
      var h = d.headers[c];
      var v = '';
      if (h === 'id') v = newId;
      else if (formulas[c]) v = formulas[c];
      else if (card.hasOwnProperty(h)) v = card[h];
      if (h === '登場日' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        var p = v.split('-');
        v = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
      }
      out.push(v);
    }
    target.setValues([out]);
    // 数式の列は R1C1 で入れ直す（setValues でも数式になるが、相対参照を確実にするため）
    for (var k = 0; k < formulas.length; k++) {
      if (formulas[k]) sheet.getRange(newRow, k + 1).setFormulaR1C1(formulas[k]);
    }
    SpreadsheetApp.flush();
    sheet.setActiveRange(sheet.getRange(newRow, 1, 1, Math.min(6, d.lastCol)));
    return { id: newId, row: newRow, name: name };
  } finally {
    lock.releaseLock();
  }
}
