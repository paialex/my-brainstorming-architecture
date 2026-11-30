import { useState } from 'react';
import {
  ArrowRight,
  Clock,
  CreditCard,
  Landmark,
  PiggyBank,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { ProductCategoryId } from '../types/picker';

interface CategoryTile {
  id: ProductCategoryId;
  title: string;
  subtitle: string;
  description: string;
  available: boolean;
  icon: typeof CreditCard;
}

const CATEGORIES: CategoryTile[] = [
  {
    id: 'credit_cards',
    title: 'Credit Cards',
    subtitle: 'Travel rewards, cashback & $0 fee',
    description:
      'Compare 5 National Bank Mastercards tailored to your income, travel habits, and everyday spending.',
    available: true,
    icon: CreditCard,
  },
  {
    id: 'savings',
    title: 'Savings Accounts',
    subtitle: 'High-interest & goal savings',
    description:
      'Grow your emergency fund or short-term goals with flexible, competitive daily interest rates.',
    available: false,
    icon: PiggyBank,
  },
  {
    id: 'chequing',
    title: 'Chequing Accounts',
    subtitle: 'Everyday banking & bundles',
    description:
      'Unlimited transactions, Interac e-Transfer, and multi-product fee rebates.',
    available: false,
    icon: Landmark,
  },
  {
    id: 'investing',
    title: 'Investing & TFSA',
    subtitle: 'NBDB, TFSA, RRSP & FHSA',
    description:
      'Zero-commission ETFs and stocks or guided portfolios built around your time horizon.',
    available: false,
    icon: TrendingUp,
  },
];

interface Step1CategoryProps {
  onStartCreditCards: () => void;
}

export function Step1Category({ onStartCreditCards }: Step1CategoryProps) {
  const [comingSoonCategory, setComingSoonCategory] = useState<CategoryTile | null>(null);

  return (
    <section className="animate-step-enter space-y-8">
      <div className="space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#FCE8E9] px-3.5 py-1 text-xs font-semibold text-[#E41C23]">
          <Sparkles className="h-3.5 w-3.5" />
          Personalized NBC Product Match in under 60 seconds
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-[#1D252C] sm:text-4xl">
          What financial product are you looking for today?
        </h1>
        <p className="max-w-2xl text-base text-[#4A5560]">
          Select a product category to get started. Our Credit Card advisor is live today —
          tell us a bit about your goals and we will match you with the right National Bank card.
        </p>
      </div>

      {comingSoonCategory && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border border-[#F3C6C8] bg-[#FFF8F8] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[#E41C23]" />
            <div>
              <p className="text-sm font-semibold text-[#1D252C]">
                {comingSoonCategory.title} Picker is coming soon
              </p>
              <p className="text-sm text-[#4A5560]">
                We are starting with Credit Cards for this release. Ready to find your ideal
                National Bank Mastercard now?
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onStartCreditCards}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#E41C23] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B] cursor-pointer"
          >
            Jump to Credit Cards
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {CATEGORIES.map((category) => {
          const Icon = category.icon;
          if (category.available) {
            return (
              <button
                key={category.id}
                type="button"
                onClick={onStartCreditCards}
                data-testid={`category-${category.id}`}
                className="group relative flex flex-col justify-between rounded-2xl border-2 border-[#E41C23] bg-white p-6 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E41C23] cursor-pointer"
              >
                <div>
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#FCE8E9] text-[#E41C23]">
                      <Icon className="h-6 w-6" />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E41C23] px-3 py-1 text-xs font-semibold text-white">
                      Available · Start Now
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-[#1D252C]">{category.title}</h2>
                  <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-[#E41C23]">
                    {category.subtitle}
                  </p>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#4A5560]">
                    {category.description}
                  </p>
                </div>

                <div className="mt-6 flex items-center gap-2 text-sm font-bold text-[#E41C23]">
                  Find my card
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </div>
              </button>
            );
          }

          return (
            <button
              key={category.id}
              type="button"
              onClick={() => setComingSoonCategory(category)}
              data-testid={`category-${category.id}`}
              className="flex flex-col justify-between rounded-2xl border border-[#E2E5E8] bg-white/80 p-6 text-left transition hover:border-[#C7CDD3] hover:bg-white cursor-pointer"
            >
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#F0F2F4] text-[#4A5560]">
                    <Icon className="h-6 w-6" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F2F4] px-3 py-1 text-xs font-semibold text-[#4A5560]">
                    Coming Soon
                  </span>
                </div>
                <h2 className="text-xl font-bold text-[#1D252C]">{category.title}</h2>
                <p className="mt-0.5 text-xs font-medium text-[#6B7680]">
                  {category.subtitle}
                </p>
                <p className="mt-2.5 text-sm leading-relaxed text-[#6B7680]">
                  {category.description}
                </p>
              </div>

              <div className="mt-6 text-xs font-semibold text-[#6B7680]">
                Preview — Click for details
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
