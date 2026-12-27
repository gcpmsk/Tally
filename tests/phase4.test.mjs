import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfRows, sheetRows, plan } from '../site/bulk.js';
import { fromTallyXml, toTallyXml } from '../site/tally-xml.js';
import { masters, daybook } from './fixtures.mjs';
const cell = (str,x,y) => ({ str, width: 40, transform:[1,0,0,1,x,y] });
test('PDF coordinates, empty columns, headings, Indian amounts and credit debtor', () => {
  const rows = pdfRows([[cell('Sundry Debtors',10,90),cell('Debit',250,80),cell('Credit',350,80),
    cell('A & Sons',10,70),cell('1,23,456.78',235,70),cell('Mehta',10,60),cell('900',360,60),cell('Grand Total 900',10,50)],
    [cell('Sundry Creditors',10,90),cell('Other Traders 30.50 Cr',10,70)]]);
  assert.deepEqual(rows.map(r=>r[4]), ['Dr','Cr','Cr']);
  assert.equal(rows[1][1], 'Sundry Debtors');
  const result = plan('ledgers',rows,new Set(),false);
  assert.equal(result.dr,12345678); assert.equal(result.cr,93050);
});
test('opening takes precedence over closing', () => {
  const rows = pdfRows([[cell('Opening Balance',200,80),cell('Closing Balance',400,80),cell('A Ltd',10,60),cell('900 Dr',200,60),cell('400 Cr',400,60)]]);
  assert.equal(rows[0][2],'900');
});
test('sheet duplicates, signed balances, invalid prices', () => {
  const rows = sheetRows('ledgers',[['name','group','opening'],['A','Sundry Creditors',-12],['a','Sundry Debtors',3]]);
  assert.equal(plan('ledgers',rows,new Set(['a']),false).pending.length,0);
  assert.equal(plan('ledgers',rows,new Set(['a']),true).cr,1200);
  const items = sheetRows('items',[['name','unit'],['Bolt','Nos','',18,12.34],['Bad','Nos','',18,'x']]);
  const result = plan('items',items,new Set(),false);
  assert.equal(result.pending[0].salePrice,1234); assert.equal(result.pending.length,1);
});
test('separate Tally import envelopes round trip together', () => {
  const {data} = fromTallyXml([masters,daybook]);
  const m = toTallyXml(data,'masters'), v = toTallyXml(data,'vouchers');
  assert.doesNotMatch(m,/<VOUCHER /); assert.doesNotMatch(v,/<LEDGER /);
  assert.match(v,/<REPORTNAME>Vouchers<\/REPORTNAME>/);
  assert.equal(fromTallyXml([m,v]).data.vouchers.length,data.vouchers.length);
});
