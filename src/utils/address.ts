const EXTENDED_KEY_PREFIXES = ['xpub', 'ypub', 'zpub', 'tpub', 'upub', 'vpub'] as const;

// Individual Bitcoin mainnet address formats:
// - P2PKH Legacy: starts with 1 (25-34 Base58 chars)
// - P2SH: starts with 3 (25-34 Base58 chars)
// - Native SegWit v0 (Bech32): starts with bc1q (42 or 62 chars)
// - Taproot v1 (Bech32m): starts with bc1p (62 chars)
const BASE58_MAINNET_RE = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/;
const BECH32_SEGWIT_RE = /^bc1q[ac-hj-np-z02-9]{38,58}$/;
const BECH32M_TAPROOT_RE = /^bc1p[ac-hj-np-z02-9]{58}$/;

export interface AddressValidationResult {
  valid: boolean;
  normalized?: string;
  error?: string;
}

export function validateBitcoinAddressFormat(rawInput: string): AddressValidationResult {
  const trimmed = rawInput.trim();

  if (!trimmed) {
    return { valid: false, error: 'Bitcoin address is required.' };
  }

  const lower = trimmed.toLowerCase();
  if (EXTENDED_KEY_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return {
      valid: false,
      error:
        'Extended public keys (xpub/ypub/zpub) are not supported. Please enter an individual Bitcoin mainnet address.',
    };
  }

  // Bech32 / Bech32m addresses are case-insensitive (cannot mix case), normalize to lowercase
  if (lower.startsWith('bc1')) {
    const hasLower = /[a-z]/.test(trimmed);
    const hasUpper = /[A-Z]/.test(trimmed);
    if (hasLower && hasUpper) {
      return { valid: false, error: 'Bech32 address must not mix uppercase and lowercase characters.' };
    }
    if (BECH32_SEGWIT_RE.test(lower) || BECH32M_TAPROOT_RE.test(lower)) {
      return { valid: true, normalized: lower };
    }
    return { valid: false, error: 'Invalid Bech32/Taproot Bitcoin mainnet address format.' };
  }

  if (BASE58_MAINNET_RE.test(trimmed)) {
    return { valid: true, normalized: trimmed };
  }

  return {
    valid: false,
    error: 'Invalid Bitcoin mainnet address. Supported formats: Legacy (1...), SegWit (3...), Bech32 (bc1q...), Taproot (bc1p...).',
  };
}
