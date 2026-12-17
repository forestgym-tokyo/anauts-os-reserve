// Synthetic contract and charge exports. Match the prior backup's paths, but
// never read a real backup in a test or include one in a build.
const {deflateRawSync,crc32}=require('node:zlib');
const contracts='\uFEFF契約番号,商品,名前,開始日,終了日,次回決済日,メールアドレス\r\n';
const charges='\uFEFF請求番号,内容,会員番号,会員,契約番号,商品,支払い方法,金額,決済予定日,決済実行日,結果,返金日,備考\r\n';
const name='中村 あおい',address='studio+one@example.org';
function agreement(id,item,{single=false,start='2025-12-26',end='',next='',person=name,mail=address,bank=false}={}){
  return [id,item+' - '+(bank?'口座振替':'クレジット決済')+(single?'（単発決済）':''),person,start,end,next,mail].join(',')+'\r\n';
}
function charge(bill,id,item,{amount='4950',status='成功',date='2026-11-27',refund='',person=name,method='クレジットカード'}={}){
  return [bill,'"初回,決済"','do-not-join',person,id,item,method,amount,date,date,status,refund,'"nonpublic\r\nnote"'].join(',')+'\r\n';
}
const fee='レギュラー会員',initial='初月日割り会費',pt='パーソナル60分',leave='【休会】3か月',locker='プライベートロッカー';
function example(){
  const c=contracts+agreement('0001',fee,{next:'2026-12-27'})+agreement('0002',initial,{single:true})+
    agreement('0003',pt,{single:true,mail:' STUDIO+ONE@example.org ',start:'2026/1/2'})+
    agreement('0004',leave,{single:true,start:'2026-02-20'})+agreement('0005',locker,{start:'2026-06-01'})+
    agreement('0006',fee,{person:'佐竹 陸',mail:'riku@example.org',bank:true})+
    agreement('0007',fee,{person:'中村 あおい',mail:'aoi@example.org'})+
    agreement('0008',fee,{person:'伊藤 夏',mail:'natsu@example.org'})+
    agreement('0009',fee,{person:'林 優',mail:'yu@example.org'})+
    agreement('0010',fee,{person:'三浦 実',mail:'minoru@example.org'});
  const h=charges+charge('0101','0001',fee)+charge('0102','0002',initial,{amount:'800',date:'2025-12-27'})+
    charge('0103','0003',pt,{amount:'6600',date:'2026-01-03',refund:'2026-01-10'})+
    charge('0104','0004',leave,{amount:'"1,650"',date:'2026-02-27'})+
    charge('0105','0001',fee,{date:'2026-10-27',status:'失敗'})+
    charge('0106','0005',locker,{date:'2026-11-26',amount:'1100'})+
    charge('0107','0006',fee,{person:'佐竹 陸',method:'口座振替',date:'2026-11-25'})+
    charge('0108','0007',fee,{date:'2026-09-27'})+charge('0109','0099',pt,{amount:'6600'});
  return {c,h};
}
function exampleZip(c,h,{compress=true}={}){
  const parts=[],headers=[];
  let pos=0;
  for(const [path,content] of [['06_契約_修正後.csv',c],['07_契約_修正前.csv','unused'],
    ['決済履歴と旧集計/01_全期間決済明細.csv',h],['決済履歴と旧集計/月別原本/2026-11.csv','unused']]){
    if(!content)continue;
    const name=Buffer.from(path),raw=Buffer.from(content),data=compress?deflateRawSync(raw):raw;
    const head=Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt16LE(2048,6);
    head.writeUInt16LE(compress?8:0,8);head.writeUInt32LE(crc32(raw),14);
    head.writeUInt32LE(data.length,18);head.writeUInt32LE(raw.length,22);head.writeUInt16LE(name.length,26);
    const record=Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);record.writeUInt16LE(20,4);head.copy(record,6,4);record.writeUInt32LE(pos,42);
    parts.push(head,name,data);headers.push(record,name);pos+=head.length+name.length+data.length;
  }
  const end=Buffer.alloc(22),directory=Buffer.concat(headers);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(headers.length/2,8);end.writeUInt16LE(headers.length/2,10);
  end.writeUInt32LE(directory.length,12);end.writeUInt32LE(pos,16);
  return Buffer.concat([...parts,directory,end]);
}
module.exports={contracts,charges,name,address,agreement,charge,fee,initial,pt,leave,locker,example,exampleZip};
