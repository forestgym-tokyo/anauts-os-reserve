const test=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const id='synthetic_private_book_123456';
const email='manager@example.org';

test('only allowed active TFG management may receive the private Google Sheets navigation target at login',()=>{
  for(const ext of ['gs','js']){
    const props={TFG_PAYMENT_NAV_BOOK:id,TFG_PAYMENT_NAV_ADMINS:' ADMIN@EXAMPLE.ORG, '+email};
    const ctx={PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]})}};
    vm.runInNewContext(fs.readFileSync('gas/50_Auth.'+ext,'utf8'),ctx);
    const profile={active:true};
    const auth={permission:'MANAGER',brand_code:'TFG',profile,email};
    ctx.requireAuth_=()=>({...auth,profile:{...profile}});
    ctx.successResponse=v=>v;
    ctx.normalizeAuthBoolean_=x=>!!x;
    ctx.getStaffSchedule=()=>({ok:true,data:{date:'2026-12-18'}});
    ctx.parseAuthJsonResponse_=v=>v;
    assert.equal(ctx.getCurrentUser({}).tfg_payment_book,id);
    assert.equal(ctx.getCurrentUser({include_staff_schedule:true}).profile.tfg_payment_book,id);
    assert.equal(ctx.tfgPaymentNavigation_({...auth,permission:'ADMIN'}),id);
    for(const overrides of [{profile:{active:false}},{permission:'STAFF'},{email:'other@example.org'},
      {brand_code:'MPG'},{brand_code:'9ROUND'},{brand_code:''}])
      assert.equal(ctx.tfgPaymentNavigation_({...auth,...overrides}),'');
    props.TFG_PAYMENT_NAV_BOOK='https://example.org/';
    assert.equal(ctx.tfgPaymentNavigation_(auth),'');
    props.TFG_PAYMENT_NAV_BOOK=id;delete props.TFG_PAYMENT_NAV_ADMINS;
    assert.equal(ctx.getCurrentUser({}).tfg_payment_book,undefined);
  }
});

test('both admin entries hide payment link for a cached session, on logout, or when a target is malformed',()=>{
  for(const name of ['admin','index']){
    const html=fs.readFileSync('admin/'+name+'.html','utf8');
    assert.match(html,/<a id="tfgPayments"[^>]+is-hidden[^>]+rel="noopener noreferrer"/);
    assert.doesNotMatch(html,/ANAUTS_STRIPE_KEY|tfgTransferSave|StripeContracts/);
  }
  const source=fs.readFileSync('admin/admin.js','utf8');
  const func=source.slice(source.indexOf('function applyTfgPaymentNavigation_'),source.indexOf('function applyPermissionUi'));
  const state={idToken:'valid',authUser:{active:true,tfg_payment_book:id}};
  const link={classList:{toggle:(name,b)=>{link.hidden=b}},removeAttribute:k=>delete link[k]};
  const ctx={state,$:()=>link,authEnabled:()=>true,hasPermission:()=>true};
  vm.runInNewContext(func,ctx);
  ctx.applyTfgPaymentNavigation_();
  assert.equal(link.hidden,false);assert.equal(link.href,'https://docs.google.com/spreadsheets/d/'+id+'/edit');
  for(const change of [()=>state.authRestoredFromCache=true,()=>{state.authRestoredFromCache=false;state.authUser.tfg_payment_book='../other'},
    ()=>{state.authUser.tfg_payment_book=id;ctx.hasPermission=()=>false},()=>state.authUser=null]){
    change();ctx.applyTfgPaymentNavigation_();assert.equal(link.hidden,true);assert.equal(link.href,undefined);
  }
});
