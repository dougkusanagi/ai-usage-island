const { test, expect } = require('bun:test');
const { SURFACE_STYLES, DEFAULT_SURFACE_STYLE, isValidSurfaceStyle, normalizeSurfaceStyle } = require('../src/surface');

test('surfaceStyle define os três estilos suportados com padrão solid', () => {
  expect(SURFACE_STYLES).toEqual(['solid', 'glass', 'liquid']);
  expect(DEFAULT_SURFACE_STYLE).toBe('solid');
});

test('isValidSurfaceStyle aceita apenas solid, glass e liquid', () => {
  expect(isValidSurfaceStyle('solid')).toBe(true);
  expect(isValidSurfaceStyle('glass')).toBe(true);
  expect(isValidSurfaceStyle('liquid')).toBe(true);

  expect(isValidSurfaceStyle('')).toBe(false);
  expect(isValidSurfaceStyle('frosted')).toBe(false);
  expect(isValidSurfaceStyle('SOLID')).toBe(false);
  expect(isValidSurfaceStyle(null)).toBe(false);
  expect(isValidSurfaceStyle(undefined)).toBe(false);
  expect(isValidSurfaceStyle(42)).toBe(false);
});

test('normalizeSurfaceStyle mantém valores válidos e recua para solid nos inválidos', () => {
  expect(normalizeSurfaceStyle('solid')).toBe('solid');
  expect(normalizeSurfaceStyle('glass')).toBe('glass');
  expect(normalizeSurfaceStyle('liquid')).toBe('liquid');

  expect(normalizeSurfaceStyle(undefined)).toBe('solid');
  expect(normalizeSurfaceStyle(null)).toBe('solid');
  expect(normalizeSurfaceStyle('invalid')).toBe('solid');
  expect(normalizeSurfaceStyle({})).toBe('solid');
});
