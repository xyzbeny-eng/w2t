export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  startSec?: number;
  endSec?: number;
}

/**
 * Removes BOM, normalizes line endings, strips HTML/ASS inline formatting tags,
 * and returns clean display-safe text for React rendering (no innerHTML).
 */
export function sanitizeCueText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Converts SRT or WebVTT text into valid WebVTT so mobile browsers and
 * custom cue renderers handle both formats consistently.
 */
export function srtToVtt(input: string): string {
  const cleaned = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!cleaned) return 'WEBVTT\n\n';
  if (/^WEBVTT(\s|$)/i.test(cleaned)) {
    return cleaned.replace(/^WEBVTT[^\n]*/i, 'WEBVTT') + '\n';
  }

  const tsRegex = /^((?:\d{1,2}:)?\d{1,2}:\d{2})[.,](\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2})[.,](\d{1,3})(.*)$/;
  const convertedLines = cleaned.split('\n').map((line) => {
    const m = line.trim().match(tsRegex);
    if (m) {
      const startMs = m[2].padEnd(3, '0');
      const endMs = m[4].padEnd(3, '0');
      const trailing = m[5] ? ` ${m[5].trim()}` : '';
      return `${m[1]}.${startMs} --> ${m[3]}.${endMs}${trailing}`;
    }
    return line;
  });

  return `WEBVTT\n\n${convertedLines.join('\n')}\n`;
}

function parseTimestamp(raw: string): number {
  const trimmed = raw.trim().replace(',', '.');
  const parts = trimmed.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if ([h, m, s].some((n) => Number.isNaN(n))) return NaN;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if ([m, s].some((n) => Number.isNaN(n))) return NaN;
    return m * 60 + s;
  }
  return NaN;
}

const TIMING_LINE_RE = /^(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

export function parseVttCues(vtt: string): SubtitleCue[] {
  if (!vtt) return [];
  const normalized = vtt.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const cues: SubtitleCue[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!TIMING_LINE_RE.test(line)) {
      i += 1;
      continue;
    }

    const [rawStart, rawEndRest] = line.split('-->');
    if (!rawStart || !rawEndRest) {
      i += 1;
      continue;
    }

    const rawEnd = rawEndRest.trim().split(/\s+/)[0] || '';
    const start = parseTimestamp(rawStart);
    const end = parseTimestamp(rawEnd);
    i += 1;

    const textLines: string[] = [];
    while (i < lines.length) {
      const nextRaw = lines[i];
      const nextTrimmed = nextRaw.trim();
      if (nextTrimmed === '') {
        i += 1;
        break;
      }
      if (TIMING_LINE_RE.test(nextTrimmed)) {
        break;
      }
      // If a cue omitted the blank separator line and placed a numeric SRT index directly before the next timing line
      if (/^\d+$/.test(nextTrimmed) && i + 1 < lines.length && TIMING_LINE_RE.test(lines[i + 1].trim())) {
        i += 1;
        break;
      }
      textLines.push(nextRaw);
      i += 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const text = textLines.map(sanitizeCueText).filter(Boolean).join('\n');
    if (!text) continue;
    cues.push({ start, end, text, startSec: start, endSec: end });
  }

  cues.sort((a, b) => a.start - b.start);
  return cues;
}

export function parseSubtitles(input: string): SubtitleCue[] {
  const vtt = srtToVtt(input);
  return parseVttCues(vtt);
}

export function getActiveCueText(cues: SubtitleCue[], timeSeconds: number, offsetSec = 0): string {
  const t = timeSeconds - offsetSec;
  if (!cues || cues.length === 0 || !Number.isFinite(t)) return '';
  let found = -1;
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].start <= t) {
      found = i;
    } else {
      break;
    }
  }

  if (found < 0) return '';
  const cue = cues[found];
  if (t >= cue.start && t <= cue.end) {
    const active: string[] = [];
    for (let i = Math.max(0, found - 3); i <= found; i++) {
      if (t >= cues[i].start && t <= cues[i].end) {
        active.push(cues[i].text);
      }
    }
    return active.length > 0 ? active.join('\n') : cue.text;
  }

  for (let i = Math.max(0, found - 3); i < found; i++) {
    if (t >= cues[i].start && t <= cues[i].end) {
      return cues[i].text;
    }
  }

  return '';
}

export function findActiveCueText(
  cues: SubtitleCue[],
  currentTimeSec: number,
  offsetSec = 0,
): string {
  return getActiveCueText(cues, currentTimeSec, offsetSec);
}
