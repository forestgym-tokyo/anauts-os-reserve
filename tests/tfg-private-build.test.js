const test=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');

test('private source build is isolated from the public web app and never overwrites an existing folder',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tfg-private-build-'));
  const source=path.join(dir,'source');
  const build=()=>execFileSync(process.execPath,['scripts/build-tfg-payments.mjs',source],{stdio:'pipe'});
  try{
    build();
    const names=fs.readdirSync(source);
    assert.equal(names.length,14);
    assert.ok(names.includes('TfgConsole.gs') && names.includes('TfgConsole.html'));
    assert.ok(names.includes('TfgTransfers.gs') && names.includes('TfgMigration.html'));
    assert.ok(!names.some(n=>/Main|Auth|\.clasp/.test(n)));
    const manifest=JSON.parse(fs.readFileSync(path.join(source,'appsscript.json'),'utf8'));
    assert.equal(manifest.webapp,undefined);
    assert.equal(manifest.timeZone,'Asia/Tokyo');
    assert.deepEqual(manifest.urlFetchWhitelist,['https://api.stripe.com/v1/']);
    assert.throws(build,/EEXIST/);
  }finally{
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
