export const PHONE_BLOCK_ERROR =
  'Phone numbers are not allowed in public profile details, bios, or posts. Your number is kept hidden and only shared privately after someone pays KSh 100 (24h pass).';

const PHONE_PATTERNS: RegExp[] = [
  /\+?254[\s\-().]?[0-9][\s\-().0-9]{7,12}/g,
  /\b0[17][0-9][\s\-().0-9]{6,11}/g,
  /(?:\+?\d[\s\-().]*){10,15}/g,
];

/**
 * Returns true if the text appears to contain a Kenyan or international phone number.
 * Avoids flagging short prices ("KSh 100"), ages ("27"), or ISO dates ("2026-12-24").
 */
export function containsPhoneNumber(text: string): boolean {
  if (!text) return false;
  return PHONE_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}

/**
 * Defense-in-depth display masker so unpaid viewers never see a leaked phone number
 * even inside older/legacy profile bios, captions, or comments.
 */
export function maskPhoneNumbers(text: string): string {
  if (!text) return '';
  let result = text;
  for (const pattern of PHONE_PATTERNS) {
    pattern.lastIndex = 0;
    result = result.replace(pattern, '[phone hidden]');
  }
  return result;
}

/**
 * Checks multiple labeled public fields and returns the first error message if any contains a phone number.
 */
export function findPhoneLeakError(fields: Record<string, string | undefined>): string | null {
  for (const [label, value] of Object.entries(fields)) {
    if (value && containsPhoneNumber(value)) {
      return `Please remove the phone number from "${label}". ${PHONE_BLOCK_ERROR}`;
    }
  }
  return null;
}
