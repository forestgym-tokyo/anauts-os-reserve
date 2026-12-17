const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {sheet,draftBook}=require('./tfg-draft-sheets.cjs');
const email='sample+gym@example.org';
const fee='レギュラー会員',locker='プライベートロッカー';
function fixture(){
  const ctx={};
  for (const name of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgMigration','TfgCutover','TfgCoverage','TfgDrafts','TfgTransfers','TfgConsole'])
    vm.runInNewContext(fs.readFileSync('gas/'+name+'.gs','utf8'),ctx);
  const ledger=[['member','email','JPY','first_date','command','status','state','error','product']];
  const book=draftBook(ledger);
  const master=[['email','name','status','支払方法','未払金'],[email,'架空会員','ACT','カード','FALSE']];
  const withdrawal=[['メールアドレス','退会期日']];
  const leaves=[['氏名','メール','休会開始','休会月数','休会最終日','休会費']];
  const props={TFG_MEMBER_MASTER_ID:'master',TFG_SUSPENSION_BOOK_ID:'leave',
    ANAUTS_PAYMENT_BOOK:'book',TFG_RATE_ADMINS:'admin@example.org'};
  const state={today:'2026-12-17',user:'admin@example.org',locked:false,withdrawal:true};
  ctx.Session={getActiveUser:()=>({getEmail:()=>state.user})};
  ctx.PropertiesService={getScriptProperties:()=>({getProperty:k=>props[k]})};
  ctx.Utilities={formatDate:()=>state.today,DigestAlgorithm:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),
    base64EncodeWebSafe:bytes=>bytes.toString('base64url')+'='};
  ctx.SpreadsheetApp={getActiveSpreadsheet:()=>book,flush:()=>assert.ok(state.locked),
    openById:id=>id==='book'?book:({getSheetByName:n=>id==='leave'?sheet(leaves):n==='master'?sheet(master):state.withdrawal?sheet(withdrawal):null})};
  ctx.LockService={getScriptLock:()=>({tryLock(){this.waitLock();return true},waitLock(){assert.ok(!state.locked);state.locked=true},
    releaseLock(){assert.ok(state.locked);state.locked=false}})};
  const contracts=[['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス']];
  const charges=[['請求番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日']];
  const headers=['請求番号','会員','契約番号','商品','支払い方法','決済予定日','決済金額','状態'];
  const input={asOf:state.today,contracts,charges,allContracts:contracts,currentBills:[headers],futureBills:[headers]};

  function add(id,item=fee,amount='4950',address=email) {
    contracts.push([id,item+' - クレジット決済','架空会員','2026-01-01','','2026-12-27',' '+address.toUpperCase()+' ']);
    input.currentBills.push(['990'+contracts.length,'架空会員',id,item,'クレジットカード','2026-12-27',amount,'']);
    for (const m of ['09','10','11']) {
      const date='2026-'+m+'-27';
      charges.push([String(charges.length),'架空会員',id,item,'クレジットカード',amount,date,date,'成功','']);
    }
  }
  add('0007');
  const preview=()=>ctx.tfgMigrationDraftPreview(input);
  const save=(v=preview(),overrides={})=>ctx.tfgMigrationDraftSave({...input,confirmed:true,token:v.token,...overrides});
  const values=()=>book.tabs.TFG_MigrationDrafts?.values;
  return {ctx,ledger,book,master,withdrawal,leaves,state,props,contracts,charges,input,add,preview,save,values};
}

module.exports={fixture,email,fee,locker};
