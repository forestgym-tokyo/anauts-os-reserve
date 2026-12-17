// Read-only. Start from the bills, not the "next" field on a contract.
// Only return references, dates, amounts, row numbers and fixed labels.
function tfgCoverageSource_(input,contractCols,contracts,charges) {
  const all=tfgMigrationRows_(input.allContracts,contractCols);
  const map=new Map();
  for (const row of all) {
    const [id,raw,name,start,end,next,email]=row;
    if (!/^\d+$/.test(id) || map.has(id)) throw Error('全契約の契約番号が不正または重複しています');
    map.set(id,{row,id,name,start,end,next,identity:stripeEmail_(email),...tfgPandaProduct_(raw)});
  }
  for (const row of contracts) {
    const c=map.get(row[0]);
    if (!c || row.some((v,i)=>i===6?v.toLowerCase()!==c.row[i].toLowerCase():v!==c.row[i]))
      throw Error('契約中と全契約の内容が一致しません。同時点のCSVを指定してください');
    c.started=true;
  }
  const history=new Map(),paid=new Set();
  for (const [bill,,id,,method,amount,due,date,status,refund] of charges) {
    if (!map.has(id)) throw Error('決済履歴に全契約CSVにない契約があります。「全て」のCSVを確認してください');
    history.set(bill,id);
    const c=map.get(id);
    if (status==='失敗') c.failed=true;
    if (refund) c.refunded=true;
    if (status==='成功' && !refund) {
      paid.add(id+'\n'+due);
      if (method==='クレジットカード' && (!c.last || c.last.date<date || (c.last.date===date && c.last.due<due)))
        c.last={date,due,amount:+amount};
    }
  }
  const cols=['請求番号','会員','契約番号','商品','支払い方法','決済予定日','決済金額','状態'];
  const seen=new Set(),scheduled=new Map();
  const month=input.asOf.slice(0,7);
  let singles=0;
  for (const field of ['currentBills','futureBills']) {
    for (const [bill,name,id,item,method,due,value,state] of tfgMigrationRows_(input[field],cols)) {
      if (!/^\d+$/.test(bill) || seen.has(bill)) throw Error('請求一覧の請求番号が不正または重複しています');
      seen.add(bill);
      const c=map.get(id);
      if (!c || (history.has(bill) && history.get(bill)!==id))
        throw Error('請求番号と契約番号の対応を全契約・決済履歴で確認してください');
      if (!tfgValidDate_(due) || (field==='currentBills'?due.slice(0,7)!==month:due.slice(0,7)<=month))
        throw Error('基準日と「今月決済」「来月以降」の対象月を確認してください');
      if (!/^(0|[1-9]\d{0,7})$/.test(value)) throw Error('請求一覧の決済金額を確認してください');
      if (c.kind==='単発') {singles++;c.hasBill=true;continue;}
      const bank=method==='口座振替',card=method==='クレジットカード';
      const mismatch=!tfgCutoverName_(name) || tfgCutoverName_(name)!==tfgCutoverName_(c.name) ||
        tfgCutoverName_(item)!==c.item;
      if (!scheduled.has(id)) scheduled.set(id,[]);
      scheduled.get(id).push({bill,due,amount:+value,bank,card,mismatch,
        settled:paid.has(id+'\n'+due),inHistory:history.has(bill),
        status:state==='繰越'?'繰越':state?'状態確認':''});
    }
  }
  return {map,scheduled,singles,total:seen.size};
}

function tfgCoverage_(source,report,master,withdrawals,asOf) {
  const {map,scheduled,singles,total}=source;
  const group=(m,k,v)=>{
    if (!k) return;
    if (!m.has(k)) m.set(k,[]);
    m.get(k).push(v);
  };
  const byEmail=new Map(),byName=new Map(),allEmail=new Map(),products=new Map();
  const people=new Set(),cards=new Set(),banks=new Set(),extraCards=new Set();
  const names=new Map(),active=new Map(),scheduledNames=new Map();
  for (const row of master) {
    group(byEmail,stripeEmail_(row[0]),row);
    if (row[1]==='ACT') {
      group(active,stripeEmail_(row[0]),row);
      group(byName,tfgCutoverName_(row[3]),row);
    }
  }
  for (const c of map.values()) group(allEmail,c.identity,c);
  const audits=new Map(report.audit.map(r=>[r.id,r]));
  const rows=[],checked=new Map();
  const totals={all:map.size,bills:total,singles,contracts:scheduled.size,extra:0,price:0,
    missing:0,unmatched:0,withdrawals:0,identity:0,invalid:0};
  for (const [id,bills] of scheduled) {
    const c=map.get(id),email=c.identity;
    c.bank=c.method==='bank' || bills.some(b=>b.bank);
    c.card=c.method==='card' && bills.every(b=>b.card);
    if (!email) {totals.invalid++;continue;}
    people.add(email);
    if (c.bank) banks.add(email);
    else if (c.card) cards.add(email);
    group(scheduledNames,tfgCutoverName_(c.name),c);
    group(names,email,tfgCutoverName_(c.name));
    group(products,email+'\n'+c.kind,c);
  }
  for (const c of map.values()) {
    if (c.kind==='単発') continue;
    const {id,identity:email,kind}=c;
    const bills=scheduled.get(id)||[];
    const audit=audits.get(id);
    if (!bills.length && !c.started) continue;
    const tags=[],issues=[];
    const issue=(label,reason)=>{tags.push(label);issues.push(reason)};
    const reference=audit?.tier==='直近3回一致'?audit.recent[2].amount:c.last?.amount??null;
    const method=c.bank?'口座振替':c.card?'カード':bills.length?'要確認':c.method==='card'?'カード':c.method==='bank'?'口座振替':'要確認';
    const matched=active.get(email)||[];
    const sameName=byName.get(tfgCutoverName_(c.name))||[];
    const lines=matched.length?matched:sameName;
    const extra=bills.length>0 && !audit && !c.bank && c.card;
    if (!bills.length) {
      totals.missing++;
      issue('予定なし','今月・来月以降の請求一覧に契約番号なし');
    } else {
      tags.push('請求予定あり');
      if (extra) {
        totals.extra++;if (email) extraCards.add(email);
        issue('カード追加','次回日による一次点検の対象外');
      }
      if (c.bank) tags.push('口座振替');
      else if (c.card) tags.push('カード');
      if (!c.started || c.end) issue('終了等','契約中CSVの対象外または終了日あり');
      if (c.end && !tfgValidDate_(c.end)) issue('終了等','終了日の形式確認');
      if (!tfgValidDate_(c.next) || c.next<asOf || !bills.some(v=>v.due===c.next))
        issue('日付相違','契約の次回日が過去・空欄または請求日と相違');
      if (!['会費','ロッカー','継続休会'].includes(kind)) issue('要確認','商品区分を確認');
      if (!email || !matched.length)
        issue('本人照合',sameName.length?'氏名のみ一致・本人未確定':'在籍メール未一致');
      else if (matched.length!==1 || byEmail.get(email).length!==1 || new Set(names.get(email)).size>1)
        issue('本人照合','登録メールの重複を確認');
      else if (tfgCutoverName_(matched[0][3])!==tfgCutoverName_(c.name)) issue('本人照合','メール一致・氏名相違');
      if (withdrawals.has(email)) issue('退会申請','退会申請の最終利用月を確認（'+withdrawals.get(email)+'）');
      if ((products.get(email+'\n'+kind)||[]).length>1)
        issue('重複','同じメール・商品に複数の請求契約');
      if (bills.length>1) issue('重複','同一契約に複数の請求明細');
      for (const v of bills) {
        if (v.mismatch) issue('要確認','請求と契約の氏名または商品が相違');
        if (!(v.bank && c.method==='bank') && !(v.card && c.method==='card'))
          issue('要確認','請求と契約の決済方法を確認');
        if (v.amount===0) issue('0円','予定額0円');
        if (v.status) issue(v.status,v.status==='繰越'?'繰越明細あり':'請求状態を確認');
        if (v.settled) issue('重複','同一予定日に入金済み');
        else if (v.inHistory) issue('履歴あり','同じ請求番号に履歴あり');
      }
      if (c.failed) issue('失敗履歴','過去に失敗記録あり');
      if (c.refunded) issue('要確認','過去に返金記録あり');
      if (c.card && reference!==null && bills.some(v=>v.amount!==reference)) {
        issue('金額差','直近実績と予定額が相違');
        if (audit?.tier==='直近3回一致') {tags.push('下書き金額差');totals.price++;}
      }
      if (tags.includes('本人照合')) totals.identity++;
    }
    const plan={id,kind,method,next:tfgValidDate_(c.next)?c.next:'',end:tfgValidDate_(c.end)?c.end:'',
      lines:lines.map(r=>r[5].line),reference,tags:[...new Set(tags)],issues:[...new Set(issues)],
      bills:bills.map(({bill,due,amount,status})=>({bill,due,amount,status}))};
    rows.push(plan);
    checked.set(id,plan);
    if (audit) {
      if (plan.issues.length) {
        audit.flags=[...new Set([...audit.flags,...plan.issues])];
        if (audit.tier==='直近3回一致') audit.tier=plan.tags.includes('金額差')?'個別照合':'移行保留';
      }
      audit.planned=plan.bills;
    }
  }
  // The reverse check does not link accounts by name. A master row with
  // no scheduled email is listed separately even if it has a namesake.
  for (const [address,status,,name,,detail] of master) {
    const email=stripeEmail_(address);
    if (status!=='ACT' || people.has(email)) continue;
    const linked=allEmail.get(email)||[];
    const alike=scheduledNames.get(tfgCutoverName_(name))||[];
    let tag='在籍要確認',reason='全契約に同じ登録メールなし';
    if (detail.admin) {tag='管理者設定';reason='管理者設定のある行';}
    else if (withdrawals.has(email)) {tag='退会申請';reason='退会申請あり・請求予定なし';totals.withdrawals++;}
    else if (alike.length) {tag='氏名候補';reason='同じ氏名の請求あり。本人未確定';}
    else {
      totals.unmatched++;
      if (linked.some(c=>c.started && c.kind!=='単発')) reason='契約中の継続契約に請求予定なし';
      else if (linked.some(c=>c.kind!=='単発' && c.end)) reason='終了日あり・契約中の継続契約なし';
      else if (linked.length) reason='単発のみ、または契約開始前';
      else if (!email) reason='メール空欄・形式確認';
    }
    rows.push({id:'',kind:'マスター',method:'',lines:[detail.line],reference:null,next:'',end:'',
      tags:[tag],issues:[reason],bills:[]});
  }
  Object.assign(totals,{members:people.size,card:cards.size,bank:banks.size,extraMembers:extraCards.size});
  report.coverage={totals,rows};
  return checked;
}
