const { test, expect } = require('bun:test');
const D = require('../src/displays');

const EDGES = ['top', 'bottom', 'left', 'right'];
const m1 = { id: 100, label: 'DELL U2723QE', bounds: { x: 0, y: 0, width: 2560, height: 1440 } };
const m2 = { id: 200, label: 'LG ULTRAGEAR', bounds: { x: 2560, y: 0, width: 1920, height: 1080 } };
// Mesmo monitor físico após reinício do Windows (display.id mudou, label e geometria iguais).
const m1Reboot = { ...m1, id: 999 };
const m2Reboot = { ...m2, id: 888 };

test('chave estável sobrevive à troca de display.id no Windows', () => {
  expect(D.displayKey(m1)).toBe('DELL U2723QE@0,0,2560x1440');
  expect(D.displayKey(m1Reboot)).toBe(D.displayKey(m1));
  expect(D.displayKey(m2Reboot)).toBe(D.displayKey(m2));
});

test('seleção, borda e deslocamento continuam válidos após reinício', () => {
  const saved = [D.displayKey(m2)];
  const chosen = D.selectedDisplays([m1Reboot, m2Reboot], m1Reboot, saved);
  expect(chosen.map(d => d.id)).toEqual([888]);

  const prefs = {
    edge: 'top',
    edges: { [D.displayKey(m2)]: 'left' },
    offsets: { [D.offsetKey('left', D.displayKey(m2))]: 120 },
  };
  expect(D.edgeFor(m2Reboot, prefs, EDGES)).toBe('left');
  expect(D.edgeFor(m1Reboot, prefs, EDGES)).toBe('top');
  expect(D.offsetFor(m2Reboot, 'left', prefs.offsets)).toBe(120);
});

test('mantém compatibilidade com chaves legadas por display.id numérico', () => {
  const chosen = D.selectedDisplays([m1, m2], m1, [200]);
  expect(chosen.map(d => d.id)).toEqual([200]);
  expect(D.edgeFor(m2, { edge: 'top', edges: { 200: 'bottom' } }, EDGES)).toBe('bottom');
  expect(D.offsetFor(m2, 'bottom', { 'h:200': -50 })).toBe(-50);
});
