'use strict';

const SURFACE_STYLES = ['solid', 'glass', 'liquid'];
const DEFAULT_SURFACE_STYLE = 'solid';

function isValidSurfaceStyle(value) {
  return typeof value === 'string' && SURFACE_STYLES.includes(value);
}

function normalizeSurfaceStyle(value) {
  return isValidSurfaceStyle(value) ? value : DEFAULT_SURFACE_STYLE;
}

module.exports = {
  SURFACE_STYLES,
  DEFAULT_SURFACE_STYLE,
  isValidSurfaceStyle,
  normalizeSurfaceStyle,
};
