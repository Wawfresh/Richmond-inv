import crypto from 'node:crypto';

export interface SupportedWalletProvider {
  id: string;
  name: string;
  category: 'Mobile & Browser' | 'Browser Extension' | 'Hardware Wallet' | 'Multi-Chain Wallet';
  supportsEvmSignature: boolean;
}

export const SUPPORTED_WALLET_PROVIDERS: SupportedWalletProvider[] = [
  { id: 'trust_wallet', name: 'Trust Wallet', category: 'Mobile & Browser', supportsEvmSignature: true },
  { id: 'metamask', name: 'MetaMask', category: 'Browser Extension', supportsEvmSignature: true },
  { id: 'ledger', name: 'Ledger', category: 'Hardware Wallet', supportsEvmSignature: true },
  { id: 'trezor', name: 'Trezor', category: 'Hardware Wallet', supportsEvmSignature: true },
  { id: 'exodus', name: 'Exodus', category: 'Multi-Chain Wallet', supportsEvmSignature: true },
  { id: 'coinbase_wallet', name: 'Coinbase Wallet', category: 'Mobile & Browser', supportsEvmSignature: true },
  { id: 'binance_wallet', name: 'Binance Wallet', category: 'Mobile & Browser', supportsEvmSignature: true },
  { id: 'safepal', name: 'SafePal', category: 'Hardware Wallet', supportsEvmSignature: true },
  { id: 'rainbow', name: 'Rainbow', category: 'Mobile & Browser', supportsEvmSignature: true },
];

export const WALLET_PROVIDER_MAP = new Map(SUPPORTED_WALLET_PROVIDERS.map((p) => [p.id, p]));

export function resolveWalletProvider(input: string | null | undefined): SupportedWalletProvider | null {
  const key = String(input || '').trim().toLowerCase();
  if (!key) return null;
  const direct = WALLET_PROVIDER_MAP.get(key);
  if (direct) return direct;
  return (
    SUPPORTED_WALLET_PROVIDERS.find(
      (p) => p.name.toLowerCase() === key || p.id.replace(/_/g, ' ') === key
    ) || null
  );
}

export function getWalletProviderLabel(providerId: string | null | undefined): string {
  if (!providerId) return '';
  return resolveWalletProvider(providerId)?.name || providerId;
}

/**
 * Strictly rejects any input resembling a 12/15/18/21/24-word recovery seed phrase,
 * raw 64-hex private key, WIF private key, or extended private key (xprv/yprv/zprv).
 * RICHMOND INV never requests, collects, transmits, or stores wallet secrets.
 */
export function containsForbiddenSecretMaterial(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  // Reject multi-word seed phrases (12, 15, 18, 21, 24 words or >= 8 alphabetic words)
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 8 && words.every((w) => /^[a-zA-Z]{2,16}$/.test(w))) {
    return true;
  }

  // Reject extended private keys
  if (/^(xprv|yprv|zprv|tprv|Ltpv|Mtpv)[1-9A-HJ-NP-Za-km-z]{20,}$/i.test(trimmed)) {
    return true;
  }

  // Reject raw 32-byte hex private keys (64 hex chars, with or without 0x)
  // Note: EVM public addresses are 40 hex chars (0x + 40), never 64 hex chars.
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) {
    return true;
  }

  // Reject Bitcoin WIF private keys (51-52 base58 chars starting with 5, K, or L)
  if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(trimmed)) {
    return true;
  }

  // Reject explicit secret keywords combined with multi-word strings
  if (/(seed\s*phrase|recovery\s*phrase|mnemonic|private\s*key|wallet\s*password)/i.test(trimmed)) {
    return true;
  }

  return false;
}

export type WalletAddressValidationResult =
  | {
      valid: true;
      detectedNetwork: string;
      normalizedAddress: string;
      isEvm: boolean;
    }
  | {
      valid: false;
      error: string;
    };

/**
 * Validates public blockchain wallet addresses across supported institutional networks.
 * Rejects private keys and recovery phrases.
 */
export function validatePublicWalletAddress(address: string): WalletAddressValidationResult {
  const trimmed = String(address || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Public wallet address is required.' };
  }
  if (containsForbiddenSecretMaterial(trimmed)) {
    return {
      valid: false,
      error:
        'Security protection: Never enter recovery phrases, private keys, or wallet passwords. Only public wallet addresses are accepted.',
    };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, error: 'Public wallet address must not contain spaces.' };
  }

  // EVM (Ethereum, BSC/BEP20, Polygon, Arbitrum, Base, etc.)
  if (/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'EVM (ERC20 / BEP20)', normalizedAddress: trimmed, isEvm: true };
  }
  // TRON (TRC20)
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'TRON (TRC20)', normalizedAddress: trimmed, isEvm: false };
  }
  // Bitcoin SegWit Bech32 / Taproot
  if (/^(bc1)[a-z0-9]{25,87}$/i.test(trimmed)) {
    return { valid: true, detectedNetwork: 'Bitcoin (BTC)', normalizedAddress: trimmed, isEvm: false };
  }
  // Bitcoin Legacy / P2SH
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'Bitcoin (BTC)', normalizedAddress: trimmed, isEvm: false };
  }
  // Ripple / XRP
  if (/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'XRP Ledger', normalizedAddress: trimmed, isEvm: false };
  }
  // Dogecoin
  if (/^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{32}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'Dogecoin (DOGE)', normalizedAddress: trimmed, isEvm: false };
  }
  // Solana / Cosmos / General public address fallback (Base58 32-44 chars, no whitespace)
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) {
    return { valid: true, detectedNetwork: 'Multi-Chain Public Address', normalizedAddress: trimmed, isEvm: false };
  }

  return {
    valid: false,
    error: 'Please provide a valid public wallet address (e.g. 0x..., bc1..., T..., r..., or D...).',
  };
}

/* -------------------------------------------------------------------------- */
/* Pure-TypeScript Keccak-256 + secp256k1 EIP-191 personal_sign Verification  */
/* Zero external npm dependencies (compatible with Namecheap cPanel bundles). */
/* -------------------------------------------------------------------------- */

const MASK64 = 0xffffffffffffffffn;

const KECCAK_RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const KECCAK_ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const KECCAK_PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

function rotl64(x: bigint, s: number): bigint {
  const shift = BigInt(s);
  return ((x << shift) | (x >> (64n - shift))) & MASK64;
}

function keccakF1600(st: bigint[]): void {
  const bc = new Array<bigint>(5);
  for (let round = 0; round < 24; round++) {
    for (let i = 0; i < 5; i++) {
      bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
    }
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) {
        st[j + i] ^= t;
      }
    }
    let t = st[1];
    for (let i = 0; i < 24; i++) {
      const j = KECCAK_PILN[i];
      bc[0] = st[j];
      st[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = st[j + i];
      for (let i = 0; i < 5; i++) {
        st[j + i] ^= ~bc[(i + 1) % 5] & bc[(i + 2) % 5];
      }
    }
    st[0] ^= KECCAK_RC[round];
  }
}

export function keccak256(input: Uint8Array): Buffer {
  const rate = 136; // (1600 - 512) / 8
  const st = new Array<bigint>(25).fill(0n);

  const paddedLen = Math.ceil((input.length + 1) / rate) * rate;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[input.length] ^= 0x01; // Original Keccak-256 domain separator (Ethereum)
  buf[paddedLen - 1] ^= 0x80;

  for (let offset = 0; offset < paddedLen; offset += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let b = 0; b < 8; b++) {
        lane |= BigInt(buf[offset + i * 8 + b]) << BigInt(b * 8);
      }
      st[i] ^= lane;
    }
    keccakF1600(st);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) {
    let lane = st[i];
    for (let b = 0; b < 8; b++) {
      out[i * 8 + b] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}

const SECP_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SECP_GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const SECP_GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

type Point = { x: bigint; y: bigint } | null;

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

function modInv(a: bigint, m: bigint): bigint {
  return modPow(a, m - 2n, m);
}

function pointAdd(p1: Point, p2: Point): Point {
  if (!p1) return p2;
  if (!p2) return p1;
  if (p1.x === p2.x) {
    if (p1.y !== p2.y || p1.y === 0n) return null;
    const lam = mod(3n * p1.x * p1.x * modInv(2n * p1.y, SECP_P), SECP_P);
    const x3 = mod(lam * lam - 2n * p1.x, SECP_P);
    const y3 = mod(lam * (p1.x - x3) - p1.y, SECP_P);
    return { x: x3, y: y3 };
  }
  const lam = mod((p2.y - p1.y) * modInv(p2.x - p1.x, SECP_P), SECP_P);
  const x3 = mod(lam * lam - p1.x - p2.x, SECP_P);
  const y3 = mod(lam * (p1.x - x3) - p1.y, SECP_P);
  return { x: x3, y: y3 };
}

function pointMul(k: bigint, pt: Point): Point {
  let scalar = mod(k, SECP_N);
  let acc: Point = null;
  let addend = pt;
  while (scalar > 0n) {
    if (scalar & 1n) acc = pointAdd(acc, addend);
    addend = pointAdd(addend, addend);
    scalar >>= 1n;
  }
  return acc;
}

function bigIntTo32Bytes(n: bigint): Buffer {
  const hex = n.toString(16).padStart(64, '0');
  return Buffer.from(hex, 'hex');
}

export function hashPersonalSignMessage(message: string): Buffer {
  const msgBytes = Buffer.from(message, 'utf8');
  const prefix = Buffer.from(`\x19Ethereum Signed Message:\n${msgBytes.length}`, 'utf8');
  return keccak256(Buffer.concat([prefix, msgBytes]));
}

/**
 * Cryptographically recovers the lowercase 0x... Ethereum address that produced
 * an EIP-191 personal_sign signature over `message`. Returns null if invalid.
 */
export function recoverPersonalSignAddress(message: string, signatureHex: string): string | null {
  try {
    const cleanSig = String(signatureHex || '').trim().replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{130}$/.test(cleanSig)) return null;

    const r = BigInt(`0x${cleanSig.slice(0, 64)}`);
    const s = BigInt(`0x${cleanSig.slice(64, 128)}`);
    const vRaw = parseInt(cleanSig.slice(128, 130), 16);

    if (r <= 0n || r >= SECP_N || s <= 0n || s >= SECP_N) return null;

    let recId: number;
    if (vRaw === 0 || vRaw === 1) {
      recId = vRaw;
    } else if (vRaw === 27 || vRaw === 28) {
      recId = vRaw - 27;
    } else {
      return null;
    }

    const x = r;
    const rhs = mod(x * x * x + 7n, SECP_P);
    let y = modPow(rhs, (SECP_P + 1n) / 4n, SECP_P);
    if (mod(y * y, SECP_P) !== rhs) return null;
    if (Number(y & 1n) !== recId) {
      y = SECP_P - y;
    }

    const R: Point = { x, y };
    const G: Point = { x: SECP_GX, y: SECP_GY };
    const msgHash = hashPersonalSignMessage(message);
    const e = BigInt(`0x${msgHash.toString('hex')}`) % SECP_N;
    const rInv = modInv(r, SECP_N);

    const u1 = mod(SECP_N - mod(e * rInv, SECP_N), SECP_N);
    const u2 = mod(s * rInv, SECP_N);

    const Q = pointAdd(pointMul(u1, G), pointMul(u2, R));
    if (!Q) return null;

    const pubKey64 = Buffer.concat([bigIntTo32Bytes(Q.x), bigIntTo32Bytes(Q.y)]);
    const addrHash = keccak256(pubKey64);
    return `0x${addrHash.subarray(12).toString('hex').toLowerCase()}`;
  } catch {
    return null;
  }
}

export function buildKycWalletChallengeMessage(params: {
  accountNumber: string;
  walletProviderName: string;
  nonce: string;
  issuedAtIso: string;
}): string {
  return [
    'RICHMOND INV — Institutional KYC Wallet Ownership Verification',
    '',
    `Account Number: ${params.accountNumber}`,
    `Wallet Provider: ${params.walletProviderName}`,
    `Verification Nonce: ${params.nonce}`,
    `Issued At (UTC): ${params.issuedAtIso}`,
    '',
    'Signing this message proves ownership of your public wallet address only.',
    'This action does not authorize any transaction, transfer, or token approval.',
    'RICHMOND INV will NEVER ask for your recovery phrase, private key, or password.',
  ].join('\n');
}

export function hashVerifiedSignature(signature: string, nonce: string): string {
  return crypto.createHash('sha256').update(`${nonce}:${signature}`).digest('hex');
}
