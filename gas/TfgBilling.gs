// TFG campaign. Months are service months. Due dates use Japan calendar dates.
function tfgMonth_(month, offset) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) || !Number.isInteger(offset))
    throw Error('対象月が不正です');
  const [y,m]=month.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7);
}

function tfgValidDate_(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value;
}

function tfgCampaign_(created,start,benefit,rates) {
  if (!tfgValidDate_(created) || !tfgValidDate_(start) || created>start ||
      created<tfgMonth_(start.slice(0,7),-1)+'-27' || !['PT60_FREE','SECOND_MONTH_FREE'].includes(benefit))
    throw Error('契約日・初回利用日・特典を確認してください');
  const month=start.slice(0,7);
  const due=new Date(Date.parse(created)+86400000).toISOString().slice(0,10);
  const amount=rates[0];
  const days=new Date(Date.parse(tfgMonth_(month,1)+'-01')-86400000).getUTCDate();
  // Keep the rounding order of campaign-calculation-rules.js (row 22).
  const prorated=Math.trunc(amount-(Number(start.slice(-2))-1)*(amount/days));
  const free=benefit==='SECOND_MONTH_FREE';
  const combined=!free && due>=month+'-27';
  const initial={due,prorated,combined,free,next:tfgMonth_(month,free||combined?1:0)+'-27'};
  if (prorated+(combined?amount:0)<50) throw Error('初回決済額が下限未満です');
  return {plan:'キャンペーンレギュラー',contractDate:created,amount,due,anchor:27,
    rateReview:tfgMonth_(month,12)+'-27',schedule:{rates:rates.slice(),start,benefit,initial,pauses:[],lastMonth:''}};
}

function tfgTransferredSchedule_(offer,p) {
  if (offer.plan!=='キャンペーンレギュラー' || !tfgValidDate_(offer.contractDate)) return;
  const rates=tfgRateOn_(tfgRateList_(p),offer.contractDate).values;
  if (offer.amount!==rates[0] || !tfgValidDate_(offer.review) || !tfgValidDate_(offer.due) ||
      ![11,12].some(n=>tfgMonth_(offer.due.slice(0,7),n)+'-27'===offer.review))
    throw Error('TFG rate mismatch');
  return {rates:rates.slice(),pauses:[],lastMonth:''};
}

// First service month after the required eligible months. Pauses extend
// qualification only while it is still accruing, including consecutive pauses.
function tfgAfterMonths_(s,count,pauses=s.schedule.pauses) {
  const start=tfgMonth_(s.rateReview.slice(0,7),-12);
  let threshold=tfgMonth_(start,count+1);
  for (const pause of pauses) {
    if (pause.from<threshold) threshold=tfgMonth_(threshold,pause.months);
  }
  return threshold;
}

function tfgLoyaltyMonth_(s) {
  return tfgAfterMonths_(s,12);
}

function tfgInstallment_(s,due=s.due) {
  const {rates,initial,start,pauses,lastMonth}=s.schedule;
  if (initial && initial.due===due) {
    const month=start.slice(0,7);
    return {kind:'initial',month,months:initial.combined?2:1,amount:initial.prorated+(initial.combined?rates[0]:0),
      next:initial.next};
  }
  if (!tfgValidDate_(due) || !due.endsWith('-27')) throw Error('決済日を確認してください');
  const month=tfgMonth_(due.slice(0,7),1);
  if (lastMonth && month>lastMonth) return null;
  for (const pause of pauses) {
    if (month===pause.from)
      return {kind:'pause',month,months:pause.months,amount:rates[3]*pause.months,
        next:tfgMonth_(month,pause.months-1)+'-27'};
    if (pause.from<month && month<tfgMonth_(pause.from,pause.months)) throw Error('休会費の決済状況を確認してください');
  }
  const loyalty=month>=tfgLoyaltyMonth_(s);
  return {kind:loyalty?'loyalty':'regular',month,months:1,amount:rates[loyalty?1:0],next:month+'-27'};
}

// Only future, unpaid months may change. Never split a prepaid suspension.
function tfgAmendSchedule_(s,pauses,lastMonth,today) {
  if (!s.schedule || s.intent || s.installment || s.revision || s.stop || s.due<today)
    throw Error('未確定決済・契約状態を確認してください');
  const first=s.schedule.initial?.next || s.due;
  const locked=p=>tfgFirstDebit_(p.from+'-01')<s.due || tfgFirstDebit_(p.from+'-01')<=today;
  if (!Array.isArray(pauses) || pauses.length>100) throw Error('休会期間を確認してください');
  const normalized=pauses.map(({from,months})=>{
    if (!Number.isInteger(months) || months<1 || months>6) throw Error('休会は1〜6か月です');
    return {from:tfgMonth_(from,0),months};
  }).sort((a,b)=>a.from.localeCompare(b.from));
  const past=s.schedule.pauses.filter(locked);
  if (JSON.stringify(past)!==JSON.stringify(normalized.filter(locked)))
    throw Error('決済日当日・過去・決済済みの休会は変更できません');
  let resume='';
  for (const pause of normalized) {
    if (pause.from<resume || (!locked(pause) && tfgFirstDebit_(pause.from+'-01')<first))
      throw Error('休会の重複または初回・無料・前払い期間との重複があります');
    resume=tfgMonth_(pause.from,pause.months);
  }
  if (lastMonth) {
    const until=tfgMonth_(lastMonth,0)+'-27';
    const minimum=tfgMonth_(tfgAfterMonths_(s,3,normalized),-1);
    if (lastMonth<minimum) throw Error('初月・休会を除く満3か月が必要です。最短退会月 '+minimum);
    if (until<first || until<=today || (resume && tfgMonth_(lastMonth,1)<resume))
      throw Error('退会月と決済済み期間・休会期間を確認してください');
  }
  s.schedule={...s.schedule,pauses:normalized,lastMonth};
}

function tfgScheduleTerms_(s) {
  const {rates,initial}=s.schedule;
  const first=tfgInstallment_(s);
  if (!first) throw Error('退会済みです');
  let text='TFG キャンペーンレギュラー。初回は'+s.due+'に'+first.amount+'円';
  if (first.kind==='initial') {
    text+='（初月'+initial.prorated+'円'+(initial.combined?'＋翌月'+rates[0]+'円':initial.free?'、翌月無料':'')+'）';
  }
  return text+'。以降は毎月27日に翌月分を登録カードから自動決済します。月額'+rates[0]+
    '円、初月と休会を除く満12か月経過後は月額'+rates[1]+'円。休会時は前月27日に月額'+rates[3]+
    '円×申請月数を一括決済し、期間終了後に自動復会します。';
}

function tfgProjection_(s,count) {
  const rows=[];
  let due=s.due;
  for (let i=0;i<count;i++) {
    const item=tfgInstallment_(s,due);
    if (!item) break;
    const labels={initial:'初月会費',regular:'会費',loyalty:'長期継続割引',pause:'休会費一括'};
    const resumed=s.schedule.pauses.some(p=>tfgMonth_(p.from,p.months)===item.month);
    let label=labels[item.kind];
    if (item.kind==='initial' && item.months===2)
      label='初月 '+s.schedule.initial.prorated+'円 ＋ 翌月 '+s.schedule.rates[0]+'円';
    if (item.kind==='pause') label+='（'+item.months+'か月分）';
    else if (resumed) label+='（自動復会）';
    rows.push([due,item.month,label,item.amount]);
    if (item.kind==='initial' && s.schedule.initial.free)
      rows.push(['—',tfgMonth_(item.month,1),'2か月目無料',0]);
    if (item.kind==='pause') for (let j=1;j<item.months;j++) {
      rows.push([tfgMonth_(item.month,j-1)+'-27',tfgMonth_(item.month,j),'休会費に含む・決済なし',0]);
    }
    due=item.next;
  }
  return rows;
}

// Estimate only. The separate approval workflow checks actual payments,
// the application cutoff and the final month before any settlement is owed.
function tfgSettlementEstimate_(s) {
  const {initial,rates,lastMonth,pauses,start}=s.schedule;
  if (!lastMonth || !initial || s.priorTerms?.length) return null;
  const [monthly,,normal]=rates;
  const serial=month=>Number(month.slice(0,4))*12+Number(month.slice(5,7));
  const months=serial(lastMonth)-serial(start)-pauses.reduce((n,p)=>n+p.months,0);
  if (months>=12) return {months,total:0};
  const first=Math.floor(initial.prorated*normal/monthly)-initial.prorated;
  const fee=8800,benefit=initial.free?monthly:6600;
  const discount=months*(normal-monthly);
  return {months,first,fee,benefit,discount,total:fee+benefit+first+discount};
}

function tfgScheduleSummary_(s) {
  const loyalty=tfgLoyaltyMonth_(s),lastMonth=s.schedule.lastMonth;
  return {loyalty,lastMonth,pauses:s.schedule.pauses,rows:tfgProjection_(s,18),rates:s.schedule.rates,
    early:!!lastMonth && lastMonth<tfgMonth_(loyalty,-1),estimate:tfgSettlementEstimate_(s)};
}

function showTfgSchedule() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgSchedule')
    .setWidth(850).setHeight(700),'TFG ｜ 会費・休退会予定');
}

function tfgScheduleToken_(data) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,JSON.stringify(data)));
}

function tfgScheduleDraft_(input) {
  const {p,today,user}=tfgRateContext_();
  const email=stripeEmail_(input.email);
  const mode=p.getProperty('ANAUTS_STRIPE_MODE');
  const returnUrl=p.getProperty('ANAUTS_RETURN_URL')||'';
  if (!email || !['test','live'].includes(mode) || !returnUrl.startsWith('https://'))
    throw Error('登録メールまたは決済設定を確認してください');
  const sheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const rows=sheet.getDataRange().getValues();
  if (rows[0][8]!=='product') throw Error('決済台帳を初期化してください');
  let s,index=-1;
  const enroll=input.action==='enroll';
  if (enroll) {
    const rates=tfgRateOn_(tfgRateList_(p),input.created).values;
    s={...tfgCampaign_(input.created,input.start,input.benefit,rates),email,mode,returnUrl,
      product:'MEMBERSHIP',receipts:[]};
    if (input.created>today || s.due<today)
      throw Error('契約日・初回決済日を確認してください');
  } else {
    if (!['read','amend'].includes(input.action)) throw Error('操作を確認してください');
    index=rows.findIndex((row,i)=>i>0 && stripeEmail_(row[1])===email &&
      (row[8]||'MEMBERSHIP')==='MEMBERSHIP' && row[5]!=='stopped');
    if (index<1) throw Error('有効な会費契約が見つかりません');
    const row=rows[index];
    s=JSON.parse(row[6]||'null');
    if (!s?.schedule || stripeEmail_(s.email)!==email || s.mode!==mode ||
        row[4]!== (s.migration?'MIGRATE':s.schedule.initial?'ENROLL':'TRANSFER') || row[5]!=='active' || row[7] ||
        (s.migration && !s.migration.activatedAt) ||
        s.product!=='MEMBERSHIP' || s.intent || s.revision || s.due<today)
      throw Error('予定を変更できる有効なキャンペーンレギュラー契約ではありません');
  }
  if (enroll && !stripeRecipientAllowed_(mode,s.email,p.getProperty('ANAUTS_STRIPE_TEST_EMAIL')))
    throw Error('テスト用に指定したメールと一致しません。ANAUTS_STRIPE_TEST_EMAIL を確認してください');
  if (stripeConflict_(rows,index,email,'MEMBERSHIP')) throw Error('既存の会費契約・下書きを確認してください');
  if (enroll && tfgDraftReserved_(tfgDraftRead_(SpreadsheetApp.getActiveSpreadsheet()),email,'MEMBERSHIP'))
    throw Error('同じメールの会費に月額パンダの移行下書きがあります');
  const master=stripeMasterIndex_(p);
  if (!stripeTfgActive_(s,p,master)) throw Error('TFGの会員状態・メール・支払方法を確認してください。月額パンダ登録済みの入会計算書は移行手順を利用してください');
  const before=index>0?rows[index]:null;
  const version=tfgScheduleToken_([today,user,mode,email,before?.slice(0,9)]);
  if (input.action==='amend' && version!==input.version) throw Error('契約が更新されました。再読込してください');
  if (input.action!=='read') tfgAmendSchedule_(s,input.pauses,input.lastMonth||'',today);
  const locker=stripeConflict_(rows,index,email,'LOCKER');
  const token=tfgScheduleToken_([version,locker,s]);
  const view={version,token,mode,email,locker,...tfgScheduleSummary_(s)};
  return {sheet,index,s,user,today,view,before,reference:master.get(email).reference};
}

function tfgSchedulePreview(input) {
  if (input.action==='simulate') {
    const {p}=tfgRateContext_();
    const rates=tfgRateOn_(tfgRateList_(p),input.created).values;
    const s=tfgCampaign_(input.created,input.start,input.benefit,rates);
    tfgAmendSchedule_(s,input.pauses,input.lastMonth||'',input.created);
    return {mode:'simulate',...tfgScheduleSummary_(s)};
  }
  return tfgScheduleDraft_(input).view;
}

function tfgScheduleSave(input) {
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!['enroll','amend'].includes(input.action) || input.confirmed!==true)
      throw Error('確定前に内容を確認してください');
    const {sheet,index,s,user,today,view,before,reference}=tfgScheduleDraft_(input);
    if (view.token!==input.token) throw Error('決済予定が変わりました。再確認してください');
    s.changes=s.changes||[];
    s.changes.push({user,at:new Date().toISOString(),action:input.action,pauses:s.schedule.pauses,lastMonth:s.schedule.lastMonth});
    if (index===-1) {
      s.id=Utilities.getUuid();
      sheet.appendRow([reference,s.email,s.amount,s.due,'ENROLL','setup',JSON.stringify(s),'','MEMBERSHIP']);
    } else {
      if (JSON.stringify(sheet.getRange(index+1,1,1,9).getValues()[0])!==JSON.stringify(before.slice(0,9)))
        throw Error('契約が更新されました。再読込してください');
      sheet.getRange(index+1,7).setValue(JSON.stringify(s));
    }
    SpreadsheetApp.flush();
    return {email:view.email,today,action:input.action};
  } finally {lock.releaseLock();}
}
