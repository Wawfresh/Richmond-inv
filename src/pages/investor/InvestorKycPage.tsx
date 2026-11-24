import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Download, ShieldCheck } from 'lucide-react';
import { PortalShell } from '../../components/PortalShell';
import { formatKycStatusLabel, StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { INVESTOR_NAV } from './InvestorDashboardPage';
import { apiDownload, apiRequest } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { findWalletProviderName } from '../../lib/walletProviders';

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}". Please re-select the file.`));
    reader.readAsDataURL(file);
  });
}

async function prepareKycFilePayload(file: File): Promise<{
  filename: string;
  mimeType: string;
  dataBase64: string;
}> {
  const mime = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();
  const isPdf = mime.includes('pdf') || lowerName.endsWith('.pdf');
  const isImage = mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|heic|heif|jfif)$/i.test(lowerName);

  if (isPdf) {
    if (file.size > 10 * 1024 * 1024) {
      throw new Error(`"${file.name}" exceeds the 10MB PDF size limit.`);
    }
    const dataUrl = await readFileAsDataUrl(file);
    return {
      filename: file.name || 'document.pdf',
      mimeType: 'application/pdf',
      dataBase64: dataUrl,
    };
  }

  if (isImage) {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const compressed = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 1600;
            let width = img.naturalWidth || img.width;
            let height = img.naturalHeight || img.height;
            if (width > maxDim || height > maxDim) {
              const scale = Math.min(maxDim / width, maxDim / height);
              width = Math.max(1, Math.round(width * scale));
              height = Math.max(1, Math.round(height * scale));
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas unavailable'));
              return;
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } catch (e) {
            reject(e);
          }
        };
        img.onerror = () => reject(new Error('Image decode fallback'));
        img.src = dataUrl;
      });
      const baseName = (file.name || 'document').replace(/\.[^.]+$/, '');
      return {
        filename: `${baseName}.jpg`,
        mimeType: 'image/jpeg',
        dataBase64: compressed,
      };
    } catch {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error(`"${file.name}" is too large (${formatFileSize(file.size)}). Please select a JPG or PNG under 10MB.`);
      }
      const rawDataUrl = await readFileAsDataUrl(file);
      return {
        filename: file.name || 'document.jpg',
        mimeType: file.type || 'application/octet-stream',
        dataBase64: rawDataUrl,
      };
    }
  }

  throw new Error(`Unsupported file "${file.name}". Please upload a PDF, JPG, PNG, or WEBP document.`);
}

export function InvestorKycPage() {
  const { refreshSession } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // KYC document metadata state
  const [documentType, setDocumentType] = useState<'passport' | 'national_id' | 'drivers_licence'>('passport');
  const [documentNumber, setDocumentNumber] = useState('');
  const [issuingCountry, setIssuingCountry] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [addressProofType, setAddressProofType] = useState('Utility Bill');
  const [investorNotes, setInvestorNotes] = useState('');
  const [idFile, setIdFile] = useState<File | null>(null);
  const [addressFile, setAddressFile] = useState<File | null>(null);
  const [supportFile, setSupportFile] = useState<File | null>(null);

  const idInputRef = useRef<HTMLInputElement | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const supportInputRef = useRef<HTMLInputElement | null>(null);

  const loadKyc = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/investor/kyc');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load KYC records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKyc();
  }, []);

  const kycStatus: string = data?.kycStatus || 'not_submitted';
  const latestSubmission = (data?.submissions || [])[0] || null;
  const isPermanentlyApproved = kycStatus === 'approved';
  const hasPendingSubmission = Boolean(
    data?.hasPendingSubmission ||
      (latestSubmission && ['submitted', 'under_review'].includes(latestSubmission.status))
  );
  const needsResubmission = kycStatus === 'rejected' || kycStatus === 'additional_info_required';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (isPermanentlyApproved) {
      setError('Your account KYC is already permanently approved.');
      return;
    }
    if (hasPendingSubmission) {
      setError('A KYC submission is already pending compliance review. Duplicate submissions are disabled.');
      return;
    }

    const trimmedDocNumber = documentNumber.trim();
    const trimmedCountry = issuingCountry.trim();
    const trimmedExpiry = expiryDate.trim();

    if (trimmedDocNumber.length < 3) {
      setError('Please enter a valid Document Number (at least 3 characters).');
      return;
    }
    if (trimmedCountry.length < 2) {
      setError('Please enter the Issuing Country.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)) {
      setError('Please select a valid document Expiry Date.');
      return;
    }
    if (!idFile) {
      setError('Please choose your Identity Document file (PDF, JPG, PNG, or WEBP).');
      return;
    }
    if (!addressFile) {
      setError('Please choose your Proof of Address file (PDF, JPG, PNG, or WEBP).');
      return;
    }

    setSubmitting(true);
    try {
      const [identityDocument, addressProofDocument, supportingDocument] = await Promise.all([
        prepareKycFilePayload(idFile),
        prepareKycFilePayload(addressFile),
        supportFile ? prepareKycFilePayload(supportFile) : Promise.resolve(undefined),
      ]);

      const res = await apiRequest<{ submissionReference: string }>('/api/investor/kyc', {
        method: 'POST',
        body: JSON.stringify({
          documentType,
          documentNumber: trimmedDocNumber,
          issuingCountry: trimmedCountry,
          expiryDate: trimmedExpiry,
          addressProofType,
          investorNotes: investorNotes.trim(),
          identityDocument,
          addressProofDocument,
          ...(supportingDocument ? { supportingDocument } : {}),
        }),
      });

      setSuccess(
        `KYC Verification package ${res.submissionReference} submitted securely. Your application is now Pending Review.`
      );
      setDocumentNumber('');
      setIssuingCountry('');
      setExpiryDate('');
      setInvestorNotes('');
      setIdFile(null);
      setAddressFile(null);
      setSupportFile(null);
      if (idInputRef.current) idInputRef.current.value = '';
      if (addressInputRef.current) addressInputRef.current.value = '';
      if (supportInputRef.current) supportInputRef.current.value = '';
      await Promise.all([loadKyc(), refreshSession()]);
    } catch (err: any) {
      const rawMsg = String(err?.message || '');
      if (rawMsg === 'Load failed' || rawMsg === 'Failed to fetch') {
        setError('Network connection interrupted while uploading documents. Please check your connection and try again.');
      } else {
        setError(rawMsg || 'KYC submission failed. Please verify your fields and selected files.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadOwnDoc = async (doc: any) => {
    setError('');
    try {
      await apiDownload(`/api/investor/kyc/documents/${doc.id}`, doc.original_filename || 'kyc-document');
    } catch (err: any) {
      setError(err?.message || 'Unable to download document.');
    }
  };

  return (
    <PortalShell portalTitle="Investor Portal" breadcrumbLabel="KYC Verification" navItems={INVESTOR_NAV} variant="investor">
      <div className="space-y-8 pb-12">
        {/* Header Card */}
        <div className="bg-white border border-[#E5E8EE] p-6 sm:p-7 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#997837] font-semibold">
              Institutional Compliance
            </div>
            <h1 className="font-serif text-3xl font-semibold text-[#0B172A]">KYC Verification</h1>
            <p className="text-sm text-[#4A5260] max-w-2xl">
              Complete identity and residential address verification. Uploaded records are stored privately outside
              public directories and reviewed exclusively by compliance officers.
            </p>
          </div>
          <div className="space-y-1 text-left sm:text-right">
            <div className="text-[11px] uppercase tracking-wider text-[#4A5260]">Current Status</div>
            <StatusBadge status={kycStatus} label={formatKycStatusLabel(kycStatus)} />
          </div>
        </div>

        {error && <div className="p-3.5 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}
        {success && <div className="p-3.5 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348]">{success}</div>}

        {/* Actionable Feedback Banner on Rejected / Additional Info Required */}
        {needsResubmission && latestSubmission?.admin_comments && (
          <div
            className={`p-4 border flex items-start gap-3 text-xs ${
              kycStatus === 'rejected'
                ? 'border-[#991B1B]/35 bg-[#991B1B]/5 text-[#991B1B]'
                : 'border-[#9A3412]/35 bg-[#9A3412]/5 text-[#9A3412]'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">
                {kycStatus === 'rejected'
                  ? 'Previous KYC Submission Rejected — Resubmission Required'
                  : 'Compliance Requested Additional Information'}
              </div>
              <p className="text-[#1C2026] leading-relaxed">{latestSubmission.admin_comments}</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left 7 Cols: Approved Lock, Pending Review Lock, or Verification Form */}
          {isPermanentlyApproved ? (
            <div className="lg:col-span-7 bg-white border border-[#146348]/30 p-7 space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-6 h-6 text-[#146348] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="font-serif text-2xl font-semibold text-[#0B172A]">Account Permanently Verified</h2>
                  <p className="text-sm text-[#4A5260] leading-relaxed">
                    Your investor identity and residential address verification (KYC) has been reviewed and{' '}
                    <span className="font-semibold text-[#146348]">permanently approved</span> by Compliance
                    Administration. No further submission is required.
                  </p>
                </div>
              </div>
              {latestSubmission?.wallet_address && (
                <div className="p-4 bg-[#FCFBF8] border border-[#E5E8EE] text-xs space-y-1">
                  <div className="font-semibold text-[#0B172A]">Verified Linked Wallet</div>
                  <div className="text-[#4A5260]">
                    {findWalletProviderName(latestSubmission.wallet_provider)} ·{' '}
                    <span className="font-mono text-[#0B172A] break-all">{latestSubmission.wallet_address}</span>
                  </div>
                </div>
              )}
              <div className="p-4 bg-[#146348]/5 border border-[#146348]/20 text-xs text-[#146348] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Your verified status remains permanently active across all investment plans and withdrawals.</span>
              </div>
            </div>
          ) : hasPendingSubmission ? (
            <div className="lg:col-span-7 bg-white border border-[#B5924C]/45 p-7 space-y-5">
              <div className="flex items-start gap-3">
                <Clock className="w-6 h-6 text-[#997837] shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-serif text-2xl font-semibold text-[#0B172A]">KYC Package Pending Review</h2>
                    <StatusBadge status={latestSubmission?.status || 'submitted'} label="Pending Review" />
                  </div>
                  <p className="text-sm text-[#4A5260] leading-relaxed">
                    Your verification package{' '}
                    <strong className="font-mono text-[#0B172A]">{latestSubmission?.submission_reference}</strong> is
                    currently in the Compliance Review queue. Duplicate submissions are locked until our compliance team
                    completes review or requests additional details.
                  </p>
                </div>
              </div>

              {latestSubmission && (
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#FCFBF8] border border-[#E5E8EE] p-4 text-xs">
                  <div>
                    <dt className="text-[#4A5260]">Reference</dt>
                    <dd className="font-mono font-semibold text-[#0B172A] mt-0.5">
                      {latestSubmission.submission_reference}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#4A5260]">Submitted At</dt>
                    <dd className="font-mono text-[#0B172A] mt-0.5">{formatDateTime(latestSubmission.created_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-[#4A5260]">Document Type</dt>
                    <dd className="font-semibold text-[#0B172A] capitalize mt-0.5">
                      {String(latestSubmission.document_type || '').replace(/_/g, ' ')} ({latestSubmission.issuing_country})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#4A5260]">Wallet Verification</dt>
                    <dd className="mt-0.5">
                      {latestSubmission.wallet_address ? (
                        <span className="font-medium text-[#0B172A]">
                          {findWalletProviderName(latestSubmission.wallet_provider)} —{' '}
                          <StatusBadge status={latestSubmission.wallet_verification_status} />
                        </span>
                      ) : (
                        <span className="text-[#4A5260]">Not linked</span>
                      )}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="lg:col-span-7 bg-white border border-[#E5E8EE] p-6 sm:p-7 space-y-6">
              {/* Identity & Address Verification Package */}
              <div className="space-y-5">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-[#997837] font-semibold">
                    Identity &amp; Residential Proof
                  </div>
                  <h2 className="font-serif text-2xl font-semibold text-[#0B172A] mt-0.5">
                    {needsResubmission ? 'Resubmit Verification Package' : 'Submit Verification Package'}
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Identity Document Type *</label>
                    <select
                      value={documentType}
                      onChange={(e) => setDocumentType(e.target.value as any)}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                    >
                      <option value="passport">Passport</option>
                      <option value="national_id">National Identity Document</option>
                      <option value="drivers_licence">Driver's Licence</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Document Number *</label>
                    <input
                      type="text"
                      value={documentNumber}
                      onChange={(e) => setDocumentNumber(e.target.value)}
                      placeholder="e.g. A12345678"
                      className="w-full px-3.5 py-2.5 text-sm font-mono border border-[#D6DAE2] bg-[#FCFBF8]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Issuing Country *</label>
                    <input
                      type="text"
                      value={issuingCountry}
                      onChange={(e) => setIssuingCountry(e.target.value)}
                      placeholder="e.g. United Kingdom"
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Expiry Date *</label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Address Proof Type *</label>
                    <select
                      value={addressProofType}
                      onChange={(e) => setAddressProofType(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                    >
                      <option value="Utility Bill">Utility Bill</option>
                      <option value="Bank Statement">Bank Statement</option>
                      <option value="Government Residency Letter">Government Residency Letter</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1">
                      Identity Document File (PDF / JPG / PNG / WEBP) *
                    </label>
                    <input
                      ref={idInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.jfif,image/*,application/pdf"
                      onChange={(e) => setIdFile(e.target.files?.[0] || null)}
                      className="w-full text-xs text-[#4A5260] file:mr-4 file:py-2 file:px-4 file:border file:border-[#D6DAE2] file:bg-[#FCFBF8]"
                    />
                    {idFile && (
                      <div className="mt-1 text-[11px] text-[#146348] font-medium">
                        Selected: {idFile.name} ({formatFileSize(idFile.size)})
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1">
                      Proof of Address File (PDF / JPG / PNG / WEBP) *
                    </label>
                    <input
                      ref={addressInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.jfif,image/*,application/pdf"
                      onChange={(e) => setAddressFile(e.target.files?.[0] || null)}
                      className="w-full text-xs text-[#4A5260] file:mr-4 file:py-2 file:px-4 file:border file:border-[#D6DAE2] file:bg-[#FCFBF8]"
                    />
                    {addressFile && (
                      <div className="mt-1 text-[11px] text-[#146348] font-medium">
                        Selected: {addressFile.name} ({formatFileSize(addressFile.size)})
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C2026] mb-1">
                      Supporting Document (Optional)
                    </label>
                    <input
                      ref={supportInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.jfif,image/*,application/pdf"
                      onChange={(e) => setSupportFile(e.target.files?.[0] || null)}
                      className="w-full text-xs text-[#4A5260] file:mr-4 file:py-2 file:px-4 file:border file:border-[#D6DAE2] file:bg-[#FCFBF8]"
                    />
                    {supportFile && (
                      <div className="mt-1 text-[11px] text-[#146348] font-medium">
                        Selected: {supportFile.name} ({formatFileSize(supportFile.size)})
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Notes for Compliance</label>
                  <textarea
                    rows={2}
                    value={investorNotes}
                    onChange={(e) => setInvestorNotes(e.target.value)}
                    placeholder="Optional compliance notes or clarifications"
                    className="w-full px-3.5 py-2 text-xs border border-[#D6DAE2] bg-[#FCFBF8]"
                  />
                </div>

                {error && (
                  <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-3 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Submitting KYC Verification...' : 'Submit KYC Verification'}
                </button>
              </div>
            </form>
          )}

          {/* Right 5 Cols: Submission History & Timeline */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-white border border-[#E5E8EE] p-6 space-y-4">
              <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Submission History</h2>
              {loading ? (
                <div className="h-24 bg-[#EFECE3]" />
              ) : (data?.submissions || []).length === 0 ? (
                <p className="text-xs text-[#4A5260]">No KYC packages submitted yet.</p>
              ) : (
                <div className="divide-y divide-[#E5E8EE]">
                  {data.submissions.map((sub: any) => (
                    <div key={sub.id} className="py-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0B172A]">{sub.submission_reference}</span>
                        <StatusBadge status={sub.status} label={formatKycStatusLabel(sub.status)} />
                      </div>
                      <div className="text-[#4A5260] capitalize">
                        {String(sub.document_type || '').replace(/_/g, ' ')} · {sub.issuing_country} ·{' '}
                        {formatDateTime(sub.created_at)}
                      </div>
                      {sub.wallet_address && (
                        <div className="p-2.5 bg-[#FCFBF8] border border-[#E5E8EE] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0B172A]">
                              Wallet: {findWalletProviderName(sub.wallet_provider)}
                            </span>
                            <StatusBadge status={sub.wallet_verification_status} />
                          </div>
                          <div className="font-mono text-[11px] text-[#4A5260] break-all">{sub.wallet_address}</div>
                        </div>
                      )}
                      {sub.admin_comments && (
                        <div className="p-2.5 bg-[#FCFBF8] border border-[#E5E8EE] text-[#1C2026]">
                          <strong>Compliance Comment:</strong> {sub.admin_comments}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {(data.documents || [])
                          .filter((d: any) => d.kyc_submission_id === sub.id)
                          .map((d: any) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => handleDownloadOwnDoc(d)}
                              className="inline-flex items-center gap-1 underline text-[#0B172A] hover:text-[#997837] cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>
                                {d.category.replace(/_/g, ' ')}: {d.original_filename}
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </PortalShell>
  );
}
