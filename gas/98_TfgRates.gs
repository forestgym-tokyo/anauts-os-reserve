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
  const log=JSON.parse(p.getProperty('TFG_RATE_HISTORY')||'[]');
  const cancelled=new Set(log.filter(r=>r.cancel).map(r=>r.cancel));
  return [{date:'0001-01-01',values:[4950,5940,7480,550],reason:'初期設定'},
    ...log.filter(r=>!r.cancel && !cancelled.has(r.at))];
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
  const scope=input.scope||'new';
  if (!['new','all'].includes(scope)) throw Error('対象が不正です');
  if (scope==='all' && (!date.endsWith('-01') || tfgNoticeDate_(date)<=today))
    throw Error('全会員は月初を指定してください。前月20日以降は予約できません');
  return {date,values,reason:reason.trim(),scope};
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
    if (row.scope==='all' && (input.confirmed!==true || tfgRatePreview(input).token!==input.token))
      throw Error('対象者が変わりました。再確認してください');
    tfgAppendRate_(p,{...row,user,at:new Date().toISOString()});
    return tfgRateRead();
  } finally { lock.releaseLock(); }
}

function tfgRateMenu_() {
  SpreadsheetApp.getUi().createMenu('TFG 決済').addItem('決済管理ホーム','showTfgConsole').addSeparator()
    .addItem('会費・休退会予定','showTfgSchedule').addItem('料金改定','showTfgRates').addItem('移行前チェック','showTfgMigration')
    .addItem('カード再登録・切替管理','showTfgTransfers')
    .addSeparator().addItem('Stripe テスト接続を確認','showTfgStripeTest').addToUi();
}

function showTfgRates() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgRates')
    .setWidth(850).setHeight(670),'TFG ｜ 料金管理');
}

function tfgFirstDebit_(date) {
  const [y,m]=date.split('-').map(Number);
  return new Date(Date.UTC(y,m-2,27)).toISOString().slice(0,10);
}

function tfgRevision_(list,s) {
  if (s.plan!=='キャンペーンレギュラー' || !s.contractDate || s.anchor!==27) return null;
  return list.filter(r=>r.scope==='all' && r.date>s.contractDate &&
    tfgFirstDebit_(r.date)<=s.due).slice(-1)[0] || null;
}

function tfgRateChanged_(s,rate) {
  return rate && (s.schedule ? [0,1,3].some(i=>rate.values[i]!==s.schedule.rates[i]) : rate.values[0]!==s.amount);
}

function tfgRevisionDue_(s,list,today) {
  const rate=tfgRevision_(list,s);
  return tfgRateChanged_(s,rate) && tfgNoticeDate_(rate.date)<=today &&
    Date.parse(s.due)-7*86400000<=Date.parse(today);
}

function tfgImpact_(rows,revision,list,master) {
  const members=[];
  let delta=0, excluded=0, review=0;
  const debit=tfgFirstDebit_(revision.date);
  const agreements=stripeAgreementIndex_(rows);
  for (let i=1;i<rows.length;i++) {
    const row=rows[i];
    if (row[4]==='STOP'||row[5]==='stopped') continue;
    const s=JSON.parse(row[6]||'null');
    if (!s || !s.plan || !s.contractDate) {excluded++;continue;}
    if (!tfgRevision_([revision],{...s,due:debit})) continue;
    const email=stripeEmail_(s.email);
    if (!email || email!==stripeEmail_(row[1]) || (master && !master.get(email)) ||
        stripeConflict_(rows,i,email,s.product||'MEMBERSHIP',agreements)) {
      review++;
      members.push([email||'メール未登録',null,null,'メール・在籍要確認']);
      continue;
    }
    const old=tfgRevision_(list,{...s,due:debit});
    if (s.schedule) {
      const month=revision.date.slice(0,7);
      if (s.schedule.lastMonth && month>s.schedule.lastMonth) {excluded++;continue;}
      const prepaid=s.schedule.pauses.some(p=>p.from<month && month<tfgMonth_(p.from,p.months));
      if (prepaid) {
        members.push([email,0,0,'休会一括分・当月決済なし']);
        continue;
      }
      const quote=rates=>tfgInstallment_({...s,schedule:{...s.schedule,rates}},debit);
      const before=quote(old?old.values:s.schedule.rates);
      const after=quote(revision.values);
      const uncertain=s.due>debit || row[5]!=='active' || !!row[7] || !!s.intent || before.kind==='initial';
      if (uncertain) review++;
      else delta+=after.amount-before.amount;
      const label={regular:'初年度',loyalty:'長期',pause:'休会一括'}[before.kind];
      members.push([email,before.amount,after.amount,uncertain?'要確認':label]);
      continue;
    }
    const before=old?old.values[0]:s.amount;
    const after=revision.values[0];
    const uncertain=s.due>debit || !s.rateReview || s.rateReview<=debit ||
      row[5]!=='active' || !!row[7];
    if (uncertain) review++;
    else delta+=after-before;
    members.push([email,before,after,uncertain?'要確認':'初年度']);
  }
  return {members,delta,excluded,review,debit};
}

function tfgRatePreview(input) {
  const {p,today}=tfgRateContext_();
  const list=tfgRateList_(p);
  const revision=tfgValidateRate_(input,list,today);
  if (revision.scope!=='all') return null;
  const sheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const result=tfgImpact_(sheet.getDataRange().getValues(),revision,list,stripeMasterIndex_(p));
  result.token=Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,JSON.stringify([revision,result])));
  return result;
}

function tfgCancelRate(date,version,expectedAt) {
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const {p,today,user}=tfgRateContext_();
    const list=tfgRateList_(p),last=list[list.length-1];
    if (list.length!==version || last.date!==date || last.at!==expectedAt ||
        (last.scope==='all'?tfgNoticeDate_(date):date)<=today) throw Error('取消期限切れまたは更新済みです');
    tfgAppendRate_(p,{cancel:last.at,user,at:new Date().toISOString()});
    return tfgRateRead();
  } finally {lock.releaseLock();}
}

function tfgAppendRate_(p,row) {
  const log=JSON.parse(p.getProperty('TFG_RATE_HISTORY')||'[]');
  const history=JSON.stringify([...log,row]);
  if (Utilities.newBlob(history).getBytes().length>9000) throw Error('料金履歴の保管容量を確認してください');
  p.setProperty('TFG_RATE_HISTORY',history);
}

function tfgNoticeDate_(date) {
  return new Date(Date.parse(tfgFirstDebit_(date))-7*86400000).toISOString().slice(0,10);
}

// Collect new terms separately. Never change an in-flight PaymentIntent.
function tfgPrepareRevision_(s,list,today,api,notify) {
  if (s.migration && !s.migration.activatedAt) return '';
  if (s.intent || s.stop || !s.method || !s.rateReview || (!s.schedule && s.due>=s.rateReview)) return '';
  if (s.schedule?.lastMonth && !tfgInstallment_(s)) return 'stopped';
  const rate=tfgRevision_(list,s);
  if (!tfgRateChanged_(s,rate)) return '';
  if (s.schedule?.initial?.due===s.due) return 'review';
  if (!tfgRevisionDue_(s,list,today)) return 'active';
  if (today>s.due) return 'review';
  if (!s.revision || s.revision.at!==rate.at) {
    s.revision={at:rate.at,id:s.id+'-rate-'+rate.at,customer:s.customer,email:s.email,
      amount:rate.values[0],due:s.due,anchor:s.anchor,returnUrl:s.returnUrl};
    if (s.schedule) {
      s.revision.rateReview=s.rateReview;
      s.revision.schedule={...s.schedule,rates:rate.values.slice()};
    }
  }
  const pending=s.revision;
  if (!pending.method) {
    const status=stripeStep_(pending,today,api,(email,subject,body)=>
      notify(email,'【TFG】月会費改定のご確認',rate.date+' 利用分から料金が変わります。'+
        '次回の決済予定額は'+(s.schedule?tfgInstallment_(pending).amount:pending.amount)+
        '円です。リンクから新料金への同意とカード登録をお願いします。\n'+body));
    if (status==='expired'||status==='review') return 'review';
    if (!pending.method) return 'rateConsent';
  }
  if (today<s.due) return 'rateReady';
  for (const receipt of s.receipts) {
    if (receipt.amount == null) receipt.amount=s.amount;
  }
  s.priorTerms=s.priorTerms||[];
  s.priorTerms.push({amount:s.amount,rates:s.schedule?.rates,session:s.session,terms:s.terms,checked:s.consentChecked});
  if (pending.schedule) s.schedule=pending.schedule;
  for (const field of ['amount','method','terms','session','consentChecked','retryDays']) s[field]=pending[field];
  delete s.revision;
  return '';
}
