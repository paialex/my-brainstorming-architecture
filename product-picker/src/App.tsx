import { useMemo, useState } from 'react';
import { AI_AGENT_OPTIONS } from './data/aiAgents';
import { NBC_BRAND_ASSETS, NBC_CARDS } from './data/nbcCards';
import { recommendCards } from './engine/recommender';
import {
  CardPreferences,
  ContactAndAgentInfo,
  NbcCardId,
  SubmitsRequestPayload,
  SubmitsResponse,
  UserProfile,
} from './types/picker';
import { buildSubmitsPayload } from './utils/submitsPayload';
import { submitProductPickerRegistration } from './utils/submitClient';
import { StepHeader } from './components/StepHeader';
import { WizardProgress } from './components/WizardProgress';
import { Step1Category } from './components/Step1Category';
import { Step2Profile } from './components/Step2Profile';
import { Step3Preferences } from './components/Step3Preferences';
import { Step4Recommendation } from './components/Step4Recommendation';
import { Step5ContactAgent } from './components/Step5ContactAgent';
import { Step6Confirmation } from './components/Step6Confirmation';

export interface ProductPickerAppProps {
  showBrandHeader?: boolean;
  onSubmitPayload?: (
    payload: SubmitsRequestPayload
  ) => void | SubmitsResponse | Promise<void | SubmitsResponse>;
}

const INITIAL_PROFILE: UserProfile = {
  lifeStage: 'full_time',
  ageBracket: '25-34',
  gender: undefined,
  province: 'Quebec',
  city: '',
  incomeBracket: '50k_80k',
  householdIncome150kPlus: false,
};

const INITIAL_PREFERENCES: CardPreferences = {
  primaryPriority: 'travel_lounges',
  travelFrequency: 'occasional',
  spendingCategories: ['groceries_restaurants', 'everyday_purchases'],
  annualFeeComfort: 'moderate_fee',
};

const INITIAL_CONTACT: ContactAndAgentInfo = {
  clientEmail: '',
  phone: '',
  newsletterOptIn: true,
  aiAgentEnabled: false,
  aiAgentPlatform: 'meta_muse',
  aiAgentEmail: '',
};

export default function App({
  showBrandHeader = true,
  onSubmitPayload,
}: ProductPickerAppProps) {
  const [step, setStep] = useState<number>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<number>(1);
  const [profile, setProfile] = useState<UserProfile>(INITIAL_PROFILE);
  const [preferences, setPreferences] = useState<CardPreferences>(INITIAL_PREFERENCES);
  const [userSelectedCardId, setUserSelectedCardId] = useState<NbcCardId | null>(null);
  const [contact, setContact] = useState<ContactAndAgentInfo>(INITIAL_CONTACT);
  const [confirmationNumber, setConfirmationNumber] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const recommendations = useMemo(
    () => recommendCards(profile, preferences, NBC_CARDS),
    [profile, preferences]
  );

  const topCardId = recommendations[0]?.card.id ?? 'platinum';
  const activeCardId = userSelectedCardId ?? topCardId;
  const selectedRecommendation =
    recommendations.find((r) => r.card.id === activeCardId) ?? recommendations[0];

  const goToStep = (nextStep: number) => {
    setStep(nextStep);
    setMaxReachedStep((prev) => Math.max(prev, nextStep));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleProfileChange = (nextProfile: UserProfile) => {
    setProfile(nextProfile);
    setUserSelectedCardId(null);
  };

  const handlePreferencesChange = (nextPrefs: CardPreferences) => {
    setPreferences(nextPrefs);
    setUserSelectedCardId(null);
  };

  const handleStartOver = () => {
    setProfile(INITIAL_PROFILE);
    setPreferences(INITIAL_PREFERENCES);
    setUserSelectedCardId(null);
    setContact(INITIAL_CONTACT);
    setConfirmationNumber(null);
    setIsSubmitting(false);
    setSubmitError(null);
    setStep(1);
    setMaxReachedStep(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submitsPayload = useMemo(
    () =>
      buildSubmitsPayload({
        profile,
        preferences,
        selectedRecommendation,
        isTopMatch: selectedRecommendation.card.id === topCardId,
        contact,
        agentOptions: AI_AGENT_OPTIONS,
      }),
    [profile, preferences, selectedRecommendation, topCardId, contact]
  );

  const handleFinalSubmit = async () => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const response = await submitProductPickerRegistration(submitsPayload, {
        apiUrl: import.meta.env.VITE_SUBMITS_API_URL,
        onSubmitPayload,
      });
      setConfirmationNumber(response.submission_id);
      goToStep(6);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to complete registration right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#1D252C]">
      {showBrandHeader && (
        <StepHeader
          onLogoClick={() => setStep(1)}
          brand={NBC_BRAND_ASSETS}
        />
      )}

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        <WizardProgress
          currentStep={step}
          maxReachedStep={maxReachedStep}
          onStepSelect={(target) => setStep(target)}
        />

        {step === 1 && <Step1Category onStartCreditCards={() => goToStep(2)} />}

        {step === 2 && (
          <Step2Profile
            profile={profile}
            onChange={handleProfileChange}
            onBack={() => setStep(1)}
            onNext={() => goToStep(3)}
          />
        )}

        {step === 3 && (
          <Step3Preferences
            preferences={preferences}
            onChange={handlePreferencesChange}
            onBack={() => setStep(2)}
            onNext={() => goToStep(4)}
          />
        )}

        {step === 4 && (
          <Step4Recommendation
            recommendations={recommendations}
            selectedCardId={activeCardId}
            onSelectCard={(id) => setUserSelectedCardId(id)}
            onBack={() => setStep(3)}
            onNext={() => goToStep(5)}
          />
        )}

        {step === 5 && (
          <Step5ContactAgent
            selectedRecommendation={selectedRecommendation}
            contact={contact}
            agentOptions={AI_AGENT_OPTIONS}
            onChange={setContact}
            onBack={() => setStep(4)}
            onSubmit={handleFinalSubmit}
            isSubmitting={isSubmitting}
            submitError={submitError}
          />
        )}

        {step === 6 && (
          <Step6Confirmation
            selectedRecommendation={selectedRecommendation}
            contact={contact}
            agentOptions={AI_AGENT_OPTIONS}
            confirmationNumber={confirmationNumber}
            onStartOver={handleStartOver}
          />
        )}
      </main>

      <footer className="border-t border-[#E2E5E8] bg-white/70 py-5 text-center text-xs text-[#6B7680]">
        National Bank of Canada · Personal Banking
      </footer>
    </div>
  );
}
