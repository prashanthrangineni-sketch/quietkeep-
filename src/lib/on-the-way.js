// src/lib/on-the-way.js
// T35 (30 Nov 2026): "pick up milk on the way home" must fire on the way, not at the door.
//
// A place reminder used to wake within 200-300 m of the place. The phone checks its position
// about every 5 minutes, so on a bike or in a car it passed through 300 m between two checks
// and the reminder only fired once the person was already home - too late to buy milk.
// "On the way" reminders now wake about 1.5 km before the place, and the phone checks every
// minute while it is moving (LocationService). "When I reach X" keeps the small circle.
// Pure functions, no model, no network, no new spend.

export const ON_THE_WAY_RADIUS_M = 1500;

const ON_THE_WAY = new RegExp([
  String.raw`\bon (?:the|my) way\b`, String.raw`\bon the road\b`, String.raw`\bwhile (?:going|driving|riding|heading|coming)\b`,
  String.raw`\bway back\b`, String.raw`\bon my route\b`, String.raw`\bwhen i (?:leave|head|start) (?:for|to|from|back)\b`,
  'దారిలో', 'దారిలొ', 'వెళ్ళేటప్పుడు', 'వెళ్లేటప్పుడు', 'వెళ్తున్నప్పుడు', 'వెళ్తూ', 'వస్తున్నప్పుడు', 'వచ్చేటప్పుడు',
  String.raw`\b(?:darilo|velletappudu|veltunnappudu|vastunnappudu)\b`,
  'रास्ते में', 'जाते समय', 'जाते वक्त', 'जाते हुए', 'आते समय', 'आते हुए', 'लौटते',
  String.raw`\b(?:raaste me|raste mein|raaste mein|jaate samay|jaate hue|aate hue)\b`,
].join('|'), 'i');

/** True when the person wants the reminder on the way to a place, not on arrival. */
export function isOnTheWay(text) {
  return ON_THE_WAY.test(String(text || ''));
}

/** The circle the place reminder wakes in: wider for "on the way", unchanged otherwise. */
export function placeRadius(text, current) {
  const base = Number.isFinite(Number(current)) && Number(current) > 0 ? Number(current) : 200;
  return isOnTheWay(text) ? Math.max(base, ON_THE_WAY_RADIUS_M) : base;
}
