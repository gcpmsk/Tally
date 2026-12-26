/** Groups, custom groups, states and financial year rules. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { GROUPS, balanceSheet, financialYear, groupLabel, groupList, ledgerGroup, rootGroup, stateCodeOf, trialBalance } from '../site/books.js';

const group = (name, under) => ({ kind: 'group', name, data: { under } });

test('the 28 predefined groups: 15 primary and 13 sub-groups', () => {
  const all = Object.entries(GROUPS);
  assert.equal(all.length, 28);
  assert.equal(all.filter(([, g]) => !g.parent).length, 15);
  for (const [name, g] of all) if (g.parent) assert.equal(GROUPS[g.parent].nature, g.nature, `${name} follows its parent`);
  assert.equal(GROUPS['Sundry Debtors'].parent, 'Current Assets');
  assert.equal(groupLabel('Loans'), 'Loans (Liability)');
});

test('custom groups lead up to a predefined group', () => {
  const masters = [group('Delhi Debtors', 'North Debtors'), group('North Debtors', 'Sundry Debtors'), group('Loop A', 'Loop B'), group('Loop B', 'Loop A'),
    { kind: 'ledgerx', name: 'l1', data: { subGroup: 'Delhi Debtors' } }];
  assert.equal(rootGroup('Delhi Debtors', masters), 'Sundry Debtors');
  assert.equal(rootGroup('Loop A', masters), null);
  assert.equal(groupList(masters).length, 30); // the looping groups are left out
  assert.equal(ledgerGroup({ id: 'l1', group: 'Sundry Debtors' }, masters), 'Delhi Debtors');
  assert.equal(ledgerGroup({ id: 'l1', group: 'Sundry Creditors' }, masters), 'Sundry Creditors');
});

test('financial year, state codes and a Stock-in-Hand ledger', () => {
  assert.deepEqual(financialYear('2027-03-31'), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(financialYear('2027-04-01'), { from: '2027-04-01', to: '2028-03-31' });
  assert.deepEqual(financialYear('2026-12-26', '2025-01-01'), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(stateCodeOf('27ABCDE1234F1Z5', 'Delhi'), '27');
  assert.equal(stateCodeOf('', 'Delhi'), '07');
  const ledgers = [{ id: 's', name: 'Stock', group: 'Stock-in-Hand', opening: 5000 }, { id: 'c', name: 'Capital', group: 'Capital Account', opening: -5000 }];
  assert.equal(trialBalance(ledgers, []).difference, 0);
  const bs = balanceSheet(ledgers, []);
  assert.deepEqual([bs.totalAssets, bs.totalLiabilities], [5000, 5000]);
});
