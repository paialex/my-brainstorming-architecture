import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ExternalLink,
  HeartHandshake,
  Shield,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { CardRecommendation, NbcCardId } from '../types/picker';

interface Step4RecommendationProps {
  recommendations: CardRecommendation[];
  selectedCardId: NbcCardId;
  onSelectCard: (cardId: NbcCardId) => void;
  onBack: () => void;
  onNext: () => void;
}

export function Step4Recommendation({
  recommendations,
  selectedCardId,
  onSelectCard,
  onBack,
  onNext,
}: Step4RecommendationProps) {
  const topRecommendation = recommendations[0];
  const activeRec =
    recommendations.find((r) => r.card.id === selectedCardId) ?? topRecommendation;
  const comparisonCards = recommendations
    .filter((r) => r.card.id !== activeRec.card.id)
    .slice(0, 2);
  const isTopMatch = activeRec.card.id === topRecommendation.card.id;

  return (
    <section className="animate-step-enter space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#E41C23]">
          Step 4 of 6 · Personalized Recommendation
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-[#1D252C] sm:text-3xl">
          {isTopMatch
            ? `We recommend the ${activeRec.card.shortName} Mastercard`
            : `Selected: ${activeRec.card.shortName} Mastercard`}
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5560]">
          Scored across all 5 National Bank personal Mastercards based on your profile and preferences.
        </p>
      </div>

      {/* Hero Selected Card Showcase */}
      <div
        data-testid="hero-recommendation"
        data-card-id={activeRec.card.id}
        className="overflow-hidden rounded-3xl border-2 border-[#E41C23] bg-white shadow-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#1D252C] px-6 py-3 text-white">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#E41C23]" />
            <span className="text-xs font-bold uppercase tracking-wider">
              {isTopMatch ? 'Best Personal Match' : 'Your Selected Card'}
            </span>
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium">
              {activeRec.card.badge}
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-full bg-[#E41C23] px-3 py-1 text-xs font-bold">
            <Sparkles className="h-3.5 w-3.5" />
            {activeRec.matchScore}% Match Score
          </div>
        </div>

        <div className="grid gap-6 p-6 lg:grid-cols-12 lg:p-8">
          {/* Card Artwork + Official Link */}
          <div className="flex flex-col items-center justify-center rounded-2xl bg-[#F6F6F4] p-6 lg:col-span-5">
            <img
              src={activeRec.card.imagePath}
              alt={activeRec.card.name}
              className="h-44 w-auto max-w-full rounded-xl object-contain drop-shadow-md sm:h-48"
            />
            <div className="mt-4 text-center">
              <h2 className="text-lg font-extrabold text-[#1D252C]">
                {activeRec.card.name}
              </h2>
              <p className="mt-1 text-xs text-[#4A5560]">{activeRec.card.tagline}</p>
            </div>
            <a
              href={activeRec.card.officialUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#E41C23] hover:underline"
            >
              View official details on nbc.ca
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          {/* Details & Why Picked */}
          <div className="space-y-5 lg:col-span-7">
            {!activeRec.eligible && activeRec.eligibilityNote && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <span className="font-bold">Income threshold note: </span>
                  {activeRec.eligibilityNote}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-[#4A5560]">
                Why we picked this for you
              </h3>
              <ul className="mt-2.5 space-y-2">
                {activeRec.reasons.map((reason) => (
                  <li
                    key={reason}
                    className="flex items-start gap-2.5 text-sm text-[#1D252C]"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#E41C23]" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Estimated Annual Value Breakdown */}
            <div
              data-testid="value-estimate-box"
              className="rounded-2xl border border-[#E41C23]/25 bg-[#FFF8F8] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1D252C]">
                  <TrendingUp className="h-4 w-4 text-[#E41C23]" />
                  Estimated Annual Value
                </div>
                <span
                  data-testid="hero-net-value"
                  className="rounded-full bg-[#E41C23] px-3 py-0.5 text-xs font-extrabold text-white"
                >
                  Est. Net Value: ${activeRec.valueEstimate.netAnnualValueCad.toLocaleString('en-CA')} / yr
                </span>
              </div>
              <p className="mt-2 text-xs font-medium text-[#1D252C]">
                ~${activeRec.valueEstimate.annualRewardsCad.toLocaleString('en-CA')} rewards + $
                {activeRec.valueEstimate.annualPerksCad.toLocaleString('en-CA')} perks &amp; insurance − $
                {activeRec.valueEstimate.annualFeeCad.toLocaleString('en-CA')} fee
              </p>
              <p className="mt-1 text-[11px] text-[#56606A]">
                {activeRec.valueEstimate.redemptionNote}
              </p>
              {activeRec.valueEstimate.annualDonationCad !== undefined && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#FCE8E9] px-2.5 py-0.5 text-[11px] font-semibold text-[#B4141A]">
                  <HeartHandshake className="h-3.5 w-3.5" />
                  +${activeRec.valueEstimate.annualDonationCad.toLocaleString('en-CA')}/yr donated by NBC to Quebec Breast Cancer Foundation
                </div>
              )}
            </div>

            {/* Key Specs Grid */}
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E2E5E8] bg-[#F9FAFB] p-4 sm:grid-cols-4">
              <div>
                <div className="text-[11px] font-medium text-[#6B7680]">Annual Fee</div>
                <div className="mt-0.5 text-sm font-bold text-[#1D252C]">
                  {activeRec.card.annualFeeDisplay}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#6B7680]">Purchase APR</div>
                <div className="mt-0.5 text-sm font-bold text-[#1D252C]">
                  {activeRec.card.purchaseApr}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#6B7680]">Cash Advance</div>
                <div className="mt-0.5 text-sm font-bold text-[#1D252C]">
                  {activeRec.card.cashAdvanceApr}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#6B7680]">Extra Card</div>
                <div className="mt-0.5 text-sm font-bold text-[#1D252C]">
                  {activeRec.card.additionalCardFee}
                </div>
              </div>
            </div>

            {/* Earn Rates */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#4A5560]">
                Rewards & Earn Rates
              </h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {activeRec.card.earnRates.map((earn) => (
                  <div
                    key={earn.label}
                    className="rounded-xl border border-[#E2E5E8] bg-white px-3 py-2 text-xs"
                  >
                    <span className="font-bold text-[#E41C23]">{earn.rate}</span>{' '}
                    <span className="text-[#4A5560]">{earn.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Insurance & Perks */}
            <div className="flex items-start gap-2.5 rounded-xl bg-[#F6F6F4] p-3.5 text-xs text-[#4A5560]">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#1D252C]" />
              <div>
                <span className="font-semibold text-[#1D252C]">
                  Insurance & Perks:{' '}
                </span>
                {activeRec.card.insuranceSummary}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Runner-up Comparison Cards */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1D252C]">
            Compare strong runner-ups (click any card to switch)
          </h3>
          {!isTopMatch && (
            <button
              type="button"
              onClick={() => onSelectCard(topRecommendation.card.id)}
              className="text-xs font-semibold text-[#E41C23] hover:underline cursor-pointer"
            >
              Reset to Top Match ({topRecommendation.card.shortName})
            </button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {comparisonCards.map((rec) => (
            <button
              key={rec.card.id}
              type="button"
              onClick={() => onSelectCard(rec.card.id)}
              data-testid={`runner-up-${rec.card.id}`}
              className="group flex items-start gap-4 rounded-2xl border border-[#E2E5E8] bg-white p-4 text-left transition hover:border-[#E41C23] hover:shadow-sm cursor-pointer"
            >
              <img
                src={rec.card.imagePath}
                alt={rec.card.name}
                className="h-16 w-24 shrink-0 rounded-lg object-contain"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold text-[#1D252C]">
                    {rec.card.shortName}
                  </span>
                  <span className="shrink-0 rounded-full bg-[#F0F2F4] px-2.5 py-0.5 text-[11px] font-bold text-[#1D252C]">
                    {rec.matchScore}% Match
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#6B7680]">
                  {rec.card.annualFeeDisplay} · ~${rec.valueEstimate.netAnnualValueCad.toLocaleString('en-CA')}/yr est. net
                </p>
                <p className="mt-1.5 line-clamp-2 text-xs text-[#4A5560]">
                  {rec.reasons[0]}
                </p>
                <span className="mt-2 inline-block text-xs font-semibold text-[#E41C23] group-hover:underline">
                  Select this card →
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-[#D4D9DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#1D252C] transition hover:bg-[#F6F6F4] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Refine Preferences
        </button>
        <button
          type="button"
          onClick={onNext}
          data-testid="step4-next"
          className="inline-flex items-center gap-2 rounded-xl bg-[#E41C23] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B] cursor-pointer"
        >
          Continue with {activeRec.card.shortName}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}
