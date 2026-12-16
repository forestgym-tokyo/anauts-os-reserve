// Install only in the restricted, spreadsheet-bound TFG payment project.
function tfgRateContext_() {
  const p = PropertiesService.getScriptProperties();
  const user = Session.getActiveUser().getEmail().toLowerCase();
  const book = SpreadsheetApp.getActiveSpreadsheet();
  if (!user || !book || book.getId() !== p.getProperty('ANAUTS_PAYMENT_BOOK') ||
      !(p.getProperty('TFG_RATE_ADMINS') || '').toLowerCase().split(',').map(x=>x.trim()).includes(user))
    throw Error('料金管理権限がありません');
  return {p,user,today:Utilities.formatDate(new Date(),'Asia/Tokyo','yyyy-MM-dd')};
}

function tfgRateList_(p) {
  return [{date:'0001-01-01',values:[4950,5940,7480,550],reason:'初期設定'},
    ...JSON.parse(p.getProperty('TFG_RATE_HISTORY') || '[]')];
}

function tfgRateOn_(list,date) {
  return list.filter(r=>r.date<=date).slice(-1)[0];
}

function tfgValidateRate_(input,list,today) {
  const {date,values,reason,version} = input;
  const last = list[list.length-1];
  if (version !== list.length) throw Error('料金表が更新されました。開き直してください');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date<=today || date<=last.date ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
    throw Error('最新の設定日より後の将来日を指定してください');
  if (!Array.isArray(values) || values.length!==4 ||
      !values.every(v=>Number.isInteger(v) && v>=50 && v<=999999) ||
      values[0]>values[2] || values[1]>values[2]) throw Error('金額または割引額を確認してください');
  if (last.values.every((v,i)=>values[i]===v)) throw Error('料金が変更されていません');
  if (typeof reason!=='string' || !reason.trim() || reason.length>100) throw Error('変更理由を100文字以内で入力してください');
  return {date,values,reason:reason.trim()};
}

function tfgRateRead() {
  const {p,today}=tfgRateContext_();
  return {today,list:tfgRateList_(p)};
}

function tfgRateSave(input) {
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const {p,user,today}=tfgRateContext_();
    const list=tfgRateList_(p);
    const row=tfgValidateRate_(input,list,today);
    const history=JSON.stringify([...list.slice(1),{...row,user,at:new Date().toISOString()}]);
    if (Utilities.newBlob(history).getBytes().length>9000) throw Error('料金履歴の保管容量を確認してください');
    p.setProperty('TFG_RATE_HISTORY',history);
    return tfgRateRead();
  } finally { lock.releaseLock(); }
}

function tfgRateMenu_() {
  SpreadsheetApp.getUi().createMenu('TFG 決済').addItem('料金改定','showTfgRates').addToUi();
}

function showTfgRates() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgRates')
    .setWidth(850).setHeight(670),'TFG ｜ 料金管理');
}
