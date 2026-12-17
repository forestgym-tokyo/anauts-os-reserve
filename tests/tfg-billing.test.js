const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const crypto=require('node:crypto');
const rules=require('../admin/campaign-calculation-rules.js');

function load() {
  const ctx={};
  for (const file of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgDrafts'])
    vm.runInNewContext(fs.readFileSync('gas/'+file+'.gs','utf8'),ctx);
  return ctx;
}
const ctx=load();
const rates=[4950,5940,7480,550],pt='PT60_FREE',free='SECOND_MONTH_FREE';
const campaign=(day=28,start=29,benefit=pt)=>({
  ...ctx.tfgCampaign_('2026-12-'+day,'2026-12-'+start,benefit,rates),
  id:'id',customer:'cus',session:'cs',method:'pm',receipts:[],retryDays:[3,7,14],email:'test@example.org'
});
const pause={from:'2027-03',months:3};
const amend=(s,pauses=[pause],lastMonth='',today=s.contractDate)=>ctx.tfgAmendSchedule_(s,pauses,lastMonth,today);
const plain=v=>JSON.parse(JSON.stringify(v));
function succeed(s,day=s.due) {
  const item=ctx.tfgInstallment_(s);
  assert.equal(ctx.stripeStep_(s,day,(path,payload)=>{
    assert.equal(path,'payment_intents');
    assert.equal(+payload.amount,item.amount);
    return {id:'pi'+day};
  }),'prepared');
  const pi={status:'requires_confirmation',customer:s.customer,currency:'jpy',payment_method:s.method,
    amount:item.amount,metadata:{contract:s.id,due:day}};
  let confirms=0;
  assert.equal(ctx.stripeStep_(s,day,(path,payload)=>{
    if (path.endsWith('/confirm')) {confirms++;assert.equal(payload.off_session,'true');}
    else return pi;
  }),'processing');
  assert.equal(confirms,1);
  return ctx.stripeStep_(s,day,()=>({...pi,status:'succeeded',amount_received:item.amount}));
}

test('ordinary days, 26th coalescing, late enrollment and second-month benefit',()=>{
  for (const [day,start,benefit,first,next] of [
    [25,28,free,638,'2027-01-27'],[25,28,pt,638,'2026-12-27'],
    [26,28,pt,5588,'2027-01-27'],[27,30,free,319,'2027-01-27'],
    [27,30,pt,5269,'2027-01-27'],[28,29,pt,5429,'2027-01-27'],
    [31,31,pt,5109,'2027-01-27']
  ]) {
    const s=campaign(day,start,benefit);
    const item=ctx.tfgInstallment_(s);
    assert.equal(item.amount,first);
    assert.equal(item.next,next);
    assert.equal(s.rateReview,'2027-12-27');
    assert.match(ctx.tfgScheduleTerms_(s),new RegExp(first+'円'));
    succeed(s);
    assert.equal(s.due,next);
    assert.equal(s.receipts[0].amount,first);
  }
});

test('initial and regular totals track the enrollment calculation across month lengths, leap day and previous-month sales',()=>{
  const iso=t=>new Date(t).toISOString().slice(0,10);
  for (const month of ['2026-12','2027-02','2027-04','2028-02']) {
    const first=Date.parse(month+'-01');
    for (let i=-2;i<31;i++) {
      const created=iso(first+i*86400000),start=iso(first+Math.max(i,0)*86400000);
      if (!start.startsWith(month)) break;
      for (const benefit of [pt,free]) {
        const s=ctx.tfgCampaign_(created,start,benefit,rates);
        const fields={created,start,plan:s.plan,benefit:benefit===free?'2か月目会費無料':'パーソナル無料',
          method:'クレジット',enrollment:'WEB／見学日入会'};
        const amounts={};
        const {rows}=rules.calculateTourEnrollment(fields,month);
        for(const i of [22,23,24]) {
          const [,amount,date]=rows[i];
          if(amount)amounts[date]=(amounts[date]||0)+amount;
        }
        const actual=ctx.tfgProjection_(s,Object.keys(amounts).length).filter(r=>r[3]);
        assert.deepEqual(Object.fromEntries(actual.map(r=>[r[0],r[3]])),amounts);
      }
    }
  }
  for(const start of ['2026-12-01','2027-02-29','not a date'])
    assert.throws(()=>ctx.tfgCampaign_('2026-12-10',start,pt,rates));
});

test('three months are paid once on February 27, no March/April debit, then automatic return and loyalty',()=>{
  const s=campaign();
  amend(s);
  assert.equal(ctx.tfgLoyaltyMonth_(s),'2028-04');
  const preview=ctx.tfgProjection_(s,17);
  const check=day=>preview.find(r=>r[0]===day)[3];
  assert.equal(check('2027-02-27'),1650);
  for(const day of ['2027-03-27','2027-04-27'])assert.equal(check(day),0);
  assert.equal(check('2027-05-27'),4950);
  assert.equal(check('2028-02-27'),4950);
  assert.equal(check('2028-03-27'),5940);
  succeed(s);succeed(s);succeed(s);
  assert.equal(s.due,'2027-05-27');
  assert.equal(s.amount,4950);
  assert.deepEqual(plain(s.receipts[2]),{date:'2027-02-27',intent:'pi2027-02-27',amount:1650,month:'2027-03',kind:'pause',months:3});
  for (const day of ['2027-03-27','2027-04-27']) assert.equal(ctx.stripeStep_(s,day,assert.fail),'active');
  while(s.due<='2028-03-27')succeed(s);
  assert.equal(s.receipts.at(-1).kind,'loyalty');
  assert.equal(s.receipts.at(-1).amount,5940);
  assert.equal(s.receipts.filter(r=>r.kind==='regular').length,11);
});

test('January 2028 withdrawal stops after the December charge, separately from settlement',()=>{
  const s=campaign();
  amend(s,[pause],'2028-01');
  while(s.due<'2027-12-27')succeed(s);
  assert.equal(succeed(s),'stopped');
  assert.equal(s.receipts.reduce((n,r)=>n+r.amount,0),51629);
  assert.equal(ctx.stripeStep_(s,'2028-01-27',assert.fail),'stopped');
  const report=ctx.stripeReport_([[],[,,,,,'stopped',JSON.stringify(s)]],'2027-12');
  assert.equal(report.find(r=>r[0]==='2027-02')[2],1650);
});

test('free months count, later pauses never reverse loyalty, invalid amendments are refused',()=>{
  const s=campaign(25,28,free);
  assert.equal(ctx.tfgLoyaltyMonth_(s),'2028-01');
  amend(s,[{from:'2028-01',months:6}]);
  assert.equal(ctx.tfgLoyaltyMonth_(s),'2028-01');
  assert.equal(ctx.tfgInstallment_(s,'2028-06-27').amount,5940);
  amend(s,[{from:'2028-01',months:1},pause]);
  assert.equal(ctx.tfgLoyaltyMonth_(s),'2028-05');
  for (const periods of [[{from:'2027-01',months:1}],[pause,pause],[{...pause,months:0}],[{...pause,months:7}]])
    assert.throws(()=>amend(s,periods));
  assert.throws(()=>amend(s,[pause],'2027-04'));
  assert.throws(()=>amend({...s,intent:'pi'}));
  const regular=campaign();amend(regular);
  regular.due='2027-05-27';
  assert.throws(()=>amend(regular,[],'','2027-03-01'));
  assert.throws(()=>ctx.tfgInstallment_(regular,'2027-03-27'));
});

test('pause retry keeps the same amount and intent, and changes after preparation fail closed',()=>{
  const s=campaign();amend(s);s.due='2027-02-27';
  ctx.stripeStep_(s,s.due,()=>({id:'pi'}));
  const failed={status:'requires_payment_method',customer:'cus',currency:'jpy',amount:1650,
    metadata:{contract:'id',due:s.due},latest_charge:'ch',
    last_payment_error:{code:'card_declined',type:'card_error',decline_code:'insufficient_funds',charge:'ch'}};
  let notice='';
  assert.equal(ctx.stripeStep_(s,s.due,()=>failed,(_,__,body)=>notice=body),'retry');
  assert.match(notice,/1650円/);
  assert.equal(ctx.stripeStep_(s,'2027-03-02',path=>{
    if(path.endsWith('/confirm'))assert.equal(path,'payment_intents/pi/confirm');
    else return failed;
  }),'processing');
  const altered=plain(s);altered.schedule.rates[3]=600;
  assert.equal(ctx.stripeStep_(altered,'2027-03-02',assert.fail),'review');
  assert.equal(ctx.stripeStep_(s,'2027-03-02',()=>({...failed,status:'succeeded',amount_received:1650})),'active');
  assert.equal(s.due,'2027-05-27');
});

test('transfer skips all enrollment amounts and only grants the terms of the original contract',()=>{
  const s=campaign();const p={getProperty:()=>JSON.stringify([{date:'2027-01-01',values:[5100,6100,7500,560],scope:'new'}])};
  const offer={plan:s.plan,amount:4950,due:'2027-01-27',review:s.rateReview,contractDate:s.contractDate};
  const schedule=ctx.tfgTransferredSchedule_(offer,p);
  assert.deepEqual(plain(schedule.rates),rates);
  assert.equal(schedule.initial,undefined);
  assert.equal(ctx.tfgInstallment_({...s,schedule,due:offer.due}).amount,4950);
  assert.throws(()=>ctx.tfgTransferredSchedule_({...offer,amount:5100},p));
  assert.equal(ctx.tfgTransferredSchedule_({...offer,plan:'legacy'},p),undefined);
});

test('membership and locker coexist, but duplicate or relabelled agreements are blocked',()=>{
  const email='test@example.org';
  const rows=[[],[1,' TEST@EXAMPLE.ORG ',,,,'active',JSON.stringify({member:1,email})]];
  assert.equal(ctx.stripeConflict_(rows,2,email,'MEMBERSHIP'),true);
  assert.equal(ctx.stripeConflict_(rows,2,email,'LOCKER'),false);
  rows[1][8]='LOCKER';
  for(const product of ['MEMBERSHIP','LOCKER'])assert.equal(ctx.stripeConflict_(rows,2,email,product),true);
  rows[1][5]='stopped';
  assert.equal(ctx.stripeConflict_(rows,2,email,'LOCKER'),false);
});

test('rate preview and fresh consent reflect pause, prepaid and long-term amounts',()=>{
  const s=campaign();amend(s);s.due='2027-02-27';
  const rate={date:'2027-03-01',values:[4950,6150,7480,600],scope:'all',at:'rev'};
  const impact=date=>ctx.tfgImpact_([[],[,s.email,,,,'active',JSON.stringify(s)]],{...rate,date},[]);
  assert.equal(impact(rate.date).delta,150);
  assert.equal(impact('2027-04-01').delta,0);
  assert.equal(impact('2028-04-01').delta,210);
  const run=(day,api)=>ctx.tfgPrepareRevision_(s,[rate],day,api,assert.fail);
  assert.equal(run('2027-02-20',(path,fields)=>{
    assert.match(fields['custom_text[terms_of_service_acceptance][message]'],/1800円/);
    return {id:'cs2',url:'mock'};
  }),'rateConsent');
  assert.equal(run('2027-02-21',()=>({status:'complete',customer:'cus',consent:{terms_of_service:'accepted'},
    setup_intent:{customer:'cus',status:'succeeded',usage:'off_session',payment_method:'pm2'}})),'rateReady');
  assert.equal(ctx.tfgInstallment_(s).amount,1650);
  assert.equal(run(s.due,assert.fail),'');
  assert.equal(ctx.tfgInstallment_(s).amount,1800);
  succeed(s);
  assert.equal(ctx.tfgRevisionDue_(s,[{...rate,date:'2027-04-01',values:rates}],'2027-03-20'),false);
  assert.equal(ctx.tfgRevisionDue_(s,[{...rate,date:'2027-04-01',values:rates}],'2027-05-20'),true);
  assert.equal(s.receipts[0].amount,1800);
});

function fakeProject() {
  const c=load(),notices=[],calls=[];
  const props={ANAUTS_STRIPE_MODE:'test',ANAUTS_STRIPE_TEST_EMAIL:'test@example.org',ANAUTS_PAYMENT_BOOK:'book',ANAUTS_RETURN_URL:'https://example.org/',
    TFG_MEMBER_MASTER_ID:'master',TFG_RATE_ADMINS:'admin@example.org'};
  const rows=[['member','email','JPY','first_date','command','status','state','error','product']];
  const master=[['memberNo','email','status','支払方法','name'],['000001','test@example.org','ACT','カード','テスト']];
  const sheet={
    getDataRange:()=>({getValues:()=>plain(rows)}),
    appendRow:r=>rows.push(r),
    getRange:(row,col,h=1,w=1)=>({
      setValue:v=>rows[row-1][col-1]=v,
      setValues:values=>values.forEach((data,j)=>data.forEach((val,k)=>rows[row-1+j][col-1+k]=val)),
      getValues:()=>rows.slice(row-1,row-1+h).map(r=>r.slice(col-1,col-1+w))
    })
  };
  const book={getId:()=>'book',getSheetByName:name=>name==='StripeContracts'?sheet:null};
  c.Session={getActiveUser:()=>({getEmail:()=>'admin@example.org'})};
  c.PropertiesService={getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v})};
  c.Utilities={getUuid:()=>'abc',formatDate:()=>c.day,base64EncodeWebSafe:v=>v.toString('base64url'),
    DigestAlgorithm:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest()};
  c.LockService={getScriptLock:()=>({tryLock:()=>true,waitLock:()=>{},releaseLock:()=>{}})};
  c.SpreadsheetApp={getActiveSpreadsheet:()=>book,flush:()=>{},
    openById:id=>id==='book'?book:{getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>master})})}};
  c.MailApp={sendEmail:(...args)=>notices.push(args)};
  c.day='2026-12-28';
  let confirmed=false,amount;
  c.stripeRequest_=(path,fields)=>{
    calls.push(path);
    if (path==='customers')return {id:'cus'};
    if (path==='checkout/sessions')return {id:'cs',url:'https://example.org/checkout'};
    if (path.startsWith('checkout/sessions/'))return notices.length?{status:'complete',customer:'cus',
      consent:{terms_of_service:'accepted'},setup_intent:{status:'succeeded',usage:'off_session',customer:'cus',payment_method:'pm'}}:{status:'open'};
    if (path==='payment_intents') {amount=+fields.amount;return {id:'pi'};}
    if (path==='payment_intents/pi/confirm') {confirmed=true;return {};}
    if (path==='payment_intents/pi')return {status:confirmed?'succeeded':'requires_confirmation',customer:'cus',payment_method:'pm',
      amount,amount_received:confirmed?amount:0,metadata:{contract:'abc',due:c.day},currency:'jpy'};
    throw Error('unexpected request');
  };
  const data={action:'enroll',created:c.day,start:'2026-12-29',benefit:pt,
    email:'test@example.org',pauses:[],lastMonth:''};
  return {c,props,rows,master,notices,calls,data,run:c.runAnautsRecurring_};
}

test('private dialog preview, save, consent, amendment and time trigger through simulated Stripe',()=>{
  const {c,props,rows,master,notices,calls,data,run}=fakeProject();
  props.TFG_RATE_ADMINS='';
  assert.throws(()=>c.tfgSchedulePreview(data));
  props.TFG_RATE_ADMINS='admin@example.org';
  const draft=c.tfgSchedulePreview(data);
  assert.equal(draft.rows[0][3],5429);
  assert.equal(rows.length,1);
  assert.throws(()=>c.tfgScheduleSave({...data,token:draft.token}));
  const save={...data,token:draft.token,confirmed:true};
  assert.throws(()=>c.tfgScheduleSave({...save,benefit:free}));
  master[1][3]='口座振替';
  assert.throws(()=>c.tfgScheduleSave(save));
  master[1][3]='カード';
  c.tfgScheduleSave(save);
  assert.throws(()=>c.tfgScheduleSave(save));
  assert.equal(calls.length,0);
  assert.equal(rows.length,2);
  for(let i=0;i<4;i++)run();
  assert.equal(rows[1][5],'active');
  assert.equal(notices.length,1);
  assert.match(notices[0][2],/5429円/);
  const read=c.tfgSchedulePreview({action:'read',email:'TEST@example.org'});
  const edit={email:data.email,action:'amend',version:read.version,pauses:[pause],lastMonth:'2028-01'};
  const amended=c.tfgSchedulePreview(edit);
  assert.equal(amended.early,true);
  const change={...edit,token:amended.token,confirmed:true};
  c.tfgScheduleSave(change);
  assert.throws(()=>c.tfgScheduleSave(change));
  c.day='2026-12-29';run();
  assert.equal(rows[1][5],'prepared');
  master[1][3]='口座振替';run();
  assert.ok(rows[1][7]);
  assert.equal(calls.includes('payment_intents/pi/confirm'),false);
  master[1][3]='カード';run();run();run();
  assert.equal(rows[1][5],'active');
  assert.equal(rows[1][7],'');
  const s=JSON.parse(rows[1][6]);
  assert.equal(s.due,'2027-01-27');
  assert.equal(s.receipts[0].amount,5429);
  assert.equal(s.schedule.lastMonth,'2028-01');
  assert.equal(s.changes.length,2);
  assert.equal(calls.filter(p=>p.endsWith('/confirm')).length,1);
});

test('duplicate inserted after preparing an intent prevents confirmation',()=>{
  const {c,rows,calls,data,run}=fakeProject();
  c.tfgScheduleSave({...data,token:c.tfgSchedulePreview(data).token,confirmed:true});
  for(let i=0;i<4;i++)run();
  c.day='2026-12-29';run();
  rows.push(['999999','TEST@EXAMPLE.ORG','','','READY','draft','','','MEMBERSHIP']);
  run();
  assert.equal(calls.includes('payment_intents/pi/confirm'),false);
  assert.ok(rows[1][7]);
});

test('simulation never touches the master or Stripe and agrees with the TFG early settlement example',()=>{
  const {c,data,calls,notices,rows}=fakeProject();
  c.SpreadsheetApp.openById=assert.fail;
  const input={action:'simulate',created:data.created,start:data.start,benefit:pt,pauses:[pause],lastMonth:'2028-01'};
  const quote=c.tfgSchedulePreview(input);
  assert.deepEqual(plain(quote.estimate),{months:10,first:244,fee:8800,benefit:6600,discount:25300,total:40944});
  assert.equal(quote.rows.reduce((n,item)=>n+item[3],0),51629);
  assert.equal(c.tfgSchedulePreview({...input,benefit:free}).estimate.total,39294);
  assert.equal(c.tfgSchedulePreview({...input,lastMonth:'2028-03'}).estimate.total,0);
  assert.throws(()=>c.tfgSchedulePreview({...input,lastMonth:'2027-05'}),/2027-06/);
  assert.equal(c.tfgSchedulePreview({...input,lastMonth:'2027-06'}).estimate.months,3);
  assert.throws(()=>c.tfgScheduleSave({...input,confirmed:true}));
  assert.equal(rows.length,1);
  assert.equal(calls.length+notices.length,0);
});

test('contract date selects the price, with a fixed quote before any all-member re-consent',()=>{
  const {c,props}=fakeProject();
  props.TFG_RATE_HISTORY=JSON.stringify([{scope:'new',date:'2027-01-01',values:[5280,6270,7480,600]}]);
  const input={action:'simulate',created:'2026-12-31',start:'2027-01-01',benefit:free,pauses:[pause],lastMonth:''};
  const old=c.tfgSchedulePreview(input),fresh=c.tfgSchedulePreview({...input,created:'2027-01-01'});
  assert.equal(old.rows[0][3],4950);
  assert.equal(fresh.rows[0][3],5280);
  assert.equal(fresh.rows.find(r=>r[0]==='2027-02-27')[3],1800);
  assert.equal(fresh.rows.at(-1)[3],6270);
  assert.equal(old.rows.at(-1)[3],5940);
});

test('bank information in legacy tour notes blocks preflight and confirmations without a payment column',()=>{
  const {c,master,data}=fakeProject();
  master[0][3]='note';master[1][3]='入会 / 支払方法=口座振替 / 入会同意確認済';
  assert.equal(c.stripeTfgActive_(data,c.PropertiesService.getScriptProperties()),false);
  assert.throws(()=>c.tfgSchedulePreview(data));
  master[1][3]='支払方法=クレジット\nTOUR_CALC_COMPLETION=%7B%7D';
  assert.throws(()=>c.tfgSchedulePreview(data));
  assert.equal(c.stripeTfgActive_(data,c.PropertiesService.getScriptProperties()),true);
});

test('Panda enrollment only enters the regular cycle after explicit transfer, never a second initial debit',()=>{
  const {c,master,rows,calls,run}=fakeProject();
  const offer={plan:'キャンペーンレギュラー',amount:4950,due:'2027-01-27',review:'2027-12-27',contractDate:'2026-12-28'};
  master[0].push('note');
  master[1].push('支払方法=クレジット\nTOUR_CALC_COMPLETION='+encodeURIComponent(JSON.stringify({recurring:offer})));
  rows.push(['','test@example.org','','','IMPORT','','','','MEMBERSHIP']);
  run();run();
  assert.equal(rows[1][4],'READY');
  assert.equal(calls.length,0);
  rows[1][4]='TRANSFER';
  for(let i=0;i<5;i++)run();
  const contract=JSON.parse(rows[1][6]);
  assert.equal(rows[1][5],'active');
  assert.equal(contract.due,'2027-01-27');
  assert.equal(contract.schedule.initial,undefined);
  assert.equal(calls.includes('payment_intents'),false);
});

test('withdrawal after the last prepaid debit closes before an all-member price notice or another charge',()=>{
  const {c,props,rows,calls,notices,run}=fakeProject();
  const s={...campaign(),member:1,email:'test@example.org',mode:'test',product:'MEMBERSHIP',due:'2027-06-27'};
  rows.push([1,s.email,4950,'2026-12-29','ENROLL','active',JSON.stringify(s),'','MEMBERSHIP']);
  const rate={scope:'all',date:'2027-07-01',values:[5300,6300,7480,600],at:'rev'};
  props.TFG_RATE_HISTORY=JSON.stringify([rate]);
  c.day='2027-06-01';
  const version=c.tfgSchedulePreview({action:'read',email:'TEST@example.org'}).version;
  const change={action:'amend',email:s.email,version,pauses:[],lastMonth:'2027-06'};
  const draft=c.tfgSchedulePreview(change);
  assert.equal(draft.rows.length,0);
  c.tfgScheduleSave({...change,token:draft.token,confirmed:true});
  c.day='2027-06-20';
  assert.equal(c.tfgPrepareRevision_(JSON.parse(rows[1][6]),[rate],c.day,assert.fail,assert.fail),'stopped');
  run();assert.equal(rows[1][5],'stopped');
  c.day='2027-06-27';run();
  assert.equal(calls.length+notices.length,0);
});

test('test mode refuses unset, multiple or unrelated addresses before creating a Stripe customer or sending mail',()=>{
  for(const email of ['', 'another@example.org', 'test@example.org,other@example.org']){
    const {c,props,rows,calls,notices,run,data}=fakeProject();
    props.ANAUTS_STRIPE_TEST_EMAIL=email;
    assert.throws(()=>c.tfgSchedulePreview(data),/テスト用/);
    rows.push([1,data.email,4950,'2027-01-27','START','','','','MEMBERSHIP']);
    run();
    assert.match(rows[1][7],/テスト宛先/);
    assert.equal(calls.length+notices.length,0);
    assert.equal(rows[1][6],'');
  }
  const {c,props,calls,notices,run,data,rows}=fakeProject();
  c.tfgScheduleSave({...data,token:c.tfgSchedulePreview(data).token,confirmed:true});
  run();run();run();assert.match(notices[0][1],/^【テスト】/);
  props.ANAUTS_STRIPE_TEST_EMAIL='';
  rows[1][4]='STOP';run();
  assert.equal(rows[1][5],'stopped');
  assert.equal(calls.includes('payment_intents'),false);
});
test('Stripe test connection performs one GET with test credentials and never returns balances, keys or raw errors',()=>{
  const c=load(),props={},p={getProperty:k=>props[k]};
  c.PropertiesService={getScriptProperties:()=>p};
  const calls=[];
  let live=false;
  c.UrlFetchApp={fetch:(url,options)=>{
    calls.push({url,options});
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({object:'balance',livemode:live,available:[{amount:123456}]})};
  }};
  const check=()=>c.stripeTestConnection_(p);
  props.ANAUTS_STRIPE_MODE='live';assert.match(check(),/テストモード専用/);
  props.ANAUTS_STRIPE_MODE='test';assert.match(check(),/秘密鍵/);
  assert.equal(calls.length,0);
  props.ANAUTS_STRIPE_KEY='sk_test_'+'mock';
  const result=check();
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.stripe.com/v1/balance');
  assert.equal(calls[0].options.payload,undefined);assert.equal(calls[0].options.method,undefined);
  assert.match(result,/接続を確認/);assert.doesNotMatch(result,/123456|sk_test_/);
  live=true;assert.doesNotMatch(check(),/接続を確認/);
  c.UrlFetchApp.fetch=()=>{throw Error('sensitive information')};
  assert.doesNotMatch(check(),/sensitive|接続を確認/);
  props.ANAUTS_STRIPE_MODE='live';
  assert.throws(()=>c.stripeRequest_('balance',null,null,'test'),/mismatch/);
});

test('enrollment and lookup need only a unique email, including on a master without memberNo',()=>{
  const {c,master,data,rows,run,notices}=fakeProject();
  master.forEach(r=>r.shift());
  master[1][0]=' TEST@EXAMPLE.ORG ';
  const input={...data,email:' Test@example.ORG '};
  for(const address of ['', '000001', 'unknown@example.org'])
    assert.throws(()=>c.tfgSchedulePreview({...input,email:address,member:1}));
  const draft=c.tfgSchedulePreview(input);
  assert.equal(draft.email,data.email);
  const save={...input,confirmed:true,token:draft.token};
  master.push([data.email,'退会済','カード','別人']);
  assert.throws(()=>c.tfgScheduleSave(save));
  master.pop();
  assert.equal(c.tfgScheduleSave(save).email,data.email);
  assert.equal(rows[1][0],'');
  assert.equal(rows[1][1],data.email);
  assert.equal(Object.hasOwn(JSON.parse(rows[1][6]),'member'),false);
  rows[1][0]='999999';
  for(let i=0;i<4;i++)run();
  assert.equal(notices[0][0],data.email);
  assert.equal(c.tfgSchedulePreview({action:'read',email:data.email}).email,data.email);
  assert.throws(()=>c.tfgSchedulePreview({action:'read',member:'999999'}));
});
test('number changes and duplicates never affect an existing charge with a unique email',()=>{
  const {c,master,data,rows,run,calls}=fakeProject();
  master.push(['000001','another@example.org','ACT','カード','別人']);
  c.tfgScheduleSave({...data,confirmed:true,token:c.tfgSchedulePreview(data).token});
  for(let i=0;i<4;i++)run();
  rows[1][0]='2';
  c.day='2026-12-29';run();
  master[1][0]='';
  rows[1][1]='  TEST@example.ORG ';
  run();run();
  assert.equal(calls.filter(p=>p.endsWith('/confirm')).length,1);
  assert.equal(JSON.parse(rows[1][6]).receipts.length,1);
});
test('a duplicate or missing master email or an edited sheet email prevents confirmation, STOP still works',()=>{
  for(const variant of ['duplicate','missing','sheet']){
    const {c,master,data,rows,run,calls,props}=fakeProject();
    c.tfgScheduleSave({...data,confirmed:true,token:c.tfgSchedulePreview(data).token});
    for(let i=0;i<4;i++)run();
    c.day='2026-12-29';run();
    assert.equal(rows[1][5],'prepared');
    if(variant==='duplicate')master.push(['9',' TEST@example.ORG ','ACT','カード','別名']);
    if(variant==='missing')master[1][1]='other@example.org';
    if(variant==='sheet'){
      rows[1][1]='other@example.org';
      props.ANAUTS_STRIPE_TEST_EMAIL=rows[1][1];
      assert.equal(c.stripeConflict_(rows,2,data.email,'MEMBERSHIP'),true);
      assert.equal(c.stripeConflict_(rows,2,rows[1][1],'MEMBERSHIP'),true);
    }
    run();
    assert.ok(rows[1][7]);
    assert.equal(calls.some(path=>path.endsWith('/confirm')),false);
    const api=c.stripeRequest_;
    c.stripeRequest_=(path,...args)=>path.endsWith('/cancel')?{status:'canceled'}:api(path,...args);
    rows[1][4]='STOP';run();
    assert.equal(rows[1][5],'stopped');
  }
});
test('recheck recipient after Stripe returns and before sending an invite or confirming an intent',()=>{
  for(const notify of [true,false]){
    const {c,rows,run,calls,notices,data}=fakeProject();
    c.tfgScheduleSave({...data,confirmed:true,token:c.tfgSchedulePreview(data).token});
    run();run();
    if(!notify){run();run();c.day='2026-12-29';run()}
    const api=c.stripeRequest_;
    c.stripeRequest_=(path,...args)=>{
      const response=api(path,...args);
      if(path.startsWith('checkout/sessions/')||path==='payment_intents/pi')rows[1][1]='other@example.org';
      return response;
    };
    run();
    assert.equal(notices.length,notify?0:1);
    assert.equal(calls.some(path=>path.endsWith('/confirm')),false);
    assert.match(rows[1][7],/メール/);
  }
});
test('draft binds the original email and requires a fresh import for legacy drafts',()=>{
  const {rows,master,props,calls,run}=fakeProject();
  const offer={plan:'キャンペーンレギュラー',amount:4950,due:'2027-01-27',review:'2027-12-27',contractDate:'2026-12-28'};
  master[0].push('note');
  master[1].push('TOUR_CALC_COMPLETION='+encodeURIComponent(JSON.stringify({recurring:offer})));
  master.push(['000001','another@example.org',...master[1].slice(2)]);
  rows.push([1,'test@example.org',4950,offer.due,'TRANSFER','draft','','','MEMBERSHIP']);
  run();assert.match(rows[1][7],/IMPORT/);
  rows[1][4]='IMPORT';run();
  assert.equal(JSON.parse(rows[1][6]).draftEmail,'test@example.org');
  rows[1][4]='TRANSFER';
  props.ANAUTS_STRIPE_TEST_EMAIL=rows[1][1]='another@example.org';
  run();
  assert.match(rows[1][7],/メール/);
  assert.equal(calls.length,0);
  rows[1][4]='STOP';run();assert.equal(rows[1][5],'stopped');
});

function reservePanda(c,kind){
  const {sheet}=require('./tfg-draft-sheets.cjs');
  const fields=['001','test@example.org',kind,'商品','2026-02-01','2027-01-27','4950','7 / 8 / 9','2026-12-28'];
  const draft=sheet([c.tfgDraftHeaders_(),[...fields,c.tfgDraftEvidence_(fields),'','','','','','','']]);
  const book=c.SpreadsheetApp.getActiveSpreadsheet();
  const get=book.getSheetByName;
  book.getSheetByName=n=>n==='TFG_MigrationDrafts'?draft:get(n);
  return draft;
}
test('Panda reservations prevent another enrollment, fixed-price setup or transfer for the same product',()=>{
  for (const [command,product] of [['START','MEMBERSHIP'],['START','LOCKER'],['IMPORT','MEMBERSHIP'],['TRANSFER','MEMBERSHIP']]) {
    const {c,rows,calls,notices,run,data}=fakeProject();
    const enrollment=c.tfgSchedulePreview(data);
    reservePanda(c,product==='LOCKER'?'ロッカー':'会費');
    if (product==='MEMBERSHIP') {
      assert.throws(()=>c.tfgSchedulePreview(data),/移行下書き/);
      assert.throws(()=>c.tfgScheduleSave({...data,confirmed:true,token:enrollment.token}),/移行下書き/);
    } else assert.ok(c.tfgSchedulePreview(data).token);
    const transfer=command==='TRANSFER';
    rows.push(['',' TEST@EXAMPLE.ORG ',4950,'2027-01-27',command,transfer?'draft':'',
      transfer?JSON.stringify({draftEmail:data.email,product}):'','',product]);
    run();assert.match(rows[1][7],/移行下書き/);
    assert.equal(calls.length,0);assert.equal(notices.length,0);
    if (transfer) {
      rows[1][4]='STOP';run();assert.equal(rows[1][5],'stopped');
    }
  }
});
test('Panda staging holds an unfinished invitation but leaves the other product and existing agreements alone',()=>{
  const {c,rows,calls,notices,run,data}=fakeProject();
  c.tfgScheduleSave({...data,confirmed:true,token:c.tfgSchedulePreview(data).token});
  run();run();
  const before=calls.length;
  reservePanda(c,'会費');
  run();assert.match(rows[1][7],/移行下書き/);assert.equal(calls.length,before);assert.equal(notices.length,0);
  rows.push(['',data.email,1100,'2027-01-27','START','','','','LOCKER']);
  run();assert.equal(rows[2][5],'setup');
  const other=fakeProject();
  other.c.tfgScheduleSave({...other.data,confirmed:true,token:other.c.tfgSchedulePreview(other.data).token});
  for (let i=0;i<4;i++) other.run();
  assert.equal(other.rows[1][5],'active');
  reservePanda(other.c,'会費');
  other.c.day='2026-12-29';other.run();
  assert.ok(other.calls.includes('payment_intents'));
});
