import { ArrowLeft, ArrowRight, Info } from 'lucide-react';
import {
  AgeBracket,
  GenderOption,
  IncomeBracket,
  LifeStage,
  UserProfile,
} from '../types/picker';

const LIFE_STAGES: { value: LifeStage; label: string }[] = [
  { value: 'student', label: 'Student' },
  { value: 'full_time', label: 'Full-Time Employee' },
  { value: 'self_employed', label: 'Self-Employed / Freelancer' },
  { value: 'business_owner', label: 'Business Owner' },
  { value: 'retired', label: 'Retired' },
];

const AGE_BRACKETS: AgeBracket[] = ['18-24', '25-34', '35-49', '50-64', '65+'];

const GENDER_OPTIONS: { value: GenderOption; label: string }[] = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'non_binary', label: 'Non-binary' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

const PROVINCES: string[] = [
  'Quebec',
  'Ontario',
  'British Columbia',
  'Alberta',
  'Manitoba',
  'Saskatchewan',
  'Nova Scotia',
  'New Brunswick',
  'Newfoundland and Labrador',
  'Prince Edward Island',
  'Yukon',
  'Northwest Territories',
  'Nunavut',
];

const INCOME_BRACKETS: { value: IncomeBracket; label: string; hint: string }[] = [
  { value: 'under_25k', label: 'Under $25k', hint: 'Student / starter' },
  { value: '25k_50k', label: '$25k–$50k', hint: 'Early career' },
  { value: '50k_80k', label: '$50k–$80k', hint: 'Mid-tier' },
  { value: '80k_120k', label: '$80k–$120k', hint: 'World Elite eligible' },
  { value: '120k_plus', label: '$120k+', hint: 'World Elite eligible' },
];

interface Step2ProfileProps {
  profile: UserProfile;
  onChange: (next: UserProfile) => void;
  onBack: () => void;
  onNext: () => void;
}

export function Step2Profile({
  profile,
  onChange,
  onBack,
  onNext,
}: Step2ProfileProps) {
  const update = <K extends keyof UserProfile>(key: K, val: UserProfile[K]) => {
    onChange({ ...profile, [key]: val });
  };

  return (
    <section className="animate-step-enter space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#E41C23]">
          Step 2 of 6 · Credit Card Advisor
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-[#1D252C] sm:text-3xl">
          Tell us a little about yourself
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5560]">
          This helps verify income eligibility and tailor card options to your stage of life.
        </p>
      </div>

      <div className="space-y-6 rounded-2xl border border-[#E2E5E8] bg-white p-5 shadow-sm sm:p-7">
        {/* Life stage */}
        <div className="space-y-2.5">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Life stage / status
          </label>
          <div className="flex flex-wrap gap-2.5">
            {LIFE_STAGES.map((item) => {
              const selected = profile.lifeStage === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => update('lifeStage', item.value)}
                  data-testid={`lifestage-${item.value}`}
                  className={`rounded-xl border px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9] font-semibold text-[#E41C23]'
                      : 'border-[#E2E5E8] bg-white text-[#1D252C] hover:border-[#B6BEC6]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Age bracket */}
        <div className="space-y-2.5">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Age bracket
          </label>
          <div className="flex flex-wrap gap-2.5">
            {AGE_BRACKETS.map((bracket) => {
              const selected = profile.ageBracket === bracket;
              return (
                <button
                  key={bracket}
                  type="button"
                  onClick={() => update('ageBracket', bracket)}
                  data-testid={`age-${bracket}`}
                  className={`rounded-xl border px-4 py-2 text-sm font-medium transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9] font-semibold text-[#E41C23]'
                      : 'border-[#E2E5E8] bg-white text-[#1D252C] hover:border-[#B6BEC6]'
                  }`}
                >
                  {bracket}
                </button>
              );
            })}
          </div>
        </div>

        {/* Gender (optional) */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <label className="text-sm font-semibold text-[#1D252C]">Gender</label>
            <span className="rounded-md bg-[#F0F2F4] px-2 py-0.5 text-[11px] font-medium text-[#6B7680]">
              Optional
            </span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {GENDER_OPTIONS.map((option) => {
              const selected = profile.gender === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() =>
                    update('gender', selected ? undefined : option.value)
                  }
                  className={`rounded-xl border px-3.5 py-2 text-sm font-medium transition cursor-pointer ${
                    selected
                      ? 'border-[#1D252C] bg-[#1D252C] text-white'
                      : 'border-[#E2E5E8] bg-white text-[#4A5560] hover:border-[#B6BEC6]'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Location */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="province-select"
              className="block text-sm font-semibold text-[#1D252C]"
            >
              Province or Territory
            </label>
            <select
              id="province-select"
              value={profile.province}
              onChange={(e) => update('province', e.target.value)}
              className="w-full rounded-xl border border-[#D4D9DF] bg-white px-3.5 py-2.5 text-sm text-[#1D252C] focus:border-[#E41C23] focus:outline-none focus:ring-2 focus:ring-[#E41C23]/20"
            >
              {PROVINCES.map((prov) => (
                <option key={prov} value={prov}>
                  {prov}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="city-input"
              className="flex items-center gap-2 text-sm font-semibold text-[#1D252C]"
            >
              City
              <span className="rounded-md bg-[#F0F2F4] px-2 py-0.5 text-[11px] font-medium text-[#6B7680]">
                Optional
              </span>
            </label>
            <input
              id="city-input"
              type="text"
              value={profile.city}
              onChange={(e) => update('city', e.target.value)}
              placeholder="e.g., Montreal"
              className="w-full rounded-xl border border-[#D4D9DF] bg-white px-3.5 py-2.5 text-sm text-[#1D252C] placeholder:text-[#9AA3AC] focus:border-[#E41C23] focus:outline-none focus:ring-2 focus:ring-[#E41C23]/20"
            />
          </div>
        </div>

        {/* Income */}
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-[#1D252C]">
            Approximate Annual Personal Income
          </label>
          <div className="grid gap-2.5 sm:grid-cols-5">
            {INCOME_BRACKETS.map((item) => {
              const selected = profile.incomeBracket === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => update('incomeBracket', item.value)}
                  data-testid={`income-${item.value}`}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition cursor-pointer ${
                    selected
                      ? 'border-[#E41C23] bg-[#FCE8E9]'
                      : 'border-[#E2E5E8] bg-white hover:border-[#B6BEC6]'
                  }`}
                >
                  <span
                    className={`text-sm font-bold ${
                      selected ? 'text-[#E41C23]' : 'text-[#1D252C]'
                    }`}
                  >
                    {item.label}
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#6B7680]">{item.hint}</span>
                </button>
              );
            })}
          </div>

          <label className="mt-2 flex items-start gap-3 rounded-xl border border-[#E2E5E8] bg-[#F9FAFB] p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={profile.householdIncome150kPlus}
              onChange={(e) => update('householdIncome150kPlus', e.target.checked)}
              data-testid="household-150k-toggle"
              className="mt-0.5 h-4 w-4 rounded border-[#B6BEC6] accent-[#E41C23]"
            />
            <div className="text-sm">
              <span className="font-semibold text-[#1D252C]">
                Combined household income is $150,000 or more
              </span>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#6B7680]">
                <Info className="h-3.5 w-3.5 shrink-0 text-[#4A5560]" />
                Qualifies you for National Bank World Elite Mastercard even if personal
                income is under $80,000.
              </p>
            </div>
          </label>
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
          data-testid="step2-next"
          className="inline-flex items-center gap-2 rounded-xl bg-[#E41C23] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B] cursor-pointer"
        >
          Continue to Preferences
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}
