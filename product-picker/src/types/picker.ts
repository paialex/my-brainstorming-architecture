export type ProductCategoryId = 'credit_cards' | 'savings' | 'chequing' | 'investing';

export type LifeStage =
  | 'student'
  | 'full_time'
  | 'self_employed'
  | 'business_owner'
  | 'retired';

export type AgeBracket = '18-24' | '25-34' | '35-49' | '50-64' | '65+';

export type GenderOption = 'female' | 'male' | 'non_binary' | 'prefer_not_to_say';

export type IncomeBracket =
  | 'under_25k'
  | '25k_50k'
  | '50k_80k'
  | '80k_120k'
  | '120k_plus';

export type CardPriority =
  | 'travel_lounges'
  | 'everyday_cashback'
  | 'no_fee_build_credit'
  | 'support_cause';

export type TravelFrequency = 'rarely' | 'occasional' | 'frequent';

export type SpendingCategory =
  | 'groceries_restaurants'
  | 'online_gas'
  | 'travel_hotels'
  | 'recurring_bills'
  | 'everyday_purchases';

export type AnnualFeeComfort = 'zero_only' | 'moderate_fee' | 'premium_perks';

export type NbcCardId =
  | 'world_elite'
  | 'platinum'
  | 'echo'
  | 'mycredit'
  | 'allure';

export interface EarnRateItem {
  label: string;
  rate: string;
}

export interface NbcCard {
  id: NbcCardId;
  name: string;
  shortName: string;
  tagline: string;
  badge: string;
  imagePath: string;
  officialUrl: string;
  annualFee: number;
  annualFeeDisplay: string;
  additionalCardFee: string;
  purchaseApr: string;
  cashAdvanceApr: string;
  minPersonalIncome: number | null;
  minHouseholdIncome: number | null;
  incomeRequirementNote: string;
  studentEligible: boolean;
  rewardsType: 'points' | 'cashback' | 'low_fee' | 'cause';
  earnRates: EarnRateItem[];
  highlights: string[];
  insuranceSummary: string;
  idealFor: string[];
  accentColor: string;
}

export interface NbcBrandAssets {
  logoPath: string;
  logoAlt: string;
  primaryRed: string;
  charcoal: string;
}

export type AiAgentPlatformId =
  | 'meta_muse'
  | 'openai_dots'
  | 'openclaw'
  | 'custom';

export interface AiAgentOption {
  id: AiAgentPlatformId;
  name: string;
  domainHint: string;
  placeholder: string;
  description: string;
  helperHint: string;
  logoPath: string;
}

export interface UserProfile {
  lifeStage: LifeStage;
  ageBracket: AgeBracket;
  gender?: GenderOption;
  province: string;
  city: string;
  incomeBracket: IncomeBracket;
  householdIncome150kPlus: boolean;
}

export interface CardPreferences {
  primaryPriority: CardPriority;
  travelFrequency: TravelFrequency;
  spendingCategories: SpendingCategory[];
  annualFeeComfort: AnnualFeeComfort;
}

export interface CardValueEstimate {
  estimatedMonthlySpendCad: number;
  annualRewardsCad: number;
  annualPerksCad: number;
  annualFeeCad: number;
  netAnnualValueCad: number;
  redemptionNote: string;
  annualDonationCad?: number;
}

export interface CardRecommendation {
  card: NbcCard;
  matchScore: number;
  eligible: boolean;
  eligibilityNote?: string;
  reasons: string[];
  valueEstimate: CardValueEstimate;
}

export interface ContactAndAgentInfo {
  clientEmail: string;
  phone: string;
  newsletterOptIn: boolean;
  aiAgentEnabled: boolean;
  aiAgentPlatform: AiAgentPlatformId;
  aiAgentEmail: string;
}

export interface SubmitsRequestPayload {
  submit_type: 'product_picker';
  submit_subtype: 'credit_card';
  recaptcha_token: string;
  payload: {
    client_email?: string;
    phone?: string;
    newsletter_opt_in: boolean;
    recommended_card: {
      card_id: NbcCardId;
      card_name: string;
      match_score: number;
      annual_fee: number;
      selected_by_user: boolean;
    };
    profile: {
      life_stage: LifeStage;
      age_bracket: AgeBracket;
      gender?: GenderOption;
      province: string;
      city?: string;
      income_bracket: IncomeBracket;
      household_income_150k_plus: boolean;
    };
    preferences: {
      primary_priority: CardPriority;
      travel_frequency: TravelFrequency;
      spending_categories: SpendingCategory[];
      annual_fee_comfort: AnnualFeeComfort;
    };
    ai_agent: {
      subscribed: boolean;
      platform?: AiAgentPlatformId;
      platform_name?: string;
      agent_email?: string;
    };
  };
}

export interface SubmitsResponse {
  submission_id: string;
  form_id?: string;
  status?: string;
  created_at?: string;
}
