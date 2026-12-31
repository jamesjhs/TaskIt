import { createHash } from 'crypto';
import { TaskNote } from './task-operations';
import { dateInZone } from './alexa-dates';

// Smaller than the shared 5,000-character web limit so the full draft fits a
// spoken confirmation even after SSML escaping. Reject; never truncate to save.
export const ALEXA_NOTE_LIMIT = 300;
export const NOTE_PART_BUDGET = 1100;
const invalidXml = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\uD800-\uDFFF\uFFFE\uFFFF]/gu;
export const validNoteText = (text: string): boolean => !new RegExp(invalidXml).test(text);

export function noteRevision(note: TaskNote): string {
  return createHash('sha256').update(JSON.stringify([note.id, note.note, note.created_at, note.username])).digest('hex');
}

export function noteParts(text: string): string[] {
  // Imported/legacy control characters cannot be emitted as XML. Replace only
  // for presentation; the saved note and its revision remain unchanged.
  text = text.replace(invalidXml, '\uFFFD');
  const parts: string[] = [];
  let part = '', used = 0;
  for (const character of text) {
    const cost = ({ '&': 5, '<': 4, '>': 4, '"': 6, "'": 6 } as Record<string, number>)[character] || character.length;
    if (used + cost > NOTE_PART_BUDGET) { parts.push(part); part = ''; used = 0; }
    part += character; used += cost;
  }
  if (part || !parts.length) parts.push(part);
  return parts;
}

export function noteDate(timestamp: number, zone: string): string {
  const days = Math.round((Date.parse(dateInZone(Date.now(), zone)) - Date.parse(dateInZone(timestamp, zone))) / 86400000);
  if (days < 0) return 'with a date recorded in the future';
  return days ? `added ${days} day${days === 1 ? '' : 's'} ago` : 'added today';
}
