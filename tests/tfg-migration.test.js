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
