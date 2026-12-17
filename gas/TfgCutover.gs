// Read-only TFG payment checks. No Stripe requests or changes to either ledger.
// The amount history is evidence for the operator, never an instruction to charge.
function tfgLeaveIndex_(p) {
  const id=p.getProperty('TFG_SUSPENSION_BOOK_ID');
  if (!id) return null;
  const sheet=SpreadsheetApp.openById(id).getSheetByName(p.getProperty('TFG_SUSPENSION_SHEET')||'シート1');
  if (!sheet) throw Error('休会届の参照先を確認してください');
  const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0].map(h=>h.trim());
  const count=sheet.getLastRow()-1;
  const cols=['氏名','メール','休会開始','休会月数','休会最終日','休会費'].map(key=>{
    const n=headers.indexOf(key);
    if (n<0 || headers.lastIndexOf(key)!==n) throw Error('休会届の列名を確認してください');
    return count>0?sheet.getRange(2,n+1,count,1).getDisplayValues():[];
  });
  const index=new Map();
  for (let i=0;i<count;i++) {
    const [name,address,rawStart,rawMonths,rawEnd,fee]=cols.map(col=>String(col[i][0]).trim());
    const email=stripeEmail_(address);
    if (!email) continue;
    const start=tfgMasterDate_(/^\d{4}年\d{1,2}月$/.test(rawStart)?rawStart+'1日':rawStart);
    const end=tfgMasterDate_(rawEnd.split('\n').pop());
    const months=/^[1-6]$/.test(rawMonths)?Number(rawMonths):0;
    const cleaned=fee.replace(/^(\d{1,3}(,\d{3})+)$/,s=>s.replace(/,/g,''));
    const amount=/^[1-9]\d*$/.test(cleaned)?Number(cleaned):0;
    const valid=start.endsWith('-01') && months && Number.isSafeInteger(amount) && amount>0 &&
      Date.parse(end)+86400000===Date.parse(tfgMonth_(start.slice(0,7),months)+'-01');
    if (!index.has(email)) index.set(email,[]);
    index.get(email).push({name,start,months,end,amount,valid:!!valid,line:i+2});
  }
  return index;
}

function tfgCutoverName_(value) {
  return String(value||'').normalize('NFKC').replace(/\s/g,'');
}

// Only match a one-time product by email and name, then follow its own exact
// contract id to a successful, non-refunded charge. Ignore matching names alone.
function tfgCutoverReceipts_(c,products,history) {
  const matches=[];
  for (const item of products) {
    if (item.method!=='card' || tfgCutoverName_(item.name)!==tfgCutoverName_(c.name)) continue;
    for (const event of history.get(item.id)||[]) {
      if (event.status!=='成功'||event.refund||event.method!=='クレジットカード'||
          tfgCutoverName_(event.name)!==tfgCutoverName_(c.name)||tfgCutoverName_(event.item)!==item.item) continue;
      matches.push({item,event});
    }
  }
  return matches;
}

function tfgInitialAudit_(c,details,initials,history,flags) {
  const due=new Date(Date.parse(c.start)+86400000).toISOString().slice(0,10);
  const related=initials.filter(i=>i.start===c.start || i.start===due);
  const charges=tfgCutoverReceipts_(c,related,history);
  const expected=details?.amount||null;
  if (!expected && !related.length) return null;
  if (related.length!==1 || charges.length!==1) {
    flags.push('初月入金の照合が必要');
    return {expected,note:'初月単発の成功を1件に特定できず'};
  }
  const {event:e,item}=charges[0];
  const actual=+e.amount;
  const info={id:item.id,paid:e.executed,bill:e.bill,actual,expected,note:'初月実績のみ'};
  if (e.scheduled!==due || e.executed!==due || (history.get(item.id)||[]).length!==1) {
    flags.push('初月の決済日・履歴を確認');
  }
  if (!expected) return info;
  const regular=(history.get(c.id)||[]).filter(r=>r.status==='成功'&&!r.refund &&
    r.method==='クレジットカード' && r.scheduled.endsWith('-27'));
  const sameDay=regular.filter(r=>r.scheduled===due && r.executed===due);
  if (actual===expected) info.note='初月額一致';
  else if (sameDay.length===1 && actual+Number(sameDay[0].amount)===expected) {
    info.note='同日の会費と合計一致';
    info.sameDay=+sameDay[0].amount;
  } else {
    // Some late-month signups paid the next fee together with the first month.
    // Surface the possibility, always leaving the allocation for human review.
    const month=details.start?.slice(0,7);
    const combined=month && due>=month+'-27' && !regular.some(r=>r.scheduled===month+'-27') &&
      regular.some(r=>r.scheduled===tfgMonth_(month,1)+'-27' && +r.amount===actual-expected);
    info.note=combined?'翌月会費合算の可能性':'初月金額差';
    info.delta=actual-expected;
    flags.push(info.note);
  }
  return info;
}

function tfgLeaveAudit_(c,asOf,index,products,history,flags) {
  const periods=[],claims=new Map(),forms=[];
  const current=asOf.slice(0,7);
  for (const {item,event} of tfgCutoverReceipts_(c,products,history)) {
    const debit=event.scheduled.slice(0,7);
    const last=tfgMonth_(debit,item.pauseMonths);
    const first=tfgMonth_(debit,1);
    const period={id:item.id,bill:event.bill,day:event.scheduled,paid:event.executed,
      amount:+event.amount,months:item.pauseMonths,first,last};
    if (last>=current) periods.push(period);
    if (!event.scheduled.endsWith('-27')) {
      if (last>=current) flags.push('休会費の予定日確認');
      continue;
    }
    for (let j=1;j<=item.pauseMonths;j++) {
      const month=tfgMonth_(debit,j);
      if (!claims.has(month)) claims.set(month,[]);
      claims.get(month).push(period);
    }
  }
  const next=tfgMonth_(c.next.slice(0,7),1);
  const overlap=[];
  for (const [month,items] of claims) {
    if (items.length>1 && items.some(i=>i.last>=current)) overlap.push(month);
    if (month===next) flags.push('次回会費と休会費の対象月重複');
  }
  if (overlap.length) flags.push('休会費の対象月重複の可能性');
  if (periods.length) flags.push('支払済み休会費の対象月確認');
  for (const request of index?.get(c.identity)||[]) {
    if (!request.valid || tfgCutoverName_(request.name)!==tfgCutoverName_(c.name)) {
      flags.push('休会届の氏名・期間・金額確認');
      continue;
    }
    const start=request.start.slice(0,7),end=request.end.slice(0,7);
    if (end<current) continue;
    const due=tfgMonth_(start,-1)+'-27',resume=end+'-27';
    const paid=periods.filter(p=>p.day===due && p.months===request.months && p.amount===request.amount);
    forms.push({line:request.line,start,end,due,resume,amount:request.amount,matched:paid.length===1});
    if (next>=start && next<=end) flags.push('休会届の期間内に会費予定');
    else if (next>end && c.next!==resume) flags.push('休会届と復会分の決済日を確認');
    if (paid.length!==1) flags.push(due>asOf?'休会費の入金待ち':'休会届と入金の不一致');
  }
  return {periods,forms,overlap:overlap.sort()};
}

function tfgCutoverCheck_(c,row,source,records,asOf) {
  const {history,initials,pauseFees,requests}=source;
  const events=history.get(c.id)||[];
  const paid=events.filter(e=>e.status==='成功' && !e.refund && e.method==='クレジットカード');
  const flags=[],recent=[];
  // Compare calendar slots before the next scheduled date. Never substitute
  // an older receipt, a manual payment, or a payment for a different month.
  for (let i=3;i>=1;i--) {
    const due=tfgMonth_(c.next.slice(0,7),-i)+'-27';
    const receipts=paid.filter(e=>e.scheduled===due);
    const receipt=receipts.length===1?receipts[0]:null;
    recent.push({due,count:receipts.length,amount:receipt?+receipt.amount:null,paid:receipt?.executed||''});
  }
  if (recent.some(r=>r.count>1)) flags.push('同一予定日に複数の入金');
  if (recent.some(r=>!r.count)) flags.push('直近3回の実績不足');
  if (new Set(recent.filter(r=>r.amount).map(r=>r.amount)).size>1) flags.push('月額変動');
  if (recent.some(r=>r.paid && r.paid!==r.due)) flags.push('予定日と実行日が相違');
  if (row[5]==='重複確認済（移行照合のみ）') flags.push('マスター重複解消待ち');
  const detail=records.length===1 && row[5]?records[0][5]:null;
  const fee=c.kind==='会費' && !!c.identity;
  const initial=fee && tfgValidDate_(c.start) && row[5]?
    tfgInitialAudit_(c,detail,initials.get(c.identity)||[],history,flags):null;
  const leave=fee?tfgLeaveAudit_(c,asOf,requests,pauseFees.get(c.identity)||[],history,flags):null;
  const refunds=events.filter(e=>e.refund).length,failed=events.filter(e=>e.status==='失敗').length;
  const unique=[...new Set(flags)];
  const urgent=['初月金額差','休会届の期間内に会費予定','休会費の対象月重複の可能性',
    '同一予定日に複数の入金','次回会費と休会費の対象月重複','休会届と入金の不一致'];
  const tier=unique.some(v=>urgent.includes(v))?'優先確認':
    row[1]!=='カード移行候補'||unique.includes('マスター重複解消待ち')?'移行保留':
    unique.length?'個別照合':'直近3回一致';
  return {id:c.id,tier,kind:c.kind,next:c.next,review:row[1],reason:row[2],flags:unique,initial,leave,recent,refunds,failed};
}
