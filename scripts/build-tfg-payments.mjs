// Build a private, spreadsheet-bound Apps Script source directory offline.
// No deployment, script ID, account settings, or shared web-app manifest.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const dest=process.argv[2];
if (!dest) throw Error('出力先に新規フォルダを指定してください');
const files=['97_StripeRecurring.gs','98_TfgRates.gs','TfgBilling.gs','TfgMigration.gs',
  'TfgCutover.gs','TfgCoverage.gs','TfgDrafts.gs','TfgTransfers.gs',
  'TfgConsole.gs','TfgConsole.html','TfgMigration.html','TfgRates.html','TfgSchedule.html'];
const ignored=readFileSync(resolve(root,'.claspignore'),'utf8').split(/\r?\n/);
const sources=files.map(name=>{
  if (!ignored.includes(name)) throw Error('公開用 clasp の除外設定を確認してください '+name);
  const contents=readFileSync(resolve(root,'gas',name),'utf8');
  if (/\bfunction\s+do(?:Get|Post)\s*\(/.test(contents)) throw Error('公開ルーターは含められません');
  return [name,contents];
});
new Script(sources.filter(([n])=>n.endsWith('.gs')).map(([,s])=>s).join('\n'));
const manifest={timeZone:'Asia/Tokyo',runtimeVersion:'V8',dependencies:{},
  oauthScopes:['spreadsheets','script.container.ui','script.external_request','script.send_mail','userinfo.email']
    .map(scope=>'https://www.googleapis.com/auth/'+scope),
  urlFetchWhitelist:['https://api.stripe.com/v1/']};
mkdirSync(dest,{mode:0o700});
for (const [name,contents] of [...sources,['appsscript.json',JSON.stringify(manifest,null,2)+'\n']])
  writeFileSync(resolve(dest,name),contents,{flag:'wx',mode:0o600});
console.log('TFG 専用 Apps Script のソースと非公開用マニフェストを作成しました。');
