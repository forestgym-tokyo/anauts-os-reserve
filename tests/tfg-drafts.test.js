const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {sheet,draftBook}=require('./tfg-draft-sheets.cjs');
const email='sample+gym@example.org';
const fee='レギュラー会員',locker='プライベートロッカー';
function fixture(){
  const ctx={};
  for (const name of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgMigration','TfgCutover','TfgDrafts'])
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
  const input={asOf:state.today,contracts,charges};
  function add(id,item=fee,amount='4950',address=email) {
    contracts.push([id,item+' - クレジット決済','架空会員','2026-01-01','','2026-12-27',' '+address.toUpperCase()+' ']);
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
    f=>{f.contracts[1][1]='='+f.contracts[1][1];for(const r of f.charges.slice(1))r[3]='='+r[3]}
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
  f.contracts[1][0]='9';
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
