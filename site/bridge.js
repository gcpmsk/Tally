import {toTallyXml} from './tally-xml.js';
import {numberOf} from './books.js';

export async function bundle(data) {
  const {zipSync,strToU8}=await import('./zip.js');
  return zipSync({
    'company.json':strToU8(JSON.stringify(data)),
    '01-masters.xml':strToU8(toTallyXml(data,'masters')),
    '02-vouchers.xml':strToU8(toTallyXml(data,'vouchers')),
  });
}
export async function readBackup(file) {
  if (!/\.zip$/i.test(file.name)) return JSON.parse(await file.text());
  const {unzipSync,strFromU8}=await import('./zip.js');
  const limit=64*1024*1024;
  if (file.size>limit) throw Error('ZIP too large');
  let count=0;
  const files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>
    entry.name==='company.json' && ++count===1 && entry.originalSize>0 && entry.originalSize<=limit});
  if (count!==1 || !files['company.json']) throw Error('Expected one company.json (max 64 MiB)');
  return JSON.parse(strFromU8(files['company.json']));
}
export function diagnostics(data,existing=[]) {
  const key=v=>`${v.meta?.voucherType || v.type} ${numberOf(v)} (${v.date})`.toLowerCase();
  const seen=new Set(existing.map(key));
  const warnings=data.ledgers.filter(l=>l.group==='Suspense A/c').map(l=>`Missing or suspense ledger: ${l.name}`);
  for (const v of data.vouchers) {
    if (seen.has(key(v))) warnings.push(`Possible duplicate: ${key(v)}`);
    seen.add(key(v));
  }
  return warnings;
}
