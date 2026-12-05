import type { WalletInputKind } from '../types.ts';
import {
  formatMultisigZpubDescriptor,
  getExtendedPublicKeyPrefix,
  isMultisigZpubDescriptor,
  parseExtendedPublicKey,
  parseMultisigZpubDescriptor,
  stripAllWhitespace,
} from './xpub.ts';

const PRIVATE_EXTENDED_PREFIXES = ['xprv', 'yprv', 'zprv', 'tprv', 'uprv', 'vprv'] as const;
const TESTNET_EXTENDED_PREFIXES = ['tpub', 'upub', 'vpub'] as const;

const BASE58_MAINNET_RE = /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/;
const BECH32_SEGWIT_RE = /^bc1q[ac-hj-np-z02-9]{38,58}$/;
const BECH32M_TAPROOT_RE = /^bc1p[ac-hj-np-z02-9]{58}$/;

export interface AddressValidationResult {
  valid: boolean;
  kind?: WalletInputKind;
  normalized?: string;
  error?: string;
}

export function validateBitcoinAddressFormat(
  rawInput: string,
  cosigners?: readonly string[]
): AddressValidationResult {
  const cleaned = stripAllWhitespace(rawInput);

  if (!cleaned) {
    return {
      valid: false,
      error: 'Bitcoin address or extended public key (xpub/ypub/zpub/Zpub) is required.',
    };
  }

  if (isMultisigZpubDescriptor(cleaned)) {
    try {
      parseMultisigZpubDescriptor(cleaned);
      return { valid: true, kind: 'Zpub', normalized: cleaned };
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Invalid multisig Zpub descriptor.',
      };
    }
  }

  const lower = cleaned.toLowerCase();

  if (PRIVATE_EXTENDED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return {
      valid: false,
      error:
        'Private keys (xprv/yprv/zprv/Zprv) are not allowed. Enter public keys (xpub/ypub/zpub/Zpub) or an address.',
    };
  }

  if (TESTNET_EXTENDED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return {
      valid: false,
      error: 'Testnet extended keys (tpub/upub/vpub/Vpub) are not supported. Use mainnet keys.',
    };
  }

  if (cleaned.startsWith('Ypub')) {
    return {
      valid: false,
      error: 'Legacy P2SH-P2WSH multisig (Ypub) is not supported yet. Use single-sig (xpub/ypub/zpub) or Native SegWit multisig/2FA (Zpub).',
    };
  }

  const extPrefix = getExtendedPublicKeyPrefix(cleaned);
  if (extPrefix === 'Zpub') {
    try {
      const extra = (cosigners ?? []).map(stripAllWhitespace).filter(Boolean);
      if (extra.length !== 2) {
        // First validate primary Zpub so user sees immediate feedback if Zpub #1 itself is malformed
        parseExtendedPublicKey(cleaned);
        return {
          valid: false,
          error:
            'Electrum 2FA / P2WSH (Zpub) requires all 3 cosigner Zpub keys (Keystores 1, 2, and 3).',
        };
      }
      const descriptor = formatMultisigZpubDescriptor([cleaned, extra[0]!, extra[1]!]);
      return { valid: true, kind: 'Zpub', normalized: descriptor };
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Invalid Zpub cosigner keys.',
      };
    }
  }

  if (extPrefix) {
    try {
      const parsed = parseExtendedPublicKey(cleaned);
      return { valid: true, kind: extPrefix, normalized: parsed.normalizedKey };
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Invalid extended public key.',
      };
    }
  }

  // Bech32 / Bech32m addresses are case-insensitive (cannot mix case), normalize to lowercase
  if (lower.startsWith('bc1')) {
    const hasLower = /[a-z]/.test(cleaned);
    const hasUpper = /[A-Z]/.test(cleaned);
    if (hasLower && hasUpper) {
      return { valid: false, error: 'Bech32 address must not mix uppercase and lowercase characters.' };
    }
    if (BECH32_SEGWIT_RE.test(lower) || BECH32M_TAPROOT_RE.test(lower)) {
      return { valid: true, kind: 'address', normalized: lower };
    }
    return { valid: false, error: 'Invalid Bech32/Taproot Bitcoin mainnet address format.' };
  }

  if (BASE58_MAINNET_RE.test(cleaned)) {
    return { valid: true, kind: 'address', normalized: cleaned };
  }

  return {
    valid: false,
    error:
      'Invalid Bitcoin mainnet address or extended public key. Supported: xpub, ypub, zpub, Zpub (2-of-3), 1..., 3..., bc1q..., bc1p....',
  };
}
