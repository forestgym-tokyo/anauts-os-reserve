const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

function fixture(status, post = async () => ({})) {
  const source = fs.readFileSync(path.join(__dirname, '../admin/admin-soga-shifts.js'), 'utf8');
  const code = source.slice(source.indexOf('  async function publishMonth_(){'), source.indexOf('\n  function ', source.indexOf('  async function publishMonth_(){')));
  const messages = [], button = {}, state = {month:'2027-01',storeCode:'SOGA',dirty:false};
  let loads = 0, writes = 0;
  const context = {
    SG:state, administrator:() => true, kevinSundayRuleViolations_:() => [], earlyFinishRuleViolations_:() => [],
    monthLabel_:() => '2027年1月', confirm:() => true, q:() => button,
    apiPost:async payload => {writes++; assert.equal(payload.month, '2027-01'); return post(state);},
    apiGet:async (action, params) => {assert.equal(action, 'getStaffShiftPublication'); assert.equal(params.month, '2027-01'); return {data:status};},
    loadFinal_:async () => {loads++;}, message_:(text,error) => messages.push({text,error})
  };
  vm.runInNewContext(code, context);
  return {run:context.publishMonth_, messages, button, get loads(){return loads;}, get writes(){return writes;}};
}
test('POST success followed by DRAFT must display an error, never success', async () => {
  const f = fixture({is_published:false,store_code:'SOGA',target_month:'2027-01'});
  await f.run();
  assert.equal(f.writes, 1); assert.equal(f.loads, 0);
  assert.equal(f.messages.at(-1).error, true);
  assert.doesNotMatch(f.messages.at(-1).text, /公開しました/);
  assert.equal(f.button.disabled, false);
});
test('only the matching persisted publication reports success', async () => {
  for (const status of [
    {is_published:true,store_code:'SOGA',target_month:'2027-02'},
    {is_published:true,store_code:'OTHER',target_month:'2027-01'},
    {is_published:'true',store_code:'SOGA',target_month:'2027-01'}
  ]) {
    const f = fixture(status); await f.run(); assert.equal(f.messages.at(-1).error,true);
  }
  const f = fixture({is_published:true,store_code:'SOGA',target_month:'2027-01'});
  await f.run(); assert.equal(f.loads,1); assert.match(f.messages.at(-1).text,/公開しました/);
});
test('changing months during a pending publication does not overwrite the new view', async () => {
  const f = fixture({is_published:true,store_code:'SOGA',target_month:'2027-01'}, async state => {state.month='2027-02';});
  await f.run(); assert.equal(f.loads,0); assert.equal(f.messages.length,0);
});
