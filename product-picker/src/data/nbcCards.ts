import { NbcBrandAssets, NbcCard } from '../types/picker';

/**
 * Verified National Bank of Canada (nbc.ca) brand tokens & official logo asset.
 * Primary red (#E41C23) verified from nbc.ca live theme stylesheet; logo SVG
 * downloaded directly from nbc.ca/content/dam/bnc/commun/logo/logo-nbc-155x50.svg.
 */
export const NBC_BRAND_ASSETS: NbcBrandAssets = {
  logoPath: '/assets/nbc/nbc-logo.svg',
  logoAlt: 'National Bank of Canada',
  primaryRed: '#E41C23',
  charcoal: '#1D252C',
};

/**
 * Additional NBC brand palette & typography tokens observed on nbc.ca.
 */
export const NBC_BRAND_TOKENS = {
  primaryRed: '#E41C23',
  logoRed: '#DD1F26',
  deepNavy: '#00314D',
  charcoal: '#1D252C',
  darkText: '#303030',
  mutedText: '#565656',
  borderGray: '#E1E1E1',
  surfaceLight: '#F5F5F5',
  fontStack: '"Gilroy-Regular", "Helvetica Neue", Arial, sans-serif',
} as const;

/**
 * Official National Bank of Canada personal Mastercard lineup verified against
 * https://www.nbc.ca/personal/mastercard-credit-cards.html and individual product pages.
 * (Note: nbc.ca also offers World, Syncro low-rate 8.90%, and MC1 no-frills cards.)
 */
export const NBC_CARDS: NbcCard[] = [
  {
    id: 'world_elite',
    name: 'National Bank World Elite® Mastercard®',
    shortName: 'World Elite',
    tagline:
      'Up to 5 points per dollar spent, $150 annual travel fee refunds, and Montreal-Trudeau lounge access.',
    badge: 'Flagship Travel & Perks',
    imagePath: '/assets/nbc/world-elite.png',
    officialUrl: 'https://www.nbc.ca/personal/mastercard-credit-cards/world-elite.html',
    annualFee: 150,
    annualFeeDisplay: '$150 / year',
    additionalCardFee: '$50 / year',
    purchaseApr: '20.99%',
    cashAdvanceApr: '22.49%',
    minPersonalIncome: 80000,
    minHouseholdIncome: 150000,
    incomeRequirementNote:
      'Minimum $80,000 personal income or $150,000 household income required.',
    studentEligible: false,
    rewardsType: 'points',
    earnRates: [
      {
        label: 'Groceries & restaurants (first $2,500/mo total spend, then 2 pts)',
        rate: '5 pts / $1',
      },
      {
        label: 'Gas & EV charging, recurring bills & À la carte Travel',
        rate: '2 pts / $1',
      },
      {
        label: 'All other eligible purchases',
        rate: '1 pt / $1',
      },
    ],
    highlights: [
      'Up to $150/year in travel expense refunds (seat selection, baggage, airport parking)',
      'Complimentary access to the National Bank Lounge at Montréal-Trudeau Airport',
      'Comprehensive travel insurance (medical, trip cancellation, car rental) up to 60 days',
      'Up to $1,000 mobile device insurance & triple manufacturer warranty (up to 2 extra years)',
    ],
    insuranceSummary:
      'Travel insurance up to 60 days (medical, cancellation/interruption, flight delay, rental car) + $1,000 mobile device coverage & 180-day purchase protection.',
    idealFor: [
      'Frequent flyers & international travelers',
      'Households spending $2,000+/mo on dining & groceries',
      'Clients seeking airport lounge & premium coverage',
    ],
    accentColor: '#1D252C',
  },
  {
    id: 'platinum',
    name: 'National Bank Platinum® Mastercard®',
    shortName: 'Platinum',
    tagline:
      'Up to 2 points per dollar spent with À la carte Rewards and 10-day travel insurance — no income hurdle.',
    badge: 'Balanced Travel & Points',
    imagePath: '/assets/nbc/platinum.png',
    officialUrl: 'https://www.nbc.ca/personal/mastercard-credit-cards/platinum.html',
    annualFee: 70,
    annualFeeDisplay: '$70 / year',
    additionalCardFee: '$35 / year',
    purchaseApr: '20.99%',
    cashAdvanceApr: '22.49%',
    minPersonalIncome: null,
    minHouseholdIncome: null,
    incomeRequirementNote: 'No minimum annual income required.',
    studentEligible: true,
    rewardsType: 'points',
    earnRates: [
      {
        label: 'Groceries & restaurants (first $1,000/mo total spend, then 1.5 pts)',
        rate: '2 pts / $1',
      },
      {
        label: 'Gas & EV charging, recurring bills & À la carte Travel',
        rate: '1.5 pts / $1',
      },
      {
        label: 'All other eligible purchases',
        rate: '1 pt / $1.50',
      },
    ],
    highlights: [
      'Travel insurance for trips of 10 days or less (medical, cancellation, interruption, car rental)',
      'Flexible À la carte Rewards points for travel, gift cards, merchandise & statement credits',
      'Up to $1,000 mobile device insurance for accidental breakage, loss, or theft',
      '180-day purchase protection & triple manufacturer warranty (up to 2 extra years)',
    ],
    insuranceSummary:
      'Travel insurance for trips up to 10 days + up to $1,000 mobile device insurance & 180-day purchase protection.',
    idealFor: [
      'Occasional travelers taking 1–2 trips per year',
      'Professionals wanting travel coverage without an $80k income threshold',
      'Everyday dining, grocery & recurring bill spenders',
    ],
    accentColor: '#425865',
  },
  {
    id: 'echo',
    name: 'National Bank ECHO® Cashback Mastercard®',
    shortName: 'ECHO Cashback',
    tagline:
      'Earn 1.5% cashback on gas, groceries, and online purchases plus unlimited 1% on everything else.',
    badge: 'Top Everyday Cashback',
    imagePath: '/assets/nbc/echo.png',
    officialUrl: 'https://www.nbc.ca/personal/mastercard-credit-cards/echo.html',
    annualFee: 30,
    annualFeeDisplay: '$30 / year',
    additionalCardFee: '$0',
    purchaseApr: '20.99%',
    cashAdvanceApr: '22.49%',
    minPersonalIncome: null,
    minHouseholdIncome: null,
    incomeRequirementNote: 'No minimum annual income required.',
    studentEligible: true,
    rewardsType: 'cashback',
    earnRates: [
      {
        label: 'Gas, groceries & eligible online purchases (first $25,000/yr, then 1%)',
        rate: '1.5% cashback',
      },
      {
        label: 'All other eligible purchases (unlimited)',
        rate: '1.0% cashback',
      },
    ],
    highlights: [
      'Strong 1.5% earn rate tailored to online shopping, gas stations & grocery runs',
      'Redeem cashback directly to your card balance starting at just $10 earned',
      '$0 fee for an additional authorized card & no minimum income requirement',
      '90-day purchase insurance & double manufacturer warranty (up to 1 extra year)',
    ],
    insuranceSummary:
      '90-day purchase protection against theft or damage, double manufacturer warranty (up to 1 extra year), and Zero Liability.',
    idealFor: [
      'Online shoppers & daily commuters',
      'Households prioritizing simple statement cashback over points',
      'Cardholders adding a $0-fee partner card',
    ],
    accentColor: '#E41C23',
  },
  {
    id: 'mycredit',
    name: 'National Bank mycredit™ Mastercard®',
    shortName: 'mycredit',
    tagline:
      '$0 annual fee card with up to 1% cashback on dining & recurring payments plus free mobile protection.',
    badge: '$0 Fee & Student Pick',
    imagePath: '/assets/nbc/mycredit.png',
    officialUrl: 'https://www.nbc.ca/personal/mastercard-credit-cards/my-credit.html',
    annualFee: 0,
    annualFeeDisplay: '$0 / year',
    additionalCardFee: '$0',
    purchaseApr: '20.99%',
    cashAdvanceApr: '22.49%',
    minPersonalIncome: null,
    minHouseholdIncome: null,
    incomeRequirementNote: 'No minimum annual income required — student friendly.',
    studentEligible: true,
    rewardsType: 'low_fee',
    earnRates: [
      {
        label: 'Restaurants & recurring pre-authorized payments',
        rate: '1.0% cashback',
      },
      {
        label: 'All other eligible purchases',
        rate: '0.5% cashback',
      },
    ],
    highlights: [
      '$0 annual fee & $0 additional card fee — great for students and building credit',
      'Cashback automatically credited to your card balance on every monthly statement',
      'Exclusive mobile device protection against theft or damage for up to 2 years',
      '90-day purchase protection & double manufacturer warranty (up to 1 extra year)',
    ],
    insuranceSummary:
      'Mobile device protection (up to 2 years), 90-day purchase protection, and double manufacturer warranty (up to 1 extra year).',
    idealFor: [
      'Students & first-time credit card applicants',
      'Anyone seeking $0 annual fee with automatic cashback',
      'Mobile-first spenders with recurring subscriptions',
    ],
    accentColor: '#00314D',
  },
  {
    id: 'allure',
    name: 'National Bank Allure® Mastercard®',
    shortName: 'Allure',
    tagline:
      '$0 annual fee card that earns annual cashback while supporting the Quebec Breast Cancer Foundation.',
    badge: 'Support a Cause ($0 Fee)',
    imagePath: '/assets/nbc/allure.png',
    officialUrl: 'https://www.nbc.ca/personal/mastercard-credit-cards/allure.html',
    annualFee: 0,
    annualFeeDisplay: '$0 / year',
    additionalCardFee: '$0',
    purchaseApr: '20.99%',
    cashAdvanceApr: '22.49%',
    minPersonalIncome: null,
    minHouseholdIncome: null,
    incomeRequirementNote: 'No minimum annual income required.',
    studentEligible: true,
    rewardsType: 'cause',
    earnRates: [
      {
        label: 'All eligible online & in-store purchases (1,000 pts = $10 annual cashback)',
        rate: '1 pt / $2 (0.5%)',
      },
      {
        label: 'NBC contribution to Quebec Breast Cancer Foundation',
        rate: 'Up to 1% donated',
      },
    ],
    highlights: [
      '$0 annual fee — automatic cashback credit applied once per year',
      'Supports the Quebec Breast Cancer Foundation at no extra cost ($10M+ donated since 2005)',
      'Special offers and discounts at fashion, lifestyle, and wellness partners',
      '90-day purchase protection & double manufacturer warranty (up to 1 extra year)',
    ],
    insuranceSummary:
      '90-day purchase protection, double manufacturer warranty (up to 1 extra year), and Zero Liability.',
    idealFor: [
      'Cardholders who want purchases to support a meaningful cause',
      '$0-annual-fee shoppers wanting effortless annual cashback',
      'Fashion & wellness partner perk seekers',
    ],
    accentColor: '#B81D5E',
  },
];
