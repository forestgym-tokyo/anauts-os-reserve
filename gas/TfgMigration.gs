// Read-only comparison. No provider calls or writes to either ledger.
function showTfgMigration() {
  tfgRateContext_();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutputFromFile('TfgMigration')
    .setWidth(820).setHeight(620),'TFG ｜ 月額パンダ移行前チェック');
}

function tfgMigrationRows_(rows, names) {
  const headers=rows[0].map(v=>String(v).trim());
  const cols=names.map(name=>headers.indexOf(name));
  if(new Set(cols).size!==cols.length || cols.some((i,n)=>i<0 || headers.lastIndexOf(names[n])!==i))
    throw Error('列名の不足または重複があります。'+names.join(' / '));
  return rows.slice(1).filter(r=>r.some(v=>String(v).trim())).map(r=>{
    if(r.length!==headers.length) throw Error('列数が一致しない行があります');
    return cols.map(i=>String(r[i]).trim());
  });
}

function tfgMigrationCompare_(members,payments,master,contracts) {
  const group=rows=>{
    const map=new Map();
    for(const r of rows){
      const id=stripeTfgNumber_(r[0]);
      if(!id) continue;
      if(!map.has(id)) map.set(id,[]);
      map.get(id).push(r);
    }
    return map;
  };
  const users=group(members), history=group(payments), records=group(master);
  const registered=group(contracts.filter(r=>r[1]!=='stopped'));
  const seen=new Set(), duplicates=new Set();
  for(const [,key] of payments){
    if(seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  const result=members.map(([number,email,method],i)=>{
    const id=stripeTfgNumber_(number);
    const record=records.get(id)||[], events=history.get(id)||[];
    const issues=[];
    const bank=['口座振替','口振'].includes(method);
    if(!id) issues.push('番号不正');
    else if(users.get(id).length!==1) issues.push('会員重複');
    if(registered.has(id)) issues.push('Stripe台帳に登録あり');
    if(bank) return [id||'行'+(i+2),'口座振替を維持',issues.join('・')];
    if(!['カード','クレジットカード','クレジット'].includes(method)) issues.push('支払方法不明');
    if(record.length!==1) issues.push('マスター不一致');
    else {
      if(!/^\S+@\S+$/.test(email)||record[0][1].toLowerCase()!==email.toLowerCase()) issues.push('メール不一致');
      if(/口座振替|口振/.test(record[0][3]||'')) issues.push('マスター口座振替');
      if(record[0][2]!=='ACT') issues.push('契約状態確認');
    }
    if(!events.length) issues.push('履歴なし');
    if(events.some(([,key])=>!key||duplicates.has(key))) issues.push('決済ID不足・重複');
    if(events.some(([,key,date,amount,status])=>!['成功','決済成功','決済済'].includes(status)||
      !/^[1-9]\d*$/.test(amount.replace(/^(\d{1,3}(,\d{3})+)$/,v=>v.replace(/,/g,'')))||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)) issues.push('決済結果・金額・日付確認');
    return [id||'行'+(i+2),issues.length?'要確認':'カード移行候補',issues.join('・')];
  });
  return {result,unmatched:payments.filter(r=>!users.has(stripeTfgNumber_(r[0]))).length};
}

function tfgMigrationPreview(input) {
  const {p}=tfgRateContext_();
  const parse=(raw,names)=>tfgMigrationRows_(Utilities.parseCsv(raw.replace(/^\uFEFF/,'')),names);
  const master=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID')).getSheetByName('master');
  const contracts=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('StripeContracts');
  const data=master.getDataRange().getDisplayValues();
  const cols=['memberNo','email','status'];
  if(data[0].some(v=>v.trim()==='支払方法')) cols.push('支払方法');
  return tfgMigrationCompare_(parse(input.members,input.memberCols),parse(input.history,input.historyCols),
    tfgMigrationRows_(data,cols),
    tfgMigrationRows_(contracts.getDataRange().getDisplayValues(),['member','status']));
}
