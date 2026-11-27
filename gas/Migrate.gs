/**
 * 2026-11-27 の作り直し（1回だけ動かした。何度動かしても同じ結果になるように書いてある）。
 * メニューには出していない。記録として残す。
 *
 * 1. 検索ワードを supMaster の中で作る形にする:
 *    「略称」「登場アイドル」の列（カンマ区切り）を「検索ワード」の左に足し、supSearch の中身を写す。
 *    「検索ワード」は 前イベ名,略称,登場アイドル をつなぐ数式（2行目の1つが下まで埋める）にする。
 *    supSearch タブは、写したあとで手で消す。
 * 2. 「姫﨑」→「姫崎」（オーナー: 姫崎が正しい）。idleTypes・pidleName（名前・成長タグ）・pidleStatus（成長タグ）・登場アイドル。
 * 3. 発動回数の行「カスタマイズ（6回まで）」→「カスタマイズ」（3つのタブでそろえる）。
 * 4. abilityEvolutions の「検索用結合」を、2行目の1つの数式にする（途中から数式・上は手入力、だった）。
 */
function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; }
  return s;
}

function migrateStructure() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var done = [];
  var sup = ss.getSheetByName('supMaster');
  var heads = function () { return sup.getRange(1, 1, 1, sup.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); }); };
  var h = heads();

  // ---- 1. 略称・登場アイドルの列
  var iW = h.indexOf('検索ワード');
  if (iW < 0) throw new Error('supMaster に「検索ワード」の列がありません');
  if (h.indexOf('略称') < 0) {
    sup.insertColumnsBefore(iW + 1, 2);
    sup.getRange(1, iW + 1, 1, 2).setValues([['略称', '登場アイドル']]);
    done.push('supMaster に「略称」「登場アイドル」の列を足した');
    h = heads();
  }
  var iNick = h.indexOf('略称'), iIdol = h.indexOf('登場アイドル'), iPre = h.indexOf('前イベ名'), iName = h.indexOf('サポカ名');
  iW = h.indexOf('検索ワード');
  var last = sup.getLastRow();
  var se = ss.getSheetByName('supSearch');
  if (se && se.getLastRow() >= 2) {
    var sv = se.getRange(2, 1, se.getLastRow() - 1, 15).getValues();
    var tz = ss.getSpreadsheetTimeZone();
    var cell = function (c) { return c instanceof Date ? Utilities.formatDate(c, tz, 'M-d') : String(c).trim(); };
    var map = {};
    sv.forEach(function (r) {
      var n = String(r[0]).trim();
      if (!n) return;
      map[n] = { nick: r.slice(2, 7).map(cell).filter(String).join(','), idol: r.slice(7, 15).map(cell).filter(String).join(',') };
    });
    var names = sup.getRange(2, iName + 1, last - 1, 1).getValues();
    var cur = sup.getRange(2, iNick + 1, last - 1, 2).getValues();
    var filled = 0;
    var out = names.map(function (r, k) {
      var m = map[String(r[0]).trim()];
      // もう入っている行は触らない（2回目に動かしても、あとから直した中身を上書きしない）
      if (String(cur[k][0]).trim() !== '' || String(cur[k][1]).trim() !== '' || !m) return [cur[k][0], cur[k][1]];
      filled++;
      return [m.nick, m.idol];
    });
    sup.getRange(2, iNick + 1, last - 1, 2).setNumberFormat('@').setValues(out);
    if (filled) done.push('supSearch から ' + filled + ' 行ぶんの略称・登場アイドルを写した');
  }
  // 検索ワードの数式（前イベ名,略称,登場アイドル。空のところは詰める）
  var P = colLetter_(iPre + 1), N = colLetter_(iNick + 1), I = colLetter_(iIdol + 1), B = colLetter_(iName + 1);
  var f = '=ARRAYFORMULA(IF(' + B + '2:' + B + '="",,REGEXREPLACE(REGEXREPLACE(' + P + '2:' + P + '&","&' + N + '2:' + N + '&","&' + I + '2:' + I + ',",+",","),"^,|,$","")))';
  if (sup.getRange(2, iW + 1).getFormula() !== f) {
    sup.getRange(2, iW + 1, sup.getMaxRows() - 1, 1).clearContent();
    sup.getRange(2, iW + 1).setFormula(f);
    done.push('「検索ワード」を、同じ行の 前イベ名・略称・登場アイドル をつなぐ数式にした');
  }

  // ---- 2. 姫﨑 → 姫崎
  var fixSaki = function (sheetName, col) {
    var s = ss.getSheetByName(sheetName);
    if (!s || s.getLastRow() < 2 || col < 1) return 0;
    var rng = s.getRange(2, col, s.getLastRow() - 1, 1), v = rng.getValues(), n = 0;
    // プルダウン（決まった言葉から選ぶ入力規則）があれば、その言葉も直す（直さないと新しい書き方が弾かれる）
    var rules = rng.getDataValidations(), ruleChanged = false;
    for (var q = 0; q < rules.length; q++) {
      var rule = rules[q][0];
      if (!rule || rule.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) continue;
      var cv = rule.getCriteriaValues(), list = cv[0];
      if (list.some(function (x) { return String(x).indexOf('﨑') >= 0; })) {
        rules[q][0] = rule.copy().requireValueInList(list.map(function (x) { return String(x).replace(/﨑/g, '崎'); }), cv[1] !== false).build();
        ruleChanged = true;
      }
    }
    if (ruleChanged) rng.setDataValidations(rules);
    for (var r = 0; r < v.length; r++) {
      var c = String(v[r][0]);
      if (c.indexOf('﨑') >= 0) { v[r][0] = c.replace(/﨑/g, '崎'); n++; }
    }
    if (n) rng.setValues(v);
    return n;
  };
  var headOf = function (sheetName, name) {
    var s = ss.getSheetByName(sheetName);
    if (!s) return 0;
    return s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); }).indexOf(name) + 1;
  };
  // 成長タグは pidleStatus を先に（pidleName の成長タグのプルダウンが pidleStatus を見ている場合のため）
  var saki = fixSaki('idleTypes', 1) + fixSaki('pidleStatus', headOf('pidleStatus', '成長タグ')) + fixSaki('pidleName', headOf('pidleName', '名前'))
    + fixSaki('pidleName', headOf('pidleName', '成長タグ')) + fixSaki('supMaster', iIdol + 1);
  if (saki) done.push('「姫﨑」を「姫崎」に ' + saki + ' マス直した');

  // ---- 3. カスタマイズ
  ['abilityCountsHIF', 'abilityCountsNIA', 'abilityCountsHajime'].forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (!s) return;
    var rng = s.getRange(1, 1, s.getLastRow(), 1), v = rng.getValues();
    for (var r = 0; r < v.length; r++) {
      var c = String(v[r][0]).replace(/[ 　]/g, '');
      if (c === 'カスタマイズ（6回まで）' || c === 'カスタマイズ(6回まで)') { s.getRange(r + 1, 1).setValue('カスタマイズ'); done.push(n + ': 「カスタマイズ（6回まで）」を「カスタマイズ」に'); }
    }
  });

  // ---- 4. abilityEvolutions の検索用結合
  var ae = ss.getSheetByName('abilityEvolutions');
  if (ae && ae.getLastRow() >= 2) {
    var eh = ae.getRange(1, 1, 1, ae.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); });
    var ic = eh.indexOf('検索用結合'), ia = eh.indexOf('アビリティ'), ir = eh.indexOf('レアリティ');
    if (ic >= 0 && ia >= 0 && ir >= 0) {
      var A = colLetter_(ia + 1), R = colLetter_(ir + 1);
      var ef = '=ARRAYFORMULA(IF(' + A + '2:' + A + '="",,' + A + '2:' + A + '&' + R + '2:' + R + '))';
      if (ae.getRange(2, ic + 1).getFormula() !== ef) {
        ae.getRange(2, ic + 1, ae.getMaxRows() - 1, 1).clearContent();
        ae.getRange(2, ic + 1).setFormula(ef);
        done.push('abilityEvolutions の「検索用結合」を1つの数式にした');
      }
    }
  }
  SpreadsheetApp.flush();
  ss.setActiveSheet(sup);
  ss.toast(done.length ? done.join(' ／ ') : '直すところはありませんでした', '作り直し', 20);
  return done;
}
