// Read-only comparison. No provider calls or writes to either ledger.
function showTfgMigration() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgMigration')
    .setWidth(940).setHeight(720),'TFG ｜ 月額パンダ移行前チェック');
}

function tfgMigrationRows_(rows, names) {
  const headers=rows[0].map(v=>String(v).trim());
  const cols=names.map(name=>headers.indexOf(name));
  if(new Set(cols).size!==cols.length || cols.some((i,n)=>i<0 || headers.lastIndexOf(names[n])!==i))
    throw Error('列名の不足または重複があります。'+names.join(' / '));
  return rows.slice(1).filter(r=>r.some(v=>String(v).trim())).map(r=>{
    if(r.length!==headers.length) throw Error('列数が一致しない行があります');
    return cols.map(i=>String(r[i]).trim());
  });
}

function tfgMigrationCompare_(members,payments,master,contracts) {
  const group=rows=>{
    const map=new Map();
    for(const r of rows){
      const id=stripeTfgNumber_(r[0]);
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
  const result=members.map(([number,email,method],i)=>{
    const id=stripeTfgNumber_(number);
    const record=records.get(id)||[], events=history.get(id)||[];
    const issues=[];
    const bank=['口座振替','口振'].includes(method);
    if(!id) issues.push('番号不正');
    else if(users.get(id).length!==1) issues.push('会員重複');
    if(registered.has(id)) issues.push('Stripe台帳に登録あり');
    if(bank) return [id||'行'+(i+2),'口座振替を維持',issues.join('・')];
    if(!['カード','クレジットカード','クレジット'].includes(method)) issues.push('支払方法不明');
    if(record.length!==1) issues.push('マスター不一致');
    else {
      if(!/^\S+@\S+$/.test(email)||record[0][1].toLowerCase()!==email.toLowerCase()) issues.push('メール不一致');
      if(/口座振替|口振/.test(record[0][3]||'')) issues.push('マスター口座振替');
      if(tfgHasBalance_(record[0][5])) issues.push('未払金確認');
      if(record[0][2]!=='ACT') issues.push('契約状態確認');
    }
    if(!events.length) issues.push('履歴なし');
    if(events.some(([,key])=>!key||duplicates.has(key))) issues.push('決済ID不足・重複');
    if(events.some(([,key,date,amount,status])=>!['成功','決済成功','決済済'].includes(status)||
      !/^[1-9]\d*$/.test(amount.replace(/^(\d{1,3}(,\d{3})+)$/,v=>v.replace(/,/g,'')))||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)) issues.push('決済結果・金額・日付確認');
    return [id||'行'+(i+2),issues.length?'要確認':'カード移行候補',issues.join('・')];
  });
  return {result,unmatched:payments.filter(r=>!users.has(stripeTfgNumber_(r[0]))).length};
}

function tfgMigrationMaster_(data) {
  const optional=['支払方法','name','note','未払金'].filter(name=>data[0].some(h=>h.trim()===name));
  return tfgMigrationRows_(data,['memberNo','email','status',...optional]).map(row=>{
    const read=name=>optional.includes(name)?row[3+optional.indexOf(name)]:'';
    const method=read('支払方法');
    return [...row.slice(0,3),stripeBankDebit_(method,read('note'))?'口座振替':method,read('name'),read('未払金')];
  });
}

function tfgMigrationPreview(input) {
  const {p}=tfgRateContext_();
  const parse=(raw,names)=>tfgMigrationRows_(Utilities.parseCsv(raw.replace(/^\uFEFF/,'')),names);
  const master=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID')).getSheetByName('master');
  const contracts=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const data=master.getDataRange().getDisplayValues();
  return tfgMigrationCompare_(parse(input.members,input.memberCols),parse(input.history,input.historyCols),
    tfgMigrationMaster_(data),
    tfgMigrationRows_(contracts.getDataRange().getDisplayValues(),['member','status']));
}

// Native 月額パンダ exports. Join the two files only by exact 契約番号.
// The provider's 会員番号 is *not* a TFG memberNo.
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

// Use only the member number and effective date. A request, including a
// historical one, is a reason to verify the account, not a cancellation.
function tfgWithdrawalIndex_(sheet) {
  const result=new Map();
  if (!sheet || sheet.getLastRow()<2) return result;
  const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0].map(x=>x.trim());
  const count=sheet.getLastRow()-1;
  const [numbers,dates]=['会員番号','退会期日'].map(key=>{
    const i=headers.indexOf(key);
    if (i<0 || headers.lastIndexOf(key)!==i) throw Error('退会申請の列名を確認してください');
    return sheet.getRange(2,i+1,count,1).getDisplayValues();
  });
  numbers.forEach(([raw],i)=>{
    const number=stripeTfgNumber_(raw);
    if (!number) return;
    const match=String(dates[i][0]).trim().match(/^(\d{4})[年\/-](\d{1,2})[月\/-](\d{1,2})日?$/);
    const date=match && [match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-');
    const latest=result.get(number)||'';
    if (!tfgValidDate_(date)) result.set(number,'要確認');
    else if (date>latest) result.set(number,date);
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
    const fields=labels.filter((_,i)=>old[i]!==row[i]);
    if (fields.length) changes.push([id,fields.join('・'),old[5],row[5]]);
  }
  for (const [id,old] of before) if (!seen.has(id)) changes.push([id,'前回のみ',old[5],'']);
  return changes;
}

function tfgPandaCompare_(contracts,charges,master,ledger,asOf,withdrawals=new Map(),previous=null) {
  if (!tfgValidDate_(asOf) || !contracts.length || !charges.length) throw Error('基準日とCSVを確認してください');
  const norm=v=>String(v||'').normalize('NFKC').replace(/\s/g,'');
  const mail=v=>String(v||'').trim().toLowerCase();
  const validId=v=>/^[0-9]+$/.test(v);
  function group(map,key,value) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(value);
  }
  const counts={contracts:contracts.length,charges:charges.length,paid:0,failed:0,refunded:0,
    matched:0,orphanContracts:0,unmatched:0,single:0,bank:0,overdue:0,upcoming:0,
    membership:0,locker:0,pause:0,noHistory:0,upcomingPaid:0,pauseConflict:0};
  const history=new Map(),ids=new Set(),bills=new Set();
  for (const event of charges) {
    const [bill,providerId,,contract,,method,amount,scheduled,executed,status,refund]=event;
    if (!validId(bill) || !validId(contract) || !validId(providerId) || bills.has(bill))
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
    group(history,contract,event);
  }
  const changes=previous?tfgPandaChanges_(contracts,previous):null;
  const changed=new Map((changes||[]).map(([id,field])=>[id,field]));
  const byMail=new Map(),byName=new Map(),byId=new Map(),existing=new Map();
  for (const row of master) {
    if (norm(row[4])) group(byName,norm(row[4]),row);
    if (mail(row[1])) group(byMail,mail(row[1]),row);
    group(byId,stripeTfgNumber_(row[0]),row);
  }
  for (const [number,status,product] of ledger) {
    if (status!=='stopped') group(existing,stripeTfgNumber_(number),product||'MEMBERSHIP');
  }
  const upcoming=new Map(),leaves=new Map();
  const source=contracts.map(([id,product,name,start,end,next,email])=>{
    if (!validId(id) || ids.has(id)) throw Error('契約番号の重複または不備があります');
    ids.add(id);
    const data=tfgPandaProduct_(product);
    const identity=mail(email)+'\n'+norm(name);
    const active=tfgValidDate_(next) && next>=asOf;
    if (active && data.kind==='単発' && data.item.includes('休会')) group(leaves,identity,{...data,next});
    if (active && data.kind!=='単発') group(upcoming,identity,data.kind);
    return {id,identity,name,start,end,next,email,active,...data};
  });
  for (const [id,events] of history) {
    if (!ids.has(id)) {counts.unmatched+=events.length;counts.orphanContracts++;}
  }
  const result=source.map(c=>{
    const events=history.get(c.id)||[];
    if (events.length) counts.matched++;
    const issues=[];
    const paid=events.filter(r=>r[9]==='成功'&&!r[10]);
    const latest=paid.reduce((last,r)=>!last || r[8]>last[8] ||
      (r[8]===last[8] && (r[7]>last[7] || (r[7]===last[7] && Number(r[0])>Number(last[0]))))?r:last,null);
    const row=(status,number='')=>[c.id,status,issues.join('・'),c.kind,c.next,number,
      latest?latest[8]:'',latest?latest[6]:''];
    if (events.some(r=>norm(r[2])!==norm(c.name) || norm(r[4])!==c.item || r[1]!==events[0][1]))
      issues.push('履歴の氏名・商品・会員番号不一致');
    if (c.kind==='単発') {counts.single++;return row('単発・対象外');}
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
    if (events.some(r=>r[9]==='失敗'||r[10])) issues.push('失敗・返金履歴あり');
    if (paid.some(r=>r[7]>=c.next)) issues.push('次回以降に成功実績あり');
    if (latest && latest[5]!=='クレジットカード') issues.push('直近決済手段確認');
    if (upcoming.get(c.identity).filter(kind=>kind===c.kind).length>1) issues.push('同種の継続契約重複');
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
    const records=byMail.get(mail(c.email))||[];
    let number='';
    if (!/^\S+@\S+$/.test(c.email)) issues.push('メール形式確認');
    else if (records.length>1) {
      issues.push('マスターのメール重複');
      if (records.some(r=>norm(r[4])===norm(c.name) && byId.get(stripeTfgNumber_(r[0])).length>1))
        issues.push('TFG会員番号重複');
    }
    else if (!records.length) {
      const names=byName.get(norm(c.name))||[];
      issues.push(names.length===1?'氏名のみ一致（メール確認）':names.length?'同姓同名・メール不一致':'マスター未一致');
    } else {
      const [raw,,status,method,name,unpaid]=records[0];
      const id=stripeTfgNumber_(raw);
      if (!id) issues.push('TFG会員番号不正');
      else if (byId.get(id).length!==1) issues.push('TFG会員番号重複');
      else if (!norm(name) || norm(name)!==norm(c.name)) issues.push('メールのみ一致（氏名確認）');
      else number=id;
      if (number && withdrawals.has(number)) issues.push('退会申請の確認（'+withdrawals.get(number)+'）');
      if (tfgHasBalance_(unpaid)) issues.push('未払金確認');
      if (status!=='ACT') issues.push('在籍状態確認');
      if (/口座振替|口振/.test(method)) issues.push('マスター口座振替');
      const product=c.kind==='ロッカー'?'LOCKER':'MEMBERSHIP';
      if (existing.get(id)?.some(v=>v===product || !['LOCKER','MEMBERSHIP'].includes(v))) issues.push('Stripe台帳に登録あり');
    }
    return row(issues.length?'要確認':'カード移行候補',number);
  });
  const active=result.filter(r=>r[4]>=asOf && tfgValidDate_(r[4]) &&
    ['会費','ロッカー','継続休会'].includes(r[3]) && r[1]!=='口座振替を維持');
  const candidates=active.filter(r=>r[1]==='カード移行候補');
  const review={identity:active.filter(r=>!r[5]).length,held:active.length-candidates.length,
    duplicates:active.filter(r=>r[2].includes('TFG会員番号重複')).length,
    candidates:candidates.length,members:new Set(candidates.map(r=>r[5])).size};
  return {result,counts,review,changes,unmatched:counts.unmatched};
}

function tfgPandaPreview(input) {
  const {p,today}=tfgRateContext_();
  if (input.asOf>today) throw Error('基準日が未来です');
  const book=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID'));
  const master=tfgMigrationMaster_(book.getSheetByName('master').getDataRange().getDisplayValues());
  const requests=book.getSheetByName('withdrawal_requests');
  const withdrawals=tfgWithdrawalIndex_(requests);
  const sheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const ledger=sheet.getDataRange().getDisplayValues();
  const cols=['member','status'];
  if (ledger[0].includes('product')) cols.push('product');
  const contractCols=['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス'];
  const contracts=tfgMigrationRows_(input.contracts,contractCols);
  const previous=input.previous?tfgMigrationRows_(input.previous,contractCols):null;
  const charges=tfgMigrationRows_(input.charges,['請求番号','会員番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日']);
  const report=tfgPandaCompare_(contracts,charges,master,tfgMigrationRows_(ledger,cols),input.asOf,withdrawals,previous);
  report.withdrawalsChecked=!!requests;
  return report;
}
