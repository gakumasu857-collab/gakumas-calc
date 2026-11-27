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

/* ============================================================
 * 1回だけの片付け（メニュー「メモを片付ける」。何度押してもよい）
 * - 「アプデ方法」を今の手順（フォーム＋自動更新）に書き直す。前の中身は「アプデ方法（旧）」として残す
 * - 「入力用めも」（手で入れていたころの手順）は「入力用めも（旧）」に名前を変えて一番右へ
 * - supSearch の略称で、日付に化けているマス（「1-2」→ 2026/1/2）を文字に戻す
 * ============================================================ */
function tidyNotes() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var done = [];
  var lines = [
    ['ほぺマスの更新のしかた（2026-11 から）'],
    [''],
    ['1. 新しいサポカ', 'メニュー「ほぺマス入力 → サポカを足す」。似たサポカから写して、名前・前イベ名・写っているアイドルを入れる'],
    ['2. 新しいPアイドル', 'メニュー「ほぺマス入力 → Pアイドルを足す」。同じアイドル・同じレアリティなら成長タグは選ぶだけ'],
    ['3. 画像', 'ドライブの画像フォルダに入れる（サポカ＝カード名、前イベ＝前イベ名、Pアイドル＝固有スキル名 のファイル名）'],
    ['4. 反映', '何もしなくても毎日 朝4時にサイトへ出る。すぐ出したいときは GitHub の Actions で「Run workflow」（docs/AUTO_UPDATE.md）'],
    [''],
    ['気をつけること'],
    ['・supMaster / pidleName の A1 は「id」のまま。id は消さない・変えない（みんなの所持状況がずれる）'],
    ['・supMaster の「検索ワード」と supSearch の「呼び名」は数式の列。手で書かない（略称とアイドルは supSearch の C〜O 列）'],
    ['・夜中の4時ごろに書きかけだと、そのまま出る'],
    ['・アビリティの名前を新しく作ったとき・名前を変えたときは Claude に言う（サイト側の作業が要る）'],
    ['・タブの色: 青＝サイトが読む / 緑＝それを助ける / 灰＝メモ。タブの名前は変えない'],
    [''],
    ['数字を直すだけのとき（効果量・発動回数・Pアイドルの数値など）', 'そのままスプシを直せば、次の朝4時に出る'],
  ];
  var cur = ss.getSheetByName('アプデ方法');
  var already = cur && String(cur.getRange(1, 1).getValue()).indexOf('ほぺマスの更新のしかた') === 0;
  if (!already) {
    if (cur) { cur.setName('アプデ方法（旧）'); cur.setTabColor('#94a3b8'); }
    var s = ss.insertSheet('アプデ方法');
    s.getRange(1, 1, lines.length, 2).setValues(lines.map(function (l) { return [l[0], l[1] || '']; }));
    s.getRange(1, 1).setFontSize(14).setFontWeight('bold');
    s.getRange(8, 1).setFontWeight('bold');
    s.getRange(3, 1, 4, 1).setFontWeight('bold');
    s.setColumnWidth(1, 260); s.setColumnWidth(2, 760);
    s.getRange(1, 1, lines.length, 2).setWrap(true).setVerticalAlignment('top');
    s.setTabColor('#94a3b8');
    done.push('「アプデ方法」を今の手順に書き直した（前のものは「アプデ方法（旧）」）');
  }
  var memo = ss.getSheetByName('入力用めも');
  if (memo) { memo.setName('入力用めも（旧）'); done.push('「入力用めも」を「入力用めも（旧）」にした'); }
  // 並び: メモ類を右へ（アプデ方法 → メモ → 旧のもの）
  ['アプデ方法', 'メモ', 'アプデ方法（旧）', '入力用めも（旧）'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh) { ss.setActiveSheet(sh); ss.moveActiveSheet(ss.getSheets().length); }
  });
  // 略称の日付化け
  var se = ss.getSheetByName(SEARCH_SHEET);
  if (se && se.getLastRow() >= 2) {
    var rng = se.getRange(2, SEARCH_NICK_COL, se.getLastRow() - 1, SEARCH_NICK_N);
    var vals = rng.getValues(), fixed = 0;
    for (var r = 0; r < vals.length; r++) for (var c = 0; c < vals[r].length; c++) {
      var v = vals[r][c];
      if (v instanceof Date) {
        se.getRange(r + 2, SEARCH_NICK_COL + c).setNumberFormat('@').setValue(Utilities.formatDate(v, ss.getSpreadsheetTimeZone(), 'M-d'));
        fixed++;
      }
    }
    if (fixed) done.push('supSearch の略称で日付に化けていた ' + fixed + ' マスを文字に戻した');
  }
  var sup = ss.getSheetByName(SUP_SHEET);
  if (sup) ss.setActiveSheet(sup);
  ss.toast(done.length ? done.join(' ／ ') : '直すところはありませんでした', 'メモを片付ける', 15);
  return done;
}
