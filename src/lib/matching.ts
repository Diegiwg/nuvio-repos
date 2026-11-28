// Title/quality helpers shared by provider sources.

export function normalizeTitle(value: string): string {
  return String(value || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|season|movie|part)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeQuality(value: string): string {
  const match = String(value || '').match(/(\d{3,4})/);
  const pixels = match ? parseInt(match[1], 10) : 0;
  if (pixels >= 2160) return '4k';
  if (pixels >= 1080) return '1080p';
  if (pixels >= 720) return '720p';
  if (pixels >= 480) return '480p';
  if (pixels >= 360) return '360p';
  return '1080p';
}

export function pickByTitle(rows: any[], wanted: string, getName?: (row: any) => string): any {
  const target = normalizeTitle(wanted);
  let best: any = null;
  let bestScore = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = normalizeTitle(getName ? getName(row) : (row && (row.title || row.name)));
    if (!name) continue;
    const score = name === target ? 100 :
      (name.indexOf(target) === 0 || target.indexOf(name) === 0) ? 75 :
        (name.indexOf(target) !== -1 || target.indexOf(name) !== -1) ? 55 : 0;
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }
  return bestScore >= 50 ? best : null;
}
