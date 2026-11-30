import {
  ArrowLeft,
  ArrowRight,
  BadgePercent,
  HeartHandshake,
  Plane,
  ShieldCheck,
} from 'lucide-react';
import {
  AnnualFeeComfort,
  CardPreferences,
  CardPriority,
  SpendingCategory,
  TravelFrequency,
} from '../types/picker';

const PRIORITIES: {
  value: CardPriority;
  title: string;
  subtitle: string;
  icon: typeof Plane;
}[] = [
  {
    value: 'travel_lounges',
    title: 'Travel Rewards & Lounges',
    subtitle: 'Advantage points, lounge access & trip protection',
    icon: Plane,
  },
  {
    value: 'everyday_cashback',
    title: 'Everyday Cashback',
    subtitle: 'Automatic cashback on daily purchases & gas',
    icon: BadgePercent,
  },
  {
    value: 'no_fee_build_credit',
    title: '$0 Annual Fee / Build Credit',
    subtitle: 'Simple, no-fee Mastercard to establish credit',
    icon: ShieldCheck,
  },
  {
    value: 'support_cause',
    title: 'Support a Cause',
    subtitle: 'Give back to the Quebec Breast Cancer Foundation (Allure)',
    icon: HeartHandshake,
  },
];

const TRAVEL_FREQUENCIES: { value: TravelFrequency; label: string; sub: string }[] = [
  { value: 'rarely', label: 'Rarely / Never', sub: 'Mostly domestic spending' },
  { value: 'occasional', label: '1–2 trips per year', sub: 'Occasional getaways' },
  { value: 'frequent', label: 'Frequent traveler', sub: '3+ trips per year' },
];

const SPENDING_CATEGORIES: { value: SpendingCategory; label: string }[] = [
  { value: 'groceries_restaurants', label: 'Groceries & Restaurants' },
  { value: 'online_gas', label: 'Online Shopping & Gas' },
  { value: 'travel_hotels', label: 'Travel & Hotels' },
  { value: 'recurring_bills', label: 'Recurring Bills' },
  { value: 'everyday_purchases', label: 'Everyday Purchases' },
];

const FEE_COMFORT_OPTIONS: {
  value: AnnualFeeComfort;
  label: string;
  hint: string;
}[] = [
  {
    value: 'zero_only',
    label: '$0 fee only',
    hint: 'Keep annual costs at zero',
  },
  {
    value: 'moderate_fee',
    label: 'Open to fee for stronger perks',
    hint: 'Balanced mid-tier annual fee',
  },
  {
    value: 'premium_perks',
    label: 'Premium travel perks & insurance',
    hint: 'High value offsets higher annual fee',
  },
];

interface Step3PreferencesProps {
  preferences: CardPreferences;
  onChange: (next: CardPreferences) => void;
  onBack: () => void;
  onNext: () => void;
}

export function Step3Preferences({
  preferences,
  onChange,
  onBack,
  onNext,
}: Step3PreferencesProps) {
  const toggleCategory = (cat: SpendingCategory) => {
    const exists = preferences.spendingCategories.includes(cat);
    const next = exists
      ? preferences.spendingCategories.filter((c) => c !== cat)
      : [...preferences.spendingCategories, cat];
    onChange({
      ...preferences,
      spendingCategories: next.length > 0 ? next : [cat],
    });
  };

  return (
    <section className="animate-step-enter space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#E41C23]">
          Step 3 of 6 · Your Card Preferences
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-[#1D252C] sm:text-3xl">
          How will you use your credit card?
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5560]">
          Share your rewards goals and top spending categories so we can score all 5 NBC cards.
        </p>
      </div>

      <div className="space-y-6 rounded-2xl border border-[#E2E5E8] bg-white p-5 shadow-sm sm:p-7">
        {/* Primary Priority */}
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Primary priority
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {PRIORITIES.map((item) => {
              const Icon = item.icon;
              const selected = preferences.primaryPriority === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, primaryPriority: item.value })
                  }
                  data-testid={`priority-${item.value}`}
                  className={`flex items-start gap-3.5 rounded-xl border p-4 text-left transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9]/70 ring-1 ring-[#E41C23]'
                      : 'border-[#E2E5E8] bg-white hover:border-[#B6BEC6]'
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                      selected
                        ? 'bg-[#E41C23] text-white'
                        : 'bg-[#F0F2F4] text-[#4A5560]'
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#1D252C]">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[#4A5560]">
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Travel Frequency */}
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Travel frequency
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            {TRAVEL_FREQUENCIES.map((freq) => {
              const selected = preferences.travelFrequency === freq.value;
              return (
                <button
                  key={freq.value}
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, travelFrequency: freq.value })
                  }
                  data-testid={`travel-${freq.value}`}
                  className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9]'
                      : 'border-[#E2E5E8] bg-white hover:border-[#B6BEC6]'
                  }`}
                >
                  <div
                    className={`text-sm font-bold ${
                      selected ? 'text-[#E41C23]' : 'text-[#1D252C]'
                    }`}
                  >
                    {freq.label}
                  </div>
                  <div className="mt-0.5 text-xs text-[#6B7680]">{freq.sub}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Top Spending Categories */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-sm font-semibold text-[#1D252C]">
              Top spending categories
            </label>
            <span className="text-xs text-[#6B7680]">Select all that apply</span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {SPENDING_CATEGORIES.map((cat) => {
              const selected = preferences.spendingCategories.includes(cat.value);
              return (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => toggleCategory(cat.value)}
                  data-testid={`spend-${cat.value}`}
                  className={`rounded-full border px-4 py-2 text-sm font-medium transition cursor-pointer ${
                    selected
                      ? 'border-[#1D252C] bg-[#1D252C] text-white shadow-xs'
                      : 'border-[#E2E5E8] bg-white text-[#1D252C] hover:border-[#B6BEC6]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Annual Fee Comfort */}
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Annual fee comfort
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            {FEE_COMFORT_OPTIONS.map((fee) => {
              const selected = preferences.annualFeeComfort === fee.value;
              return (
                <button
                  key={fee.value}
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, annualFeeComfort: fee.value })
                  }
                  data-testid={`fee-${fee.value}`}
                  className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9]'
                      : 'border-[#E2E5E8] bg-white hover:border-[#B6BEC6]'
                  }`}
                >
                  <div
                    className={`text-sm font-bold ${
                      selected ? 'text-[#E41C23]' : 'text-[#1D252C]'
                    }`}
                  >
                    {fee.label}
                  </div>
                  <div className="mt-0.5 text-xs text-[#6B7680]">{fee.hint}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-[#D4D9DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#1D252C] transition hover:bg-[#F6F6F4] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <button
          type="button"
          onClick={onNext}
          data-testid="step3-next"
          className="inline-flex items-center gap-2 rounded-xl bg-[#E41C23] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B] cursor-pointer"
        >
          See My Card Match
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}
