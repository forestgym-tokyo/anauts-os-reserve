// Read-only comparison. No provider calls or writes to either ledger.
function showTfgMigration() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgMigration')
    .setWidth(1060).setHeight(720),'TFG ｜ 月額パンダ移行前チェック');
}

function tfgMigrationRows_(rows, names, includeLine=false) {
  const headers=rows[0].map(v=>String(v).trim());
  const cols=names.map(name=>headers.indexOf(name));
  if(new Set(cols).size!==cols.length || cols.some((i,n)=>i<0 || headers.lastIndexOf(names[n])!==i))
    throw Error('列名の不足または重複があります。'+names.join(' / '));
  return rows.slice(1).flatMap((r,index)=>{
    if (!r.some(v=>String(v).trim())) return [];
    if(r.length!==headers.length) throw Error('列数が一致しない行があります');
    const values=cols.map(i=>String(r[i]).trim());
    if (includeLine) values.push(index+2);
    return [values];
  });
}

function tfgMigrationCompare_(members,payments,master,contracts,withdrawals=new Map()) {
  const group=rows=>{
    const map=new Map();
    for(const r of rows){
      const id=stripeEmail_(r[0]);
      if(!id) continue;
      if(!map.has(id)) map.set(id,[]);
      map.get(id).push(r);
    }
    return map;
  };
  const users=group(members), history=group(payments), records=group(master);
  const registered=group(contracts.filter(r=>r[1]!=='stopped'));
  const seen=new Set(), duplicates=new Set();
  for(const [,key] of payments){
    if(seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  const result=members.map(([email,method],i)=>{
    const id=stripeEmail_(email);
    const record=records.get(id)||[], events=history.get(id)||[];
    const issues=[];
    const bank=['口座振替','口振'].includes(method);
    if(!id) issues.push('メール形式確認');
    else if(users.get(id).length!==1) issues.push('メール重複');
    if(registered.has(id)) issues.push('Stripe台帳に登録あり');
    if(bank) return [id||'行'+(i+2),'口座振替を維持',issues.join('・')];
    if(!['カード','クレジットカード','クレジット'].includes(method)) issues.push('支払方法不明');
    if(record.length!==1) issues.push(record.length?'マスターのメール重複':'マスター未一致');
    else {
      if(/口座振替|口振/.test(record[0][2]||'')) issues.push('マスター口座振替');
      if(tfgHasBalance_(record[0][4])) issues.push('未払金確認');
      if(record[0][1]!=='ACT') issues.push('契約状態確認');
    }
    if(withdrawals.has(id)) issues.push('退会申請の確認');
    if(!events.length) issues.push('履歴なし');
    if(events.some(([,key])=>!key||duplicates.has(key))) issues.push('決済ID不足・重複');
    if(events.some(([,key,date,amount,status])=>!['成功','決済成功','決済済'].includes(status)||
      !/^[1-9]\d*$/.test(amount.replace(/^(\d{1,3}(,\d{3})+)$/,v=>v.replace(/,/g,'')))||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)) issues.push('決済結果・金額・日付確認');
    return [id||'行'+(i+2),issues.length?'要確認':'カード移行候補',issues.join('・')];
  });
  return {result,unmatched:payments.filter(r=>!users.has(stripeEmail_(r[0]))).length};
}

function tfgMigrationMaster_(data) {
  const optional=['支払方法','name','note','未払金','スタート日','初月日割り会費','クレカ登録状況','adminUnlimited']
    .filter(name=>data[0].some(h=>h.trim()===name));
  return tfgMigrationRows_(data,['email','status',...optional],true).map(row=>{
    const read=name=>optional.includes(name)?row[2+optional.indexOf(name)]:'';
    const method=read('支払方法');
    const initial=read('初月日割り会費').replace(/^([1-9]\d{0,2}(,\d{3})+)$/,v=>v.replace(/,/g,''));
    const detail={line:row[row.length-1],start:tfgMasterDate_(read('スタート日')),
      amount:/^[1-9]\d{0,7}$/.test(initial)?Number(initial):0,card:read('クレカ登録状況')};
    if (/^(1|TRUE)$/i.test(read('adminUnlimited'))) detail.admin=true;
    return [...row.slice(0,2),stripeBankDebit_(method,read('note'))?'口座振替':method,read('name'),read('未払金'),detail];
  });
}

// Reserve both the address in the sheet and the one bound to a contract.
// Editing the visible email alone must never free an existing agreement.
function tfgMigrationLedger_(data) {
  const optional=['product','state'].filter(k=>data[0].some(h=>h.trim()===k));
  const rows=tfgMigrationRows_(data,['email','status',...optional]);
  const ledger=[];
  for (const [email,status,...fields] of rows) {
    if (status==='stopped') continue;
    const product=fields[optional.indexOf('product')]||'MEMBERSHIP';
    const json=fields[optional.indexOf('state')];
    for (const [key,type] of stripeAgreementKeys_(email,product,json)) ledger.push([key,status,type]);
  }
  return ledger;
}

function tfgMigrationPreview(input) {
  const {p}=tfgRateContext_();
  if (input.memberCols.length!==2 || input.historyCols.length!==5) throw Error('メール形式の列を確認してください');
  const book=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID'));
  const master=book.getSheetByName('master');
  const contracts=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const data=master.getDataRange().getDisplayValues();
  return tfgMigrationCompare_(tfgMigrationRows_(input.members,input.memberCols),
    tfgMigrationRows_(input.history,input.historyCols),
    tfgMigrationMaster_(data),
    tfgMigrationLedger_(contracts.getDataRange().getDisplayValues()),
    tfgWithdrawalIndex_(book.getSheetByName('withdrawal_requests')));
}

// Native 月額パンダ exports. Join the two files only by exact 契約番号.
// The history export has no email. Use the one on its linked contract.
function tfgPandaProduct_(raw) {
  const match=String(raw).normalize('NFKC').trim().match(/^(.+?)\s+-\s+(クレジット決済|口座振替)(\(単発決済\))?$/);
  if (!match) return {kind:'不明'};
  const item=match[1].replace(/\s/g,'');
  const method=match[2]==='口座振替'?'bank':'card';
  const pause=item.match(/^【休会】([1-6])[かヶケカ]月$/);
  const kind=match[3]?'単発':item==='プライベートロッカー'?'ロッカー':
    item.includes('休会')?'継続休会':/パーソナル|初月|精算/.test(item)?'不明':/レギュラー|平日|NIGHT365|高校生会員|キャンペーン|秋の特典祭り/.test(item)?'会費':'不明';
  return {item,kind,method,pauseMonths:pause?+pause[1]:0};
}

function tfgHasBalance_(value) {
  return !['','FALSE','0'].includes(String(value??'').trim().toUpperCase());
}

function tfgMasterDate_(value) {
  const match=String(value).trim().match(/^(\d{4})[年\/-](\d{1,2})[月\/-](\d{1,2})日?$/);
  const date=match && [match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-');
  return tfgValidDate_(date)?date:'';
}

// Use only the email and effective date. A request, including a
// historical one, is a reason to verify the account, not a cancellation.
function tfgWithdrawalIndex_(sheet) {
  const result=new Map();
  if (!sheet || sheet.getLastRow()<2) return result;
  const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0].map(x=>x.trim());
  const count=sheet.getLastRow()-1;
  const [addresses,dates]=['メールアドレス','退会期日'].map(key=>{
    const i=headers.indexOf(key);
    if (i<0 || headers.lastIndexOf(key)!==i) throw Error('退会申請の列名を確認してください');
    return sheet.getRange(2,i+1,count,1).getDisplayValues();
  });
  addresses.forEach(([raw],i)=>{
    const email=stripeEmail_(raw);
    if (!email) return;
    const date=tfgMasterDate_(dates[i][0]);
    const latest=result.get(email)||'';
    if (!date) result.set(email,'要確認');
    else if (date>latest) result.set(email,date);
  });
  return result;
}

// Compare by provider contract id. Do not include names, emails or product
// descriptions in the returned differences. Omitted rows are not cancellations.
function tfgPandaChanges_(current,previous) {
  if (!previous?.length) throw Error('前回の契約CSVが空です');
  const labels=['契約番号','商品','氏名','開始日','終了日','次回決済日','メール'];
  const before=new Map(),seen=new Set(),changes=[];
  for (const row of previous) {
    if (!/^\d+$/.test(row[0]) || before.has(row[0])) throw Error('前回の契約番号に不備または重複があります');
    before.set(row[0],row);
  }
  for (const row of current) {
    const id=row[0],old=before.get(id);
    if (!/^\d+$/.test(id) || seen.has(id)) throw Error('今回の契約番号に不備または重複があります');
    seen.add(id);
    if (!old) {changes.push([id,'今回のみ','',row[5]]);continue;}
    const fields=labels.filter((_,i)=>{
      if (i===6 && stripeEmail_(old[i])) return stripeEmail_(old[i])!==stripeEmail_(row[i]);
      return old[i]!==row[i];
    });
    if (fields.length) changes.push([id,fields.join('・'),old[5],row[5]]);
  }
  for (const [id,old] of before) if (!seen.has(id)) changes.push([id,'前回のみ',old[5],'']);
  return changes;
}

// Evidence for this preview only. Never change master records or the live
// Stripe identity check. A second preview must reproduce the same evidence.
function tfgPandaDuplicate_(c,records,initials,history,changed,asOf) {
  const norm=v=>String(v||'').normalize('NFKC').replace(/\s/g,'');
  if (c.kind!=='会費' || records.length!==2 || !norm(c.name) || initials.length!==1 ||
      records.some(([,status,method,name,debt,d])=>status!=='ACT' || /口座振替|口振/.test(method) ||
        norm(name)!==norm(c.name) || tfgHasBalance_(debt) || !d?.start || !d.amount)) return null;
  const selected=records.find(r=>r[5].card==='登録済')?.[5];
  const other=records.find(r=>!r[5].card)?.[5];
  if (!selected || !other || selected.start!==c.start || other.start===c.start ||
      other.amount===selected.amount) return null;
  const first=initials[0], events=history.get(first.id)||[];
  if (first.method!=='card' || first.end || first.next || first.start!==c.start ||
      norm(first.name)!==norm(c.name) || events.length!==1 ||
      (changed.has(first.id) && changed.get(first.id)!=='今回のみ')) return null;
  const paid=events[0];
  const due=new Date(Date.parse(c.start)+86400000).toISOString().slice(0,10);
  if (paid.status!=='成功' || paid.refund || paid.method!=='クレジットカード' ||
      paid.executed!==due || paid.scheduled!==due || +paid.amount!==selected.amount ||
      norm(paid.name)!==norm(c.name) || norm(paid.item)!==first.item) return null;
  const token=tfgScheduleToken_([asOf,c,records,history.get(c.id),first,paid]);
  return {token,id:c.id,initial:first.id,paid:paid.executed,selected,other};
}

function tfgPaymentHistory_(charges,asOf,counts={paid:0,failed:0,refunded:0}) {
  const validId=v=>/^[0-9]+$/.test(v);
  const history=new Map(),bills=new Set();
  for (const event of charges) {
    const [bill,name,contract,item,method,amount,scheduled,executed,status,refund]=event;
    if (!validId(bill) || !validId(contract) || bills.has(bill))
      throw Error('請求番号の重複、または番号の不備があります');
    bills.add(bill);
    if (!tfgValidDate_(scheduled) || !tfgValidDate_(executed) || executed>asOf ||
        !/^[1-9]\d*$/.test(amount) || !Number.isSafeInteger(+amount) ||
        !['クレジットカード','口座振替','手動'].includes(method) ||
        !['成功','失敗'].includes(status) ||
        (refund && (status!=='成功'||!tfgValidDate_(refund)||refund>asOf)))
      throw Error('決済履歴の日付・金額・決済結果・基準日を確認してください');
    if (refund) counts.refunded++;
    else if (status==='成功') counts.paid++;
    else counts.failed++;
    if (!history.has(contract)) history.set(contract,[]);
    history.get(contract).push({bill,name,item,method,amount,scheduled,executed,status,refund});
  }
  return history;
}

function tfgPandaCompare_(contracts,charges,master,ledger,asOf,withdrawals=new Map(),previous=null,decisions=[],requests=null) {
  if (!tfgValidDate_(asOf) || !contracts.length || !charges.length) throw Error('基準日とCSVを確認してください');
  const norm=v=>String(v||'').normalize('NFKC').replace(/\s/g,'');
  const validId=v=>/^[0-9]+$/.test(v);
  function group(map,key,value) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(value);
  }
  if (!Array.isArray(decisions) || new Set(decisions).size!==decisions.length)
    throw Error('重複確認の選択を確認してください');
  const pending=new Set(decisions),proposals=[];
  const counts={contracts:contracts.length,charges:charges.length,paid:0,failed:0,refunded:0,
    matched:0,orphanContracts:0,unmatched:0,single:0,bank:0,overdue:0,upcoming:0,
    membership:0,locker:0,pause:0,noHistory:0,upcomingPaid:0,pauseConflict:0};
  const history=tfgPaymentHistory_(charges,asOf,counts),ids=new Set();
  const changes=previous?tfgPandaChanges_(contracts,previous):null;
  const changed=new Map((changes||[]).map(([id,field])=>[id,field]));
  const byMail=new Map(),byName=new Map(),existing=new Map();
  for (const row of master) {
    const email=stripeEmail_(row[0]);
    if (norm(row[3])) group(byName,norm(row[3]),row);
    if (email) group(byMail,email,row);
  }
  for (const [address,status,product] of ledger) {
    const email=stripeEmail_(address);
    if (email && status!=='stopped') group(existing,email,product||'MEMBERSHIP');
  }
  const upcoming=new Map(),leaves=new Map(),namesByEmail=new Map(),candidateEmails=new Set();
  const source=contracts.map(([id,product,name,start,end,next,email])=>{
    if (!validId(id) || ids.has(id)) throw Error('契約番号の重複または不備があります');
    ids.add(id);
    const data=tfgPandaProduct_(product);
    const identity=stripeEmail_(email);
    const active=tfgValidDate_(next) && next>=asOf;
    const leave=data.kind==='単発' && data.item.includes('休会');
    if (identity && active && (data.kind!=='単発' || leave)) {
      if (!namesByEmail.has(identity)) namesByEmail.set(identity,new Set());
      namesByEmail.get(identity).add(norm(name));
      if (leave) group(leaves,identity,{...data,next});
      else group(upcoming,identity,data.kind);
    }
    return {id,identity,name,start,end,next,active,...data};
  });
  const initials=new Map(),pauseFees=new Map(),recurring=new Map(),overlaps=new Map();
  for (const c of source) {
    if (!c.identity) continue;
    if (c.kind==='単発' && c.pauseMonths) group(pauseFees,c.identity,c);
    if (c.kind==='単発' && /^初月日割り?会費$/.test(c.item)) group(initials,c.identity,c);
    if (['会費','ロッカー','継続休会'].includes(c.kind)) group(recurring,c.identity+'\n'+c.kind,c);
  }
  let bankGroups=0;
  for (const group of recurring.values()) {
    if (group.length<2 || !group.some(c=>c.method==='bank')) continue;
    bankGroups++;
    for (const c of group) overlaps.set(c.id,group.filter(v=>v.id!==c.id).map(v=>v.id));
  }
  for (const [id,events] of history) {
    if (!ids.has(id)) {counts.unmatched+=events.length;counts.orphanContracts++;}
  }
  const audit=[];
  const result=source.map(c=>{
    const events=history.get(c.id)||[];
    if (events.length) counts.matched++;
    const issues=[];
    const paid=events.filter(r=>r.status==='成功'&&!r.refund);
    const latest=paid.reduce((last,r)=>!last || r.executed>last.executed ||
      (r.executed===last.executed && (r.scheduled>last.scheduled ||
        (r.scheduled===last.scheduled && Number(r.bill)>Number(last.bill))))?r:last,null);
    const row=(status,match='')=>[c.id,status,issues.join('・'),c.kind,c.next,match,
      latest?.executed||'',latest?.amount||''];
    if (events.some(r=>norm(r.name)!==norm(c.name) || norm(r.item)!==c.item))
      issues.push('履歴の氏名・商品不一致');
    if (c.kind==='単発') {counts.single++;return row('単発・対象外');}
    if (overlaps.has(c.id)) {
      issues.push('口座振替と同種契約あり（'+overlaps.get(c.id).join('、')+'）');
      if (c.method==='bank') {
        const failed=events.filter(e=>e.status==='失敗').length;
        if (failed) issues.push('失敗履歴 '+failed+'件');
        if (!events.length) issues.push('同契約の履歴なし');
        if (!c.active) issues.push('次回日が過去または不明');
      }
    }
    if (c.method==='bank') {counts.bank++;return row('口座振替を維持');}
    if (c.kind==='不明') {issues.push('商品確認');return row('要確認');}
    if (!c.active) {counts.overdue++;issues.push('次回日が過去または不明');return row('要確認');}
    counts.upcoming++;
    if (c.kind==='会費') counts.membership++;
    if (c.kind==='ロッカー') counts.locker++;
    if (c.kind==='継続休会') {counts.pause++;issues.push('継続休会・個別確認');}
    if (changed.has(c.id) && changed.get(c.id)!=='今回のみ') issues.push('前回から変更（'+changed.get(c.id)+'）');
    if (!events.length) {counts.noHistory++;issues.push('同契約の履歴なし');}
    else if (!latest) issues.push('成功実績なし');
    else counts.upcomingPaid++;
    if (!tfgValidDate_(c.start) || c.start>c.next || c.end || !c.next.endsWith('-27')) issues.push('契約期間・次回日確認');
    if (events.some(r=>r.status==='失敗'||r.refund)) issues.push('失敗・返金履歴あり');
    if (paid.some(r=>r.scheduled>=c.next)) issues.push('次回以降に成功実績あり');
    if (latest && latest.method!=='クレジットカード') issues.push('直近決済手段確認');
    if ((upcoming.get(c.identity)||[]).filter(kind=>kind===c.kind).length>1) issues.push('同種の継続契約重複');
    if (c.kind==='会費' && leaves.has(c.identity)) {
      const pauses=leaves.get(c.identity);
      const pause=pauses[0];
      if (pauses.length!==1 || !pause.pauseMonths || !pause.next.endsWith('-27')) issues.push('休会期間確認');
      else {
        const expected=tfgMonth_(pause.next.slice(0,7),pause.pauseMonths)+'-27';
        if (c.next!==expected) {counts.pauseConflict++;issues.push('復会分の決済日不一致（想定 '+expected+'）');}
        else issues.push('休会一括分の支払状況確認');
      }
    }
    let records=byMail.get(c.identity)||[];
    const ambiguous=namesByEmail.get(c.identity)?.size>1;
    let match='';
    if (ambiguous) issues.push('契約のメール重複（氏名が複数）');
    // Never resolve a separate hold as a side effect of choosing a row.
    const product=c.kind==='ロッカー'?'LOCKER':'MEMBERSHIP';
    if (withdrawals.has(c.identity)) issues.push('退会申請の確認（'+withdrawals.get(c.identity)+'）');
    if (existing.get(c.identity)?.some(v=>v===product || !['LOCKER','MEMBERSHIP'].includes(v))) issues.push('Stripe台帳に登録あり');
    if (records.length>1 && !issues.length && (recurring.get(c.identity+'\n会費')||[]).length===1) {
      const proof=tfgPandaDuplicate_(c,records,initials.get(c.identity)||[],history,changed,asOf);
      if (proof) {
        proof.applied=pending.delete(proof.token);
        proposals.push(proof);
        if (proof.applied) {
          records=records.filter(r=>r[5]===proof.selected);
          match='重複確認済（移行照合のみ）';
        }
      }
    }
    if (!c.identity) issues.push('メール形式確認');
    else if (records.length>1) issues.push('マスターのメール重複');
    else if (!records.length) {
      const names=byName.get(norm(c.name))||[];
      issues.push(names.length===1?'氏名のみ一致（メール確認）':names.length?'同姓同名・メール不一致':'マスター未一致');
    } else {
      const [,status,method,name,unpaid]=records[0];
      if (!norm(name) || norm(name)!==norm(c.name)) issues.push('メールのみ一致（氏名確認）');
      else if (!ambiguous && !match) match='一致';
      if (tfgHasBalance_(unpaid)) issues.push('未払金確認');
      if (status!=='ACT') issues.push('在籍状態確認');
      if (/口座振替|口振/.test(method)) issues.push('マスター口座振替');
    }
    if (!issues.length) candidateEmails.add(c.identity);
    const checked=row(issues.length?'要確認':'カード移行候補',match);
    audit.push(tfgCutoverCheck_(c,checked,{history,initials,pauseFees,requests},records,asOf));
    return checked;
  });
  if (pending.size) throw Error('重複確認の対象が変わりました。再度、事前照合してください');
  const active=result.filter(r=>r[4]>=asOf && tfgValidDate_(r[4]) &&
    ['会費','ロッカー','継続休会'].includes(r[3]) && r[1]!=='口座振替を維持');
  const candidates=active.filter(r=>r[1]==='カード移行候補');
  const review={bankGroups,applied:proposals.filter(v=>v.applied).length,identity:active.filter(r=>!r[5]).length,held:active.length-candidates.length,
    duplicates:active.filter(r=>r[2].includes('メール重複')).length,
    candidates:candidates.length,members:candidateEmails.size};
  return {result,counts,review,changes,proposals,audit,leaveChecked:!!requests,unmatched:counts.unmatched};
}

function tfgPandaPreview(input) {
  return tfgPandaSource_(input,tfgRateContext_()).report;
}

// Keep the parsed source server-side when building drafts. The ordinary
// review only returns the comparison, never the uploaded names or emails.
function tfgPandaSource_(input,{p,today},forDrafts=false) {
  if (input.asOf>today) throw Error('基準日が未来です');
  const book=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID'));
  const master=tfgMigrationMaster_(book.getSheetByName('master').getDataRange().getDisplayValues());
  const requests=book.getSheetByName('withdrawal_requests');
  const withdrawals=tfgWithdrawalIndex_(requests);
  const sheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const ledger=sheet.getDataRange().getDisplayValues();
  if (forDrafts) {
    if (!requests || !requests.getLastRow() || !p.getProperty('TFG_SUSPENSION_BOOK_ID'))
      throw Error('下書きには退会申請と休会届の照合が必要です');
    if (requests.getLastRow()===1)
      tfgMigrationRows_(requests.getDataRange().getDisplayValues(),['メールアドレス','退会期日']);
    if (['member','email','JPY','first_date','command','status','state','error','product'].some((h,i)=>ledger[0][i]!==h))
      throw Error('StripeContracts の見出しを確認してください');
  }
  const contractCols=['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス'];
  const contracts=tfgMigrationRows_(input.contracts,contractCols);
  const previous=input.previous?tfgMigrationRows_(input.previous,contractCols):null;
  const charges=tfgMigrationRows_(input.charges,['請求番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日']);
  if (!requests && input.decisions?.length) throw Error('退会申請を照合できないため重複の選択は保留します');
  const report=tfgPandaCompare_(contracts,charges,master,tfgMigrationLedger_(ledger),input.asOf,withdrawals,previous,input.decisions,tfgLeaveIndex_(p));
  if (!requests) report.proposals=[];
  report.withdrawalsChecked=!!requests;
  const coverage=['allContracts','currentBills','futureBills'].filter(k=>input[k]!=null);
  if ((forDrafts || coverage.length) && coverage.length!==3)
    throw Error('請求予定の照合には契約一覧「全て」と請求一覧「今月決済」「来月以降」の3ファイルが必要です');
  if (!coverage.length) return {report,contracts,charges};
  const source=tfgCoverageSource_(input,contractCols,contracts,charges);
  const plans=tfgCoverage_(source,report,master,withdrawals,input.asOf);
  return {report,contracts,charges,plans};
}
