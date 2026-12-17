// Private, read-only operator view. Never open a provider, send an invitation
// or run the payment timer to render this screen, even on an empty workbook.
function showTfgConsole() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgConsole')
    .setWidth(1220).setHeight(800),'A-nauts OS  ｜  TFG 決済管理');
}

// Explicit first-time setup only. Never process or upgrade an existing ledger.
function tfgConsoleCreateLedger() {
  tfgRateContext_();
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book=SpreadsheetApp.getActiveSpreadsheet();
    if (book.getSheetByName('StripeContracts')) return false;
    const sheet=book.insertSheet('StripeContracts');
    const header=stripeContractHeaders_();
    sheet.getRange(1,1,1,header.length).setValues([header]);
    sheet.setFrozenRows(1);
    SpreadsheetApp.flush();
    return true;
  } finally {
    lock.releaseLock();
  }
}

function tfgConsoleRead() {
  const {p,today}=tfgRateContext_();
  const book=SpreadsheetApp.getActiveSpreadsheet();
  const initialized=!!book.getSheetByName('StripeContracts');
  const rows=initialized?tfgTransferLedger_(book).rows:[];
  const mode=p.getProperty('ANAUTS_STRIPE_MODE');
  const view=tfgConsoleSnapshot_(rows,today,tfgRateList_(p),mode,initialized);
  tfgDisplayMemberNames_(view.records,p);
  return view;
}

// Only enrich the authorized display model. The ledger, agreement key and
// payment state never store or depend on this name.
function tfgJoinMemberNames_(items,addresses,names) {
  const wanted=new Set(items.map(r=>stripeEmail_(r.email)).filter(Boolean));
  const index=new Map();
  for (let i=0;i<addresses.length;i++) {
    const key=stripeEmail_(addresses[i][0]);
    if (!wanted.has(key)) continue;
    // Even two identical names can refer to different membership records.
    if (index.has(key)) {index.set(key,null);continue;}
    index.set(key,String(names[i][0]||'').replace(/[\s\u3000]+/g,' ').trim());
  }
  for (const item of items) {
    const name=index.get(stripeEmail_(item.email));
    item.name=name||'';
    item.nameStatus=name?'matched':name===null?'duplicate':name===''?'blank':'missing';
  }
}

function tfgDisplayMemberNames_(items,p) {
  if (!items.some(r=>stripeEmail_(r.email))) return;
  const masterId=p.getProperty('TFG_MEMBER_MASTER_ID');
  if (masterId) {
    try {
      const master=SpreadsheetApp.openById(masterId).getSheetByName('master');
      const headers=master.getRange(1,1,1,master.getLastColumn()).getDisplayValues()[0].map(v=>v.trim());
      const n=master.getLastRow()-1;
      const column=key=>{
        const i=headers.indexOf(key);
        if (i<0 || headers.lastIndexOf(key)!==i) throw Error('会員マスターの見出しを確認');
        return n>0?master.getRange(2,i+1,n,1).getDisplayValues():[];
      };
      return tfgJoinMemberNames_(items,column('email'),column('name'));
    } catch (_) {
      // The payment ledger is still usable if only the display source is down.
    }
  }
  for (const r of items) {r.name='';r.nameStatus=masterId?'unavailable':'unset';}
}

// Only a positive, bounded JPY amount and a calendar date enter a total.
// Receipts are grouped by the original due date, including retries.
function tfgConsoleYen_(amount) {
  if (!Number.isSafeInteger(amount) || amount<1 || amount>99999999) throw Error('金額を確認');
  return amount;
}

function tfgConsoleSchedule_(s,product) {
  if (!tfgValidDate_(s.due)) throw Error('予定日を確認');
  if (s.schedule) return tfgProjection_(s,13).map(([date,month,label,amount])=>{
    if (amount!==0) tfgConsoleYen_(amount);
    return {date,month,label,amount};
  });
  const rows=[];
  let due=s.due;
  if (!Number.isInteger(s.anchor) || s.anchor<1 || s.anchor>31) throw Error('決済日を確認');
  for (let n=0;n<13;n++) {
    if (s.rateReview && due>=s.rateReview) break;
    // A manual fixed charge has no verified service month.
    rows.push({date:due,month:s.migration?tfgMonth_(due.slice(0,7),1):'',
      label:product==='LOCKER'?'ロッカー':'固定月額',amount:tfgConsoleYen_(s.amount)});
    due=stripeNextMonth_(due,s.anchor);
  }
  return rows;
}

function tfgConsoleSnapshot_(rows,today,rates,mode,initialized=true) {
  const records=[],agreements=stripeAgreementIndex_(rows);
  const seen=new Map();
  const environment=['test','live'].includes(mode)?mode:'unset';
  const labels={initial:'初月会費',regular:'会費',pause:'休会費一括',loyalty:'長期継続割引'};
  const problems={hold:'在籍・支払方法・重複を確認',review:'決済の結果と継続条件を確認',
    authentication:'カードの本人認証が必要',expired:'登録リンクの有効期限切れ',quota:'案内の送信枠待ち'};
  const stages={queued:'案内準備中',setup:'案内準備中',invite:'案内準備中',waiting:'カード登録待ち',
    registered:'切替承認待ち',draft:'下書き',rateConsent:'新料金の同意待ち'};
  const flag=(r,note)=>{
    r.group='alert';r.status='要確認';r.note=note;r.upcoming=[];
  };
  for (let i=1;i<rows.length;i++) {
    const row=rows[i];
    if (!row.slice(0,9).some(v=>v!=='' && v!=null)) continue;
    const [,raw,amount,first,command,status,json,error]=row;
    const product=row[8]||'MEMBERSHIP';
    const email=stripeEmail_(raw);
    const record={line:i+1,email,product:product==='LOCKER'?'ロッカー':product==='MEMBERSHIP'?'会費':'不明',
      plan:'未確定',status:'下書き',group:'pending',note:'',due:'',amount:null,
      created:'',loyalty:'',lastMonth:'',retry:'',transfer:false,receipts:[],upcoming:[],covered:[]};
    records.push(record);
    try {
      const s=json?JSON.parse(json):{};
      if (!s || typeof s!=='object' || (json && !s.draftEmail && !Array.isArray(s.receipts))) throw Error();
      const bound=stripeEmail_(s.email||s.draftEmail);
      if (!email || (json && bound!==email) || (json && (s.product||'MEMBERSHIP')!==product) ||
          !['MEMBERSHIP','LOCKER'].includes(product)) {
        record.email='';
        flag(record,'台帳の登録メールと商品区分を確認');
        continue;
      }
      record.transfer=!!s.migration;
      if (s.migration) {
        const m=s.migration;
        const safeDate=value=>tfgValidDate_(value)?value:'';
        const at=Date.parse(m.activatedAt);
        record.progress={sent:safeDate(m.sentOn),registered:safeDate(m.registeredOn),stopped:safeDate(m.stop),
          approved:Number.isFinite(at)?new Date(at+9*3600000).toISOString().slice(0,10):''};
      }
      record.plan=product==='LOCKER'?'プライベートロッカー':s.schedule?'キャンペーンレギュラー':
        s.rateReview?'入会計算書から移行':s.email?'固定月額':'未確定';
      if (tfgValidDate_(s.contractDate)) record.created=s.contractDate;
      const dates=new Set();
      for (const payment of s.receipts||[]) {
        if (!tfgValidDate_(payment.date) || dates.has(payment.date)) throw Error();
        dates.add(payment.date);
        const item={date:payment.date,amount:tfgConsoleYen_(payment.amount??s.amount),
          month:/^\d{4}-(0[1-9]|1[0-2])$/.test(payment.month)?payment.month:'',
          label:Object.prototype.hasOwnProperty.call(labels,payment.kind)?labels[payment.kind]:record.product};
        // The same provider receipt must never inflate either contract's total.
        if (payment.intent) {
          const other=seen.get(payment.intent);
          if (other) {
            other.item.duplicate=true;item.duplicate=true;
            flag(other.record,'同じ決済記録が複数の契約にあります');
          } else seen.set(payment.intent,{record,item});
        }
        if (payment.kind==='pause' && item.month && Number.isInteger(payment.months) && payment.months>=1 && payment.months<=6)
          item.prepaid=payment.months;
        record.receipts.push(item);
      }
      record.receipts.sort((a,b)=>b.date.localeCompare(a.date));
      if (record.receipts.some(v=>v.duplicate)) {
        flag(record,'同じ決済記録が複数の契約にあります');continue;
      }
      if (s.schedule) {
        record.loyalty=tfgLoyaltyMonth_(s);
        if (s.schedule.lastMonth) record.lastMonth=tfgMonth_(s.schedule.lastMonth,0);
      }
      if (status==='stopped') {
        record.group='stopped';record.status='停止済み';
        if (error) flag(record,'停止後の台帳エラーを確認');
        continue;
      }
      if (tfgValidDate_(s.due)) record.due=s.due;
      else if (typeof first==='string' && tfgValidDate_(first)) record.due=first;
      if (s.email && record.due) {
        const next=s.schedule?tfgInstallment_(s):{amount:s.amount};
        if (next) record.amount=tfgConsoleYen_(next.amount);
      } else if (Number.isSafeInteger(amount) && amount>0) record.amount=tfgConsoleYen_(amount);
      if (error || stripeConflict_(rows,i,email,product,agreements)) {
        flag(record,error?'台帳のエラー欄を確認':'同じ登録メール・商品に重複あり');
      } else if (command==='STOP' || s.stop) {
        flag(record,'停止処理の結果を確認');
      } else if (s.mode && s.mode!==environment) {
        flag(record,'契約と現在の決済環境が異なります');
      } else if (Object.prototype.hasOwnProperty.call(problems,status)) {
        flag(record,problems[status]);
      } else if (status==='retry' && tfgValidDate_(s.retry?.date)) {
        record.retry=s.retry.date;record.group='alert';record.status='再決済';
        record.note=s.retry.date<today?'再決済日の経過を確認':s.retry.date+' に再決済予定';
      } else if (['prepared','processing'].includes(status)) {
        record.group='processing';record.status='処理中';record.note='決済結果の確定待ち';
      } else if (s.migration && !s.migration.activatedAt && record.due<=today) {
        flag(record,'切替期限を経過。旧事業者の請求を確認');
      } else if (Object.prototype.hasOwnProperty.call(stages,status) || !status && !s.email) {
        record.status=stages[status]||'下書き';
        record.note=status==='registered'?'旧請求の停止と切替承認を確認':'決済予定額の集計対象外';
      } else if (s.migration && !tfgTransferApproved_(s)) {
        flag(record,'切替承認の記録を確認');
      } else if (!['active','rateReady'].includes(status) || !s.method || s.intent || !record.due ||
          dates.has(record.due) || record.due<today || !record.amount ||
          command!==(s.migration?'MIGRATE':s.schedule?.initial?'ENROLL':s.rateReview?'TRANSFER':'START')) {
        flag(record,'契約・決済予定日・未確定の決済を確認');
      } else {
        record.upcoming=tfgConsoleSchedule_(s,product);
        if (!record.upcoming.length) {flag(record,'料金の見直し時期を確認');continue;}
        record.group='active';record.status='継続中';
      }
    } catch (_) {
      flag(record,'台帳の契約情報と決済履歴を確認');
    }
  }
  for (const r of records) {
    r.receipts=r.receipts.filter(v=>!v.duplicate);
    // After paying a block the timer advances straight to the return date.
    // Preserve the intervening no-charge months for the monthly view.
    const dates=new Set([...r.receipts,...r.upcoming].map(item=>item.date));
    for (const receipt of r.receipts) {
      for (let n=1;n<receipt.prepaid;n++) {
        const date=tfgMonth_(receipt.month,n-1)+'-27';
        if (dates.has(date)) continue;
        r.covered.push({date,month:tfgMonth_(receipt.month,n),amount:0,label:'休会費に含む・決済なし'});
        dates.add(date);
      }
    }
  }
  return {today,environment,initialized,records,rates:rates.map(r=>{
    if ((r.date!=='0001-01-01' && !tfgValidDate_(r.date)) || !Array.isArray(r.values) || r.values.length!==4)
      throw Error('料金履歴を確認してください');
    return {date:r.date,scope:r.scope==='all'?'全会員':r.scope==='new'?'新規契約のみ':'初期料金',
      values:r.values.map(tfgConsoleYen_)};
  })};
}
