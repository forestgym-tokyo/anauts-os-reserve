const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {sheet,draftBook}=require('./tfg-draft-sheets.cjs');
const email='sample+gym@example.org';
const fee='レギュラー会員',locker='プライベートロッカー';
function fixture(){
  const ctx={};
  for (const name of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgMigration','TfgCutover','TfgCoverage','TfgDrafts'])
    vm.runInNewContext(fs.readFileSync('gas/'+name+'.gs','utf8'),ctx);
  const ledger=[['member','email','JPY','first_date','command','status','state','error','product']];
  const book=draftBook(ledger);
  const master=[['email','name','status','支払方法','未払金'],[email,'架空会員','ACT','カード','FALSE']];
  const withdrawal=[['メールアドレス','退会期日']];
  const leaves=[['氏名','メール','休会開始','休会月数','休会最終日','休会費']];
  const props={TFG_MEMBER_MASTER_ID:'master',TFG_SUSPENSION_BOOK_ID:'leave',
    ANAUTS_PAYMENT_BOOK:'book',TFG_RATE_ADMINS:'admin@example.org'};
  const state={today:'2026-12-17',user:'admin@example.org',locked:false,withdrawal:true};
  ctx.Session={getActiveUser:()=>({getEmail:()=>state.user})};
  ctx.PropertiesService={getScriptProperties:()=>({getProperty:k=>props[k]})};
  ctx.Utilities={formatDate:()=>state.today,DigestAlgorithm:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),
    base64EncodeWebSafe:bytes=>bytes.toString('base64url')+'='};
  ctx.SpreadsheetApp={getActiveSpreadsheet:()=>book,flush:()=>assert.ok(state.locked),
    openById:id=>({getSheetByName:n=>id==='leave'?sheet(leaves):n==='master'?sheet(master):state.withdrawal?sheet(withdrawal):null})};
  ctx.LockService={getScriptLock:()=>({waitLock(){assert.ok(!state.locked);state.locked=true},
    releaseLock(){assert.ok(state.locked);state.locked=false}})};
  const contracts=[['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス']];
  const charges=[['請求番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日']];
  const headers=['請求番号','会員','契約番号','商品','支払い方法','決済予定日','決済金額','状態'];
  const input={asOf:state.today,contracts,charges,allContracts:contracts,currentBills:[headers],futureBills:[headers]};

  function add(id,item=fee,amount='4950',address=email) {
    contracts.push([id,item+' - クレジット決済','架空会員','2026-01-01','','2026-12-27',' '+address.toUpperCase()+' ']);
    input.currentBills.push(['990'+contracts.length,'架空会員',id,item,'クレジットカード','2026-12-27',amount,'']);
    for (const m of ['09','10','11']) {
      const date='2026-'+m+'-27';
      charges.push([String(charges.length),'架空会員',id,item,'クレジットカード',amount,date,date,'成功','']);
    }
  }
  add('0007');
  const preview=()=>ctx.tfgMigrationDraftPreview(input);
  const save=(v=preview(),overrides={})=>ctx.tfgMigrationDraftSave({...input,confirmed:true,token:v.token,...overrides});
  const values=()=>book.tabs.TFG_MigrationDrafts?.values;
  return {ctx,ledger,book,master,withdrawal,leaves,state,props,contracts,charges,input,add,preview,save,values};
}

test('one email, two products, reference-only prices, explicit append and repeat preview',()=>{
  const {input,book,master,ledger,add,preview,save,values,state}=fixture();
  add('0009',locker,'1100');
  const before=JSON.stringify({input,master,ledger});
  const v=preview();
  assert.equal(v.members,1);assert.equal(v.locker,1);assert.equal(v.add,2);
  assert.doesNotMatch(JSON.stringify(v),/@|架空会員/);
  for (const overrides of [{confirmed:'true'},{confirmed:false},{token:''},{token:'invalid'}])
    assert.throws(()=>save(v,overrides));
  assert.equal(values(),undefined);
  assert.equal(save(v,{rows:[['START']],email:'other@example.org'}).saved,2);
  const rows=values();
  assert.equal(rows.length,3);assert.equal(rows[1][0],'0007');assert.equal(rows[1][1],email);
  assert.equal(rows[1][6],'4950');assert.equal(rows[2][6],'1100');
  assert.ok(rows.slice(1).every(r=>r.length===17 && r.slice(10).every(x=>x==='')));
  assert.doesNotMatch(JSON.stringify(rows),/架空会員|ENROLL|TRANSFER|START/);
  assert.equal(preview().pending,2);assert.equal(preview().add,0);
  assert.throws(()=>save(v),/変わりました/);assert.throws(()=>save());
  assert.equal(state.locked,false);assert.equal(book.tabs.TFG_MigrationDrafts.values.length,3);
  assert.equal(JSON.stringify({input,master,ledger}),before);
});

test('a refreshed check blocks stale confirmation, user changes and new Stripe reservations',()=>{
  for (const change of [
    f=>f.master[1][2]='休会',f=>f.master[1][3]='口座振替',f=>f.master[1][4]='TRUE',
    f=>f.master.push(f.master[1].slice()),f=>f.withdrawal.push([email,'2027-01-31']),
    f=>f.leaves.push(['架空会員',email,'2027-01-01','3','2027-03-31','1650']),
    f=>f.ledger.push(['','other@example.org','','','','draft',JSON.stringify({draftEmail:email}),'','MEMBERSHIP']),
    f=>f.state.today='2026-12-18',f=>f.props.ANAUTS_PAYMENT_BOOK='other',
    f=>{f.state.user='other@example.org';f.props.TFG_RATE_ADMINS=f.state.user},
    f=>f.charges[1][0]='123456', f=>f.charges[2][5]='5940',f=>f.charges[3][9]='2026-12-03',
    f=>f.contracts[1][3]='2026-01-02'
  ]){
    const f=fixture(),v=f.preview();
    change(f);
    assert.throws(()=>f.save(v));assert.equal(f.values(),undefined);assert.equal(f.state.locked,false);
  }
});

test('missing sources, invalid header, non-admin and unsafe product strings fail closed',()=>{
  for (const change of [
    f=>f.state.user='',f=>f.state.withdrawal=false,f=>f.withdrawal[0][0]='wrong',
    f=>f.props.TFG_SUSPENSION_BOOK_ID='',f=>f.leaves[0][0]='wrong',f=>f.ledger[0][8]='wrong',
    f=>{f.input.currentBills[1][3]='='+fee;f.contracts[1][1]='='+f.contracts[1][1];for(const r of f.charges.slice(1))r[3]='='+r[3]}
  ]) {
    const f=fixture();change(f);
    assert.throws(f.preview);assert.equal(f.values(),undefined);
  }
});

test('no drafting for bank, one-time, duplicated, different amounts, urgent or extra receipts',()=>{
  for (const change of [
    f=>f.contracts[1][1]=fee+' - 口座振替',f=>f.contracts[1][1]+='（単発決済）',
    f=>f.add('0008'),f=>f.charges[3][5]='5940',f=>f.charges.push(['84',...f.charges[1].slice(1)]),
    f=>f.charges.push(['84','架空会員','0007',fee,'手動','4950','2026-09-06','2026-09-06','成功','']),
    f=>f.state.today='2026-12-27',f=>f.state.today='2027-01-02'
  ]) {
    const f=fixture();change(f);
    assert.equal(f.preview().add,0);assert.throws(()=>f.save());assert.equal(f.values(),undefined);
  }
});

test('old source rows stay intact on reimport, including when an ID or agreement is reused',()=>{
  const f=fixture();f.save();
  f.values()[1][16]='記入済み';
  const before=JSON.stringify(f.values()[1]);
  f.add('8',locker,'1100');
  const v=f.preview();
  assert.equal(v.add,1);assert.equal(v.pending,1);
  f.save(v);
  assert.equal(JSON.stringify(f.values()[1]),before);
  f.charges[1][0]='444';
  assert.equal(f.preview().held,1);
  f.contracts[1][0]='9';f.input.currentBills[1][2]='9';
  for (const r of f.charges.slice(1)) if(r[2]==='0007')r[2]='9';
  const changed=f.preview();
  assert.equal(changed.add,0);assert.equal(changed.held,2);
  assert.equal(JSON.stringify(f.values()[1]),before);
});

test('edited review sheets invalidate outstanding saves, malformed data is never overwritten',()=>{
  for (const change of [
    f=>f.values()[1][16]='確認作業中',f=>f.values()[1][1]='other@example.org',f=>f.values()[0][4]='変更',
    f=>f.values().push(f.values()[1].slice()),f=>f.book.tabs.TFG_MigrationDrafts.formulas.push(['=1'])
  ]) {
    const f=fixture();f.save();f.add('8',locker,'1100');
    const v=f.preview();
    change(f);
    const before=JSON.stringify(f.values());
    assert.throws(()=>f.save(v));
    assert.equal(JSON.stringify(f.values()),before);
  }
});

test('paid-through month, old stop, first debit, price and terms are independently checked',()=>{
  const f=fixture();f.save();
  const row=f.values()[1];
  row.splice(10,7,'2026-12','2026-12-17','2026-12-27','4950','確認済','確認済','');
  assert.equal(f.preview().checked,1);
  for(const [index,value,issue] of [
    [10,'2027-01',/重複/],[10,'2026-11',/未請求/],[10,'2026-13',/最終利用月/],
    [11,'',/停止/],[11,'2026-12-18',/停止/],[11,'2026-11-26',/停止/],
    [12,'2026-11-27',/将来/],[12,'2026-12-28',/27日/],[12,'2027-01-27',/未請求/],
    [13,'49',/月額/],[13,'4950.5',/月額/],[13,'100000000',/月額/],[13,'5940',/メモ/],
    [14,'',/休会/],[15,'未確認',/同意/]
  ]){
    const orig=row[index];row[index]=value;
    const v=f.preview();assert.equal(v.checked,0);assert.match(v.items[0].issues.join(' '),issue);
    row[index]=orig;
  }
  row[13]='5940';row[16]='長期継続割引への移行を確認';
  assert.equal(f.preview().checked,1);assert.equal(f.ledger.length,1);assert.equal(f.preview().add,0);
});

test('bills recover ended and past-date contracts, preserve zero yen and separate carryover from membership',()=>{
  const f=fixture(),{input,ctx}=f;
  const member=(address,name)=>f.master.push([address,name,'ACT','カード','FALSE']);
  member('past@example.org','旧日付');
  member('last@example.org','最終会員');
  member('bank@example.org','振替会員');
  member('pause@example.org','復会会員');
  f.contracts.push(['8',fee+' - クレジット決済','旧日付','2026-01-01','','2026-06-27','past@example.org'],
    ['9',fee+' - 口座振替','振替会員','2026-01-01','','2026-12-27','bank@example.org'],
    ['10',fee+' - クレジット決済','復会会員','2026-01-01','','2027-01-27','pause@example.org'],
    ['11','初月日割会費 - クレジット決済（単発決済）','単発会員','2026-12-15','','','once@example.org']);
  input.allContracts=[...f.contracts,['12',fee+' - クレジット決済','最終会員','2025-11-02','2026-12-14','2026-12-27','last@example.org']];
  f.withdrawal.push(['last@example.org','2027-01-31']);
  input.currentBills.push(['101','旧日付','8',fee,'クレジットカード','2026-12-27','0',''],
    ['102','振替会員','9',fee,'口座振替','2026-12-27','5940',''],
    ['103','振替会員','9',fee,'口座振替','2026-12-27','4950','繰越'],
    ['104','単発会員','11','初月日割会費','クレジットカード','2026-12-18','550',''],
    ['105','最終会員','12',fee,'クレジットカード','2026-12-27','5940','']);
  f.charges.push(['103','振替会員','9',fee,'口座振替','4950','2026-12-27','2026-11-27','失敗','']);
  input.futureBills.push(['106','復会会員','10',fee,'クレジットカード','2027-01-27','4950','']);
  const {coverage:{totals:t,rows}}=ctx.tfgPandaPreview(input);
  const row=id=>rows.find(r=>r.id===id);
  assert.equal(t.members,5);assert.equal(t.card,4);assert.equal(t.bank,1);
  assert.equal(t.singles,1);assert.equal(t.bills,7);assert.equal(t.contracts,5);
  assert.equal(t.extra,2);assert.equal(t.extraMembers,2);assert.equal(t.missing,0);
  assert.ok(row('8').tags.includes('カード追加'));assert.equal(row('8').bills[0].amount,0);
  assert.ok(row('8').tags.includes('日付相違'));assert.ok(row('8').tags.includes('0円'));
  assert.equal(row('9').bills.length,2);assert.ok(row('9').tags.includes('繰越'));
  assert.equal(row('10').bills[0].due,'2027-01-27');assert.equal(row('11'),undefined);
  assert.ok(row('12').tags.includes('退会申請'));assert.ok(row('12').tags.includes('終了等'));
  assert.doesNotMatch(JSON.stringify(rows),/@|最終会員|早期退会/);
  assert.equal(f.preview().add,1);f.save();assert.equal(f.values()[1][0],'0007');
});

test('changed amount is held even after three equal receipts, with a separate locker on the same email',()=>{
  const f=fixture();f.add('8',locker,'1100');
  const v=f.preview();
  f.input.currentBills[1][6]='5940';
  const report=f.ctx.tfgPandaPreview(f.input);
  assert.equal(report.coverage.totals.members,1);
  assert.equal(report.coverage.totals.price,1);
  assert.equal(report.coverage.rows[0].reference,4950);
  assert.equal(report.coverage.rows[0].bills[0].amount,5940);
  assert.equal(report.audit[0].tier,'個別照合');
  assert.ok(report.audit[0].flags.some(s=>s.includes('予定額')));
  assert.throws(()=>f.save(v),/変わりました/);
  const current=f.preview();assert.equal(current.add,1);assert.equal(current.locker,1);
  f.save(current);assert.equal(f.values()[1][0],'8');
  f.input.currentBills[2][6]='1650';
  assert.equal(f.preview().held,1);
  assert.match(f.preview().items[0].issues.join(' '),/予定額/);
  assert.equal(f.values()[1][6],'1100');
});

test('incomplete uploads cannot save via the server, missing schedules and duplicates remain visible',()=>{
  const f=fixture();
  const {currentBills,futureBills,allContracts,...base}=f.input;
  assert.equal(f.ctx.tfgPandaPreview(base).coverage,undefined);
  assert.throws(()=>f.ctx.tfgMigrationDraftPreview(base),/3ファイル/);
  assert.throws(()=>f.ctx.tfgMigrationDraftSave({...base,confirmed:true,token:'fake',coverage:{}}),/3ファイル/);
  assert.throws(()=>f.ctx.tfgPandaPreview({...base,currentBills}),/3ファイル/);
  const before=f.preview();
  currentBills[1][0]='789';
  assert.throws(()=>f.save(before),/変わりました/);
  currentBills.push(['799',...currentBills[1].slice(1)]);
  assert.equal(f.preview().add,0);
  assert.ok(f.ctx.tfgPandaPreview(f.input).coverage.rows[0].tags.includes('重複'));
  currentBills.splice(1);
  const result=f.ctx.tfgPandaPreview(f.input);
  assert.equal(result.coverage.totals.missing,1);
  assert.equal(result.coverage.totals.unmatched,1);
  assert.equal(result.audit[0].tier,'移行保留');
  assert.equal(f.preview().add,0);
});

test('bill identity, date, zero, payment method and receipt conflicts block unverified drafts',()=>{
  for (const [i,v] of [[1,'別人'],[3,locker],[4,'手動'],[4,'口座振替'],[5,'2026-12-28'],[6,'0'],[7,'繰越'],[7,'未確認'],[0,'1']]){
    const f=fixture();f.input.currentBills[1][i]=v;
    assert.equal(f.preview().add,0);
  }
  const f=fixture();
  f.input.allContracts=[...f.contracts,['55',fee+' - クレジット決済','架空会員','2025-01-01','2026-12-01','2026-12-27',email]];
  f.input.currentBills.push(['800','架空会員','55',fee,'クレジットカード','2026-12-27','4950','']);
  assert.equal(f.preview().add,0);
  assert.equal(f.ctx.tfgPandaPreview(f.input).coverage.totals.members,1);
});

test('bad exports fail before an append and a claim never joins another source by email',()=>{
  for (const change of [
    f=>f.input.currentBills[1][6]='-20',f=>f.input.currentBills[1][6]='4,950',
    f=>f.input.currentBills[1][2]='7',f=>f.input.currentBills[1][5]='2027-01-27',
    f=>f.input.futureBills.push(['999',...f.input.currentBills[1].slice(1)]),
    f=>f.input.currentBills.push(f.input.currentBills[1].slice()),
    f=>f.input.allContracts=[...f.contracts,f.contracts[1]],
    f=>f.input.allContracts=[f.contracts[0],['0007',...f.contracts[1].slice(1,6),'wrong@example.org']],
    f=>f.charges.push(['700','架空会員','999',fee,'クレジットカード','4950','2026-10-27','2026-10-27','成功','']),
    f=>{f.input.allContracts=[...f.contracts,['123',...f.contracts[1].slice(1)]];f.input.currentBills[1][0]='1';f.input.currentBills[1][2]='123'}
  ]){
    const f=fixture();change(f);assert.throws(f.preview);assert.equal(f.values(),undefined);
  }
});

test('reverse check separates requests, unsettled identity and active rows without bills, and never exposes master contacts',()=>{
  const f=fixture();
  f.master[0].push('adminUnlimited');f.master[1][0]='changed@example.org';f.master[1].push('');
  f.master.push(['unmatched@example.org','別会員','ACT','','',''],['ended@example.org','過去会員','ACT','','',''],
    ['leave@example.org','退会会員','ACT','','',''],['','連絡先なし','ACT','','',''],
    ['admin@example.org','担当者','ACT','','','1'],['former@example.org','旧会員','','','','']);
  f.withdrawal.push(['leave@example.org','2026-11-30']);
  f.input.allContracts=[...f.contracts,['900',fee+' - クレジット決済','過去会員','2025-01-01','2026-11-21','','ended@example.org']];
  const {coverage:{rows,totals}}=f.ctx.tfgPandaPreview(f.input);
  assert.equal(totals.unmatched,3);assert.equal(totals.identity,1);assert.equal(totals.withdrawals,1);
  assert.ok(rows.some(r=>r.tags.includes('氏名候補')&&r.lines[0]===2));
  assert.ok(rows.some(r=>r.tags.includes('管理者設定')&&r.lines[0]===7));
  assert.ok(rows.some(r=>r.issues.join().includes('終了日あり')&&r.lines[0]===4));
  assert.equal(f.preview().add,0);assert.doesNotMatch(JSON.stringify(rows),/@|会員番号|架空会員|退会会員|過去会員/);
});

test('batch projection keeps unique card emails distinct from contractual and bill counts',()=>{
  const f=fixture();
  const other=720;
  for (let i=0;i<other;i++) {
    const addr='member'+i+'@example.org';
    f.master.push([addr,'架空会員','ACT','カード','FALSE']);
    f.add(String(i+1000),fee,'4840',addr);
    if (i%60===0) f.input.currentBills.at(-1)[6]='5940';
    if (i%100===0) f.add(String(i+3000),locker,'1100',addr);
  }
  const report=f.ctx.tfgPandaPreview(f.input);
  const t=report.coverage.totals;
  assert.equal(t.card,other+1);assert.equal(t.members,other+1);
  assert.equal(t.contracts,other+1+8);assert.equal(t.bills,t.contracts);
  assert.equal(t.price,12);
  const plan=f.preview();
  assert.equal(plan.add,t.contracts-t.price);
  assert.equal(plan.members,other+1-12+3);
  f.save(plan);
  assert.equal(f.values().length,plan.add+1);
  assert.ok(f.values().slice(1).every(row=>row[2]==='ロッカー' || row[0]==='0007' || (Number(row[0])-1000)%60!==0));
  assert.equal(f.preview().add,0);
});
