import assert from 'node:assert/strict';
import test from 'node:test';
import { fromTallyXml, toTallyXml } from '../site/tally-xml.js';

const ledger = (id, name, group) => ({ id, name, group, opening: 0, gstin: '', address: '' });
const item = (id, name) => ({ id, name, unit: 'Nos', hsn: '', gst: 0, salePrice: 1500, purchasePrice: 900, openingQty: 0, openingRate: 0, stockGroup: '', godown: '' });
const data = {
  ledgers: [ledger('p', 'Ram', 'Sundry Debtors'), ledger('b', 'SBI', 'Bank Accounts'), ledger('s', 'Sales', 'Sales Accounts')],
  items: [item('k', 'Kit'), item('n', 'Pen')],
  masters: [
    { kind: 'ledgerx', name: 'p', data: { pan: 'ABCDE1234F', creditDays: 30, openBills: [{ ref: 'OLD', date: '2026-03-01', amount: 500 }] } },
    { kind: 'costcentre', name: 'Delhi', data: {} },
    { kind: 'bom', name: 'Std · Kit', data: { itemId: 'k', qty: 1, c1: 'n', q1: 2 } },
    { kind: 'pricelist', name: 'Retail · Pen', data: { level: 'Retail', itemId: 'n', rate: 1200, disc: 5 } },
    { kind: 'employee', name: 'Sita', data: { code: 'E1', designation: 'Clerk', joined: '2026-04-01', pan: 'ABCDE1234G', uan: '100', bank: '555' } },
  ],
  vouchers: [
    { id: '2', type: 'Receipt', date: '2026-04-05', number: 1, meta: { billRef: 'S1', chequeNo: '42', bankDate: '2026-04-07' }, entries: [{ ledgerId: 'b', amount: 1000 }, { ledgerId: 'p', amount: -1000 }] },
    { id: '1', type: 'Sales', date: '2026-04-02', number: 1, meta: { billRef: 'S1', costCentre: 'Delhi' }, entries: [{ ledgerId: 'p', amount: 1000 }, { ledgerId: 's', amount: -1000 }] },
  ],
};

test('XML export carries bill-wise, cost centre, bank date, BOM, price list and employees', () => {
  const xml = toTallyXml(data);
  assert.match(xml, /<NAME>S1<\/NAME><BILLTYPE>New Ref<[\s\S]*<NAME>S1<\/NAME><BILLTYPE>Agst Ref</);
  const back = fromTallyXml(xml).data;
  const id = (name) => back.ledgers.find((l) => l.name === name).id;
  const of = (kind) => back.masters.filter((m) => m.kind === kind);
  const [sale, receipt] = back.vouchers;
  assert.deepEqual(receipt.meta.bills, [{ ledgerId: id('Ram'), ref: 'S1', type: 'Agst Ref', amount: -1000 }]);
  assert.deepEqual([receipt.meta.chequeNo, receipt.meta.bankDate], ['42', '2026-04-07']);
  assert.deepEqual(sale.meta.costs, [{ ledgerId: id('Sales'), centre: 'Delhi', amount: -1000 }]);
  const x = of('ledgerx').find((m) => m.name === id('Ram')).data;
  assert.deepEqual([x.pan, x.creditDays, x.openBills], ['ABCDE1234F', 30, [{ ref: 'OLD', date: '2026-03-01', amount: 500 }]]);
  const pen = back.items.find((i) => i.name === 'Pen');
  assert.deepEqual([pen.salePrice, pen.purchasePrice], [1500, 900]);
  assert.equal(of('bom')[0].name, 'Std · Kit');
  assert.deepEqual([of('bom')[0].data.c1, of('bom')[0].data.q1], [pen.id, 2]);
  assert.deepEqual([of('pricelist')[0].data.level, of('pricelist')[0].data.rate, of('pricelist')[0].data.disc], ['Retail', 1200, 5]);
  assert.deepEqual(of('employee')[0].data, data.masters[4].data);
});

test('budget ledger remapping, pay head round trip and monthly attendance', () => {
  const masters = [
    { kind: 'budget', name: 'Target', data: { ledgerId: 's', from: '2026-04-01', to: '2026-04-30', amount: 123456 } },
    { kind: 'payhead', name: 'Bonus', data: { type: 'earning', calc: 'percent', value: 5 } },
  ];
  const xml = toTallyXml({ ...data, masters }, 'masters');
  const attendance = `<VOUCHER VCHTYPE="Attendance"><DATE>20260401</DATE><ATTENDANCEENTRIES.LIST><NAME>Ram</NAME><ATTENDANCETYPE>Present</ATTENDANCETYPE><ATTENDANCEVALUE>22 Days</ATTENDANCEVALUE></ATTENDANCEENTRIES.LIST></VOUCHER>`;
  const result = fromTallyXml([xml, attendance]).data;
  const get = kind => result.masters.find(m => m.kind === kind).data;
  assert.equal(get('budget').ledgerId, result.ledgers.find(l => l.name === 'Sales').id);
  assert.equal(get('budget').amount, 123456);
  assert.equal(get('payhead').value, 5);
  assert.equal(get('attendance').days.Ram, 22);
});
