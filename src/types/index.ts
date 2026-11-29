export interface InvestorProfile {
  id: number;
  user_id: number;
  account_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  telephone: string | null;
  date_of_birth: string | null;
  country_of_residence: string | null;
  residential_address: string | null;
  city: string | null;
  state_region: string | null;
  postal_code: string | null;
  kyc_status: 'not_submitted' | 'submitted' | 'under_review' | 'additional_info_required' | 'approved' | 'rejected';
  cash_balance?: number;
  referral_code?: string | null;
  referred_by_user_id?: number | null;
  withdrawal_wallet_method?: string | null;
  withdrawal_wallet_network?: string | null;
  withdrawal_wallet_address?: string | null;
  terms_accepted_at: string;
  privacy_accepted_at: string;
}

export interface AuthUser {
  id: number;
  email: string;
  username?: string | null;
  accountType: 'investor' | 'admin';
  accountStatus: string;
  roleSlug: string;
  roleName: string;
  permissions: string[];
  profile: InvestorProfile | null;
}

export interface OfferingDocument {
  id: number;
  offering_id: number;
  title: string;
  document_type: string;
  original_filename: string | null;
  summary_notes: string | null;
  created_at: string;
}

export type PlanDurationUnit = 'month' | 'days' | 'hours' | 'daily';

export interface ShareOffering {
  id: number;
  reference_code: string;
  title: string;
  slug: string;
  sector: string;
  summary: string;
  description: string;
  currency: string;
  share_price: number;
  roi_percent?: number;
  duration_unit?: PlanDurationUnit;
  duration_value?: number;
  duration_months?: number;
  duration_days?: number;
  duration_hours?: number;
  min_amount?: number;
  max_amount?: number;
  min_quantity: number;
  max_quantity: number;
  total_authorized_quantity: number;
  available_quantity: number;
  opening_date: string;
  closing_date: string;
  status: 'draft' | 'published' | 'suspended' | 'closed';
  risk_disclosures: string;
  requires_kyc: boolean | number;
  documents?: OfferingDocument[];
}

export interface Announcement {
  id: number;
  slug: string;
  title: string;
  category: string;
  summary: string;
  body: string;
  is_published: boolean | number;
  published_at: string;
}

export interface FaqEntry {
  id: number;
  category: string;
  question: string;
  answer: string;
  sort_order: number;
}
