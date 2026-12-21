/** Uppercase, strip separators (colons, dashes, spaces). Mirrors SQL `normalize_nfc_uid`. */
export function normalizeNfcUid(raw: string): string {
  return raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

function reverseHexBytes(hex: string): string | null {
  if (hex.length % 2 !== 0 || !/^[0-9A-F]+$/.test(hex)) return null;
  const bytes = hex.match(/../g);
  return bytes ? bytes.reverse().join("") : null;
}

function padEven(hex: string): string {
  return hex.length % 2 === 0 ? hex : `0${hex}`;
}

/**
 * Every format a single keychain might be read as. USB readers often type the
 * UID as decimal and/or byte-reversed; phones (Web NFC) give colon hex.
 */
export function nfcUidCandidates(raw: string): string[] {
  const clean = normalizeNfcUid(raw.trim());
  if (!clean) return [];

  const out = new Set<string>([clean]);
  const reversed = reverseHexBytes(clean);
  if (reversed) out.add(reversed);

  if (/^\d+$/.test(clean)) {
    try {
      const hex = padEven(BigInt(clean).toString(16).toUpperCase());
      for (const width of [hex.length, 8, 14]) {
        if (width < hex.length) continue;
        const padded = hex.padStart(width, "0");
        out.add(padded);
        const rev = reverseHexBytes(padded);
        if (rev) out.add(rev);
      }
    } catch {
      // not a usable number
    }
  }

  return [...out];
}
