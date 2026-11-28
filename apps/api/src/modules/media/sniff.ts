/** Allowed upload types, and verification that the bytes really are what the client declared. */
export const ALLOWED: Record<string, { kind: 'IMAGE' | 'VIDEO' | 'AUDIO'; ext: string }> = {
  'image/jpeg': { kind: 'IMAGE', ext: 'jpg' },
  'image/png': { kind: 'IMAGE', ext: 'png' },
  'image/webp': { kind: 'IMAGE', ext: 'webp' },
  'audio/mpeg': { kind: 'AUDIO', ext: 'mp3' },
  'audio/mp4': { kind: 'AUDIO', ext: 'm4a' },
  'video/mp4': { kind: 'VIDEO', ext: 'mp4' },
};

export function sniffMatches(mime: string, b: Buffer): boolean {
  if (b.length < 12) return false;
  switch (mime) {
    case 'image/jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png': return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp': return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'audio/mpeg': return b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'audio/mp4':
    case 'video/mp4': return b.subarray(4, 8).toString('latin1') === 'ftyp';
    default: return false;
  }
}
