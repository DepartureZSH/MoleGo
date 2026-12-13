import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {keys,signed} from '../core/shared/protocol.mjs';
import {install,verify,pack,change} from '../packages/plugin-sdk/index.mjs';

test('Install only signed packages from pinned publishers with constrained entry points',t=>{
  const root=mkdtempSync(join(tmpdir(),'molego-sdk-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {privateKey,publicKey}=keys();
  const pkg=pack('plugins/example',privateKey);
  const s={kind:'community',enabled:[],external:{}};
  assert.throws(()=>verify(pkg,keys().publicKey));
  const tampered=structuredClone(pkg);
  tampered.body.files['frontend/index.html']+='!';
  assert.throws(()=>verify(tampered,publicKey));
  const traversal=structuredClone(pkg.body);
  traversal.manifest.backend='backend/../../secret';
  assert.throws(()=>verify(signed(privateKey,traversal),publicKey));
  const id=install(root,s,pkg,publicKey);
  assert.equal(id,install(root,s,pkg,publicKey));
  change(s,[id],true);assert.deepEqual(s.enabled,[id]);
  const other=keys();
  assert.throws(()=>install(root,s,pack('plugins/example',other.privateKey),other.publicKey));
  change(s,[id],false);assert.ok(s.external[id]);
});
test('plugin dependencies are respected on both installation and deactivation',()=>{
  const s={kind:'community',enabled:[],external:{}};
  change(s,['payment-mock'],true);
  assert.deepEqual(s.enabled,['commission','payment-mock']);
  assert.throws(()=>change(s,['commission'],false));
  assert.throws(()=>change({...s,kind:'alliance'},['commission'],true));
  change(s,['payment-mock','commission'],false);
  assert.deepEqual(s.enabled,[]);
});
