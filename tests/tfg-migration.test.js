const {test}=require('node:test');
const assert=require('node:assert/strict');
const ctx={};
for(const file of ['97_StripeRecurring.gs','TfgMigration.gs'])
  require('vm').runInNewContext(require('fs').readFileSync('gas/'+file,'utf8'),ctx);
const user=['1','sample@example.org','カード'];
const paid=['000001','txn1','2027-02-27','1,650','成功'];
const master=['000001',user[1],'ACT'];
const check=(users=[user],events=[paid],records=[master],contracts=[])=>
  ctx.tfgMigrationCompare_(users,events,records,contracts);
test('card candidates require matching unique active members and valid history',()=>{
  assert.equal(check().result[0][1],'カード移行候補');
  for(const result of [check([user,user]),check([user],[]),check([user],[paid,paid]),
    check([user],[paid],[[...master,'口座振替']]),check([user],[paid],[master],[['1','active']]),
    check([user],[[...paid.slice(0,4),'失敗']]),check([['1',user[1],'不明']])])
    assert.equal(result.result[0][1],'要確認');
});
test('bank debit stays on Panda and an existing Stripe row is flagged',()=>{
  const r=check([['1',user[1],'口座振替']],[['2',...paid.slice(1)]],[master],[['1','active']]);
  assert.equal(r.unmatched,1);
  assert.equal(r.result[0][1],'口座振替を維持');
  assert.match(r.result[0][2],/Stripe/);
});
test('ambiguous column mappings fail closed',()=>{
  assert.throws(()=>ctx.tfgMigrationRows_([['a','a']],['a']));
  assert.throws(()=>ctx.tfgMigrationRows_([['a','b']],['a','a']));
});
test('bank debit blocks Stripe confirmation',()=>{
  const data=[['memberNo','email','status','支払方法'],[...master,'口座振替']];
  ctx.SpreadsheetApp={openById:()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>data})})})};
  assert.equal(ctx.stripeTfgActive_({member:'1',email:user[1]},{getProperty:()=>''}),false);
});

const vm=require('node:vm'),fs=require('node:fs');
vm.runInNewContext(fs.readFileSync('gas/TfgBilling.gs','utf8'),ctx);
const dialog=fs.readFileSync('gas/TfgMigration.html','utf8');
vm.runInNewContext(dialog.slice(dialog.indexOf('function selectCsv('),dialog.indexOf('function list()')),ctx);
const pandaName='試験　会員',pandaMail='test@example.org',asOf='2026-12-17';
const pandaMaster=['000032',pandaMail,'ACT','カード','試験会員'];
const product='レギュラー会員';
const source=(id='100',item=product,next='2026-12-27',suffix='クレジット決済')=>
  [id,item+' - '+suffix,pandaName,'2026-01-01','',next,pandaMail];
const charge=(id='100',item=product,bill='11')=>
  [bill,'2222','試験会員',id,item,'クレジットカード','4950','2026-11-27','2026-11-27','成功',''];
const preflight=(contracts=[source()],events=[charge()],master=[pandaMaster],ledger=[])=>
  ctx.tfgPandaCompare_(contracts,events,master,ledger,asOf);

test('native Panda CSV maps by contract number then email and name, never by provider member number',()=>{
  const result=preflight();
  assert.equal(result.result[0][1],'カード移行候補');
  assert.equal(result.result[0][5],'000032');
  const other=preflight([source()],[charge('00100')]);
  assert.equal(other.unmatched,1);
  assert.equal(other.counts.matched,0);
  assert.equal(other.counts.noHistory,1);
  assert.equal(other.result[0][1],'要確認');
  for(const records of [[],[pandaMaster,pandaMaster],[['2222','other@example.org','ACT','カード',pandaName]],
    [['32',pandaMail,'ACT','カード','別人']],[['32',pandaMail,'ACT','口座振替',pandaName]],
    [['32',pandaMail,'ACT','','']],[['32',pandaMail,'休会中','カード',pandaName]]]) {
    assert.equal(preflight(undefined,undefined,records).result[0][1],'要確認');
  }
});

test('singles with a next date, recurring leave, bank, past date and unknown products do not activate',()=>{
  const examples=['初月会費','パーソナル','【休会】6ヶ月'].map((item,i)=>
    source('10'+i,item,'2026-12-27','クレジット決済（単発決済）'));
  const {result,counts}=preflight([...examples,source('103','休　会'),source('104',product,'2026-12-27','口座振替'),
    source('105',product,'2026-10-27'),source('106','不明')]);
  assert.equal(counts.single,3);
  assert.equal(counts.bank,1);
  assert.equal(counts.overdue,1);
  assert.equal(counts.pause,1);
  assert.equal(counts.upcoming,1);
  assert.ok(result.every(row=>row[1]!=='カード移行候補'));
});

test('membership and locker are distinct even for the same cardholder, duplicate membership is blocked',()=>{
  const locker='プライベートロッカー';
  const contracts=[source(),source('101',locker)];
  const events=[charge(),charge('101',locker,'12')];
  const res=preflight(contracts,events);
  assert.equal(res.counts.locker,1);
  assert.equal(res.counts.membership,1);
  assert.ok(res.result.every(r=>r[1]==='カード移行候補'));
  const registered=preflight(contracts,events,[pandaMaster],[['32','active','LOCKER']]);
  assert.equal(registered.result[0][1],'カード移行候補');
  assert.equal(registered.result[1][1],'要確認');
  const duplicate=preflight([source(),source('102')],[charge(),charge('102',product,'13')]);
  assert.ok(duplicate.result.every(r=>r[1]==='要確認'));
});

test('pause warnings distinguish a matching resumption from a month-early debit',()=>{
  const leave=source('22','【休会】４ヶ月','2026-12-27','クレジット決済（単発決済）');
  const late=preflight([source('100',product,'2027-03-27'),leave]);
  assert.equal(late.counts.pauseConflict,1);
  assert.match(late.result[0][2],/2027-04-27/);
  const match=preflight([source('100',product,'2027-04-27'),leave]);
  assert.equal(match.counts.pauseConflict,0);
  assert.equal(match.result[0][1],'要確認');
  assert.match(match.result[0][2],/一括分/);
});

test('refunds, failures and future debits are not assumed settled, malformed or repeated identifiers fail',()=>{
  const fail=charge('100',product,'12');fail[9]='失敗';
  const refunded=charge('100',product,'13');refunded[10]='2026-12-10';
  const res=preflight([source()],[charge(),fail,refunded]);
  assert.equal(res.counts.paid,1);
  assert.equal(res.counts.refunded,1);
  assert.equal(res.counts.failed,1);
  assert.equal(res.result[0][1],'要確認');
  const prepaid=charge();prepaid[7]='2026-12-27';
  assert.match(preflight([source()],[prepaid]).result[0][2],/次回以降/);
  assert.throws(()=>preflight([source(),source()]));
  assert.throws(()=>preflight([source()],[charge(),charge()]));
  for(const [i,value] of [[0,''],[3,'abc'],[6,'0'],[7,'2026-02-30'],[8,'2026-12-18'],[9,'取消']]){
    const event=charge();event[i]=value;
    assert.throws(()=>preflight([source()],[event]));
  }
});

test('browser projects selected CSV columns, preserves leading zeros, handles escaped quotes and multiline memos',()=>{
  const csv='\uFEFF契約番号,メモ,商品\r\n001,"非公開\r\n住所","会費, ""初月"""\r\n';
  const data=ctx.selectCsv(csv,['商品','契約番号']);
  assert.equal(data[1][1],'001');
  assert.equal(data[1][0],'会費, "初月"');
  assert.doesNotMatch(JSON.stringify(data),/住所/);
  for(const raw of ['a,a\n1,2','a,b\n1','a\n"broken','b\n1'])assert.throws(()=>ctx.selectCsv(raw,['a']));
});

test('a tour bank note takes priority even without a separate method column',()=>{
  const records=ctx.tfgMigrationMaster_([['memberNo','email','status','name','note'],
    ['000032',pandaMail,'ACT',pandaName,'入会 / 支払方法=口座振替 / 入会同意確認済']]);
  assert.equal(records[0][3],'口座振替');
  assert.match(preflight(undefined,undefined,records).result[0][2],/マスター口座振替/);
});
