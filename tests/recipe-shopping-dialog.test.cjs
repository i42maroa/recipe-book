const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const scroll = loadService('src/app/utils/dialog-scroll.utils.ts', {});
const roles = loadService('src/app/utils/recipe-ingredients.utils.ts', {});
const plain = value => JSON.parse(JSON.stringify(value));
const rows = [
  { originalId: 'milk', ingredient: { id: 'oats', name: 'Bebida de avena', category: 'Liquidos' }, amount: { kind: 'specific', unit: 'ml', value: 150 } },
  { originalId: 'oats', ingredient: { id: 'oats', name: 'Bebida de avena', category: 'Liquidos' }, amount: { kind: 'specific', unit: 'ml', value: 50 } },
  { originalId: 'tomato', ingredient: { id: 'tomato', name: 'Tomate', category: 'Verdura' }, amount: null },
];

function fixture(initialSelection = null) {
  const state = { renders: [], cleanup: [], confirmed: [], closed: 0, shown: 0, nativeClosed: 0, focus: 0 };
  const document = { body: { style: { overflow: 'auto' } }, activeElement: { isConnected: true, focus: () => { state.focus++; } } };
  const injections = { DOCUMENT: document, DestroyRef: { onDestroy: callback => state.cleanup.push(callback) } };
  const signal = value => { const read = () => value; read.set = next => { value = next; }; read.update = change => { value = change(value); }; return read; };
  const input = signal; input.required = () => signal(undefined);
  const viewChild = { required: () => () => ({ nativeElement: { showModal: () => { state.shown++; }, close: () => { state.nativeClosed++; } } }) };
  const { RecipeShoppingDialogComponent } = loadService('src/app/components/recipe-shopping-dialog/recipe-shopping-dialog.component.ts', injections, {}, {
    '@angular/common': { DOCUMENT: 'DOCUMENT' },
    '@angular/core': { Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', signal, input,
      computed: read => read, output: () => ({ emit() {} }), viewChild, afterNextRender: callback => state.renders.push(callback) },
    '../../utils/ingredient-measures.utils': measures, '../../utils/dialog-scroll.utils': scroll,
    '../../utils/recipe-ingredients.utils': roles,
  });
  const dialog = new RecipeShoppingDialogComponent(); dialog.rows.set(structuredClone(rows)); dialog.initialSelection.set(initialSelection);
  dialog.confirmed.emit = value => state.confirmed.push(plain(value)); dialog.closed.emit = () => { state.closed++; };
  dialog.ngOnInit(); return { dialog, state, document };
}

test('the preview selects every row by default, displays its actual quantity and confirms only checked rows', () => {
  const { dialog, state } = fixture(); assert.equal(dialog.selectedCount(), 3);
  assert.equal(dialog.amountLabel(dialog.rows()[0]), '150 ml'); assert.equal(dialog.amountLabel(dialog.rows()[2]), '1 unidad');
  dialog.toggle('milk', false); assert.equal(dialog.selectedCount(), 2); dialog.confirm();
  assert.deepEqual(state.confirmed, [['oats', 'tomato']]);
  dialog.toggle('oats', false); dialog.toggle('tomato', false); dialog.confirm(); assert.equal(state.confirmed.length, 1);
  dialog.toggle('milk', true); dialog.confirm(); assert.deepEqual(state.confirmed.at(-1), ['milk']);
});

test('save retries preserve the submitted subset and block changes while saving or awaiting a retry', () => {
  const { dialog, state } = fixture(['milk']); assert.equal(dialog.selectedCount(), 1);
  dialog.savePending.set(true); dialog.toggle('oats', true); dialog.confirm(); assert.deepEqual(state.confirmed, [['milk']]);
  dialog.busy.set(true); dialog.toggle('milk', false); dialog.confirm(); dialog.close();
  assert.equal(state.confirmed.length, 1); assert.equal(state.closed, 0); assert.equal(dialog.selectedCount(), 1);
  dialog.busy.set(false); dialog.close(); assert.equal(state.closed, 1);
});

test('shopping choices group by recipe role while preserving replacements, quantities and selection', () => {
  const { dialog, state } = fixture();
  dialog.rows.set([
    { ...rows[2], role: 'optional' },
    { ...rows[0], role: 'secondary' },
    rows[1],
  ]);
  assert.deepEqual(plain(dialog.groups().map(group => [group.label, group.rows.map(row => row.originalId)])), [
    ['Principales', ['oats']], ['Secundarios', ['milk']], ['Opcionales', ['tomato']],
  ]);
  assert.equal(dialog.groups()[1].rows[0].ingredient.id, 'oats');
  assert.equal(dialog.amountLabel(dialog.groups()[1].rows[0]), '150 ml');
  dialog.toggle('milk', false); dialog.confirm();
  assert.deepEqual(state.confirmed, [['tomato', 'oats']]);
  assert.equal(dialog.selectedCount(), 2);
  dialog.rows.set([{ ...rows[2], role: 'optional' }]);
  assert.deepEqual(plain(dialog.groups().map(group => group.label)), ['Opcionales']);
});

test('native modal lifecycle locks scrolling and restores the trigger focus when destroyed', () => {
  const { state, document } = fixture(); state.renders.forEach(run => run());
  assert.equal(state.shown, 1); assert.equal(document.body.style.overflow, 'hidden');
  state.cleanup.forEach(run => run());
  assert.equal(state.nativeClosed, 1); assert.equal(document.body.style.overflow, 'auto'); assert.equal(state.focus, 1);
});
