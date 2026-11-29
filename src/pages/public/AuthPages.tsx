import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, Eye, EyeOff, Share2 } from 'lucide-react';
import { CorporateLayout } from '../../components/Layout';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';

export function LoginPage() {
  const { applyAuthSession } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user?: { accountType?: string }; csrfToken?: string; sessionToken?: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        }
      );
      applyAuthSession(res as any);
      navigate(res?.user?.accountType === 'admin' ? '/admin' : '/portal', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CorporateLayout>
      <div className="max-w-md mx-auto px-6 py-16">
        <div className="bg-white border border-[#E5E8EE] p-8 space-y-6">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">Account Access</div>
            <h1 className="font-serif text-3xl font-semibold text-[#0B172A]">Sign In</h1>
            <p className="text-xs text-[#4A5260]">Access your RICHMOND-INV portal.</p>
          </div>

          {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Email Address or Username</label>
              <input
                type="text"
                required
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>

          <div className="pt-4 border-t border-[#E5E8EE] flex flex-col gap-2 text-xs text-[#4A5260]">
            <Link to="/forgot-password" className="text-[#0B172A] font-medium hover:underline">
              Forgot password? Reset credentials
            </Link>
            <div>
              New investor?{' '}
              <Link to="/register" className="text-[#0B172A] font-semibold hover:underline">
                Register here
              </Link>
            </div>
          </div>
        </div>
      </div>
    </CorporateLayout>
  );
}

export function RegisterPage() {
  const { applyAuthSession, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialRef = (searchParams.get('ref') || '').trim();
  const [showOptional, setShowOptional] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [form, setForm] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    email: '',
    username: '',
    referralCode: initialRef,
    telephone: '',
    dateOfBirth: '',
    countryOfResidence: '',
    residentialAddress: '',
    city: '',
    stateRegion: '',
    postalCode: '',
    password: '',
    passwordConfirmation: '',
    acceptTerms: false,
  });
  const [referrerInfo, setReferrerInfo] = useState<{
    valid: boolean;
    enabled: boolean;
    referralCode?: string;
    referrerDisplay?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const queryRef = (searchParams.get('ref') || '').trim();
    if (queryRef) {
      setForm((prev) => (prev.referralCode ? prev : { ...prev, referralCode: queryRef }));
    }
  }, [searchParams]);

  useEffect(() => {
    const code = form.referralCode.trim();
    if (!code || code.length < 3) {
      setReferrerInfo(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      apiRequest<{ valid: boolean; enabled: boolean; referralCode?: string; referrerDisplay?: string }>(
        `/api/public/referral/${encodeURIComponent(code)}`
      )
        .then((res) => {
          if (!cancelled) setReferrerInfo(res);
        })
        .catch(() => {
          if (!cancelled) setReferrerInfo(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [form.referralCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      applyAuthSession(res);
      await refreshSession();
      navigate('/portal');
    } catch (err: any) {
      setError(err?.message || 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CorporateLayout>
      <div className="max-w-2xl mx-auto px-6 py-14">
        <div className="bg-white border border-[#E5E8EE] p-8 sm:p-10 space-y-6">
          <div className="space-y-1 border-b border-[#E5E8EE] pb-5">
            <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">Create Account</div>
            <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0B172A]">Sign Up</h1>
            <p className="text-sm text-[#4A5260]">
              Enter your account details below to register. Your shareholder account number is issued immediately.
            </p>
          </div>

          {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}

          {referrerInfo?.valid && (
            <div className="p-3 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348] flex items-center gap-2">
              <Share2 className="w-4 h-4 shrink-0" />
              <span>
                Referred by <strong>{referrerInfo.referrerDisplay}</strong>{' '}
                <span className="font-mono">({referrerInfo.referralCode})</span>
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Required Account Information */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">First Name *</label>
                <input
                  type="text"
                  required
                  autoComplete="given-name"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Last Name *</label>
                <input
                  type="text"
                  required
                  autoComplete="family-name"
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Email Address *</label>
                <input
                  type="email"
                  required
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Username *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={40}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username"
                  placeholder="e.g. john_smith"
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Password (min 6 chars) *</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Confirm Password *</label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={form.passwordConfirmation}
                    onChange={(e) => setForm({ ...form, passwordConfirmation: e.target.value })}
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                Referral Code <span className="font-normal text-[#8E99AA]">(Optional)</span>
              </label>
              <input
                type="text"
                maxLength={48}
                autoCapitalize="characters"
                autoCorrect="off"
                placeholder="Enter referral code if invited by an investor"
                value={form.referralCode}
                onChange={(e) => setForm({ ...form, referralCode: e.target.value })}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
              />
              {form.referralCode.trim().length >= 3 && referrerInfo && !referrerInfo.valid && (
                <p className="text-[11px] text-[#997837] mt-1">
                  Referral code not matched to an active investor account. You can leave this blank or check the code.
                </p>
              )}
            </div>

            {/* Optional Additional Profile Details */}
            <div className="border-t border-[#E5E8EE] pt-4">
              <button
                type="button"
                onClick={() => setShowOptional((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 py-2 text-left text-xs font-semibold text-[#0B172A] hover:text-[#997837] transition-colors cursor-pointer"
              >
                <span>
                  Additional Profile Details{' '}
                  <span className="font-normal text-[#4A5260]">(Optional — can be added later)</span>
                </span>
                {showOptional ? (
                  <ChevronUp className="w-4 h-4 text-[#4A5260] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#4A5260] shrink-0" />
                )}
              </button>

              {showOptional && (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Middle Name <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.middleName}
                        onChange={(e) => setForm({ ...form, middleName: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Telephone <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="tel"
                        value={form.telephone}
                        onChange={(e) => setForm({ ...form, telephone: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Date of Birth <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="date"
                        value={form.dateOfBirth}
                        onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Country of Residence <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.countryOfResidence}
                        onChange={(e) => setForm({ ...form, countryOfResidence: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Residential Address <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.residentialAddress}
                        onChange={(e) => setForm({ ...form, residentialAddress: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        City <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.city}
                        onChange={(e) => setForm({ ...form, city: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        State or Region <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.stateRegion}
                        onChange={(e) => setForm({ ...form, stateRegion: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">
                        Postal Code <span className="font-normal text-[#8E99AA]">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.postalCode}
                        onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
                        className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] focus:outline-none focus:border-[#0B172A]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-start gap-3 text-xs text-[#4A5260] pt-2">
              <input
                type="checkbox"
                required
                checked={form.acceptTerms}
                onChange={(e) => setForm({ ...form, acceptTerms: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                I confirm that the above details are accurate and I accept the RICHMOND-INV{' '}
                <Link to="/terms-conditions" className="text-[#0B172A] underline">
                  Terms & Conditions
                </Link>
                ,{' '}
                <Link to="/privacy-policy" className="text-[#0B172A] underline">
                  Privacy Policy
                </Link>
                , and{' '}
                <Link to="/investment-risk-disclosures" className="text-[#0B172A] underline">
                  Investment Risk Disclosures
                </Link>
                .
              </span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Creating Account...' : 'Sign Up'}
            </button>
          </form>

          <div className="text-xs text-[#4A5260] pt-3 border-t border-[#E5E8EE]">
            Already registered?{' '}
            <Link to="/login" className="text-[#0B172A] font-semibold hover:underline">
              Sign in to Investor Portal
            </Link>
          </div>
        </div>
      </div>
    </CorporateLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [previewToken, setPreviewToken] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setPreviewToken('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string; previewResetToken?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
      if (res.previewResetToken) setPreviewToken(res.previewResetToken);
    } catch (err: any) {
      setError(err?.message || 'Unable to process password reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CorporateLayout>
      <div className="max-w-md mx-auto px-6 py-16">
        <div className="bg-white border border-[#E5E8EE] p-8 space-y-6">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">Credential Recovery</div>
            <h1 className="font-serif text-3xl font-semibold text-[#0B172A]">Forgot Password</h1>
            <p className="text-xs text-[#4A5260]">
              Enter your registered email address to issue a time-limited password reset token.
            </p>
          </div>

          {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}
          {message && (
            <div className="p-3 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348] space-y-2">
              <p>{message}</p>
              {previewToken && (
                <div className="pt-2 border-t border-[#146348]/20">
                  <div className="font-semibold">Development Preview Reset Token:</div>
                  <div className="font-mono break-all mt-1">{previewToken}</div>
                  <Link
                    to={`/reset-password?token=${encodeURIComponent(previewToken)}`}
                    className="inline-block mt-2 underline font-semibold"
                  >
                    Proceed to Reset Password
                  </Link>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Registered Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542]"
            >
              {submitting ? 'Issuing Reset Token...' : 'Request Password Reset'}
            </button>
          </form>

          <div className="pt-4 border-t border-[#E5E8EE] flex justify-between text-xs">
            <Link to="/login" className="text-[#0B172A] hover:underline">
              Back to Sign In
            </Link>
            <Link to="/reset-password" className="text-[#0B172A] hover:underline">
              Have a reset token?
            </Link>
          </div>
        </div>
      </div>
    </CorporateLayout>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const params = new URLSearchParams(window.location.search);
  const [token, setToken] = useState(params.get('token') || '');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password, passwordConfirmation }),
      });
      setDone(true);
      setTimeout(() => navigate('/login'), 1500);
    } catch (err: any) {
      setError(err?.message || 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CorporateLayout>
      <div className="max-w-md mx-auto px-6 py-16">
        <div className="bg-white border border-[#E5E8EE] p-8 space-y-6">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">Security</div>
            <h1 className="font-serif text-3xl font-semibold text-[#0B172A]">Reset Password</h1>
          </div>

          {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}
          {done && (
            <div className="p-3 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348]">
              Password updated successfully. Redirecting to sign in...
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Reset Token</label>
              <input
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-[#D6DAE2] bg-[#FCFBF8]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">New Password (min 10 chars)</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C2026] mb-1.5">Confirm New Password</label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={10}
                  value={passwordConfirmation}
                  onChange={(e) => setPasswordConfirmation(e.target.value)}
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8]"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542]"
            >
              {submitting ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </CorporateLayout>
  );
}
