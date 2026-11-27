/**
 * ほぺマスのスプシ用の入力フォーム（Google Apps Script）。
 * スプシの「拡張機能 → Apps Script」に、このファイル（Code.gs）と CardForm.html を貼って使う。
 * 手順は docs/SHEET_FORM.md。
 *
 * サポカを足す:
 * - supMaster の一番下に1行足す。列は「見出しの名前」で探すので、列の並びを変えても壊れない。
 * - 数式で埋まっている列（検索ワード＝2行目の ArrayFormula が下まで埋める列など）には何も書かない
 *   （書くと数式が止まって列ごと壊れる）。
 * - 検索ワードは supMaster の中で作る（2026-11-27 に作り直し）: 「略称」「登場アイドル」の列（カンマ区切り）に入れると、
 *   「検索ワード」の列が 前イベ名,略称,登場アイドル を数式でつなぐ。以前の supSearch タブ（名前で突き合わせる別表）はやめた。
 */

var SUP_SHEET = 'supMaster';
/** 検索ワードの元になる supMaster の列（カンマ区切り） */
var NICK_HEADER = '略称', IDOL_HEADER = '登場アイドル';

/** スプシを開いたときにメニューを足す */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ほぺマス入力')
    .addItem('サポカを足す', 'openCardForm')
    .addItem('Pアイドルを足す', 'openPIdolForm')
    .addItem('アビリティの効果量を足す・直す', 'openAbilityForm')
    .addItem('プロデュースを足す', 'openSetForm')
    .addSeparator()
    .addItem('点検する', 'checkSheet')
    .addItem('スプシを整える', 'tidySheet')
    .addItem('（1回だけ）作り直す', 'migrateStructure')
    .addToUi();
}

function openCardForm() {
  var html = HtmlService.createHtmlOutputFromFile('CardForm').setWidth(1000).setHeight(760);
  SpreadsheetApp.getUi().showModalDialog(html, 'サポカを足す');
}

/** 下まで自動で埋める数式か（この列には値を書かない） */
function isSpillFormula_(f) {
  return /^=\s*(ARRAYFORMULA|BYROW|BYCOL|MAP|QUERY|FILTER|IFERROR\s*\(\s*ARRAYFORMULA|IFNA\s*\(\s*ARRAYFORMULA)/i.test(String(f || ''));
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
  // 数式の列: 2行目が「下まで埋める数式」の列と、最後の行に数式が入っている列
  var spillCols = [], formulaCols = [];
  if (last >= 2) {
    var f2 = sheet.getRange(2, 1, 1, lastCol).getFormulas()[0];
    var fl = sheet.getRange(last, 1, 1, lastCol).getFormulas()[0];
    for (var k = 0; k < lastCol; k++) {
      if (isSpillFormula_(f2[k])) spillCols.push(headers[k]);
      else if (fl[k]) formulaCols.push(headers[k]);
    }
  }
  return { ss: ss, sheet: sheet, headers: headers, rows: rows, lastDataRow: last, lastCol: lastCol, spillCols: spillCols, formulaCols: formulaCols };
}

/** 登場アイドルの欄に今入っている名前（多い順）と、アイドルの正式な名前（idleTypes） */
function readSearch_(d) {
  var people = {};
  d.rows.forEach(function (r) {
    String(r[IDOL_HEADER] == null ? '' : r[IDOL_HEADER]).split(',').forEach(function (c) { c = c.trim(); if (c) people[c] = (people[c] || 0) + 1; });
  });
  var idols = [];
  var it = d.ss.getSheetByName('idleTypes');
  if (it && it.getLastRow() >= 2) {
    idols = it.getRange(2, 1, it.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); }).filter(String);
  }
  var list = Object.keys(people).sort(function (a, b) { return people[b] - people[a]; }).map(function (n) { return { name: n, count: people[n] }; });
  return { exists: d.headers.indexOf(NICK_HEADER) >= 0 && d.headers.indexOf(IDOL_HEADER) >= 0, people: list, idols: idols };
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
  return {
    headers: d.headers,
    rows: d.rows,
    formulaCols: d.formulaCols.concat(d.spillCols),
    spillCols: d.spillCols,
    search: readSearch_(d),
    problems: problems,
  };
}

/**
 * フォームの「この内容で入れる」: supMaster の一番下に1行足す。card は { 見出し: 値 }
 */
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
    // 1マスずつではなく、続いている列をまとめて書く。下まで埋める数式の列は飛ばす（触らない）
    var run = [], runStart = -1;
    var flush = function () {
      if (run.length) sheet.getRange(newRow, runStart + 1, 1, run.length).setValues([run]);
      run = []; runStart = -1;
    };
    for (var c = 0; c < d.headers.length; c++) {
      var h = d.headers[c];
      if (d.spillCols.indexOf(h) >= 0) { flush(); continue; }
      var v = '';
      if (h === 'id') v = newId;
      else if (formulas[c]) v = formulas[c];
      else if (card.hasOwnProperty(h)) v = card[h];
      if (h === '登場日' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        var p = v.split('-');
        v = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
      }
      if (runStart < 0) runStart = c;
      run.push(v);
    }
    flush();
    for (var k = 0; k < formulas.length; k++) {
      if (formulas[k] && d.spillCols.indexOf(d.headers[k]) < 0) sheet.getRange(newRow, k + 1).setFormulaR1C1(formulas[k]);
    }

    SpreadsheetApp.flush();
    sheet.setActiveRange(sheet.getRange(newRow, 1, 1, Math.min(6, d.lastCol)));
    return { id: newId, row: newRow, name: name };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
 * スプシを整える（メニューから。何度押してもよい）
 * - 見出しの行を固定する（スクロールしても見出しが見える）
 * - タブに色を付ける（青＝サイトが読むタブ / 緑＝それを助けるタブ / 灰＝メモ）
 * - タブを並べ直す（よく触る順）
 * - 空のタブを消す
 * - おすすめプランの区切りを「,」にそろえる
 * - supMaster の見出しの行に「変えると警告」を付ける（A1 が id でなくなる事故の防止）
 * ============================================================ */
var TAB_ORDER = [
  'supMaster', 'pidleName', 'pidleStatus', 'idleTypes',
  'abilityValues', 'abilityNames', 'abilityEvolutions',
  'abilityCountsHIF', 'abilityCountsNIA', 'abilityCountsHajime',
  'scheduleHIF', 'scheduleNIA', 'scheduleHajime',
  'supID', 'アプデ方法',
];
/** サイトが読むタブ（wrangler.toml の SHEET_TABS と同じ） */
var APP_TABS = ['supMaster', 'abilityValues', 'pidleName', 'pidleStatus', 'idleTypes', 'abilityCountsHIF', 'abilityCountsNIA', 'abilityCountsHajime', 'scheduleHIF', 'scheduleNIA', 'scheduleHajime', 'abilityEvolutions'];
var HELPER_TABS = ['abilityNames', 'supID'];

function tidySheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var done = [];

  // 空のタブを消す（中身が1マスも無いものだけ）
  ss.getSheets().forEach(function (s) {
    if (ss.getSheets().length > 1 && s.getLastRow() === 0 && s.getLastColumn() === 0 && TAB_ORDER.indexOf(s.getName()) < 0) {
      done.push('空のタブ「' + s.getName() + '」を消した');
      ss.deleteSheet(s);
    }
  });

  // 見出しの固定と色
  ss.getSheets().forEach(function (s) {
    var n = s.getName();
    var two = /^(abilityCounts|schedule)/.test(n);
    if (APP_TABS.indexOf(n) >= 0 || HELPER_TABS.indexOf(n) >= 0) {
      var rows = two ? 2 : 1;
      if (s.getFrozenRows() < rows) { s.setFrozenRows(rows); done.push(n + ': 見出しを固定'); }
      if (two && s.getFrozenColumns() < 1) s.setFrozenColumns(1);
    }
    var color = APP_TABS.indexOf(n) >= 0 ? '#2563eb' : HELPER_TABS.indexOf(n) >= 0 ? '#16a34a' : '#94a3b8';
    if (s.getTabColor() !== color) s.setTabColor(color);
  });

  // 並べ直す
  var pos = 1;
  TAB_ORDER.forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (!s) return;
    if (s.getIndex() !== pos) { ss.setActiveSheet(s); ss.moveActiveSheet(pos); }
    pos++;
  });

  // おすすめプランの区切りを「,」に
  var sup = ss.getSheetByName(SUP_SHEET);
  if (sup) {
    var headers = sup.getRange(1, 1, 1, sup.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var col = headers.indexOf('おすすめプラン');
    if (col >= 0 && sup.getLastRow() >= 2) {
      var range = sup.getRange(2, col + 1, sup.getLastRow() - 1, 1);
      var vals = range.getValues();
      var fixed = 0;
      for (var i = 0; i < vals.length; i++) {
        var v = String(vals[i][0]);
        var nv = v.split(/[,、.．，]/).map(function (x) { return x.trim(); }).filter(String).join(',');
        if (nv !== v) { sup.getRange(i + 2, col + 1).setValue(nv); fixed++; }
      }
      if (fixed) done.push('おすすめプランの区切りを ' + fixed + ' 行そろえた');
    }
    // 見出しの行に警告（すでに付いていれば何もしない）
    var has = sup.getProtections(SpreadsheetApp.ProtectionType.RANGE).some(function (p) { return p.getDescription() === 'hopemasu-header'; });
    if (!has) {
      sup.getRange(1, 1, 1, sup.getMaxColumns()).protect().setDescription('hopemasu-header').setWarningOnly(true);
      done.push('supMaster の見出しの行に、変えるときの警告を付けた');
    }
    ss.setActiveSheet(sup);
  }
  // 表記のゆれ・ごみ（Ability.gs）
  done = done.concat(tidyMore_(ss));
  if (sup) ss.setActiveSheet(sup);
  ss.toast(done.length ? done.join(' ／ ') : '直すところはありませんでした', 'スプシを整える', 20);
  return done;
}
