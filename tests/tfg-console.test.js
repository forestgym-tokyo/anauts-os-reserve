const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {fixture,email}=require('./tfg-draft-fixture.cjs');
const {sheet}=require('./tfg-draft-sheets.cjs');

function setup(){
  const f=fixture();
  vm.runInNewContext(fs.readFileSync('gas/TfgConsole.gs','utf8'),f.ctx);
  const forbid=()=>assert.fail('no network, mail, timers or external workbooks');
  Object.assign(f.ctx,{stripeRequest_:forbid,MailApp:{sendEmail:forbid},runAnautsRecurring_:forbid});
  f.ctx.SpreadsheetApp.openById=forbid;
  f.props.ANAUTS_STRIPE_MODE='test';
  f.read=()=>JSON.parse(JSON.stringify(f.ctx.tfgConsoleRead()));
  f.addContract=({status='active',command='START',address=email,product='MEMBERSHIP',fields={},error=''}={})=>{
    const state={mode:'test',email:address,product,anchor:27,amount:4950,due:'2026-12-27',
      customer:'cus_sensitive',url:'https://example.org/checkout/private',method:'pm_sensitive',receipts:[],...fields};
    f.ledger.push(['999999',address,state.amount,state.due,command,status,JSON.stringify(state),error,product]);
  };
  return f;
}

test('no Stripe or member settings needed for initial empty screen, creation cannot run pending commands or overwrite',()=>{
  const f=setup();delete f.book.tabs.StripeContracts;
  delete f.props.ANAUTS_STRIPE_MODE;delete f.props.TFG_MEMBER_MASTER_ID;
  const a=f.read();
  assert.equal(a.environment,'unset');assert.equal(a.initialized,false);assert.deepEqual(a.records,[]);
  assert.equal(f.book.tabs.StripeContracts,undefined);
  f.book.insertSheet=name=>f.book.tabs[name]=sheet([]);
  assert.equal(f.ctx.tfgConsoleCreateLedger(),true);
  const rows=f.book.tabs.StripeContracts.values;
  assert.deepEqual(rows[0],f.ledger[0]);
  rows.push(['',email,4950,'2026-12-27','START','','','','MEMBERSHIP']);
  assert.equal(f.ctx.tfgConsoleCreateLedger(),false);
  assert.equal(f.read().records.length,1);assert.equal(rows[1][6],'');
  assert.equal(f.state.locked,false);
});

test('permission, active spreadsheet and formula checks run before any disclosure or initialization',()=>{
  for(const change of [f=>f.state.user='',f=>f.state.user='someone@example.org',f=>f.props.ANAUTS_PAYMENT_BOOK='another']){
    const f=setup();change(f);assert.throws(f.read);assert.throws(()=>f.ctx.tfgConsoleCreateLedger());
  }
  const f=setup();f.book.tabs.StripeContracts.formulas.push(['=1']);assert.throws(f.read);
});

test('email separates locker and fees, response omits IDs, notes, URLs, secrets and arbitrary errors',()=>{
  const f=setup();
  f.addContract({address:email.toUpperCase(),fields:{receipts:[{intent:'pi_sensitive',date:'2026-11-27',amount:4220}]}});
  f.addContract({product:'LOCKER',fields:{amount:1100}});
  f.addContract({address:'guard@example.org',error:'unknown error: secret',fields:{terms:'sensitive'}});
  const before=JSON.stringify(f.ledger),data=f.read(),[fee,locker,issue]=data.records;
  assert.equal(fee.email,locker.email);assert.equal(fee.group,'active');
  assert.equal(fee.receipts[0].amount,4220);assert.equal(fee.upcoming[0].amount,4950);
  assert.equal(locker.upcoming[0].amount,1100);assert.equal(locker.product,'ロッカー');
  assert.equal(issue.group,'alert');assert.equal(issue.upcoming.length,0);
  assert.doesNotMatch(JSON.stringify(data),/999999|sensitive|checkout|secret|private|intent/);
  assert.equal(JSON.stringify(f.ledger),before);
});

test('pending registrations, retries, duplicates, unapproved migrations and stopped contracts stay out of scheduled totals',()=>{
  const f=setup();
  for(const [i,status] of ['registered','quota','retry','expired','authentication','review','rateConsent','processing','waiting','stopped'].entries()){
    f.addContract({address:'case'+i+'@example.org',status,fields:{retry:{date:'2026-12-30'}}});
  }
  f.addContract({address:'moved@example.org',command:'MIGRATE',fields:{migration:{registeredOn:'2026-12-15'}}});
  f.addContract();f.addContract();
  f.ledger.push(['','error@example.org',4950,'','START','active','invalid-json','','MEMBERSHIP']);
  const data=f.read().records;
  assert.ok(data.every(r=>r.group!=='active'&&!r.upcoming.length));
  assert.equal(data[0].status,'切替承認待ち');assert.equal(data[2].retry,'2026-12-30');
  assert.equal(data[10].progress.registered,'2026-12-15');
  assert.ok(data.slice(10).every(r=>r.group==='alert'));
});

test('a provider receipt repeated on two rows cannot inflate the paid amount',()=>{
  const f=setup();
  for(const address of [email,'other@example.org'])
    f.addContract({address,fields:{receipts:[{intent:'pi_demo',date:'2026-11-27',amount:4950}]}});
  assert.ok(f.read().records.every(r=>r.group==='alert'&&!r.receipts.length));
});

test('a prepaid suspension survives the timer advancing, with no entries for a second monthly debit',()=>{
  const f=setup();f.state.today='2027-03-01';
  const s=f.ctx.tfgCampaign_('2026-12-28','2026-12-29','PT60_FREE',[4950,5940,7480,550]);
  f.ctx.tfgAmendSchedule_(s,[{from:'2027-03',months:3}],'','2026-12-28');
  s.due='2027-05-27';s.receipts=[{date:'2027-02-27',month:'2027-03',kind:'pause',amount:1650,months:3}];
  f.addContract({fields:s,command:'ENROLL'});
  const r=f.read().records[0];
  assert.equal(r.receipts[0].amount,1650);
  assert.deepEqual(r.covered.map(x=>[x.date,x.amount]),[['2027-03-27',0],['2027-04-27',0]]);
  assert.match(r.upcoming[0].label,/自動復会/);
  assert.equal(r.loyalty,'2028-04');
});

test('standalone version contains only example addresses and no Stripe or Google endpoint',async()=>{
  const {buildTfgPreview}=await import('../scripts/tfg-console-preview.mjs');
  const html=buildTfgPreview();
  assert.doesNotMatch(html,/script\.google\.com|api\.stripe\.com|sk_live_|sk_test_|cus_|pm_sensitive|ANAUTS_STRIPE_KEY|fetch\(/);
  assert.match(html,/connect-src 'none'/);
  const ctx={window:{}};
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
  const data=ctx.window.TFG_DEMO;
  assert.ok(data.records.length>12);
  assert.ok(data.records.every(r=>r.email.endsWith('@example.org')));
  const moved=data.records.filter(r=>r.transfer&&r.group==='active');
  assert.equal(moved.length,1);
  assert.equal(moved[0].progress.approved,data.today);
});
