// Embedded into the standalone file only. No Apps Script, storage or provider calls.
// Input rows remain distinct even when several contracts have the same email.
export function createPandaReader({selectCsv,stripeEmail_,tfgPandaProduct_,tfgValidDate_}){
  const contractCols=['契約番号','商品','名前','開始日','終了日','次回決済日','メールアドレス'];
  const paymentCols=['請求番号','会員','契約番号','商品','支払い方法','金額','決済予定日','決済実行日','結果','返金日'];
  const key=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
  const byDate=(a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id);
  const date=s=>{
    const m=/^(\d{4})[-/](\d\d?)[-/](\d\d?)$/.exec(s);
    const d=m&&[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
    return tfgValidDate_(d)?d:'';
  };
  const decode=bytes=>{
    for(const encoding of ['utf-8','shift_jis']){
      try{return new TextDecoder(encoding,{fatal:true}).decode(bytes)}catch{}
    }
    throw Error('CSVをUTF-8 または Shift_JIS で保存してください。');
  };
  // Read ONLY the two known entries from the prior private backup, in memory.
  // Never use an archive path as a filename or unpack the monthly copies.
  const maximum=64*1024*1024;
  const crcTable=Uint32Array.from({length:256},(_,v)=>{
    for(let i=0;i<8;i++)v=(v>>>1)^(v&1?0xedb88320:0);
    return v;
  });
  const crc32=bytes=>{
    let c=0xffffffff;
    for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);
    return (c^0xffffffff)>>>0;
  };
  async function archive(bytes){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    const check=b=>{if(!b)throw Error('対応していないか、破損したZIPです。解凍してCSVを選択してください。')};
    let tail=bytes.length-22;
    const min=Math.max(0,tail-65535);
    while(tail>=min&&(u32(tail)!==0x06054b50||tail+22+u16(tail+20)!==bytes.length))tail--;
    check(tail>=min&&!u16(tail+4)&&!u16(tail+6)&&u16(tail+8)===u16(tail+10));
    const count=u16(tail+10),start=u32(tail+16);
    check(count<=4096&&start+u32(tail+12)===tail);
    let p=start,total=0;
    const entries=[];
    for(let i=0;i<count;i++){
      check(p+46<=tail&&u32(p)===0x02014b50);
      const l=u16(p+28),nameStart=p+46;
      const next=nameStart+l+u16(p+30)+u16(p+32);
      check(next<=tail);
      const path=new TextDecoder().decode(bytes.subarray(nameStart,nameStart+l));
      const name=path.split('/').pop();
      if(name==='06_契約_修正後.csv'||name==='01_全期間決済明細.csv'){
        const z=u32(p+20),size=u32(p+24),loc=u32(p+42),method=u16(p+10);
        total+=size;
        check(!entries.some(e=>e.name===name)&&total<=maximum&&size>0&&!(u16(p+8)&1));
        check(loc+30<=start&&u32(loc)===0x04034b50&&u16(loc+8)===method&&u16(loc+26)===l);
        const pos=loc+30+l+u16(loc+28);
        check(pos+z<=start&&(method===0||method===8));
        check(bytes.subarray(nameStart,nameStart+l).every((b,k)=>b===bytes[loc+30+k]));
        entries.push({name,method,size,crc:u32(p+16),payload:bytes.subarray(pos,pos+z)});
      }
      p=next;
    }
    check(p===tail);
    if(!entries.length)throw Error('このZIPには検証用CSVがありません。「移行前照合」のZIPまたは契約・決済明細CSVを選んでください。');
    for(const entry of entries){
      if(entry.method===0)entry.bytes=entry.payload;
      else{
        let reader;
        try{
          reader=new Blob([entry.payload]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        }catch{throw Error('このブラウザではZIPを展開できません。解凍してCSVを選んでください。')}
        const output=new Uint8Array(entry.size);
        let used=0;
        try{
          while(true){
            const {done,value}=await reader.read();if(done)break;
            check(used+value.length<=entry.size);output.set(value,used);used+=value.length;
          }
          check(used===entry.size);
        }catch{await reader.cancel().catch(()=>{});check(false)}
        entry.bytes=output;
      }
      check(entry.bytes.length===entry.size&&crc32(entry.bytes)===entry.crc);
    }
    return entries;
  }
  function verify(contracts,history){
    const index=new Map(),byMail=new Map(),bills=new Set(),issues=[],payments=[],members=[];
    const problem=(row,note)=>{row.issue=note;issues.push(row)};
    const fail=(file,line,text)=>{throw Error(file+' のデータ '+line+' 行目　'+text)};
    const agreement=contracts.rows.map(([id,product,name,rawStart,rawEnd,rawNext,address],i)=>{
      if(!/^\d+$/.test(id)||index.has(id))fail(contracts.file,i+1,'契約番号に不備または重複があります。');
      const {item,kind,method}=tfgPandaProduct_(product);
      const start=date(rawStart),end=date(rawEnd),next=date(rawNext),email=stripeEmail_(address);
      const category=kind==='単発'?'単発':kind==='不明'?'区分不明':'継続';
      const r={id,name,email:email||address,category,kind,item:item||product,product,date:start,end,next,
        method:method==='bank'?'口座振替':method==='card'?'クレジットカード':'不明',payments:[],issue:''};
      index.set(id,r);
      if(!email||!key(name))problem(r,!email?'登録メールなし・形式不備':'契約氏名なし');
      else{
        if(!byMail.has(email))byMail.set(email,{email,name,contracts:[],payments:[]});
        byMail.get(email).contracts.push(r);
      }
      if(!r.issue&&(!start||(rawEnd&&!end)||(rawNext&&!next)||(end&&end<start)))problem(r,'契約期間・次回日を確認');
      if(!r.issue&&category==='区分不明')problem(r,'商品区分を確認');
      return r;
    });
    for(const member of byMail.values()){
      const list=member.contracts;
      if(new Set(list.map(c=>key(c.name))).size!==1){
        for(const r of list)if(!r.issue)problem(r,'同じメールに異なる氏名');
        continue;
      }
      list.sort(byDate);
      member.contracts=list.filter(c=>!c.issue);
      if(!member.contracts.length)continue;
      members.push(member);
      for(const c of member.contracts)c.member=member;
    }
    let total=0;
    for(const {rows,file} of history){
      rows.forEach(([bill,name,id,item,method,rawAmount,scheduled,executed,result,refunded],i)=>{
        if(!/^\d+$/.test(bill)||!/^\d+$/.test(id))fail(file,i+1,'請求番号・契約番号を確認してください。');
        if(bills.has(bill))fail(file,i+1,'請求番号が重複しています。全期間明細と月別原本の重複を確認してください。');
        bills.add(bill);
        const d=date(executed),due=date(scheduled),refund=date(refunded),amount=Number(rawAmount.replaceAll(',',''));
        if(!d||!due||(refunded&&!refund)||!['成功','失敗'].includes(result)||(refund&&result!=='成功'))
          fail(file,i+1,'決済日・結果・返金日を確認してください。');
        total+=amount;
        if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(rawAmount)||!Number.isSafeInteger(amount)||!Number.isSafeInteger(total))
          fail(file,i+1,'決済金額（円）を確認してください。');
        const c=index.get(id);
        const r={id,bill,name,item,method,amount,due,date:d,refund,result:refund?'返金日あり':result,
          category:c?.category||'区分不明',kind:c?.kind||'不明',issue:'',email:''};
        payments.push(r);
        if(!c)return problem(r,'契約CSVに該当番号なし');
        if(!c.member)return problem(r,c.issue||'契約を確認');
        if(key(c.name)!==key(name))return problem(r,'契約と決済の氏名が不一致');
        if(!key(item)||key(c.item)!==key(tfgPandaProduct_(item).item||item))return problem(r,'契約と決済の商品が不一致');
        r.email=c.email;r.member=c.member;
        c.payments.push(r);c.member.payments.push(r);
      });
    }
    const searchable=r=>key([r.name,r.email,r.id,r.bill,r.product||r.item,r.method,r.issue,r.result].join('|'));
    for(const r of [...agreement,...payments])r.search=searchable(r);
    for(const m of members){
      m.payments.sort(byDate);
      m.latest=m.payments[0];m.date=m.latest?.date||m.contracts[0].date;
    }
    members.sort((a,b)=>b.date.localeCompare(a.date)||a.email.localeCompare(b.email));
    agreement.sort(byDate);payments.sort(byDate);issues.sort(byDate);
    return {members,contracts:agreement,payments,issues,source:contracts.file,
      historyCount:history.length,linked:payments.filter(p=>p.member).length};
  }
  async function read(files){
    if(!files.length)throw Error('移行前照合ZIPまたは契約CSVを選んでください。');
    if(files.reduce((sum,f)=>sum+f.size,0)>maximum)throw Error('選択できるファイルは合計64 MBまでです。');
    const history=[];
    let contracts,saved,zip=false,bytesRead=0;
    function csv(bytes,file,packed){
      bytesRead+=bytes.length;
      if(bytesRead>maximum)throw Error('解凍後のCSVが合計64 MBを超えています。');
      const raw=decode(bytes),header=raw.split(/[\r\n]/,1)[0];
      const payments=header.includes('請求番号');
      let rows;
      try{rows=selectCsv(raw,payments?paymentCols:contractCols,payments).slice(1)}
      catch(e){throw Error(file+'　'+e.message)}
      if(payments)history.push({file,rows});
      else if(packed)saved={file,rows};
      else if(contracts)throw Error('契約CSVは1つだけ選択してください。「全て」のCSVを推奨します。');
      else contracts={file,rows};
    }
    for(const f of files){
      const bytes=new Uint8Array(await f.arrayBuffer());
      if(/\.zip$/i.test(f.name)){
        if(zip)throw Error('ZIPは1つだけ選んでください。');
        zip=true;
        for(const entry of await archive(bytes))csv(entry.bytes,entry.name,true);
      }else if(/\.csv$/i.test(f.name))csv(bytes,f.name,false);
      else throw Error('CSVかZIPを選んでください。');
    }
    if(!contracts&&!saved)throw Error('契約CSVを追加してください。終了済みの明細も調べるには契約一覧の「全て」を選びます。');
    const data=verify(contracts||saved,history);
    data.override=!!(contracts&&saved);
    return data;
  }
  return {key,read,verify};
}
