import { Cue, DstCue, DubClip, DubSettings } from './types';
import { groupKey } from './fit';

export interface DubUnit { id: string; cueIds: string[]; text: string; start: number; end: number; voice: string }
export interface DubSlot { unit: DubUnit; clip: DubClip; start: number; rate: number; end: number; late: number }

/** Mỗi đơn vị là một lần đọc: một câu, hoặc cả nhóm câu bị ngắt từ cùng một câu gốc. */
export function dubUnits(src: Cue[], dst: DstCue[], s: DubSettings): DubUnit[] {
  const list: DstCue[] = s.track === 'dst' ? dst : src.map((c) => ({ ...c, srcIds: [] }));
  const units: DubUnit[] = [];
  let lastKey = '';
  for (const c of list) {
    const text = c.text.replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(text)) continue; // ♪, "...", không có gì để đọc
    const voice = c.voice || s.voice, key = groupKey(c), last = units[units.length - 1];
    if (s.joinSplit && last && key === lastKey && last.voice === voice) {
      last.text += ' ' + text; last.end = c.end; last.cueIds.push(c.id);
    } else units.push({ id: c.id, cueIds: [c.id], text, start: c.start, end: c.end, voice });
    lastKey = key;
  }
  return units;
}

export const clipKey = (u: Pick<DubUnit, 'text' | 'voice'>, s: DubSettings) => `${u.voice}|${s.rate}|${s.pitch}|${u.text}`;

/**
 * Xếp giọng đọc vào timeline: đọc dài hơn câu thì lấn khoảng trống phía sau, chưa đủ thì tăng tốc
 * tới maxSpeed, vẫn chưa đủ thì câu sau lùi lại (không bao giờ chồng hai giọng).
 */
export function scheduleDub(units: DubUnit[], clips: Record<string, DubClip>, s: DubSettings): DubSlot[] {
  const out: DubSlot[] = [];
  let busy = 0;
  units.forEach((unit, i) => {
    const clip = clips[clipKey(unit, s)];
    if (!clip) return;
    const start = Math.max(unit.start, busy);
    const next = units[i + 1]?.start ?? Infinity;
    const room = Math.max(200, Math.max(unit.end, Math.min(next - 60, unit.end + 2000)) - start);
    const rate = Math.min(s.maxSpeed, Math.max(1, clip.duration / room));
    const end = start + clip.duration / rate;
    out.push({ unit, clip, start, rate, end, late: start - unit.start });
    busy = end + 40;
  });
  return out;
}

const RAMP = 180;
/** Âm lượng tiếng gốc tại thời điểm t, hạ dần trước câu đọc và lên dần sau câu đọc. */
export function duckGain(slots: { start: number; end: number }[], t: number, s: Pick<DubSettings, 'originalVolume' | 'duckVolume'>): number {
  let lo = 0, hi = slots.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (slots[m].start <= t + RAMP) lo = m + 1; else hi = m; }
  let k = 0;
  for (let i = Math.max(0, lo - 3); i < lo; i++) {
    const d = Math.max(slots[i].start - t, t - slots[i].end, 0);
    k = Math.max(k, 1 - d / RAMP);
  }
  return s.originalVolume + (Math.min(s.duckVolume, s.originalVolume) - s.originalVolume) * Math.max(0, Math.min(1, k));
}
