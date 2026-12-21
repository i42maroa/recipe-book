const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const search = loadService('src/app/utils/search.utils.ts', {});
const { ShoppingPageComponent } = loadService('src/app/pages/shopping/shopping-page.component.ts', {}, {
  crypto: { randomUUID: () => 'cccccccc-1111-4111-8111-111111111111' },
}, {
  '@angular/core': { Component: () => value => value, HostListener: () => () => {} },
  '../../utils/search.utils': search,
});
const tomato = { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Tomate', category: 'Verdura', occurrences: 1 };
const rice = { id: 'bbbbbbbb-1111-4111-8111-111111111111', name: 'Arroz', category: 'Cereal', occurrences: 1 };
const signal = initial => { let value = initial; const read = () => value; read.set = next => { value = next; }; read.update = change => { value = change(value); }; return read; };
const plain = value => JSON.parse(JSON.stringify(value));
function setup(items = []) {
  const state = { owner: 'owner', locked: false, writes: 0 };
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; }, querySelector: () => ({ focus() {} }) };
  const page = Object.assign(Object.create(ShoppingPageComponent.prototype), {
    owner: 'owner', auth: { user: () => ({ id: state.owner }) },
    locked: () => state.locked, creatingIngredient: () => false,
    list: { items: signal(structuredClone(items)), ready: () => true,
      add(additions) { state.writes++; this.items.update(current => [...current, ...additions]); },
      remove(id) { state.writes++; this.items.update(current => current.filter(item => item.id !== id)); },
      decrementAmount(id) { this.remove(id); },
      clear() { state.writes++; this.items.set([]); }, replace(next) { state.writes++; this.items.set(structuredClone(next)); },
    },
    catalogue: () => [tomato, rice], ingredients: { getById: id => [tomato, rice].find(item => item.id === id) },
    addDialog: () => ({ nativeElement: dialog }), clearDialog: () => ({ nativeElement: dialog }),
    addOpen: signal(false), clearOpen: signal(false), stagedProducts: signal([]), customName: signal(''),
    customCategory: signal('Otro'), customError: signal(''), categories: ['Otro', 'Cereal', 'Verdura'],
    feedback: signal(''), removedProducts: signal([]), manualShareText: signal(''), listQuery: signal(''),
    editingQuantity: signal(null),
  });
  return { page, state, dialog };
}
test('product selections wait for confirmation, ignore duplicates and cancel without changing the list', () => {
  const { page, state } = setup([tomato]);
  page.add([tomato.id, rice.id, rice.id, 'missing']);
  assert.deepEqual(plain(page.stagedProducts()).map(item => item.id), [rice.id]);
  assert.equal(page.list.items().length, 1); assert.equal(state.writes, 0);
  page.closeAdd(); assert.equal(page.stagedProducts().length, 0); assert.equal(state.writes, 0);
  page.add([tomato.id, rice.id]); page.confirmAdd();
  assert.equal(state.writes, 1); assert.equal(page.list.items().length, 2);
  assert.equal(page.stagedProducts().length, 0);
});
test('any member can stage a custom product, while names already in the list or catalogue stay unique', () => {
  const { page, state } = setup([tomato]);
  page.customName.set(' TOMÁTE '); page.addCustom();
  assert.match(page.customError(), /ya está/); assert.equal(page.stagedProducts().length, 0);
  page.customName.set('Papel   de cocina'); page.addCustom();
  assert.equal(page.stagedProducts()[0].name, 'Papel de cocina'); assert.equal(state.writes, 0);
  page.customName.set('arroz'); page.addCustom();
  assert.equal(page.stagedProducts()[1].id, rice.id);
  page.unstage(rice.id); page.confirmAdd();
  assert.equal(page.list.items().length, 2); assert.equal(page.list.items()[1].category, 'Otro');
});
test('deleting and undoing preserves quantities and notes without overwriting products changed afterwards', () => {
  const original = { ...tomato, amounts: [{ kind: 'specific', unit: 'g', value: 250 }], notes: ['Maduro'] };
  const { page } = setup([original, rice]);
  page.remove(tomato.id); assert.equal(page.list.items().length, 1);
  page.list.items.set([{ ...rice, amounts: [{ kind: 'specific', unit: 'pieza', value: 3 }] }]);
  page.undoRemove();
  assert.deepEqual(plain(page.list.items().find(item => item.id === tomato.id)), original);
  assert.equal(page.list.items().find(item => item.id === rice.id).amounts[0].value, 3);
  page.undoRemove(); assert.equal(page.list.items().length, 2);
});
test('emptying the list waits for confirmation, supports cancel and can restore the full list', () => {
  const { page, state, dialog } = setup([tomato, rice]);
  page.clear(); assert.equal(dialog.open, true); assert.equal(state.writes, 0);
  page.closeClear(); assert.equal(dialog.open, false); assert.equal(page.list.items().length, 2);
  page.clear(); page.confirmClear(); assert.equal(page.list.items().length, 0);
  page.undoRemove(); assert.deepEqual(plain(page.list.items()), [tomato, rice]);
});

test('decrementing the last unit offers undo with the exact removed quantity and notes', () => {
  const original = { ...tomato, amounts: [{ kind: 'specific', unit: 'pieza', value: 1 }], notes: ['Maduro'] };
  const { page } = setup([original, rice]);
  page.decrementQuantity(original, 0);
  assert.deepEqual(plain(page.list.items()), [rice]); assert.match(page.feedback(), /Tomate eliminado/);
  page.undoRemove();
  assert.deepEqual(plain(page.list.items().find(item => item.id === tomato.id)), original);
});
test('saving locks and account changes block selection, deletion, clearing and undo', () => {
  const { page, state } = setup([tomato]);
  page.removedProducts.set([rice]);
  for (const blocked of ['saving', 'owner']) {
    state.locked = blocked === 'saving'; state.owner = blocked === 'owner' ? 'someone-else' : 'owner';
    page.add([rice.id]); page.remove(tomato.id); page.clear(); page.confirmClear(); page.undoRemove();
    assert.equal(state.writes, 0); assert.deepEqual(plain(page.list.items()), [tomato]);
  }
});

test('the quantity dialog can delete its ingredient and undo restores its complete data', () => {
  const original = { ...tomato, amounts: [{ kind: 'specific', unit: 'g', value: 250 }], notes: ['Maduro'] };
  const { page, state } = setup([original, rice]);
  page.editingQuantity.set(original); state.locked = true;
  page.removeEditingItem(); assert.equal(page.list.items().length, 2); assert.equal(page.editingQuantity().id, tomato.id);
  state.locked = false; page.removeEditingItem();
  assert.deepEqual(plain(page.list.items()), [rice]); assert.equal(page.editingQuantity(), null);
  page.undoRemove();
  assert.deepEqual(plain(page.list.items().find(item => item.id === tomato.id)), original);
});
