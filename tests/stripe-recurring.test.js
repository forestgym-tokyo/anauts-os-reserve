const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(require('node:fs').readFileSync('gas/97_StripeRecurring.gs','utf8'),context);
const {stripeStep_:step,stripeNextMonth_:next} = context;
const date='2028-01-31';
const contract=()=>({id:'id',customer:'cus',session:'cs',method:'pm',amount:5000,due:date,anchor:31,receipts:[]});
const intent=status=>({status,customer:'cus',amount:5000,currency:'jpy',metadata:{contract:'id',due:date},payment_method:'pm'});
test('month ends preserve anchor',()=>{
  assert.equal(next(date,31),'2028-02-29');
  assert.equal(next('2028-02-29',31),'2028-03-31');
  assert.equal(next('2029-01-31',31),'2029-02-28');
  assert.equal(next('2029-12-31',31),'2030-01-31');
});
test('lost confirmation response reconciles once',()=>{
  const s=contract();
  assert.equal(step(s,date,(path,data)=>{
    assert.equal(path,'payment_intents');
    assert.equal(data.confirm,undefined);
    return {id:'pi'};
  }),'prepared');
  assert.throws(()=>step(s,date,(path,data)=>{
    if(!data) return intent('requires_confirmation');
    assert.equal(path,'payment_intents/pi/confirm');
    assert.equal(data.off_session,'true');
    throw Error('timeout');
  }),/timeout/);
  assert.equal(step(s,date,()=>({...intent('succeeded'),amount_received:5000})),'active');
  assert.equal(step(s,date,assert.fail),'active');
  assert.equal(s.receipts.length,1);
});
test('no consent cannot activate',()=>{
  const s=contract();
  delete s.method;
  const session={customer:'cus',status:'complete',setup_intent:{customer:'cus',status:'succeeded',usage:'off_session',payment_method:'pm'}};
  assert.equal(step(s,date,()=>session),'review');
  session.consent={terms_of_service:'accepted'};
  assert.equal(step(s,date,()=>session),'active');
});
test('stop cancels prepared intent without confirmation',()=>{
  const s={...contract(),stop:true};
  assert.equal(step(s,date,assert.fail),'stopped');
  s.intent='pi';
  assert.equal(step(s,date,(path,data)=>{
    if(!data) return intent('requires_confirmation');
    assert.equal(path,'payment_intents/pi/cancel');
  }),'stopped');
});
test('fail closed on mismatch, late collection and authentication',()=>{
  const s=contract();
  assert.equal(step(s,'2028-02-01',assert.fail),'review');
  s.intent='pi';
  assert.equal(step(s,date,()=>({...intent('requires_confirmation'),amount:1})),'review');
  assert.equal(step(s,date,()=>intent('requires_action')),'authentication');
  assert.equal(step(s,date,()=>intent('requires_payment_method')),'review');
});

function failed(charge, decline_code='insufficient_funds') {
  return {...intent('requires_payment_method'), latest_charge:charge,
    last_payment_error:{type:'card_error',code:'card_declined',decline_code,charge}};
}
test('retry timeline uses same intent, stable keys and stops after three retries',()=>{
  const s={...contract(),intent:'pi',retryDays:[3,7,14]};
  const calls=[], notices=[];
  let pi=failed('ch0');
  const run=day=>step(s,day,(path,data,key)=>{
    if (!data) return pi;
    assert.equal(path,'payment_intents/pi/confirm');
    assert.equal(data.payment_method,'pm');
    calls.push(key);
  },(...args)=>notices.push(args));
  assert.equal(run(date),'retry');
  assert.equal(run('2028-02-01'),'retry');
  assert.equal(calls.length,0);
  for(const [i,d] of ['03','07','14'].entries()){
    const day='2028-02-'+d;
    assert.equal(run(day),'processing');
    assert.equal(run(day),'processing');
    assert.equal(calls.at(-1),calls.at(-2));
    pi=failed('ch'+(i+1));
    assert.equal(run(day),i===2?'review':'retry');
  }
  assert.equal(new Set(calls).size,3);
  assert.equal(notices.length,4);
});
test('no retries without consent or for permanent declines and authentication',()=>{
  for(const [reason,days,status] of [['lost_card',[3],'review'],['authentication_required',[3],'authentication'],['insufficient_funds',null,'review']]){
    const s={...contract(),intent:'pi',retryDays:days};
    assert.equal(step(s,date,()=>failed('ch',reason),()=>{}),status);
    assert.equal(s.retry,undefined);
  }
});
test('a successful retry clears pending attempts and preserves billing anchor',()=>{
  const s={...contract(),intent:'pi',retry:{date:'2028-02-03',index:0}};
  assert.equal(step(s,'2028-02-03',()=>({...intent('succeeded'),amount_received:5000})),'active');
  assert.equal(s.due,'2028-02-29');
  assert.equal(s.retry,undefined);
});
test('TFG requires one matching active member',()=>{
  const rows=[['memberNo','email','status'],['000001','test@example.org','ACT']];
  context.SpreadsheetApp={openById:()=>({getSheetByName:name=>name==="master" && ({getDataRange:()=>({getDisplayValues:()=>rows})})})};
  const check=(member='000001',email='test@example.org')=>context.stripeTfgActive_({member,email},{getProperty:key=>key==='TFG_MEMBER_MASTER_ID'?'test':''});
  assert.equal(check('OTHER000001'),true);
  assert.equal(check('', ' Test@EXAMPLE.ORG '),true);
  assert.equal(check('000001',''),false);
  rows.push(['000001','someone@example.org','ACT']);
  assert.equal(check(),true);
  rows.pop();
  assert.equal(check(1),true);
  assert.equal(check('000001','other@example.org'),false);
  assert.equal(check(),true);
  for(const status of ['休会中','退会済','']){
    rows[1][2]=status;
    assert.equal(check(),false);
  }
  rows[1][2]='ACT';
  rows.push(["2"," TEST@EXAMPLE.ORG ","退会済"]);
  assert.equal(check(),false);
});
test('report includes stopped contract receipts and counts each issue once',()=>{
  const s=JSON.stringify({...contract(),receipts:[{date,intent:'pi'}]});
  const report=context.stripeReport_([[],[,,,,,'stopped',s],[,,,,,'review','bad','error']],'2028-02');
  assert.equal(report[1][2],0);
  assert.equal(report[2][2],5000);
  assert.equal(report.at(-1)[1],1);
});

vm.runInNewContext(require('node:fs').readFileSync('gas/96_TourEnrollmentCompletion.gs','utf8'),context);
const rules = require('../admin/campaign-calculation-rules.js');
function offerFor(day,benefit=''){
  const fields={created:'2026-11-'+day,start:'2026-11-'+day,method:'クレジット',
    plan:'キャンペーンレギュラー',benefit,enrollment:'WEB／見学日入会'};
  return context.tourRecurringOffer_({payment:'card',fields,result:rules.calculateTourEnrollment(fields,'2026-11')});
}
test('TFG regular schedule excludes enrollment charges, prepaid and free months',()=>{
  assert.equal(offerFor('26').due,'2026-11-27');
  assert.equal(offerFor('27').due,'2026-12-27');
  assert.equal(offerFor('28').due,'2026-12-27');
  assert.equal(offerFor('10','2か月目会費無料').due,'2026-12-27');
  assert.equal(offerFor('10').amount,4950);
  assert.equal(context.tourRecurringOffer_({payment:'bank'}),null);
});
test('TFG note round trip and annual price review',()=>{
  const recurring=offerFor('10');
  const row=['000001','test@example.org','ACT',context.encodeTourCompletionNote_('note',{recurring})];
  const rows=[['memberNo','email','status','note'],row];
  context.SpreadsheetApp={openById:()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>rows})})})};
  const read=()=>context.stripeTourOffer_('test@example.org',{getProperty:()=>''});
  assert.equal(read().amount,4950);
  assert.equal(read().review,'2027-11-27');
  const s={...contract(),due:read().review,rateReview:read().review};
  assert.equal(step(s,s.due,assert.fail),'review');
  row[3]=context.encodeTourCompletionNote_('note',{recurring:null});
  assert.throws(read);
});

vm.runInNewContext(require('node:fs').readFileSync('gas/98_TfgRates.gs','utf8'),context);
test('future TFG rates reject stale revisions and mismatched enrollment fees',()=>{
  const input={date:'2026-11-10',values:[5280,6270,7480,550],reason:'改定',version:1};
  const p={getProperty:key=>key==='TFG_RATE_HISTORY'?JSON.stringify([input]):'book'};
  const list=context.tfgRateList_(p);
  assert.throws(()=>context.tfgValidateRate_(input,list,'2026-10-01'));
  assert.equal(context.tfgRateOn_(list,'2026-11-09').values[0],4950);
  assert.equal(context.tfgRateOn_(list,'2026-11-10').values[0],5280);
  const note=context.encodeTourCompletionNote_('note',{recurring:offerFor('10')});
  const rows=[['memberNo','email','status','note'],['000001','test@example.org','ACT',note]];
  context.SpreadsheetApp={openById:()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>rows})})})};
  assert.throws(()=>context.stripeTourOffer_('test@example.org',p),/rate mismatch/);
});

const allRate={date:'2028-04-01',scope:'all',values:[5280,6270,7480,550],at:'rev1',reason:'改定',version:1};
const regular=()=>({...contract(),due:'2028-03-27',anchor:27,member:'000001',plan:'キャンペーンレギュラー',contractDate:'2027-12-01',rateReview:'2028-12-27',amount:4950});
test('scope, prepayment boundary, and notice cutoff',()=>{
  const s=regular();
  assert.equal(context.tfgFirstDebit_('2028-01-01'),'2027-12-27');
  assert.equal(context.tfgRevision_([{...allRate,scope:'new'}],s),null);
  assert.equal(context.tfgRevision_([allRate],{...s,due:'2028-02-27'}),null);
  assert.equal(context.tfgRevision_([allRate],s),allRate);
  const list=[{date:'2020-01-01',values:[4950,5940,7480,550]}];
  assert.throws(()=>context.tfgValidateRate_(allRate,list,'2028-03-20'));
  assert.equal(context.tfgValidateRate_(allRate,list,'2028-03-19').scope,'all');
});
test('revised amount only after Checkout consent and on due date',()=>{
 const s=regular(),calls=[];
 const run=(day,api)=>context.tfgPrepareRevision_(s,[allRate],'2028-03-'+day,api,(...args)=>calls.push(args));
 assert.equal(run(19,assert.fail),'active');
 assert.equal(run(20,()=>({id:'new',url:'test'})),'rateConsent');
 assert.equal(run(20,()=>({status:'open'})),'rateConsent');
 assert.equal(calls.length,1);
 assert.equal(s.amount,4950);
 assert.equal(run(21,()=>({status:'complete',customer:'cus',consent:{terms_of_service:'accepted'},
   setup_intent:{customer:'cus',status:'succeeded',usage:'off_session',payment_method:'pm2'}})),'rateReady');
 assert.equal(s.amount,4950);
 assert.equal(run(27,assert.fail),'');
 assert.equal(s.amount,5280);
 assert.equal(s.priorTerms[0].amount,4950);
 assert.equal(s.method,'pm2');
});
test('impact separates holds and unidentified contracts, preserves historic totals',()=>{
 const s={...regular(),email:'one@example.org'};
 const rows=[[],[,s.email,,,,'active',JSON.stringify(s)],[,'two@example.org',,,,'hold',JSON.stringify({...s,email:'two@example.org'})],[,,,,,'active','{}']];
 const result=context.tfgImpact_(rows,allRate,[]);
 assert.equal(result.delta,330);
 assert.equal(result.members[0][0],s.email);
 assert.equal(result.review,1);
 assert.equal(result.excluded,1);
 s.receipts=[{amount:4950,date:'2028-02-27'}];s.amount=5280;
 assert.equal(context.stripeReport_([[],[,,,,,'active',JSON.stringify(s)]],'2028-02')[1][2],4950);
});

test('mail keys normalize case and outside spaces only and reject ambiguous recipients',()=>{
  const key=context.stripeEmail_;
  assert.equal(key('  Test.User+TFG@Example.org  '),'test.user+tfg@example.org');
  for(const address of ['testuser@example.org','test.user@example.org','test.user+2@example.org'])
    assert.notEqual(key(address),key('test.user+tfg@example.org'));
  for(const address of [null,1,'1','a@b','a..b@x.org','a@x..org','a@-x.org','a@x-.org',
    'a @x.org','a@x.org, b@x.org','a@x.org\nb@x.org','a@x.org;b@x.org','a'.repeat(65)+'@x.org']){
    assert.equal(key(address),'');
    assert.equal(context.stripeRecipientAllowed_('live',address),false);
  }
});
test('all-member rates exclude unbound, duplicate or master-ineligible addresses from the delta',()=>{
  const email='new@example.org';
  const row=[42,email,,,,'active',JSON.stringify({...regular(),email})];
  for(const rows of [[[],row,row],[[],[42,'other@example.org',...row.slice(2)]],[[],row]]){
    const result=context.tfgImpact_(rows,allRate,[],rows.length===2 && rows[1]===row?new Map([[email,null]]):undefined);
    assert.equal(result.review,rows.length-1);
    assert.equal(result.delta,0);
    assert.equal(result.members[0][0],email);
    assert.equal(result.members[0][1],null);
  }
});
