// Identificação estável de monitores entre reinícios (no Windows o display.id do Electron muda).

const isSide = edge => edge === 'left' || edge === 'right';

function displayKey(d) {
  const label = String(d?.label ?? '').trim();
  const b = d?.bounds ?? { x: 0, y: 0, width: d?.size?.width ?? 0, height: d?.size?.height ?? 0 };
  const geom = `${b.x},${b.y},${b.width}x${b.height}`;
  return label ? `${label}@${geom}` : geom;
}

const offsetKey = (edge, key) => `${isSide(edge) ? 'v' : 'h'}:${key}`;

function matchesSaved(savedList, d) {
  const key = displayKey(d);
  return savedList.some(s => s === key || s === d.id || String(s) === String(d.id));
}

function selectedDisplays(all, primary, savedDisplays) {
  if (savedDisplays === null || savedDisplays === undefined) return primary ? [primary] : [];
  if (savedDisplays.length === 0) return [];
  const present = all.filter(d => matchesSaved(savedDisplays, d));
  return present.length ? present : (primary ? [primary] : []);
}

function edgeFor(d, prefs, validEdges) {
  const e = prefs.edges?.[displayKey(d)] ?? prefs.edges?.[d.id];
  return validEdges.includes(e) ? e : prefs.edge;
}

function offsetFor(d, edge, offsets) {
  if (!offsets) return 0;
  const k = offsetKey(edge, displayKey(d));
  if (k in offsets) return offsets[k];
  const legacy = offsetKey(edge, d.id);
  return legacy in offsets ? offsets[legacy] : 0;
}

module.exports = { isSide, displayKey, offsetKey, selectedDisplays, edgeFor, offsetFor };
