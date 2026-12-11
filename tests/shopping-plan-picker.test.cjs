const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const calendar = loadService('src/app/utils/scheduled-meal.utils.ts', {});
const settle = () => new Promise(setImmediate);
const item = { id: 'rice', name: 'Arroz', category: 'Cereal', occurrences: 1, amounts: [{ kind: 'specific', unit: 'g', value: 100 }], unquantified: 0 };
function setup() {
  const state = { reads: [], selected: [], pending: [], fail: false, hold: false };
  const destroy = { destroyed: false, onDestroy(fn) { state.destroy = () => { destroy.destroyed = true; fn(); }; } };
  const injections = { DestroyRef: destroy, ScheduledMealService: { getWeek: async () => [] },
    ShoppingListService: { fromPlanning: async (from, to, signal) => {
      state.reads.push({ from, to, signal });
      if (state.hold) return new Promise(resolve => state.pending.push(resolve));
      if (state.fail) throw Error('Offline');
      return structuredClone([item]);
    } } };
  const input = value => { const read = () => value; read.set = next => { value = next; }; return read; };
  const signal = value => { const read = input(value); read.update = fn => read.set(fn(read())); return read; };
  const core = { Component: () => value => value, DestroyRef: 'DestroyRef', inject: token => injections[token],
    input, output: () => ({ emit: value => state.selected.push(value) }), signal, computed: fn => fn };
  const modules = { '@angular/core': core, '../../utils/scheduled-meal.utils': { ...calendar, localDate: () => '2026-12-11' },
    '../../utils/shopping-list.utils': { shoppingGroups: () => [] }, '../../utils/shopping-quantities.utils': { shoppingQuantityLabel: () => '' } };
  const { ShoppingPlanPickerComponent } = loadService('src/app/components/shopping-plan-picker/shopping-plan-picker.component.ts', injections, {}, modules);
  return { picker: new ShoppingPlanPickerComponent(), state };
}
test('choosing both dates immediately calculates all requirements and enables adding them', async () => {
  const { picker, state } = setup();
  picker.choose('2026-12-11'); await settle(); assert.equal(state.reads.length, 0);
  picker.choose('2026-12-12'); await settle();
  assert.equal(state.reads.length, 1); assert.equal(picker.previewReady(), true);
  assert.equal(picker.preview()[0].amounts[0].value, 100);
  picker.confirm(); assert.deepEqual(state.selected, [[item]]);
  picker.disabled.set(true); picker.confirm(); assert.equal(state.selected.length, 1);
});
test('changing dates cancels stale requirements and never exposes a partial preview', async () => {
  const { picker, state } = setup(); state.hold = true;
  picker.choose('2026-12-11'); picker.choose('2026-12-12');
  assert.equal(picker.previewReady(), false);
  picker.choose('2026-12-13'); assert.equal(state.reads[0].signal.aborted, true);
  state.pending[0]([item]); await settle(); assert.equal(picker.preview().length, 0);
  state.pending[1]([]); await settle(); assert.equal(picker.previewReady(), false);
});
test('a failed calculation remains retryable and leaving cancels its request', async () => {
  const { picker, state } = setup(); state.fail = true;
  picker.choose('2026-12-11'); picker.choose('2026-12-12'); await settle();
  assert.equal(picker.previewReady(), false); assert.match(picker.previewError(), /Offline/);
  state.fail = false; await picker.loadPreview(); assert.equal(picker.previewReady(), true);
  state.hold = true; const pending = picker.loadPreview(); state.destroy();
  assert.equal(state.reads.at(-1).signal.aborted, true);
  state.pending[0]([item]); await pending;
  assert.equal(picker.preview().length, 0);
});
