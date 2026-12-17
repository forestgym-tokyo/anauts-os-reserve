// TFG only, restricted spreadsheet. A preview never creates customers, sends
// mail or contacts either provider. Only the existing timer calls Stripe.
function showTfgTransfers() {
  tfgRateContext_();
  const html=HtmlService.createHtmlOutputFromFile('TfgMigration')
    .append('<script>openTransfers()</script>').setWidth(1060).setHeight(735);
  SpreadsheetApp.getUi().showModalDialog(html,'TFG ｜ カード再登録・切替管理');
}

function tfgTransferLedger_(book) {
  const sheet=book.getSheetByName('StripeContracts');
  if (!sheet) throw Error('StripeContracts を初期化してください');
  const range=sheet.getDataRange(),rows=range.getValues();
  const headers=stripeContractHeaders_();
  if (headers.some((h,i)=>rows[0][i]!==h) || range.getFormulas().some(r=>r.slice(0,9).some(Boolean)))
    throw Error('StripeContracts の見出しと数式を確認してください');
  return {sheet,rows,index:stripeAgreementIndex_(rows)};
}

function tfgTransferConfig_(p) {
  const mode=p.getProperty('ANAUTS_STRIPE_MODE');
  const returnUrl=p.getProperty('ANAUTS_RETURN_URL')||'';
  if (!['test','live'].includes(mode) || !/^https:\/\/[^\s/]+(?:\/\S*)?$/.test(returnUrl) ||
      !(p.getProperty('ANAUTS_STRIPE_KEY')||'').startsWith('sk_'+mode+'_'))
    throw Error('Stripe の環境・鍵・登録後のURLを確認してください');
  return {mode,returnUrl,testEmail:mode==='test'?stripeEmail_(p.getProperty('ANAUTS_STRIPE_TEST_EMAIL')):''};
}

// Freeze the invitation terms. The stop date is the only field entered after
// Checkout. New pauses and price changes use the usual schedule after activation.
function tfgTransferEvidence_(r) {
  return tfgScheduleToken_([...r.slice(0,11),...r.slice(12)]);
}

function tfgTransferTerms_(s) {
  // Due advances after each payment. Authorized pause and withdrawal
  // amendments are tracked separately by the schedule editor.
  const schedule=s.schedule?{...s.schedule,pauses:[],lastMonth:''}:null;
  return tfgScheduleToken_([s.email,s.product,s.mode,s.returnUrl,s.amount,s.due,s.anchor,
    s.plan,s.contractDate,s.rateReview,schedule,s.migration.sourceId,s.migration.evidence]);
}

function tfgTransferRegistration_(s) {
  return tfgScheduleToken_([s.id,s.email,s.customer,s.session,s.method,s.consentChecked,s.terms,
    s.migration.terms,s.migration.registeredOn]);
}

function tfgTransferApproval_(s) {
  const m=s.migration;
  return tfgScheduleToken_([s.id,s.email,s.product,s.mode,m.sourceId,m.evidence,m.terms,m.first,m.price,
    m.registration,m.registeredOn,m.stop,m.approvedBy,m.activatedAt,m.proof]);
}

function tfgTransferApproved_(s) {
  const m=s.migration;
  return !!(m?.activatedAt && m.approvedBy && m.proof && m.stop && s.method && s.consentChecked &&
    m.approval===tfgTransferApproval_(s));
}

function tfgTransferBound_(s,row,drafts) {
  const m=s.migration;
  if (!m || !Array.isArray(s.receipts) || !s.id || stripeEmail_(row[1])!==s.email || row[8]!==s.product ||
      row[2]!==m.price || String(row[3])!==m.first || row[4]!=='MIGRATE' || s.anchor!==27)
    throw Error('Transfer changed');
  if (m.activatedAt && !tfgTransferApproved_(s)) throw Error('Transfer changed');
  if (!s.schedule && s.amount!==m.price) throw Error('Transfer changed');
  if (s.method && !s.priorTerms?.length && m.registration!==tfgTransferRegistration_(s)) throw Error('Transfer changed');
  if (s.receipts.length) {
    if (!m.activatedAt || s.receipts[0].date!==m.first || !(s.due>m.first)) throw Error('Transfer changed');
    return;
  }
  const r=drafts.rows[drafts.byId.get(m.sourceId)];
  if (!r || r[1]!==s.email || (r[2]==='会費'?'MEMBERSHIP':'LOCKER')!==s.product ||
      tfgTransferEvidence_(r)!==m.evidence || r[12]!==m.first || s.due!==m.first || +r[13]!==m.price)
    throw Error('Transfer changed');
  if (!s.priorTerms?.length && m.terms!==tfgTransferTerms_(s)) throw Error('Transfer changed');
  if (m.activatedAt) {
    if (r[11].trim()!==m.stop) throw Error('Transfer changed');
  } else if (s.intent || s.installment || s.revision || s.stop || s.priorTerms?.length ||
      s.schedule?.pauses.length || s.schedule?.lastMonth) {
    throw Error('Transfer changed');
  }
  return r;
}

// In addition to the standard ACT check, re-read the withdrawal and suspension
// forms before inviting and before the first charge. No name-based matching.
function tfgTransferMembers_(p,today) {
  const book=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID'));
  const requests=book.getSheetByName('withdrawal_requests');
  const leaves=tfgLeaveIndex_(p);
  if (!requests || !requests.getLastRow() || !leaves) throw Error('退会申請と休会届を照合できません');
  if (requests.getLastRow()===1)
    tfgMigrationRows_(requests.getDataRange().getDisplayValues(),['メールアドレス','退会期日']);
  const withdrawals=tfgWithdrawalIndex_(requests);
  const records=tfgMigrationMaster_(book.getSheetByName('master').getDataRange().getDisplayValues());
  const map=new Map();
  for (const [address,status,method,name,debt,detail] of records) {
    const email=stripeEmail_(address);
    if (!email) continue;
    const blocked=map.has(email) || status!=='ACT' || stripeBankDebit_(method) || tfgHasBalance_(debt) ||
      detail.admin || withdrawals.has(email) || !tfgCutoverName_(name) ||
      (leaves.get(email)||[]).some(r=>!r.valid || r.end>=today || tfgCutoverName_(r.name)!==tfgCutoverName_(name));
    map.set(email,blocked?'':tfgCutoverName_(name));
  }
  return map;
}

function tfgTransferPlan_(r,choice,config,rates,today) {
  const email=r[1],locker=r[2]==='ロッカー',price=+r[13];
  const s={email,product:locker?'LOCKER':'MEMBERSHIP',mode:config.mode,returnUrl:config.returnUrl,
    amount:price,anchor:27,due:r[12],receipts:[],migration:{sourceId:r[0],first:r[12],price,evidence:tfgTransferEvidence_(r)}};
  if (choice.plan==='campaign' && !locker) {
    const {created,loyalty}=choice;
    if (!tfgValidDate_(created) || created>today || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(loyalty) ||
        loyalty<tfgMonth_(created.slice(0,7),13) || loyalty>tfgMonth_(today.slice(0,7),13))
      throw Error('契約 '+r[0]+' の当初契約日・過去の休会を反映した長期料金開始月を確認してください');
    s.plan='キャンペーンレギュラー';
    s.contractDate=created;
    s.rateReview=tfgMonth_(loyalty,-1)+'-27';
    const effective=tfgRevision_(rates,s)||tfgRateOn_(rates,created);
    s.schedule={rates:effective.values.slice(),pauses:[],lastMonth:''};
    s.amount=s.schedule.rates[0];
    if (tfgInstallment_(s).amount!==price)
      throw Error('契約 '+r[0]+' の初回予定額が料金表・長期料金の適用月と一致しません');
  } else if (choice.plan!=='fixed' || (!locker && /キャンペーンレギュラー/.test(r[3]))) {
    throw Error('契約 '+r[0]+' のプランを確認してください');
  }
  s.migration.terms=tfgTransferTerms_(s);
  return s;
}

// Require positive evidence of closure and recheck ALL bills and recent
// receipts. An absent contract, a blank CSV or "stopped" alone is insufficient.
function tfgTransferProof_(files,today) {
  if (!files || files.asOf!==today) throw Error('旧請求の停止後に本日取得したCSVを指定してください');
  const cols=['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス'];
  const charges=tfgMigrationRows_(files.charges,['請求番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日']);
  const history=tfgPaymentHistory_(charges,today);
  const {map,scheduled}=tfgCoverageSource_(files,cols,[],charges);
  const groups=new Map();
  for (const c of map.values()) {
    if (!groups.has(c.identity)) groups.set(c.identity,[]);
    groups.get(c.identity).push(c);
  }
  const proof=tfgScheduleToken_([today,files.allContracts,files.currentBills,files.futureBills,charges]);
  return (r,name)=>{
    const [id,email,kind,item,start,next,amount,receipts]=r;
    const c=map.get(id);
    if (!c || c.identity!==email || tfgCutoverName_(c.name)!==name || c.kind!==kind ||
        c.item!==item || c.method!=='card' || c.start!==start || !tfgValidDate_(c.end) ||
        c.end<start || c.end>=next || c.end>today || c.next)
      throw Error('契約 '+id+' の旧契約終了・次回予定なしを確認できません');
    const windowStart=tfgMonth_(next.slice(0,7),-3)+'-01';
    const recent=(history.get(id)||[]).filter(h=>h.scheduled>=windowStart)
      .sort((a,b)=>a.scheduled.localeCompare(b.scheduled));
    if (recent.length!==3 || recent.map(h=>h.bill).join(' / ')!==receipts ||
        recent.some((h,i)=>h.scheduled!==tfgMonth_(next.slice(0,7),i-3)+'-27' ||
          h.status!=='成功' || h.refund || h.method!=='クレジットカード' ||
          h.amount!==amount || h.executed!==h.scheduled))
      throw Error('契約 '+id+' の入金・返金・直近3回の履歴を確認してください');
    for (const other of groups.get(email)) {
      if (other.kind===(kind==='会費'?'ロッカー':'会費')) continue;
      const paid=(history.get(other.id)||[]);
      if (other.kind==='単発') {
        if (other.item.includes('休会') && (other.hasBill || other.next>=today))
          throw Error('契約 '+id+' の休会費の請求予定を確認してください');
        if (other.pauseMonths && paid.some(h=>h.status==='成功' && !h.refund &&
            tfgMonth_(h.scheduled.slice(0,7),other.pauseMonths)>=tfgMonth_(next.slice(0,7),1)))
          throw Error('契約 '+id+' の支払済み休会費を確認してください');
        continue;
      }
      if (scheduled.has(other.id) || (other.next && (!tfgValidDate_(other.next) || other.next>=today)) ||
          !tfgValidDate_(other.end) || other.end>=next ||
          paid.some(h=>h.scheduled>=next || h.executed>=next))
        throw Error('契約 '+id+' に旧請求または同じメールの継続契約が残っています');
    }
    return proof;
  };
}

function tfgTransferItem_(s,i,status,error,today) {
  const m=s.migration,paid=s.receipts.length>0,active=!!m.activatedAt,closed=status==='stopped';
  const late=!active && m.first<=today;
  const issue=!closed && (!!error || late || ['review','authentication','hold'].includes(status));
  const stage=closed?'停止済み':issue?'要確認':active?(paid?'決済実績あり':'初回待ち'):
    status==='registered'?'切替待ち':status==='expired'?'期限切れ':status==='quota'?'送信枠待ち':s.sent?'登録待ち':'案内準備中';
  const actions=[];
  if (!closed && !active && !s.intent && !paid) {
    if (!issue && status==='registered' && s.method && s.consentChecked) actions.push('activate');
    if (!issue && status==='expired' && !s.method && s.session && m.expiredSession===s.session) actions.push('reissue');
    actions.push('cancel');
  }
  const amount=s.schedule?tfgInstallment_(s)?.amount:s.amount;
  return {id:m.sourceId,line:i+1,email:s.email,kind:s.product==='LOCKER'?'ロッカー':'会費',
    plan:s.plan||'固定月額',loyalty:s.schedule?tfgLoyaltyMonth_(s):'',first:m.first,
    due:s.due,amount:amount||0,price:m.price,stage,status,actions,mode:s.mode,
    sent:m.sentOn||'',registered:m.registeredOn||'',stop:m.stop||'',attempt:m.attempt||1,
    note:closed?'':late?'切替期限超過。旧請求と利用月を再確認':error?'台帳 H 列を確認':issue?'決済状態を確認':''};
}

function tfgTransferList() {
  const {today,p}=tfgRateContext_();
  const book=SpreadsheetApp.getActiveSpreadsheet();
  const {rows}=tfgTransferLedger_(book);
  const items=[];
  for (let i=1;i<rows.length;i++) {
    const r=rows[i];
    if (r[4]!=='MIGRATE' && !String(r[6]).includes('"migration":')) continue;
    try {
      const s=JSON.parse(r[6]);
      const item=tfgTransferItem_(s,i,r[5],r[7],today);
      if (r[4]!=='MIGRATE' && r[5]!=='stopped') {
        item.actions=[];item.stage='要確認';item.note='台帳の停止指示を確認';
      }
      items.push(item);
    } catch (_) {
      items.push({line:i+1,id:'',stage:'要確認',actions:[],note:'台帳の契約情報を確認'});
    }
  }
  tfgDisplayMemberNames_(items,p);
  return {items,today,mode:p.getProperty('ANAUTS_STRIPE_MODE')};
}

function tfgTransferBatch_(input) {
  const {p,today,user}=tfgRateContext_();
  const {action,selected}=input;
  if (!['invite','activate','reissue','cancel'].includes(action) || !Array.isArray(selected) ||
      !selected.length || selected.some(c=>typeof c.id!=='string' || !/^\d+$/.test(c.id)) ||
      new Set(selected.map(c=>c.id)).size!==selected.length)
    throw Error('操作と対象契約を選択してください');
  const book=SpreadsheetApp.getActiveSpreadsheet(),invite=action==='invite',cancel=action==='cancel';
  const config=cancel?{mode:p.getProperty('ANAUTS_STRIPE_MODE')}:tfgTransferConfig_(p);
  const {sheet,rows,index}=tfgTransferLedger_(book);
  const built=invite?tfgDraftBuild_(input.source):null;
  if (invite && (input.source.asOf!==today || input.draftToken!==built.view.token))
    throw Error('本日取得したCSVで下書きを再点検してください');
  const eligible=new Set(built?.view.items.filter(r=>r.canInvite).map(r=>r.id)||[]);
  const drafts=built?.existing||(cancel?null:tfgDraftRead_(book));
  const verify=action==='activate'?tfgTransferProof_(input.files,today):null;
  const members=cancel?null:tfgTransferMembers_(p,today);
  const rates=tfgRateList_(p);
  const entries=[],items=[],targets=new Set();
  for (const choice of selected) {
    const id=choice.id;
    let s,i,r,proof='',status;
    if (invite) {
      if (!eligible.has(id)) throw Error('契約 '+id+' は再登録案内の対象外です');
      r=drafts.rows[drafts.byId.get(id)];
      s=tfgTransferPlan_(r,choice,config,rates,today);
      i=rows.length+entries.length;
      status='queued';
    } else {
      i=choice.line-1;
      const row=rows[i];
      if (!Number.isInteger(i) || i<1 || !row || row[4]!=='MIGRATE') throw Error('対象行を再読込してください');
      s=JSON.parse(row[6]||'null');
      if (s?.migration?.sourceId!==id || !tfgTransferItem_(s,i,row[5],row[7],today).actions.includes(action))
        throw Error('契約 '+id+' の状態が変わりました。再読込してください');
      if (!cancel) {
        r=tfgTransferBound_(s,row,drafts);
        if (tfgDraftReview_(r,today,!verify).length || (!verify && r[11].trim()) ||
            (verify && (!s.migration.registeredOn || r[11].trim()<s.migration.registeredOn)))
          throw Error('契約 '+id+' の下書きとカード登録後の旧請求停止確認日（L列）を確認してください');
        if (verify) proof=verify(r,members.get(s.email));
      }
      status=row[5];
    }
    const key=tfgDraftKey_(s.email,s.product);
    if (targets.has(key) || s.mode!==config.mode) throw Error('対象の重複またはStripe環境の相違があります');
    targets.add(key);
    if (!cancel) {
      if (!members.get(s.email) || stripeConflict_(rows,i,s.email,s.product,index))
        throw Error('契約 '+id+' の重複・会員状態・休退会・支払方法を確認してください');
      if (!stripeRecipientAllowed_(s.mode,s.email,config.testEmail) || s.returnUrl!==config.returnUrl)
        throw Error('テスト宛先または登録後のURLを確認してください');
      if (tfgRateChanged_(s,tfgRevision_(rates,s))) throw Error('料金が変わりました。再登録条件を確認してください');
    }
    entries.push({i,s,proof,stop:r?.[11].trim()||'',before:invite?null:rows[i].slice(0,9)});
    items.push(tfgTransferItem_(s,i,status,'',today));
  }
  const token=tfgScheduleToken_([book.getId(),user,today,config,action,built?.view.token,entries]);
  return {sheet,rows,entries,user,today,p,view:{items,action,mode:config.mode,token}};
}

function tfgTransferPreview(input) {
  const {view,p}=tfgTransferBatch_(input);
  tfgDisplayMemberNames_(view.items,p);
  return view;
}

function tfgTransferSave(input) {
  if (!input.token || input.confirmed!==true) throw Error('対象の一覧と操作を確認してください');
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const {sheet,rows,entries,user,today,view}=tfgTransferBatch_(input);
    if (view.token!==input.token) throw Error('確認後に内容が変わりました。再度確認してください');
    const now=new Date().toISOString(),fresh=sheet.getDataRange().getValues();
    const freshIndex=stripeAgreementIndex_(fresh);
    if (fresh.length!==rows.length || entries.some(({i,before,s})=>
        (before && JSON.stringify(before)!==JSON.stringify(fresh[i]?.slice(0,9))) ||
        (view.action!=='cancel' && stripeConflict_(fresh,i,s.email,s.product,freshIndex))))
      throw Error('決済台帳が更新されました。再読込してください');
    if (view.action==='invite') {
      const block=entries.map(({s})=>{
        s.id=Utilities.getUuid();
        Object.assign(s.migration,{queuedBy:user,queuedAt:now,attempt:1});
        return ['',s.email,s.migration.price,s.due,'MIGRATE','queued',JSON.stringify(s),'',s.product];
      });
      const capacity=sheet.getMaxRows();
      if (rows.length+block.length>capacity) sheet.insertRowsAfter(capacity,rows.length+block.length-capacity);
      sheet.getRange(rows.length+1,4,block.length,1).setNumberFormat('@');
      sheet.getRange(rows.length+1,1,block.length,9).setValues(block);
    } else {
      // Only update selected contiguous ranges. Never rewrite other contracts.
      const runs=[];
      for (const {s,i,stop,proof} of entries.sort((a,b)=>a.i-b.i)) {
        let status;
        const m=s.migration;
        if (view.action==='activate') {
          Object.assign(m,{activatedAt:now,approvedBy:user,stop,proof});
          m.approval=tfgTransferApproval_(s);
          status='active';
        } else if (view.action==='cancel') {
          Object.assign(m,{cancelledAt:now,cancelledBy:user});
          s.stop=true;
          delete s.url;
          status='stopped';
        } else {
          Object.assign(m,{attempt:m.attempt+1,reissuedBy:user,reissuedAt:now});
          delete m.sentOn;delete m.nextPoll;delete m.expiredSession;
          delete s.url;delete s.session;delete s.sent;
          status='setup';
        }
        let run=runs[runs.length-1];
        if (!run || run.start+run.values.length!==i) {
          run={start:i,values:[]};runs.push(run);
        }
        run.values.push([status,JSON.stringify(s),'']);
      }
      for (const run of runs) sheet.getRange(run.start+1,6,run.values.length,3).setValues(run.values);
    }
    SpreadsheetApp.flush();
    return {action:view.action,count:entries.length,today};
  } finally {
    lock.releaseLock();
  }
}
