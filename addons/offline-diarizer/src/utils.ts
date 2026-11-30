export interface SpeakerPaletteColor {
  bg: string;
  fg: string;
  border: string;
  bar: string;
}

export const SPEAKER_PALETTE: SpeakerPaletteColor[] = [
  { bg: '#F3EEFD', fg: '#5300BD', border: '#D9C6FA', bar: '#7C3AED' },
  { bg: '#EEF6FF', fg: '#1D4ED8', border: '#BFDBFE', bar: '#3B82F6' },
  { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0', bar: '#10B981' },
  { bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA', bar: '#F97316' },
  { bg: '#FDF2F8', fg: '#BE185D', border: '#FBCFE8', bar: '#EC4899' },
  { bg: '#F0FDFA', fg: '#0F766E', border: '#99F6E4', bar: '#14B8A6' },
  { bg: '#FEFCE8', fg: '#A16207', border: '#FDE68A', bar: '#EAB308' },
  { bg: '#F1F5F9', fg: '#334155', border: '#CBD5E1', bar: '#64748B' },
  { bg: '#EEF2FF', fg: '#4338CA', border: '#C7D2FE', bar: '#6366F1' },
  { bg: '#FFF1F2', fg: '#BE123C', border: '#FECDD3', bar: '#F43F5E' },
  { bg: '#ECFCCB', fg: '#3F6212', border: '#D9F99D', bar: '#84CC16' },
  { bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE', bar: '#8B5CF6' }
];

export function getSpeakerColor(paletteIndex: number): SpeakerPaletteColor {
  const idx = Math.abs(Number.isFinite(paletteIndex) ? paletteIndex : 0) % SPEAKER_PALETTE.length;
  return SPEAKER_PALETTE[idx];
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function formatShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yy}.${mm}.${dd} ${hh}:${mi}`;
}
