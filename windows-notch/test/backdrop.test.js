const { test, expect } = require('bun:test');
const { region } = require('../src/backdrop');

const bounds = { width: 460, height: 640 };

test('o recorte acompanha o centro de cada borda e ignora coordenadas externas', () => {
  const compact = { width: 140, height: 30, x: -900, y: 800 };
  expect(region(bounds, 'top', compact)).toEqual([160, 0, 140, 30, 460, 640, 140, 30]);
  expect(region(bounds, 'bottom', compact)[1]).toBe(610);
  const vertical = { width: 30, height: 140 };
  expect(region(bounds, 'left', vertical).slice(0, 4)).toEqual([0, 250, 30, 140]);
  expect(region(bounds, 'right', vertical).slice(0, 4)).toEqual([430, 250, 30, 140]);
});

test('o recorte limita o tamanho da imagem e rejeita medidas inválidas', () => {
  expect(region(bounds, 'top', { width: 9999, height: 9999 })).toEqual([22, 0, 416, 640, 460, 640, 143, 220]);
  expect(region(bounds, 'left', { width: 0, height: 10 })).toBeNull();
  expect(region(bounds, 'top', { width: Infinity, height: 10 })).toBeNull();
  expect(region(bounds, 'top', null)).toBeNull();
  expect(region({ width: 380, height: 400 }, 'bottom', { width: 416, height: 620 }).slice(0, 4)).toEqual([0, 0, 380, 400]);
});
