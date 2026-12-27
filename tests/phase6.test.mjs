import test from 'node:test';
import assert from 'node:assert/strict';
import {responseFields} from '../site/connect.js';
import {validPlugin,paper} from '../site/addons.js';
import {diagnostics} from '../site/bridge.js';
import {jpegPdf} from '../site/pdf.js';

test('statutory response allowlist, exact IDs and error handling',()=>{
  const data={Irn:'f'.repeat(64),AckNo:'9999999999999999',SignedQRCode:'qr',unrelated:1};
  assert.deepEqual(responseFields({data},false),{irn:data.Irn,ackNo:data.AckNo,signedQr:'qr'});
  for (const invalid of [{success:false,data},{...data,AckNo:Number(data.AckNo)},{...data,Irn:'bad'},{...data,SignedQRCode:''}]) assert.throws(()=>responseFields(invalid,false));
  assert.deepEqual(responseFields({result:{ewayBillNo:123456789012,validUpto:'31/12/2026'}},true),{ewayNo:'123456789012',ewayValid:'31/12/2026'});
  assert.throws(()=>responseFields({ewayBillNo:'123456789012'},true));
});
test('plugins only accept declarative actions and enabled formats',()=>{
  const plugin={name:'Dispatch',voucher:['Route'],format:'Thermal 80mm'};
  assert.ok(validPlugin(plugin));
  assert.ok(!validPlugin({...plugin,action:'https://example.com'}));
  assert.ok(!validPlugin({...plugin,script:'alert(1)'}));
  const entry={plugin,enabled:false};
  const state={masters:[{kind:'webtdl',name:'Plugins',data:{modules:[entry]}}]};
  assert.equal(paper(state),'A4 Classic Tally');
  entry.enabled=true;
  assert.equal(paper(state),plugin.format);
  assert.match(new TextDecoder().decode(jpegPdf([{width:1,height:1,bytes:new Uint8Array()}],paper(state))),/MediaBox \[0 0 227 842\]/);
});
test('preflight flags duplicate references and suspense ledgers without changing data',()=>{
  const v={type:'Sales',number:3,date:'2026-04-04'};
  const data={ledgers:[{name:'Missing',group:'Suspense A/c'}],vouchers:[v,v]};
  assert.equal(diagnostics(data).length,2);
  assert.equal(data.vouchers.length,2);
});
