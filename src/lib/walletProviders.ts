export interface WalletProviderItem {
  id: string;
  name: string;
  subtitle: string;
  monogram: string;
  accentBg: string;
  accentText: string;
  category: 'Mobile & Extension' | 'Browser Extension' | 'Hardware Wallet' | 'Multi-Chain Wallet';
}

export const WALLET_PROVIDERS: WalletProviderItem[] = [
  {
    id: 'trust_wallet',
    name: 'Trust Wallet',
    subtitle: 'Mobile & Browser Extension',
    monogram: 'TW',
    accentBg: 'bg-[#0B57D0]/10 border-[#0B57D0]/30',
    accentText: 'text-[#0B57D0]',
    category: 'Mobile & Extension',
  },
  {
    id: 'metamask',
    name: 'MetaMask',
    subtitle: 'Web3 Browser & Mobile Wallet',
    monogram: 'MM',
    accentBg: 'bg-[#C25E00]/10 border-[#C25E00]/30',
    accentText: 'text-[#9A3412]',
    category: 'Browser Extension',
  },
  {
    id: 'ledger',
    name: 'Ledger',
    subtitle: 'Hardware Cold Storage',
    monogram: 'LG',
    accentBg: 'bg-[#0B172A]/10 border-[#0B172A]/30',
    accentText: 'text-[#0B172A]',
    category: 'Hardware Wallet',
  },
  {
    id: 'trezor',
    name: 'Trezor',
    subtitle: 'Hardware Security Vault',
    monogram: 'TZ',
    accentBg: 'bg-[#146348]/10 border-[#146348]/30',
    accentText: 'text-[#146348]',
    category: 'Hardware Wallet',
  },
  {
    id: 'exodus',
    name: 'Exodus',
    subtitle: 'Desktop & Mobile Multi-Asset',
    monogram: 'EX',
    accentBg: 'bg-[#4338CA]/10 border-[#4338CA]/30',
    accentText: 'text-[#4338CA]',
    category: 'Multi-Chain Wallet',
  },
  {
    id: 'coinbase_wallet',
    name: 'Coinbase Wallet',
    subtitle: 'Self-Custody Web3 Wallet',
    monogram: 'CB',
    accentBg: 'bg-[#1D4ED8]/10 border-[#1D4ED8]/30',
    accentText: 'text-[#1D4ED8]',
    category: 'Browser Extension',
  },
  {
    id: 'binance_wallet',
    name: 'Binance Wallet',
    subtitle: 'BNB Chain & Multi-Chain',
    monogram: 'BN',
    accentBg: 'bg-[#997837]/15 border-[#B5924C]/40',
    accentText: 'text-[#8B651D]',
    category: 'Multi-Chain Wallet',
  },
  {
    id: 'safepal',
    name: 'SafePal',
    subtitle: 'Hardware & App Custody',
    monogram: 'SP',
    accentBg: 'bg-[#334155]/10 border-[#334155]/30',
    accentText: 'text-[#1E293B]',
    category: 'Hardware Wallet',
  },
  {
    id: 'rainbow',
    name: 'Rainbow',
    subtitle: 'Ethereum & L2 Web3 Wallet',
    monogram: 'RB',
    accentBg: 'bg-[#0E7490]/10 border-[#0E7490]/30',
    accentText: 'text-[#0E7490]',
    category: 'Browser Extension',
  },
];

export function findWalletProviderName(providerId: string | null | undefined): string {
  if (!providerId) return 'Not Linked';
  const match = WALLET_PROVIDERS.find(
    (p) => p.id === providerId || p.name.toLowerCase() === providerId.toLowerCase()
  );
  return match ? match.name : providerId.replace(/_/g, ' ');
}

export function hasForbiddenWalletSecret(value: string): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 10 && words.every((w) => /^[a-zA-Z]{2,16}$/.test(w))) return true;
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) return true;
  if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(trimmed)) return true;
  if (/^(xprv|yprv|zprv|tprv|uprv|vprv)[1-9A-HJ-NP-Za-km-z]{40,}$/.test(trimmed)) return true;
  if (/\b(seed\s*phrase|recovery\s*phrase|mnemonic|private\s*key|wallet\s*password)\b/i.test(trimmed)) return true;
  return false;
}
