import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Lock, ShieldCheck, Wallet, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { hasForbiddenWalletSecret, WALLET_PROVIDERS, type WalletProviderItem } from '../lib/walletProviders';

export interface VerifiedWalletResult {
  challengeId: number;
  walletProvider: string;
  walletProviderName: string;
  walletAddress: string;
  walletNetwork: string;
  verificationStatus: 'signature_verified' | 'address_submitted';
  verifiedAt: string;
}

interface WalletSelectionModalProps {
  open: boolean;
  onClose: () => void;
  onVerified: (result: VerifiedWalletResult) => void;
  initialProviderId?: string;
  initialAddress?: string;
}

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: any[] }) => Promise<any>;
      isMetaMask?: boolean;
      isCoinbaseWallet?: boolean;
      isTrust?: boolean;
      isRainbow?: boolean;
    };
  }
}

export function WalletSelectionModal({
  open,
  onClose,
  onVerified,
  initialProviderId,
  initialAddress,
}: WalletSelectionModalProps) {
  const [selectedProvider, setSelectedProvider] = useState<WalletProviderItem | null>(null);
  const [walletAddress, setWalletAddress] = useState(initialAddress || '');
  const [walletNetwork, setWalletNetwork] = useState('');
  const [busyMode, setBusyMode] = useState<'none' | 'signature' | 'address'>('none');
  const [error, setError] = useState('');
  const [statusNote, setStatusNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setStatusNote('');
    setBusyMode('none');
    if (initialProviderId) {
      const found = WALLET_PROVIDERS.find((p) => p.id === initialProviderId) || null;
      setSelectedProvider(found);
    } else {
      setSelectedProvider(null);
    }
    setWalletAddress(initialAddress || '');
  }, [open, initialProviderId, initialAddress]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasInjectedProvider = typeof window !== 'undefined' && Boolean(window.ethereum);

  const handleBrowserSignatureVerify = async () => {
    if (!selectedProvider) return;
    setError('');
    setStatusNote('');

    if (!window.ethereum) {
      setError(
        `No browser wallet extension was detected in this browser. You can still verify ${selectedProvider.name} safely by entering your public wallet address below.`
      );
      return;
    }

    setBusyMode('signature');
    try {
      setStatusNote('Requesting public address from your wallet extension...');
      const accounts: string[] = await window.ethereum.request({ method: 'eth_requestAccounts' });
      const connectedAddress = accounts?.[0];
      if (!connectedAddress) {
        throw new Error('No wallet account was authorized.');
      }

      setStatusNote('Generating single-use compliance verification challenge...');
      const challenge = await apiRequest<{
        challengeId: number;
        message: string;
        walletProvider: string;
      }>('/api/investor/kyc/wallet-challenge', {
        method: 'POST',
        body: JSON.stringify({ walletProvider: selectedProvider.id }),
      });

      setStatusNote('Please approve the read-only signature request in your wallet...');
      const signature: string = await window.ethereum.request({
        method: 'personal_sign',
        params: [challenge.message, connectedAddress],
      });

      setStatusNote('Verifying cryptographic signature...');
      const verified = await apiRequest<VerifiedWalletResult>('/api/investor/kyc/wallet-verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          walletProvider: selectedProvider.id,
          walletAddress: connectedAddress,
          walletNetwork: walletNetwork.trim() || 'EVM (ERC20 / BEP20)',
          signature,
        }),
      });

      onVerified(verified);
      onClose();
    } catch (err: any) {
      const code = err?.code;
      if (code === 4001) {
        setError('Wallet signature request was cancelled. No changes were made.');
      } else {
        setError(err?.message || 'Unable to complete wallet signature verification.');
      }
    } finally {
      setBusyMode('none');
      setStatusNote('');
    }
  };

  const handlePublicAddressVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    setError('');
    setStatusNote('');

    const trimmed = walletAddress.trim();
    if (!trimmed) {
      setError('Please enter your public wallet address.');
      return;
    }
    if (hasForbiddenWalletSecret(trimmed)) {
      setError(
        'Security warning: Never enter a 12/24-word recovery phrase, private key, or wallet password. Enter only your public receiving wallet address.'
      );
      return;
    }

    setBusyMode('address');
    try {
      const verified = await apiRequest<VerifiedWalletResult>('/api/investor/kyc/wallet-verify', {
        method: 'POST',
        body: JSON.stringify({
          walletProvider: selectedProvider.id,
          walletAddress: trimmed,
          walletNetwork: walletNetwork.trim() || undefined,
        }),
      });
      onVerified(verified);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to verify public wallet address.');
    } finally {
      setBusyMode('none');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B172A]/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#D6DAE2] w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E5E8EE] flex items-center justify-between gap-4 bg-[#FCFBF8]">
          <div className="flex items-center gap-3 min-w-0">
            {selectedProvider && (
              <button
                type="button"
                onClick={() => {
                  setSelectedProvider(null);
                  setError('');
                  setStatusNote('');
                }}
                className="p-1.5 border border-[#D6DAE2] bg-white text-[#0B172A] hover:border-[#0B172A] cursor-pointer"
                aria-label="Back to wallet list"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-[#997837] font-semibold">
                Secure Wallet Ownership Verification
              </div>
              <h3 id="wallet-modal-title" className="font-serif text-xl font-semibold text-[#0B172A] truncate">
                {selectedProvider ? `Verify ${selectedProvider.name}` : 'Select Your Wallet'}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallet modal"
            className="p-1.5 border border-[#D6DAE2] bg-white text-[#0B172A] hover:bg-[#F9F7F2] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Mandatory Security Protection Notice */}
          <div className="p-3.5 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348] flex items-start gap-2.5">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold">Zero-Custody Protection:</strong> RICHMOND-INV{' '}
              <strong>never</strong> requests 12-word or 24-word recovery phrases, private keys, or wallet passwords.
              Verification uses only a read-only cryptographic signature or your public wallet address.
            </div>
          </div>

          {error && (
            <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>
          )}

          {!selectedProvider ? (
            <div className="space-y-3">
              <p className="text-xs text-[#4A5260]">
                Choose your wallet provider to link and verify wallet ownership with your KYC compliance application.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {WALLET_PROVIDERS.map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => {
                      setSelectedProvider(provider);
                      setError('');
                    }}
                    className="text-left p-4 border border-[#E5E8EE] bg-[#FCFBF8] hover:border-[#0B172A] hover:bg-white transition-colors flex items-center gap-3 cursor-pointer"
                  >
                    <span
                      className={`w-10 h-10 shrink-0 border flex items-center justify-center font-mono text-xs font-bold ${provider.accentBg} ${provider.accentText}`}
                    >
                      {provider.monogram}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0B172A] truncate">{provider.name}</div>
                      <div className="text-[11px] text-[#4A5260] truncate">{provider.category}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Selected Provider Summary */}
              <div className="p-4 border border-[#E5E8EE] bg-[#FCFBF8] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-10 h-10 shrink-0 border flex items-center justify-center font-mono text-xs font-bold ${selectedProvider.accentBg} ${selectedProvider.accentText}`}
                  >
                    {selectedProvider.monogram}
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-[#0B172A]">{selectedProvider.name}</div>
                    <div className="text-xs text-[#4A5260]">{selectedProvider.subtitle}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedProvider(null)}
                  className="text-xs font-semibold text-[#997837] hover:underline cursor-pointer"
                >
                  Change Wallet
                </button>
              </div>

              {/* Method 1: Cryptographic Web3 Signature */}
              <div className="p-4 border border-[#E5E8EE] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0B172A]">
                    <ShieldCheck className="w-4 h-4 text-[#146348]" />
                    <span>Option 1: Cryptographic Message Signature (Recommended)</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#4A5260]">
                    {hasInjectedProvider ? 'Web3 Wallet Detected' : 'Extension Optional'}
                  </span>
                </div>
                <p className="text-xs text-[#4A5260] leading-relaxed">
                  Connect {selectedProvider.name} in your browser and sign a single-use verification message. Signing
                  is gas-free and read-only.
                </p>
                {statusNote && (
                  <div className="text-xs font-medium text-[#0B172A] bg-[#FCFBF8] border border-[#E5E8EE] px-3 py-2">
                    {statusNote}
                  </div>
                )}
                <button
                  type="button"
                  disabled={busyMode !== 'none'}
                  onClick={handleBrowserSignatureVerify}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] disabled:opacity-60 cursor-pointer"
                >
                  <Wallet className="w-4 h-4 text-[#C9A968]" />
                  <span>
                    {busyMode === 'signature'
                      ? 'Verifying Signature...'
                      : `Connect & Sign with ${selectedProvider.name}`}
                  </span>
                </button>
              </div>

              {/* Method 2: Public Wallet Address (Hardware / Mobile Wallets) */}
              <form onSubmit={handlePublicAddressVerify} className="p-4 border border-[#E5E8EE] bg-[#FCFBF8] space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0B172A]">
                  <CheckCircle2 className="w-4 h-4 text-[#997837]" />
                  <span>Option 2: Verify Public Wallet Address (Hardware / Mobile)</span>
                </div>
                <p className="text-xs text-[#4A5260] leading-relaxed">
                  Using a hardware device or mobile app without a browser extension? Submit your{' '}
                  <strong>public wallet address only</strong> for compliance linkage.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1">
                      Public Wallet Address *
                    </label>
                    <input
                      type="text"
                      value={walletAddress}
                      onChange={(e) => setWalletAddress(e.target.value)}
                      placeholder="e.g. 0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full px-3 py-2 text-xs font-mono border border-[#D6DAE2] bg-white text-[#0B172A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1">Network (Optional)</label>
                    <input
                      type="text"
                      value={walletNetwork}
                      onChange={(e) => setWalletNetwork(e.target.value)}
                      placeholder="e.g. ERC20, TRC20, BTC"
                      className="w-full px-3 py-2 text-xs border border-[#D6DAE2] bg-white text-[#0B172A]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busyMode !== 'none'}
                  className="px-4 py-2 text-xs font-semibold border border-[#0B172A] bg-white text-[#0B172A] hover:bg-[#0B172A] hover:text-white transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {busyMode === 'address' ? 'Verifying Public Address...' : 'Verify Public Address'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
