export function parseTime(str) {
  if (!str) return null;
  str = str.toLowerCase().trim();

  const units = { 'час': 3600, 'минут': 60, 'секунд': 1, 'мин': 60, 'сек': 1, 'ч': 3600 };
  for (const [word, mult] of Object.entries(units)) {
    const match = str.match(new RegExp(`(\\d+)\\s*${word}`));
    if (match) return parseInt(match[1]) * mult;
  }

  const parts = str.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];

  return null;
}