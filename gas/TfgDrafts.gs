// TFG only. A separate review sheet, with no Stripe commands or automatic
// transition to StripeContracts. A–J identify the original evidence, K–Q are
// operator fields. Only the append path below can create rows.
function tfgDraftHeaders_() {
  return ['月額パンダ契約番号','登録メール','商品区分','月額パンダ商品','契約開始日',
    '月額パンダ次回予定日','直近3回の各回実績額（参考）','照合した請求番号（古い順）','資料基準日','照合キー',
    '支払済み最終利用月','旧請求停止確認日','Stripe初回決済予定日','切替後月額（円）',
    'プラン・休会・割引確認','新条件への同意確認','担当者メモ'];
}

function tfgDraftKey_(email,kind) {
  return email+'\n'+kind;
}

function tfgDraftEvidence_(fields) {
  // A fixed prefix also keeps a digest starting with '-' safe as CSV.
  return 'TFG.'+tfgScheduleToken_(fields).replace(/=+$/,'');
}

function tfgDraftRead_(book) {
  const sheet=book.getSheetByName('TFG_MigrationDrafts');
  const byId=new Map(),byKey=new Map();
  if (!sheet || !sheet.getLastRow()) return {sheet,rows:[],byId,byKey};
  const range=sheet.getDataRange();
  const rows=range.getDisplayValues();
  const header=tfgDraftHeaders_();
  if (header.length!==rows[0].length || header.some((v,i)=>rows[0][i]!==v) ||
      range.getFormulas().some(row=>row.some(Boolean)))
    throw Error('下書きの見出しを確認し、数式を使わずに入力してください');
  for (let i=1;i<rows.length;i++) {
    const r=rows[i], [id,email,kind]=r;
    const key=tfgDraftKey_(email,kind);
    if (!/^\d+$/.test(id) || !email || email!==stripeEmail_(email) || !['会費','ロッカー'].includes(kind) ||
        byId.has(id) || byKey.has(key) || r[9]!==tfgDraftEvidence_(r.slice(0,9)))
      throw Error('下書きの '+(i+1)+' 行目に重複または照合元の変更があります。A〜J列を確認してください');
    byId.set(id,i);
    byKey.set(key,i);
  }
  return {sheet,rows,byId,byKey};
}

// Only used when opening another agreement. Existing subscriptions, pending
// intents, and stop requests are never driven by manual entries in this sheet.
function tfgDraftReserved_(drafts,email,product) {
  return drafts.byKey.has(tfgDraftKey_(stripeEmail_(email),product==='LOCKER'?'ロッカー':'会費'));
}

function tfgDraftReview_(row,today) {
  const [through,stop,first,amount,terms,consent,memo]=row.slice(10).map(v=>v.trim());
  const issues=[];
  const next=row[5], month=next.slice(0,7);
  const paid=/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(through);
  const due=tfgValidDate_(first) && first.endsWith('-27');
  if (!paid) issues.push('支払済み最終利用月を確認');
  else if (through!==month) issues.push('支払済み利用月と旧次回予定が不一致');
  if (!tfgValidDate_(stop) || stop>today || stop<tfgMonth_(month,-1)+'-27' || stop>=next)
    issues.push('旧請求停止日を確認');
  if (!due || first<=today) issues.push('初回決済日は将来の27日を指定');
  else {
    if (paid && first.slice(0,7)<through) issues.push('支払済み利用月と重複');
    if (paid && first.slice(0,7)>through) issues.push('未請求の月が発生');
    if (first!==next) issues.push('旧次回予定と初回日の相違');
  }
  if (!/^[1-9]\d{0,7}$/.test(amount) || +amount<50) issues.push('切替後の月額を確認');
  else if (amount!==row[6] && !memo) issues.push('実績額との違いをメモに記入');
  if (terms!=='確認済') issues.push('プラン・休会・割引を確認');
  if (consent!=='確認済') issues.push('新条件への同意を確認');
  return issues;
}

function tfgDraftPlan_(source,existing,asOf,today) {
  const {report,contracts,charges,plans}=source;
  if (!plans) throw Error('請求予定を照合してください');
  if (!report.withdrawalsChecked || !report.leaveChecked)
    throw Error('退会申請と休会届を照合してください');
  const matches=report.audit.filter(r=>r.tier==='直近3回一致' && r.review==='カード移行候補' &&
    !r.flags.length && !r.reason && ['会費','ロッカー'].includes(r.kind));
  const inputs=new Map(contracts.map(r=>[r[0],r]));
  const receipts=new Map(matches.map(r=>[r.id,[]]));
  for (const charge of charges) {
    const entries=receipts.get(charge[2]);
    if (entries) entries.push(charge);
  }
  const rows=[],items=[],seen=new Set(),members=new Set();
  const {byId,byKey}=existing;
  const visited=new Set();
  for (const r of matches) {
    const [id,raw,,start,,next,address]=inputs.get(r.id);
    const {kind,item,method}=tfgPandaProduct_(raw);
    const email=stripeEmail_(address),key=tfgDraftKey_(email,kind);
    if (!email || seen.has(key) || method!=='card' || kind!==r.kind || next!==r.next ||
        !tfgValidDate_(next) || !next.endsWith('-27') || !tfgValidDate_(start) ||
        !item || /^[=+\-@']|[\u0000-\u001F]/.test(item))
      throw Error('下書き元の契約・重複を確認してください');
    seen.add(key);
    const line=byId.get(id);
    if (line) visited.add(id);
    const record={id,kind,next,line:line?line+1:null};
    const hold=why=>items.push({...record,status:'再照合',issues:[why]});
    if (next<=today) {hold('旧次回予定日が当日または過去。最新のCSVで再照合');continue;}
    if (byKey.has(key) && byKey.get(key)!==line) {hold('同じメール・商品の別契約を保存済み');continue;}
    // Include all payment methods and dates in the three scheduled months.
    // A fourth receipt, even a manual one, requires separate review.
    const windowStart=tfgMonth_(next.slice(0,7),-3)+'-01';
    const recent=receipts.get(id).filter(c=>c[6]>=windowStart).sort((a,b)=>a[6].localeCompare(b[6]));
    if (recent.length!==3 || recent.some((c,i)=>c[4]!=='クレジットカード' || c[8]!=='成功' || c[9] ||
        c[6]!==tfgMonth_(next.slice(0,7),i-3)+'-27' || c[7]!==c[6] || c[5]!==recent[0][5])) {
      hold('直近3か月の請求明細を再確認');continue;
    }
    const amount=recent[0][5];
    record.amount=Number(amount);
    const plan=plans.get(id);
    if (!plan || plan.issues.length || plan.method!=='カード' || plan.bills.length!==1 ||
        plan.bills[0].amount!==Number(amount) || plan.bills[0].due!==next || plan.bills[0].status) {
      hold('請求予定と契約・直近の実績を確認');continue;
    }
    const base=[id,email,kind,item,start,next,amount,recent.map(c=>c[0]).join(' / '),asOf];
    if (line) {
      const saved=existing.rows[line];
      if (base.slice(0,8).some((v,i)=>v!==saved[i]) || saved[8]>asOf) {
        hold('保存時の契約・実績と相違。上書きせず確認');continue;
      }
      const issues=tfgDraftReview_(saved,today);
      // Limit the view to known formats. Operator notes stay on the sheet.
      if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(saved[10])) record.through=saved[10];
      if (tfgValidDate_(saved[12]) && saved[12].endsWith('-27')) {
        record.first=saved[12];
        record.service=tfgMonth_(saved[12].slice(0,7),1);
      }
      if (/^[1-9]\d{0,7}$/.test(saved[13])) record.price=+saved[13];
      items.push({...record,status:issues.length?'確認待ち':'入力点検済',issues});
    } else {
      rows.push([...base,tfgDraftEvidence_(base),'','','','','','','']);
      members.add(email);
      items.push({...record,status:'追加予定',issues:[]});
    }
  }
  for (const [id,i] of byId) {
    if (!visited.has(id)) {
      const details=plans.get(id)?.issues||[];
      items.push({id,line:i+1,kind:existing.rows[i][2],next:existing.rows[i][5],
        status:'再照合',issues:details.length?details:['今回の対象外。保存済みの行を確認']});
    }
  }
  const count=status=>items.filter(r=>r.status===status).length;
  const {card,extra,price}=report.coverage.totals;
  return {rows,view:{asOf,items,card,extra,price,total:report.audit.length,matched:matches.length,add:rows.length,
    members:members.size,locker:rows.filter(r=>r[2]==='ロッカー').length,
    pending:count('確認待ち'),checked:count('入力点検済'),held:count('再照合')}};
}

function tfgDraftBuild_(input) {
  const context=tfgRateContext_();
  const {user,today}=context;
  const book=SpreadsheetApp.getActiveSpreadsheet();
  const source=tfgPandaSource_(input,context,true);
  const existing=tfgDraftRead_(book);
  const {rows,view}=tfgDraftPlan_(source,existing,input.asOf,today);
  view.token=tfgScheduleToken_([book.getId(),user,today,view,rows,existing.rows,source.report.coverage]);
  return {book,existing,rows,view};
}

function tfgMigrationDraftPreview(input) {
  return tfgDraftBuild_(input).view;
}

function tfgMigrationDraftSave(input) {
  if (input.confirmed!==true || !input.token) throw Error('下書きの追加内容を確認してください');
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const {book,existing,rows,view}=tfgDraftBuild_(input);
    if (input.token!==view.token || !rows.length)
      throw Error('下書きの対象が変わりました。もう一度確認してください');
    const sheet=existing.sheet||book.insertSheet('TFG_MigrationDrafts');
    const n=existing.rows.length;
    const block=n?rows:[tfgDraftHeaders_(),...rows];
    if (n!==sheet.getLastRow()) throw Error('下書き台帳が更新されました。再確認してください');
    const capacity=sheet.getMaxRows();
    if (n+block.length>capacity) sheet.insertRowsAfter(capacity,n+block.length-capacity);
    const range=sheet.getRange(n+1,1,block.length,block[0].length);
    range.setNumberFormat('@');
    range.setValues(block);
    if (!n) {
      sheet.setFrozenRows(1);
      sheet.setColumnWidth(2,225);
      sheet.setColumnWidth(4,230);
      sheet.setColumnWidths(5,13,166);
      sheet.getRange(1,1,1,10).setBackground('#dbe8ee');
      sheet.getRange(1,11,1,7).setBackground('#ffedce');
    }
    SpreadsheetApp.flush();
    return {saved:rows.length,members:view.members};
  } finally {
    lock.releaseLock();
  }
}
