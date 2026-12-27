// Run from the local ContentBrain folder with node --test tools/local-edit-settings.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { Readable } = require("node:stream");

test("local edit remembers the model but never returns the key", {skip:process.platform!=="win32"}, async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"brain-settings-"));
  const file=path.join(tmp,"ContentBrain","local-edit.json");
  const key="test-only-"+require("node:crypto").randomUUID(), model="gemini-3.8-flash";
  process.env.LOCALAPPDATA=tmp;
  delete process.env.AIGEGE_API_KEY;
  const remote=t.mock.method(global,"fetch",async (url,opts)=>{
    assert.equal(opts.headers.Authorization,"Bearer "+key);
    return {ok:true,json:async()=>({data:[{id:model}]})};
  });
  async function call(body){
    const data=JSON.stringify(body||{});
    const req=Readable.from([data]);
    req.method=body?"POST":"GET";
    req.headers={host:"127.0.0.1:4173",origin:"http://127.0.0.1:4173","content-type":"application/json","content-length":Buffer.byteLength(data)};
    const entry=require.resolve("../api/_local-edit");
    delete require.cache[entry];
    let result;
    await require(entry)(req,{setHeader(){}},new URL(req.headers.origin+"/api/local-edit"),(_,status,value)=>{
      assert.ok(!JSON.stringify(value).includes(key));
      result={status,...value};
    });
    return result;
  }
  assert.equal((await call()).hasKey,false);
  assert.equal((await call({action:"saveSettings",key,model})).status,200);
  assert.ok(!fs.readFileSync(file,"utf8").includes(key));
  const state=await call();
  assert.equal(state.savedModel,model);
  assert.equal(state.hasKey,true);
  assert.equal(remote.mock.callCount(),0);
  assert.deepEqual((await call({action:"models"})).models,[model]);
  assert.equal((await call({action:"saveSettings",model:"invalid"})).status,400);
  assert.equal((await call({action:"saveSettings",model:"gemini-test"})).status,200);
  assert.equal((await call()).savedModel,"gemini-test");
  assert.deepEqual((await call({action:"models"})).models,[model]);
  assert.equal((await call({action:"clearSettings"})).status,200);
  assert.equal((await call()).hasKey,false);
  assert.equal(fs.existsSync(file),false);
  fs.rmdirSync(path.dirname(file));
  fs.rmdirSync(tmp);
});
