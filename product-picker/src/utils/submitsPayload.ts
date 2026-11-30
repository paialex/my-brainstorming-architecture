import {
  AiAgentOption,
  CardPreferences,
  CardRecommendation,
  ContactAndAgentInfo,
  SubmitsRequestPayload,
  UserProfile,
} from '../types/picker';

export function buildSubmitsPayload(params: {
  profile: UserProfile;
  preferences: CardPreferences;
  selectedRecommendation: CardRecommendation;
  isTopMatch: boolean;
  contact: ContactAndAgentInfo;
  agentOptions: AiAgentOption[];
}): SubmitsRequestPayload {
  const {
    profile,
    preferences,
    selectedRecommendation,
    isTopMatch,
    contact,
    agentOptions,
  } = params;

  const trimmedEmail = contact.clientEmail.trim();
  const trimmedPhone = contact.phone.trim();
  const trimmedCity = profile.city.trim();
  const selectedAgent = agentOptions.find((a) => a.id === contact.aiAgentPlatform);

  return {
    submit_type: 'product_picker',
    submit_subtype: 'credit_card',
    recaptcha_token: 'mock-valid-token',
    payload: {
      ...(trimmedEmail ? { client_email: trimmedEmail } : {}),
      ...(trimmedPhone ? { phone: trimmedPhone } : {}),
      newsletter_opt_in: contact.newsletterOptIn,
      recommended_card: {
        card_id: selectedRecommendation.card.id,
        card_name: selectedRecommendation.card.name,
        match_score: selectedRecommendation.matchScore,
        annual_fee: selectedRecommendation.card.annualFee,
        selected_by_user: !isTopMatch,
      },
      profile: {
        life_stage: profile.lifeStage,
        age_bracket: profile.ageBracket,
        ...(profile.gender ? { gender: profile.gender } : {}),
        province: profile.province,
        ...(trimmedCity ? { city: trimmedCity } : {}),
        income_bracket: profile.incomeBracket,
        household_income_150k_plus: profile.householdIncome150kPlus,
      },
      preferences: {
        primary_priority: preferences.primaryPriority,
        travel_frequency: preferences.travelFrequency,
        spending_categories: preferences.spendingCategories,
        annual_fee_comfort: preferences.annualFeeComfort,
      },
      ai_agent: contact.aiAgentEnabled
        ? {
            subscribed: true,
            platform: contact.aiAgentPlatform,
            platform_name: selectedAgent?.name ?? contact.aiAgentPlatform,
            agent_email: contact.aiAgentEmail.trim(),
          }
        : {
            subscribed: false,
          },
    },
  };
}
