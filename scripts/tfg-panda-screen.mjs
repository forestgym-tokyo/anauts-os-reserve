// Runs inside the assembled offline TFG console. All data state lives in this
// closure, separate from the fictional ledger and its download controls.
export function mountPandaScreen(reader){
  const app=document.getElementById('panda');
  const $=key=>document.getElementById('p'+key);
  const {key}=reader;
  const e=escapeText;
  const fmt=n=>n.toLocaleString('ja-JP');
  const text=(id,t)=>{$(id).textContent=t};
  const html=(id,t)=>{$(id).innerHTML=t};
  const small=t=>'<small>'+e(t)+'</small>';
  const pill=(t,cls='')=>'<span class="pill '+cls+'">'+e(t)+'</span>';
  const values=rows=>[...new Set(rows.filter(Boolean))];
  const modes={members:'会員別',contracts:'契約一覧',payments:'決済履歴',issues:'要確認'};
  const groups=['単発','継続','初月会費','パーソナル','休会費（単発）','会費','ロッカー','継続休会','区分不明'];
  const states=['成功','失敗','返金日あり'];
  const result=r=>pill(r.result,r.result==='成功'?'ok':r.result==='失敗'?'warning':'pending')+
    (r.refund?small('返金日 '+day(r.refund)):'');
  const options=(id,label,list)=>{
    $(id).replaceChildren(new Option(label,''),...list.map(v=>Array.isArray(v)?new Option(v[1],v[0]):new Option(v,v)));
  };
  const groupMatches=(r,k)=>!k||r.kind===k||r.category===k||r.category==='単発'&&(
    k==='初月会費'&&key(r.item).includes('初月')||k==='パーソナル'&&key(r.item).includes('パーソナル')||
    k==='休会費（単発）'&&key(r.item).includes('休会'));
  const paid=rows=>rows.reduce((n,r)=>n+(r.result==='成功'?r.amount:0),0);
  const stats=rows=>fmt(rows.length)+' 件　成功額 '+money(paid(rows))+'　失敗 '+fmt(rows.filter(r=>r.result==='失敗').length)+
    ' 件　返金日あり '+fmt(rows.filter(r=>r.refund).length)+' 件';
  let data,member,files=[],busy=false,revision=0,mode='members',matched=[],page=0,history=[],subpage=0;
  document.querySelectorAll('[data-picon]').forEach(node=>node.outerHTML=icon(node.dataset.picon));
  $('Brand').replaceWith(document.querySelector('.brand').cloneNode(true));
  $('Example').onclick=()=>{
    if(files.length||data||busy)return;
    app.hidden=true;$('Sample').hidden=false;window.scrollTo(0,0);
  };
  $('Open').onclick=()=>{$('Sample').hidden=true;app.hidden=false;window.scrollTo(0,0)};
  // Clearing also invalidates a pending import, detaches file references and
  // removes all rendered names, email addresses, searches and contract IDs.
  function clearDetail(){
    member=undefined;history=[];subpage=0;
    for(const id of ['Name','Mail','Agreements','Which','History','Pager','N','Stats'])$(id).replaceChildren();
  }
  $('Jump').onclick=()=>{
    const panel=$('HistoryPanel');
    if($('Detail').scrollTop>0)$('Detail').scrollTop=0;
    else panel.scrollIntoView({block:'start'});
  };
  $('Detail').onscroll=()=>text('Jump',$('Detail').scrollTop>0?'契約一覧へ':'決済履歴へ');
  $('Close').onclick=()=>$('Detail').close();
  $('Detail').onclose=clearDetail;
  function reset(keepFiles=false){
    revision++;busy=false;data=undefined;matched=[];page=0;
    if($('Detail').open)$('Detail').close();
    clearDetail();
    for(const id of ['Cards','Warning','Info','Summary','Results','Foot','Below','Problem','Month','Method','Reason'])$(id).replaceChildren();
    $('Input').value='';$('Search').value='';
    $('Nav').hidden=$('View').hidden=$('Change').hidden=true;
    $('Intro').hidden=false;
    if(!keepFiles)files=[];
    fileList();window.scrollTo(0,0);
  }
  window.addEventListener('pagehide',()=>reset());
  $('Clear').onclick=()=>reset();
  $('Change').onclick=()=>reset(true);
  function fileList(){
    $('Files').replaceChildren();
    $('Example').hidden=!!files.length;$('Clear').hidden=!files.length;
    $('Ready').hidden=!files.length;$('Problem').hidden=true;
    $('Run').disabled=$('Select').disabled=busy;
    for(const [i,file] of files.entries()){
      const row=document.createElement('div'),title=document.createElement('span'),remove=document.createElement('button');
      title.textContent=file.name+'　'+fmt(Math.ceil(file.size/1024))+' KB';
      remove.textContent='外す';remove.disabled=busy;
      remove.onclick=()=>{files.splice(i,1);fileList()};
      row.append(title,remove);$('Files').append(row);
    }
    text('Select',files.length?'ファイルを追加':'ファイルを選ぶ');
    text('Status',busy?'契約と決済を照合中…':files.length+' ファイルを選択中');
  }
  function addFiles(list){
    if(!busy&&!data&&list?.length){files.push(...list);fileList()}
    $('Input').value='';
  }
  $('Select').onclick=()=>$('Input').click();
  $('Input').onchange=()=>addFiles($('Input').files);
  for(const type of ['dragover','drop'])window.addEventListener(type,event=>event.preventDefault());
  $('Drop').ondragover=()=>$('Drop').classList.add('drag');
  $('Drop').ondragleave=()=>$('Drop').classList.remove('drag');
  $('Drop').ondrop=event=>{$('Drop').ondragleave();addFiles(event.dataTransfer.files)};
  $('Run').onclick=async()=>{
    if(busy||!files.length)return;
    const version=++revision;busy=true;fileList();
    try{
      const result=await reader.read([...files]);
      if(version!==revision)return;
      data=result;
      prepare();switchList('members');
      $('Intro').hidden=true;$('View').hidden=$('Nav').hidden=$('Change').hidden=false;
    }catch(error){
      if(version!==revision)return;
      reset(true);text('Problem',error.message);$('Problem').hidden=false;
    }finally{if(version===revision){busy=false;$('Run').disabled=$('Select').disabled=false}}
  };
  function prepare(){
    const {members,contracts,payments,issues,linked,historyCount}=data;
    const span=payments.length?day(payments.at(-1).date)+' 〜 '+day(payments[0].date):historyCount?'決済明細 0件':'決済履歴なし';
    text('Summary','契約元　'+data.source+(data.override?'（ZIP内の契約より優先）':'')+'　／　決済実行日　'+span);
    const card=(id,label,n,unit,sub,cls)=>'<button class="tile" data-panel="'+id+'"><span class="row">'+label+
      '</span><strong class="'+cls+'">'+fmt(n)+'<em> '+unit+'</em></strong><small>'+sub+'</small></button>';
    html('Cards',card('members','会員別',members.length,'件','照合した登録メール数','successText')+
      card('contracts','全契約',contracts.length,'件','単発 '+fmt(contracts.filter(r=>r.kind==='単発').length)+' 件','')+
      card('payments','全決済明細',payments.length,'件','会員に照合 '+fmt(linked)+' 件','dueText')+
      card('issues','要確認',issues.length,'件','契約 '+fmt(issues.length-payments.length+linked)+' 件・明細 '+fmt(payments.length-linked)+' 件',issues.length?'warnText':''));
    const notes=[];
    if(!historyCount)notes.push('契約CSVのみ読み込みました。「ファイルを変更」から決済明細CSVを追加できます。');
    if(payments.length>linked){
      notes.push('会員に照合できない明細が '+fmt(payments.length-linked)+' 件あります。');
      if(issues.some(r=>r.issue==='契約CSVに該当番号なし'))notes.push('該当番号がない場合は、契約一覧「全て」のCSVで再照合してください。');
    }else if(issues.length)notes.push('会員別に含めていない契約があります。');
    $('Warning').hidden=!notes.length;
    html('Warning',e(notes.join(' '))+(issues.length?'<button data-panel="issues">要確認を開く</button>':''));
    const reasons=new Map();
    for(const r of issues)reasons.set(r.issue,(reasons.get(r.issue)||0)+1);
    options('Reason','すべての確認理由',[...reasons].sort((a,b)=>b[1]-a[1]).map(([note,n])=>[note,note+'（'+fmt(n)+'件）']));
    options('Kind','全商品',groups);options('Type','単発・継続',groups);
    options('Method','全支払方法',values([...contracts,...payments].map(r=>r.method)));
    options('Result','全結果',states);options('State','全結果',states);
    options('Month','全期間',values(payments.map(p=>p.date.slice(0,7))).map(v=>[v,jpMonth(v)]));
    for(const [i,m] of members.entries())m.position=i;
  }
  app.addEventListener('click',event=>{
    const btn=event.target.closest('[data-panel],[data-list]');
    if(btn&&data)switchList(btn.dataset.panel||btn.dataset.list);
  });
  function switchList(id){
    mode=id;text('Heading',modes[mode]);
    for(const b of $('Nav').querySelectorAll('button')){
      if(b.dataset.list===mode)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    }
    for(const b of $('Cards').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.panel===mode));
    $('Reason').hidden=mode!=='issues';
    $('Result').hidden=$('Month').hidden=mode!=='payments'&&mode!=='issues';
    $('Search').placeholder=mode==='members'?'氏名・メール・商品・契約番号':'氏名・メール・商品・番号';
    text('Below',{
      members:'契約の登録メールごとに表示します。氏名を選ぶと契約ごとの開始日と決済履歴を確認できます。件数には終了済み・単発のみの契約者も含みます。',
      contracts:'月額パンダの開始日は契約ごとの記録です。TFGの入会日や初回利用日は別途ご確認ください。次回日はCSVに記載された日付です。',
      payments:'実行月で絞り込みます。成功額は返金日が空欄の成功行の合計で、未照合の明細も含みます。失敗履歴だけでは現在の未収は確定できません。',
      issues:'氏名だけで他の契約と結び付けません。該当番号がない明細は月額パンダの「全て」の契約CSVに同じ契約番号があるか確認してください。'
    }[mode]);
    resetFilters();window.scrollTo(0,0);
  }
  function resetFilters(){
    for(const id of ['Search','Kind','Reason','Result','Method','Month'])$(id).value='';
    filter();
  }
  $('Reset').onclick=resetFilters;
  function filter(){
    if(!data)return;
    const q=key($('Search').value),k=$('Kind').value,method=$('Method').value,status=$('Result').value,month=$('Month').value;
    const reason=$('Reason').value;
    const test=r=>(!reason||reason===r.issue)&&(!q||r.search.includes(q))&&groupMatches(r,k)&&(!method||method===r.method)&&
      (!status||status===r.result)&&(!month||r.bill&&r.date.startsWith(month));
    matched=data[mode].filter(r=>mode==='members'?r.contracts.some(test):test(r));page=0;
    const msg=mode==='payments'?stats(matched):mode==='members'?'登録メール '+fmt(matched.length)+' 件　／　条件に合う契約がある会員を表示':
      mode==='issues'?fmt(matched.length)+' 件　／　契約または決済明細を1行ずつ表示':fmt(matched.length)+' 契約';
    text('Info',msg);list();
  }
  $('Search').oninput=filter;
  for(const id of ['Kind','Reason','Method','Result','Month'])$(id).onchange=filter;
  function printPage(tableId,footerId,headers,rows,offset,render,jump,empty){
    const size=12,start=offset*size,end=Math.min(start+size,rows.length),pages=Math.ceil(rows.length/size);
    const content=rows.slice(start,end).map(r=>{
      const m=r.contracts?r:r.member;
      return '<tr'+(m&&tableId==='Results'?' data-person="'+m.position+'"':'')+'>'+
        render(r).map((v,i)=>'<td data-label="'+headers[i]+'">'+v+'</td>').join('')+'</tr>';
    }).join('');
    html(tableId,'<thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+
      (content||'<tr><td colspan="'+headers.length+'"><div class="p-table-msg">'+e(empty)+'</div></td></tr>')+'</tbody>');
    $(footerId).hidden=!rows.length;
    html(footerId,'<span>'+fmt(start+1)+'〜'+fmt(end)+' / '+fmt(rows.length)+' 件</span><div class="p-pages">'+
      '<button aria-label="前のページ" '+(!offset?'disabled':'')+'>'+icon('left')+'</button>'+fmt(offset+1)+' / '+fmt(pages)+
      '<button aria-label="次のページ" '+(offset+1>=pages?'disabled':'')+'>'+icon('right')+'</button></div>');
    const [prev,next]=$(footerId).querySelectorAll('button');
    prev.onclick=()=>jump(offset-1);next.onclick=()=>jump(offset+1);
  }
  const who=r=>(r.member||r.contracts?'<button class="p-hit">'+e(r.name)+'</button>':'<b>'+e(r.name||'氏名なし')+'</b>')+
    small(r.email||'メール未照合');
  const product=r=>e(r.item||'商品不明')+small(r.category+' ・ '+r.method);
  const amount=r=>'<b>'+money(r.amount)+'</b>';
  function list(){
    const headers={
      members:['氏名・登録メール','会費契約の開始日','契約数','直近の決済実行','決済履歴'],
      contracts:['氏名・登録メール','商品・区分','契約開始日','終了日／次回日','契約番号'],
      payments:['氏名・登録メール','実行日／予定日','商品・区分','金額・結果','請求／契約番号'],
      issues:['確認事項','氏名・照合情報','商品・区分','日付・金額','契約／請求番号']
    };
    function render(r){
      if(mode==='members'){
        const n=r.contracts.filter(c=>c.kind==='単発').length,fees=r.contracts.filter(c=>c.kind==='会費');
        return [who(r),fees.length?day(fees[0].date)+small(fees.length>1?'最新 ・ 会費 '+fees.length+' 契約':'月額パンダ'):'—'+small('会費契約なし'),
          r.contracts.length+' 件'+small('単発 '+n+' ・ 継続 '+(r.contracts.length-n)),
          r.latest?day(r.latest.date)+small(r.latest.item+' ・ '+r.latest.result):'—',
          fmt(r.payments.length)+' 件'+small('詳細を見る ›')];
      }
      if(mode==='contracts')return [who(r),product(r),day(r.date),day(r.end)+small('次回 '+day(r.next)),e(r.id)+(r.issue?small('要確認'):'')];
      if(mode==='payments')return [who(r)+(r.issue?small(r.issue):''),day(r.date)+small('予定 '+day(r.due)),product(r),
        amount(r)+'<br>'+result(r),e(r.bill)+small('契約 '+r.id)];
      return ['<b class="p-gold">'+e(r.issue)+'</b>'+small(r.bill?'決済明細':'契約'),who(r),product(r),
        day(r.date)+(r.bill?small(money(r.amount)+' ・ '+r.result):small('契約開始日')),e(r.id)+(r.bill?small('請求 '+r.bill):'')];
    }
    printPage('Results','Foot',headers[mode],matched,page,render,n=>{
      page=n;list();$('Info').scrollIntoView({block:'start'});
    },mode==='issues'&&!data.issues.length?'要確認の行はありません。':!data.historyCount&&mode==='payments'?'決済明細CSVを追加してください。':'条件に一致する行はありません。');
  }
  $('Results').onclick=event=>{
    const row=event.target.closest('tr[data-person]');if(!row)return;
    member=data.members[+row.dataset.person];
    text('Name',member.name);text('Mail',member.email);text('N',member.contracts.length+' 件');
    html('Agreements',member.contracts.map(c=>'<div class="panel p-terms"><div><b>'+e(c.item)+'</b>'+
      small(c.category+' ・ '+c.method)+small('契約 '+c.id)+'</div>'+
      [['契約開始日',c.date],['終了日',c.end],['次回決済日',c.next]].map(([label,d])=>'<div>'+small(label)+'<b>'+day(d)+'</b></div>').join('')+'</div>').join(''));
    options('Which','すべての契約',member.contracts.map(c=>[c.id,c.id+'　'+c.item]));
    $('Type').value=$('State').value='';
    filterHistory();
    $('Detail').showModal();$('Detail').scrollTop=0;text('Jump','決済履歴へ');$('Close').focus();
  };
  function filterHistory(){
    if(!member)return;
    const k=$('Type').value,id=$('Which').value,state=$('State').value;
    history=member.payments.filter(r=>groupMatches(r,k)&&(!id||id===r.id)&&(!state||state===r.result));
    subpage=0;text('Stats',stats(history));drawHistory();
  }
  function drawHistory(){
    printPage('History','Pager',['決済実行日','商品・区分','金額','結果','請求番号'],history,subpage,
      r=>[day(r.date)+small('予定 '+day(r.due)),product(r),amount(r),result(r),e(r.bill)+small('契約 '+r.id)],n=>{
        subpage=n;drawHistory();$('HistoryPanel').scrollIntoView({block:'center'});
      },data.historyCount?'該当する照合済みの決済明細はありません。':'決済明細CSVが読み込まれていません。');
  }
  for(const id of ['Type','Which','State'])$(id).onchange=filterHistory;
  fileList();
}
