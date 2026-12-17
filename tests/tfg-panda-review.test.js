const test=require('node:test');
const assert=require('node:assert/strict');
const {contracts,charges,address,agreement,charge,fee,pt,leave,example,exampleZip}=require('./tfg-panda-fixture.cjs');
const makeReader=async()=>{
  const {createPandaReader}=await import('../scripts/tfg-panda-review.mjs');
  const {pandaHelpers}=await import('../scripts/tfg-console-preview.mjs');
  return createPandaReader(pandaHelpers());
};
const file=(body,path='data.csv')=>new File([body],path);
test('local Panda view uses a unique email and exact contract number for one-time, recurring, bank and manual payments',async()=>{
  const {read}=await makeReader(),{c,h}=example();
  const v=await read([file(c),file(h)]);
  assert.equal(v.members.length,6);assert.equal(v.contracts.length,10);assert.equal(v.linked,8);
  const m=v.members.find(r=>r.email===address);
  assert.equal(m.payments.length,6);assert.equal(m.contracts.length,5);
  assert.equal(m.contracts.find(r=>r.id==='0003').date,'2026-01-02');
  assert.equal(m.contracts.find(r=>r.id==='0001').date,'2025-12-26');
  assert.equal(m.contracts.find(r=>r.id==='0001').next,'2026-12-27');
  assert.equal(m.payments.filter(p=>p.category==='単発').length,3);
  assert.equal(m.payments.find(p=>p.id==='0004').amount,1650);
  assert.equal(m.payments.find(p=>p.id==='0003').result,'返金日あり');
  assert.equal(m.payments.filter(p=>p.result==='失敗').length,1);
  assert.equal(v.issues[0].bill,'0109');assert.equal(v.issues[0].email,'');
  assert.equal(v.members.find(r=>r.email==='aoi@example.org').payments.length,1);
  assert.equal(v.members.find(r=>r.email==='riku@example.org').payments[0].method,'口座振替');
  const values=JSON.stringify(v,(k,value)=>k==='member'?undefined:value);
  assert.doesNotMatch(values,/do-not-join|nonpublic/);
  const z=await read([file(contracts+agreement('100',leave)),file(charges+charge('1','100',leave,{method:'手動'}))]);
  assert.equal(z.payments[0].kind,'継続休会');assert.equal(z.payments[0].method,'手動');
});
test('mail collisions, different people or products, and missing contracts stay outside the member history',async()=>{
  const {read}=await makeReader();
  const c=contracts+agreement('1',fee)+agreement('2',fee,{person:'別人'})+agreement('3',fee,{mail:''})+
    agreement('4',fee,{mail:'other@example.org'});
  const h=charges+charge('1','1',fee)+charge('2','2',fee)+charge('3','3',fee)+charge('4','4',pt)+
    charge('5','4',fee,{person:'別人'})+charge('6','04',fee);
  const v=await read([file(c),file(h)]);
  assert.equal(v.issues.length,9);assert.equal(v.members.length,1);
  assert.equal(v.members[0].payments.length,0);assert.equal(v.linked,0);
  assert.ok(v.payments.every(p=>p.issue&&!p.email&&!p.member));
  assert.match(v.payments.find(p=>p.id==='04').issue,/該当番号なし/);
  assert.equal(v.members[0].email,'other@example.org');
});
test('corrected ZIP files take precedence over archived copies, an explicit full contract CSV overrides the ZIP',async()=>{
  const {read}=await makeReader(),{c,h}=example();
  const zip=file(exampleZip(c,h,{compress:false}),'backup.zip');
  const first=await read([zip]);assert.equal(first.linked,8);assert.equal(first.payments.length,9);
  const all=file(c+agreement('0099',pt,{end:'2026-12-01',single:true}),'全て.csv');
  for(const files of [[zip,all],[all,zip],[all,file(exampleZip(null,h,{compress:false}),'history.zip')]]){
    const v=await read(files);
    assert.equal(v.linked,9);assert.equal(v.contracts.length,11);assert.equal(v.issues.length,0);
    assert.equal(v.source,'全て.csv');
  }
  const contractsOnly=await read([all]);
  assert.equal(contractsOnly.historyCount,0);assert.equal(contractsOnly.members.length,6);
});
test('corrupt backups, duplicate keys, impossible dates, malformed input and double-counted months cannot produce a partial ledger',async()=>{
  const {read}=await makeReader(),{c,h}=example();
  const bytes=exampleZip(c,h,{compress:false});bytes[100]^=1;
  await assert.rejects(read([file(bytes,'bad.zip')]),/破損/);
  await assert.rejects(read([file('broken','bad.zip')]),/破損/);
  await assert.rejects(read([file(h)]),/契約CSV/);
  await assert.rejects(read([file(c),file(c)]),/1つだけ/);
  await assert.rejects(read([file(c),file(h),file(h)]),/請求番号が重複/);
  await assert.rejects(read([file(c+agreement('0001',fee))]),/契約番号/);
  await assert.rejects(read([file(c),file(h.replaceAll('2026-11-27','2026-02-30'))]),/決済日/);
  await assert.rejects(read([file(c),file(h.replace('4950','1,2'))]),/列数/);
  await assert.rejects(read([file(c),file(h.replace('4950','1e8'))]),/金額/);
  await assert.rejects(read([file(c.replace('終了日','開始日'))]),/列名/);
});
test('no provider access, network, persistent storage or embedded personal input in the offline build',async()=>{
  const {buildTfgPreview}=await import('../scripts/tfg-console-preview.mjs');
  const html=buildTfgPreview({review:true});
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/id="pRun"/);
  assert.doesNotMatch(html,/api\.stripe|script\.google|localStorage|indexedDB|sessionStorage|document\.cookie|fetch\(|XMLHttpRequest|WebSocket|@gmail\.com|@theforestgym\.com|<script[^>]*src=/);
  assert.doesNotMatch(buildTfgPreview(),/id="pRun"/);
});
