import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58check, bech32 } from '@scure/base';
import { HDKey } from '@scure/bip32';
import type { BitcoinScriptType } from '../types.ts';

export type ExtendedPubKeyPrefix = 'xpub' | 'ypub' | 'zpub' | 'Zpub';

export const MULTISIG_ZPUB_PREFIX = 'Zpub2of3:';

const SLIP132_VERSIONS: Record<ExtendedPubKeyPrefix, { private: number; public: number }> = {
  xpub: { private: 0x0488ade4, public: 0x0488b21e },
  ypub: { private: 0x049d7878, public: 0x049d7cb2 },
  zpub: { private: 0x04b2430c, public: 0x04b24746 },
  Zpub: { private: 0x02aa7a99, public: 0x02aa7ed3 },
};

const b58check = base58check(sha256);

export interface ParsedExtendedPublicKey {
  prefix: ExtendedPubKeyPrefix;
  normalizedKey: string;
  hdKey: HDKey;
}

export function stripAllWhitespace(input: string): string {
  return input.replace(/\s+/g, '');
}

export function getExtendedPublicKeyPrefix(input: string): ExtendedPubKeyPrefix | null {
  const cleaned = stripAllWhitespace(input);
  if (cleaned.startsWith('xpub')) return 'xpub';
  if (cleaned.startsWith('ypub')) return 'ypub';
  if (cleaned.startsWith('zpub')) return 'zpub';
  if (cleaned.startsWith('Zpub')) return 'Zpub';
  return null;
}

export function isExtendedPublicKey(input: string): boolean {
  return getExtendedPublicKeyPrefix(input) !== null;
}

export function isMultisigZpubDescriptor(input: string): boolean {
  return input.startsWith(MULTISIG_ZPUB_PREFIX);
}

export function parseExtendedPublicKey(rawInput: string): ParsedExtendedPublicKey {
  const cleaned = stripAllWhitespace(rawInput);
  const prefix = getExtendedPublicKeyPrefix(cleaned);
  if (!prefix) {
    throw new Error('Extended public key must start with xpub, ypub, zpub, or Zpub.');
  }

  let hdKey: HDKey;
  try {
    hdKey = HDKey.fromExtendedKey(cleaned, SLIP132_VERSIONS[prefix]);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'checksum or format error';
    throw new Error(`Invalid ${prefix} extended public key (${detail}).`);
  }

  if (!hdKey.publicKey || hdKey.privateKey) {
    throw new Error('Only public extended keys (xpub/ypub/zpub/Zpub) are allowed — never enter private keys.');
  }

  return { prefix, normalizedKey: cleaned, hdKey };
}

export function formatMultisigZpubDescriptor(rawKeys: readonly string[]): string {
  if (rawKeys.length !== 3) {
    throw new Error('Electrum 2FA / P2WSH multisig requires all 3 Zpub cosigner keys (Keystores 1, 2, and 3).');
  }

  const parsed = rawKeys.map((k, idx) => {
    const cleaned = stripAllWhitespace(k);
    if (!cleaned) {
      throw new Error(`Cosigner ${idx + 1} Zpub is required.`);
    }
    if (!cleaned.startsWith('Zpub')) {
      throw new Error(`Cosigner ${idx + 1} must be a mainnet Zpub (starts with uppercase Zpub).`);
    }
    try {
      return parseExtendedPublicKey(cleaned).normalizedKey;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid key';
      throw new Error(`Cosigner ${idx + 1}: ${msg}`);
    }
  });

  if (new Set(parsed).size !== 3) {
    throw new Error('All 3 cosigner Zpub keys must be distinct (select Keystore 1, 2, and 3 in Electrum).');
  }

  // Canonicalize order so pasting (K1, K2, K3) in any order yields the same identifier
  const sorted = [...parsed].sort();
  return `${MULTISIG_ZPUB_PREFIX}${sorted.join(',')}`;
}

export function parseMultisigZpubDescriptor(descriptor: string): HDKey[] {
  if (!isMultisigZpubDescriptor(descriptor)) {
    throw new Error('Invalid multisig Zpub descriptor.');
  }
  const body = descriptor.slice(MULTISIG_ZPUB_PREFIX.length);
  const parts = body.split(',').filter(Boolean);
  if (parts.length !== 3) {
    throw new Error('Multisig Zpub descriptor must contain exactly 3 Zpub keys.');
  }
  if (new Set(parts).size !== 3) {
    throw new Error('Multisig Zpub descriptor contains duplicate cosigner keys.');
  }
  return parts.map((part) => {
    const parsed = parseExtendedPublicKey(part);
    if (parsed.prefix !== 'Zpub') {
      throw new Error('Multisig P2WSH descriptor only supports Zpub keys.');
    }
    return parsed.hdKey;
  });
}

function hash160(bytes: Uint8Array): Uint8Array {
  return ripemd160(sha256(bytes));
}

function compareBytesLex(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

/**
 * Derives a P2WSH m-of-n sortedmultisig address (bc1q... 62 chars) matching
 * Electrum's Multisig_Wallet / Wallet_2fa (2-of-3 sortedmulti P2WSH).
 */
export function deriveMultisigP2wshAddress(
  cosignerKeys: readonly HDKey[],
  change: 0 | 1,
  index: number,
  threshold: number = 2
): string {
  const n = cosignerKeys.length;
  if (threshold < 1 || threshold > n || n > 15) {
    throw new Error(`Unsupported multisig threshold ${threshold}-of-${n}.`);
  }

  const pubkeys = cosignerKeys.map((hdKey) => {
    const child = hdKey.deriveChild(change).deriveChild(index);
    if (!child.publicKey || child.publicKey.length !== 33) {
      throw new Error(`Failed to derive compressed cosigner pubkey at ${change}/${index}.`);
    }
    return child.publicKey;
  });

  // BIP67 / Electrum lexicographical sort of compressed public keys
  pubkeys.sort(compareBytesLex);

  // Witness script: OP_M (0x50 + m) || [0x21 || pubkey_i]... || OP_N (0x50 + n) || OP_CHECKMULTISIG (0xae)
  const scriptLen = 1 + n * 34 + 1 + 1;
  const witnessScript = new Uint8Array(scriptLen);
  let offset = 0;
  witnessScript[offset++] = 0x50 + threshold;
  for (const pk of pubkeys) {
    witnessScript[offset++] = 0x21;
    witnessScript.set(pk, offset);
    offset += 33;
  }
  witnessScript[offset++] = 0x50 + n;
  witnessScript[offset++] = 0xae;

  const witnessProgram = sha256(witnessScript);
  const words = bech32.toWords(witnessProgram);
  return bech32.encode('bc', [0, ...words]);
}

export function deriveBitcoinAddress(
  accountKey: HDKey,
  change: 0 | 1,
  index: number,
  scriptType: BitcoinScriptType
): string {
  if (scriptType === 'p2wsh') {
    throw new Error('Single-key derivation does not support p2wsh multisig; use deriveMultisigP2wshAddress.');
  }

  const child = accountKey.deriveChild(change).deriveChild(index);
  if (!child.publicKey) {
    throw new Error(`Failed to derive public key at ${change}/${index}.`);
  }

  const pubkeyHash = hash160(child.publicKey);

  if (scriptType === 'p2wpkh') {
    const words = bech32.toWords(pubkeyHash);
    return bech32.encode('bc', [0, ...words]);
  }

  if (scriptType === 'p2sh-p2wpkh') {
    const redeemScript = new Uint8Array(22);
    redeemScript[0] = 0x00;
    redeemScript[1] = 0x14;
    redeemScript.set(pubkeyHash, 2);

    const scriptHash = hash160(redeemScript);
    const payload = new Uint8Array(21);
    payload[0] = 0x05;
    payload.set(scriptHash, 1);
    return b58check.encode(payload);
  }

  // P2PKH Legacy (1...)
  const payload = new Uint8Array(21);
  payload[0] = 0x00;
  payload.set(pubkeyHash, 1);
  return b58check.encode(payload);
}

export function defaultScriptTypeForPrefix(prefix: 'xpub' | 'ypub' | 'zpub'): BitcoinScriptType {
  if (prefix === 'ypub') return 'p2sh-p2wpkh';
  return 'p2wpkh';
}
