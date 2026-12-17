const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,email,fee,locker}=require('./tfg-draft-fixture.cjs');

function prepare(two=false){
  const f=fixture();
  const {ctx,props,state,ledger,values,input}=f;
  const mails=[],calls=[];
  Object.assign(props,{ANAUTS_STRIPE_MODE:'test',ANAUTS_STRIPE_KEY:'sk_test_'+'synthetic',
    ANAUTS_RETURN_URL:'https://example.org/',ANAUTS_STRIPE_TEST_EMAIL:email});
  let nonce=0;
  ctx.Utilities.getUuid=()=>'synthetic-'+(++nonce);
  ctx.MailApp={getRemainingDailyQuota:()=>state.quota??100,sendEmail:(...args)=>mails.push(args)};
  ctx.Date=class extends Date {static now(){return state.tick||Date.now()}};
  const customers=new Map(),intents=new Map();
  ctx.stripeRequest_=(path,fields,key,mode)=>{
    assert.equal(mode,'test');
    calls.push({path,fields,key});
    if(path==='customers')return {id:'cus_'+(++nonce)};
    if(path==='checkout/sessions'){
      const id='cs_'+(++nonce);
      customers.set(id,fields.customer);
      return {id,url:'https://example.org/private/'+id};
    }
    if(path.startsWith('checkout/sessions/')){
      const customer=customers.get(path.split('/')[2].split('?')[0]);
      return {status:state.checkout||'open',customer,consent:{terms_of_service:state.consent||'accepted'},
        setup_intent:{customer,status:'succeeded',usage:'off_session',payment_method:'pm_'+customer}};
    }
    if(path==='payment_intents'){
      const id='pi_'+(++nonce);
      const pi={id,status:'requires_confirmation',customer:fields.customer,amount:+fields.amount,
        currency:'jpy',payment_method:fields.payment_method,
        metadata:{contract:fields['metadata[contract]'],due:fields['metadata[due]']}};
      intents.set(id,pi);
      return pi;
    }
    const [,id,op]=path.split('/'),pi=intents.get(id);
    assert.ok(pi);
    if(op==='confirm'){pi.status='succeeded';pi.amount_received=pi.amount;}
    if(op==='cancel')pi.status='canceled';
    return pi;
  };
  if(two)f.add('0009',locker,'1100');
  f.save();
  for(const r of values().slice(1))r.splice(10,6,'2026-12','','2026-12-27',r[6],'確認済','確認済');
  const invite={source:input,draftToken:f.preview().token,action:'invite',
    selected:values().slice(1).map(r=>({id:r[0],plan:'fixed'}))};
  const preview=data=>ctx.tfgTransferPreview(data);
  const apply=(data,view=preview(data),extra={})=>ctx.tfgTransferSave({...data,token:view.token,confirmed:true,...extra});
  const list=()=>ctx.tfgTransferList().items;
  const select=action=>({action,selected:Array.from(list()).filter(i=>i.actions.includes(action)).map(({id,line})=>({id,line}))});
  const run=(count=1)=>{for(let i=0;i<count;i++){ctx.runAnautsRecurring_();assert.equal(state.locked,false)}};
  const get=(i=1)=>JSON.parse(ledger[i][6]);
  function register(){
    apply(invite);run(3);state.checkout='complete';run();
    for(const r of ledger.slice(1))assert.equal(r[5],'registered',r[7]);
  }
  function stopped(){
    const files=structuredClone(input);
    for(const r of files.allContracts.slice(1)){r[4]=state.today;r[5]=''}
    for(const r of values().slice(1))r[11]=state.today;
    files.asOf=state.today;
    files.currentBills.length=1;
    return {...select('activate'),files};
  }
  return {...f,calls,mails,invite,check:preview,apply,list,select,run,get,register,stopped};
}

test('batch invites stay separate by email and product, collect consent without any charge, then activate only the selected row',()=>{
  const f=prepare(true);
  const {ledger,invite,calls,mails,state,check,apply,get,run,list,stopped}=f;
  const view=check(invite);
  assert.equal(view.items.length,2);
  assert.ok(view.items.every(r=>r.name==='架空会員'&&r.email===email));
  assert.ok(!('p' in view));
  for(const extra of [{confirmed:1},{token:''},{token:'wrong'}])assert.throws(()=>apply(invite,view,extra));
  assert.equal(ledger.length,1);
  assert.equal(apply(invite,view).count,2);
  assert.ok(list().every(r=>r.name==='架空会員'&&r.email===email));
  assert.doesNotMatch(JSON.stringify(ledger),/架空会員/);
  assert.throws(()=>apply(invite,view));assert.equal(ledger.length,3);
  assert.equal(calls.length,0);assert.equal(mails.length,0);
  assert.ok(ledger.slice(1).every(r=>!r[0] && r[4]==='MIGRATE' && r[5]==='queued'));
  run(4);
  assert.equal(mails.length,2);assert.match(mails[0][1],/【テスト】TFG 会費/);assert.match(mails[1][1],/ロッカー/);
  assert.ok(mails.every(m=>m[0]===email));
  assert.equal(get().sent,true);
  assert.doesNotMatch(JSON.stringify(list()),/pm_|cs_|cus_|sk_test|private|example.org\/|migration|terms/);
  state.checkout='complete';state.tick=Date.now()+3600001;run(2);
  assert.ok(list().every(r=>r.stage==='切替待ち'));
  assert.doesNotMatch(JSON.stringify(list()),/pm_|cs_|cus_/);
  assert.throws(()=>check(f.select('activate')));
  ledger[1][5]='active';run(); // a status cell can never activate a migration
  assert.equal(ledger[1][5],'registered');
  assert.ok(!calls.some(c=>c.path.startsWith('payment_intents')));
  const data=stopped();
  data.selected.length=1;
  apply(data);run();
  assert.equal(get().migration.approvedBy,state.user);
  assert.equal(list()[0].stage,'初回待ち');assert.equal(list()[1].stage,'切替待ち');
  state.today='2026-12-27';run(5);
  assert.equal(calls.filter(c=>c.path==='payment_intents').length,1);
  assert.equal(calls.filter(c=>c.path.endsWith('/confirm')).length,1);
  assert.equal(get().receipts.length,1);assert.equal(get().receipts[0].amount,4950);
  assert.equal(get().due,'2027-01-27');
  assert.equal(list()[0].stage,'決済実績あり');assert.equal(list()[1].stage,'要確認');
  assert.equal(get(2).receipts.length,0);
  assert.equal(list()[1].actions.join(','),'cancel');
  state.today='2027-01-27';run(3);
  assert.equal(get().receipts.length,2);
  assert.equal(get(2).receipts.length,0);
});

test('changed draft, admin, day, plan, payment mode, source, bank or stale approval prevents batch mutation',()=>{
  for(const change of [
    f=>f.values()[1][11]=f.state.today,f=>f.values()[1][14]='',f=>f.values()[1][15]='',
    f=>f.values()[1][16]='changed',f=>f.values()[1][13]='4800',
    f=>f.state.today='2026-12-18',f=>f.state.user='staff@example.org',
    f=>f.props.ANAUTS_STRIPE_MODE='live',f=>f.props.ANAUTS_STRIPE_TEST_EMAIL='other@example.org',
    f=>f.props.ANAUTS_RETURN_URL='https://example.org/other',f=>f.props.ANAUTS_STRIPE_KEY='',
    f=>f.invite.selected[0].plan='unknown',f=>f.invite.selected.push(f.invite.selected[0]),
    f=>f.invite.selected[0].id='111',f=>f.master[1][3]='口座振替',f=>f.master[1][4]='TRUE',
    f=>f.input.currentBills.pop(),f=>f.input.charges[1][9]='2026-12-17',
    f=>f.leaves.push(['架空会員',email,'2027-01-01','3','2027-03-31','1650'])
  ]) {
    const f=prepare(true),v=f.check(f.invite);
    change(f);assert.throws(()=>f.apply(f.invite,v));
    assert.equal(f.ledger.length,1);assert.equal(f.state.locked,false);
    assert.equal(f.calls.length,0);assert.equal(f.mails.length,0);
  }
});

test('no activation when historical or replacement payments, invalid proof, changed accounts or new leave/withdrawal requests exist',()=>{
  for(const change of [
    (f,d)=>d.files.allContracts[1][4]='',(f,d)=>d.files.allContracts[1][5]='2026-12-27',
    (f,d)=>d.files.allContracts[1][6]='other@example.org',(f,d)=>d.files.allContracts.pop(),
    (f,d)=>d.files.currentBills=f.input.currentBills,(f,d)=>d.files.futureBills.push(['999','架空会員','0007',fee,'口座振替','2027-02-27','4950','']),
    (f,d)=>d.files.charges[1][9]=f.state.today,(f,d)=>d.files.charges.pop(),
    (f,d)=>d.files.charges.push(['999','架空会員','0007',fee,'手動','4950','2026-12-27',f.state.today,'成功','']),
    (f,d)=>d.files.allContracts.push(['12345',fee+' - 口座振替','架空会員','2026-12-17','','',email]),
    (f,d)=>d.files.asOf='2026-12-16',(f,d)=>d.files.futureBills=[],
    f=>f.values()[1][11]='2026-12-16',f=>f.values()[1][11]='',
    f=>f.values()[1][13]='5940',f=>f.values()[1][15]='',f=>f.withdrawal.push([email,'2027-01-31']),
    f=>f.leaves.push(['架空会員',email,'2027-01-01','3','2027-03-31','1650']),
    f=>f.master[1][3]='口座振替',f=>f.master[1][4]='TRUE',f=>f.master.push(f.master[1].slice()),
    f=>f.ledger[1][4]='STOP',f=>f.ledger[1][7]='hold'
  ]) {
    const f=prepare();f.register();const data=f.stopped(),view=f.check(data);
    change(f,data);
    assert.throws(()=>f.check(data));assert.throws(()=>f.apply(data,view));
    assert.ok(!f.get().migration.activatedAt);assert.equal(f.state.locked,false);
  }
});

test('no invitation when master changes, no card reuse without consent, no silent automatic renewal of expired links',()=>{
  const f=prepare();f.apply(f.invite);f.run(2);
  const first=f.get().session;
  f.master[1][3]='口座振替';f.run();
  assert.equal(f.mails.length,0);
  f.master[1][3]='カード';f.run();
  assert.equal(f.mails.length,1);
  assert.throws(()=>f.check({action:'reissue',selected:[{id:'0007',line:2}]}));
  f.state.checkout='expired';f.run(2);assert.equal(f.list()[0].stage,'期限切れ');
  const data=f.select('reissue'),view=f.check(data);f.apply(data,view);
  assert.throws(()=>f.apply(data,view));f.state.checkout='open';f.run(3);
  const keys=f.calls.filter(c=>c.path==='checkout/sessions').map(c=>c.key);
  assert.equal(new Set(keys).size,2);assert.equal(f.calls.filter(c=>c.path==='customers').length,1);
  assert.notEqual(f.get().session,first);assert.equal(f.mails.length,2);
  f.state.checkout='complete';f.state.consent='not_accepted';f.state.tick=Date.now()+3600001;f.run();
  assert.equal(f.list()[0].stage,'要確認');assert.ok(!f.get().method);
  const cancel=f.select('cancel');
  f.apply(cancel);f.run(2);
  assert.equal(f.list()[0].stage,'停止済み');assert.equal(f.list()[0].actions.length,0);
  assert.ok(!f.get().url && f.get().stop);
  assert.ok(!f.calls.some(c=>c.path.startsWith('payment_intents')));
});

test('no first confirmation on a revoked stop, duplicate, changed registration or withdrawal, including after the intent was prepared',()=>{
  for(const change of [
    f=>f.values()[1][11]='',f=>f.values()[1][13]='9999',f=>f.withdrawal.push([email,'2027-01-31']),
    f=>f.master[1][3]='口座振替',f=>f.ledger[1][4]='START',f=>f.ledger[1][2]=1100,
    f=>f.ledger.push(['',email,123,'2026-12-27','READY','draft','','','MEMBERSHIP']),
    f=>{const s=f.get();s.method='pm_other';f.ledger[1][6]=JSON.stringify(s)},
    f=>{const s=f.get();delete s.migration.approval;f.ledger[1][6]=JSON.stringify(s)}
  ]) {
    const f=prepare();f.register();f.apply(f.stopped());f.state.today='2026-12-27';f.run();
    assert.equal(f.ledger[1][5],'prepared');
    change(f);f.run(2);
    assert.equal(f.calls.filter(c=>c.path.endsWith('/confirm')).length,0);
    f.ledger[1][4]='STOP';f.run();
    assert.equal(f.ledger[1][5],'stopped');
    assert.ok(f.calls.some(c=>c.path.endsWith('/cancel')));
  }
});

test('unapproved migration can never reach a PaymentIntent, even if the due date or the displayed status changes',()=>{
  const f=prepare();f.register();f.state.today='2026-12-27';
  f.ledger[1][5]='active';f.run(4);
  assert.equal(f.ledger[1][5],'registered');
  assert.equal(f.list()[0].stage,'要確認');
  assert.ok(!f.calls.some(c=>c.path.startsWith('payment_intents')));
  const fail=()=>assert.fail('no network or mail');
  assert.equal(f.ctx.stripeStep_(f.get(),f.state.today,fail,fail),'review');
  const s=f.get();s.migration.activatedAt='tampered';f.ledger[1][6]=JSON.stringify(s);f.run();
  assert.ok(f.ledger[1][7]);assert.equal(f.ctx.stripeStep_(s,f.state.today,fail,fail),'review');
  assert.throws(()=>f.apply(f.stopped()));
});

test('campaign transfer uses confirmed dates, no initial fee, monthly pause invoice in advance and loyalty on automatic return',()=>{
  const f=prepare();
  const plan=f.invite.selected[0];
  plan.plan='campaign';
  assert.throws(()=>f.check(f.invite));
  Object.assign(plan,{created:'2025-12-28',loyalty:'2027-01'});
  assert.throws(()=>f.check(f.invite),/初回予定額/);
  Object.assign(plan,{created:'2026-02-21',loyalty:'2027-03'});
  f.register();assert.match(f.mails[0][2],/5940円/);
  assert.ok(!f.get().schedule.initial);
  f.apply(f.stopped());
  const before=f.ctx.tfgSchedulePreview({action:'read',email});
  const edit={action:'amend',email,version:before.version,pauses:[{from:'2027-03',months:3}],lastMonth:''};
  const quote=f.ctx.tfgSchedulePreview(edit);
  f.ctx.tfgScheduleSave({...edit,confirmed:true,token:quote.token});
  for(const date of ['2026-12-27','2027-01-27','2027-02-27','2027-03-27','2027-04-27','2027-05-27']){
    f.state.today=date;f.run(3);
  }
  assert.deepEqual(f.get().receipts.map(r=>[r.date,r.amount]),[
    ['2026-12-27',4950],['2027-01-27',4950],['2027-02-27',1650],['2027-05-27',5940]]);
});

test('new-only pricing respects original contract date, all-member prices apply by service month, fixed lockers stay fixed',()=>{
  const f=prepare(true);
  const rates=[{date:'2026-10-01',scope:'new',values:[5000,6100,7480,550]}];
  f.props.TFG_RATE_HISTORY=JSON.stringify(rates);
  Object.assign(f.invite.selected[0],{plan:'campaign',created:'2026-02-28',loyalty:'2027-03'});
  assert.equal(f.check(f.invite).items[0].price,4950);
  rates.push({date:'2027-01-01',scope:'all',values:[5200,6200,7480,550]});
  f.props.TFG_RATE_HISTORY=JSON.stringify(rates);
  assert.throws(()=>f.check(f.invite),/初回予定額/);
  f.values()[1][13]='5200';f.values()[1][16]='改定確認済';f.invite.draftToken=f.preview().token;
  f.register();f.apply(f.stopped());f.state.today='2026-12-27';f.run(3);
  assert.equal(f.get().receipts[0].amount,5200);assert.equal(f.get(2).receipts[0].amount,1100);
});

test('restricted progress access, missing commands and non-migration rows cannot bypass a reserved draft',()=>{
  const f=prepare();
  f.state.user='';assert.throws(()=>f.list());assert.throws(()=>f.check(f.invite));
  f.state.user='admin@example.org';
  f.ledger.push(['',email,4950,'2026-12-27','MIGRATE','','','','MEMBERSHIP']);f.run();
  assert.ok(f.ledger[1][7]);assert.equal(f.calls.length,0);
  f.ledger[1][4]='START';f.run();
  assert.match(f.ledger[1][7],/移行下書き/);assert.equal(f.calls.length,0);
  assert.equal(f.list().length,0);
});

test('mail quota reserves issued links first and polling backs off after one follow-up',()=>{
  const f=prepare(true);f.apply(f.invite);
  f.state.quota=0;f.run(3);
  assert.equal(f.calls.length,0);assert.ok(f.list().every(x=>x.stage==='送信枠待ち'));
  f.state.quota=1;f.run(2);
  assert.equal(f.calls.filter(c=>c.path==='checkout/sessions').length,1);
  f.run();assert.equal(f.mails.length,1);
  f.state.quota=0;f.run();
  const n=f.calls.length;f.run(10);assert.equal(f.calls.length,n);
  assert.equal(f.list()[1].stage,'送信枠待ち');
  f.state.quota=1;f.state.tick=Date.now()+3600001;f.run(2);
  assert.equal(f.mails.length,2);assert.equal(f.calls.filter(c=>c.path==='checkout/sessions').length,2);
});

test('missed cutover can be restaged only after cancellation and subsequent Panda collection, with previous review retained',()=>{
  const f=prepare();
  f.register();
  const old=Array.from(f.values()[1]);
  f.state.today=f.input.asOf='2027-01-09';
  f.input.currentBills[1][5]=f.contracts[1][5]='2027-01-27';
  assert.ok(!f.preview().items.some(x=>x.oldDue));
  f.apply(f.select('cancel'));
  assert.ok(!f.preview().items.some(x=>x.oldDue));
  f.charges.push(['4','架空会員','0007',fee,'クレジットカード','4950','2026-12-27','2026-12-27','成功','']);
  const view=f.preview();
  assert.equal(view.items[0].oldDue,'2026-12-27');
  assert.equal(view.items[0].canInvite,undefined);
  const data={source:f.input,id:'0007',token:view.token,confirmed:true};
  const renew=extra=>f.ctx.tfgMigrationDraftRenew({...data,...extra});
  assert.throws(()=>renew({confirmed:false}));assert.throws(()=>renew({token:'stale'}));
  f.values()[1][11]='2026-12-20';assert.throws(()=>renew());f.values()[1][11]='';
  assert.equal(f.book.tabs.TFG_MigrationArchive,undefined);
  assert.equal(renew().next,'2027-01-27');
  assert.deepEqual(JSON.parse(f.book.tabs.TFG_MigrationArchive.values[1][3]),old);
  assert.ok(f.values()[1].slice(10).every(x=>!x));
  assert.equal(f.values()[1][5],'2027-01-27');assert.equal(f.preview().pending,1);
  assert.throws(()=>renew());
  assert.equal(f.ledger.length,2);assert.equal(f.ledger[1][5],'stopped');
  assert.equal(f.mails.length,1);assert.ok(!f.calls.some(c=>c.path.startsWith('payment_intents')));
});

test('a pending one-time leave fee in the new period blocks approval, ordinary personal training does not',()=>{
  const f=prepare();f.register();
  const data=f.stopped();
  const one=['321','【休会】3か月 - クレジット決済（単発決済）','架空会員','2026-12-12','','',email];
  data.files.allContracts.push(one);
  const bill=['123','架空会員','321','【休会】3か月','クレジットカード','2026-12-27','1650',''];
  data.files.currentBills.push(bill);assert.throws(()=>f.check(data),/休会費/);
  one[1]='パーソナル - クレジット決済（単発決済）';bill[3]='パーソナル';
  assert.equal(f.check(data).items.length,1);
});

test('a synthetic batch of 600 contracts can be staged without any provider calls or a hardcoded membership limit',()=>{
  const f=fixture();
  const count=600;
  for(let i=1;i<count;i++){
    const address='demo'+i+'@example.org',name='架空会員'+i;
    f.master.push([address,name,'ACT','カード','FALSE']);
    f.add(String(i+10000),fee,'4950',address);
    f.contracts.at(-1)[2]=name;
    f.input.currentBills.at(-1)[1]=name;
    for(const row of f.charges.slice(-3))row[1]=name;
  }
  let seq=0;
  f.ctx.Utilities.getUuid=()=>'demo-'+(++seq);
  f.ctx.stripeRequest_=()=>assert.fail('no network');
  f.ctx.MailApp={sendEmail:()=>assert.fail('no mail')};
  // Local selection only. Real test mode accepts one email, so use a dummy
  // prefix for the multi-address branch. The payment timer is never run.
  Object.assign(f.props,{ANAUTS_STRIPE_MODE:'live',ANAUTS_STRIPE_KEY:'sk_'+'live_'+'dummy',
    ANAUTS_RETURN_URL:'https://example.org/'});
  assert.equal(f.save().saved,count);
  for(const r of f.values().slice(1))r.splice(10,6,'2026-12','','2026-12-27',r[6],'確認済','確認済');
  const request={action:'invite',source:f.input,draftToken:f.preview().token,
    selected:f.values().slice(1).map(r=>({id:r[0],plan:'fixed'}))};
  const view=f.ctx.tfgTransferPreview(request);
  const reply=f.ctx.tfgTransferSave({...request,confirmed:true,token:view.token});
  assert.equal(reply.count,count);
  assert.equal(f.ledger.length,count+1);
  assert.equal(new Set(f.ctx.tfgTransferList().items.map(r=>r.email)).size,count);
  assert.equal(new Set(f.ledger.slice(1).map(r=>JSON.parse(r[6]).id)).size,count);
});
