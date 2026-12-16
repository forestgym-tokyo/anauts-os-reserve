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
