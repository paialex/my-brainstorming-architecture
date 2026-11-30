import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendCards, isEligibleForCard } from '../src/engine/recommender';
import { NBC_CARDS } from '../src/data/nbcCards';
import { AI_AGENT_OPTIONS } from '../src/data/aiAgents';
import {
  validateContactAndAgent,
  hasValidationErrors,
  isValidEmail,
  isValidPhone,
} from '../src/utils/validation';
import { buildSubmitsPayload } from '../src/utils/submitsPayload';
import {
  generateLocalSubmissionId,
  submitProductPickerRegistration,
} from '../src/utils/submitClient';
import type {
  CardPreferences,
  ContactAndAgentInfo,
  UserProfile,
} from '../src/types/picker';

test('Persona 1: Student seeking $0 fee & credit building -> mycredit', () => {
  const profile: UserProfile = {
    lifeStage: 'student',
    ageBracket: '18-24',
    province: 'Quebec',
    city: 'Montreal',
    incomeBracket: 'under_25k',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'no_fee_build_credit',
    travelFrequency: 'rarely',
    spendingCategories: ['groceries_restaurants', 'recurring_bills'],
    annualFeeComfort: 'zero_only',
  };

  const results = recommendCards(profile, prefs, NBC_CARDS);
  assert.equal(results.length, 5);
  assert.equal(results[0].card.id, 'mycredit');
  assert.equal(results[0].eligible, true);
  assert.equal(results[0].card.annualFee, 0);

  const worldElite = results.find((r) => r.card.id === 'world_elite');
  assert.ok(worldElite);
  assert.equal(worldElite.eligible, false);
});

test('Persona 2: High-income frequent traveler -> World Elite (personal & household paths)', () => {
  const highPersonalProfile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Quebec City',
    incomeBracket: '120k_plus',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'travel_lounges',
    travelFrequency: 'frequent',
    spendingCategories: ['groceries_restaurants', 'travel_hotels'],
    annualFeeComfort: 'premium_perks',
  };

  const results = recommendCards(highPersonalProfile, prefs, NBC_CARDS);
  assert.equal(results[0].card.id, 'world_elite');
  assert.equal(results[0].eligible, true);

  // Also eligible via $150k+ household income even when personal income is $50k-$80k
  const householdEligibleProfile: UserProfile = {
    ...highPersonalProfile,
    incomeBracket: '50k_80k',
    householdIncome150kPlus: true,
  };
  const weCard = NBC_CARDS.find((c) => c.id === 'world_elite')!;
  assert.equal(isEligibleForCard(weCard, householdEligibleProfile).eligible, true);
  const householdResults = recommendCards(householdEligibleProfile, prefs, NBC_CARDS);
  assert.equal(householdResults[0].card.id, 'world_elite');
});

test('Persona 3: Online & gas cashback shopper -> ECHO Cashback', () => {
  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '25-34',
    province: 'Ontario',
    city: 'Ottawa',
    incomeBracket: '50k_80k',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'everyday_cashback',
    travelFrequency: 'rarely',
    spendingCategories: ['online_gas', 'everyday_purchases'],
    annualFeeComfort: 'moderate_fee',
  };

  const results = recommendCards(profile, prefs, NBC_CARDS);
  assert.equal(results[0].card.id, 'echo');
  assert.equal(results[0].eligible, true);
});

test('Persona 4: Mid-income occasional traveler -> Platinum', () => {
  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '25-34',
    province: 'Quebec',
    city: 'Laval',
    incomeBracket: '50k_80k',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'travel_lounges',
    travelFrequency: 'occasional',
    spendingCategories: ['groceries_restaurants', 'travel_hotels'],
    annualFeeComfort: 'moderate_fee',
  };

  const results = recommendCards(profile, prefs, NBC_CARDS);
  assert.equal(results[0].card.id, 'platinum');
  assert.equal(results[0].eligible, true);

  const worldElite = results.find((r) => r.card.id === 'world_elite');
  assert.ok(worldElite);
  assert.equal(worldElite.eligible, false);
});

test('Persona 5: Cause-oriented $0 fee shopper -> Allure', () => {
  const profile: UserProfile = {
    lifeStage: 'self_employed',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Sherbrooke',
    incomeBracket: '50k_80k',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'support_cause',
    travelFrequency: 'rarely',
    spendingCategories: ['everyday_purchases', 'groceries_restaurants'],
    annualFeeComfort: 'zero_only',
  };

  const results = recommendCards(profile, prefs, NBC_CARDS);
  assert.equal(results[0].card.id, 'allure');
  assert.equal(results[0].eligible, true);
  assert.equal(results[0].card.annualFee, 0);
  assert.ok((results[0].valueEstimate.annualDonationCad ?? 0) > 0);
});

test('Persona 6 (User scenario): $120k+ / $150k+ household paying for everything with cashback -> World Elite beats ECHO', () => {
  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Montreal',
    incomeBracket: '120k_plus',
    householdIncome150kPlus: true,
  };

  const allCatsPrefs: CardPreferences = {
    primaryPriority: 'everyday_cashback',
    travelFrequency: 'occasional',
    spendingCategories: [
      'groceries_restaurants',
      'online_gas',
      'travel_hotels',
      'recurring_bills',
      'everyday_purchases',
    ],
    annualFeeComfort: 'moderate_fee',
  };

  const moderateResults = recommendCards(profile, allCatsPrefs, NBC_CARDS);
  const weMod = moderateResults.find((r) => r.card.id === 'world_elite')!;
  const echoMod = moderateResults.find((r) => r.card.id === 'echo')!;
  assert.equal(moderateResults[0].card.id, 'world_elite');
  assert.ok(weMod.valueEstimate.netAnnualValueCad > echoMod.valueEstimate.netAnnualValueCad);

  // Even when travelFrequency === 'rarely' and feeComfort === 'premium_perks'
  const rarelyPremiumResults = recommendCards(
    profile,
    {
      ...allCatsPrefs,
      travelFrequency: 'rarely',
      annualFeeComfort: 'premium_perks',
    },
    NBC_CARDS
  );
  assert.equal(rarelyPremiumResults[0].card.id, 'world_elite');
});

test('Persona 7: High-income strict $0 fee preference honors $0 card while showing World Elite net value', () => {
  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Montreal',
    incomeBracket: '120k_plus',
    householdIncome150kPlus: true,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'everyday_cashback',
    travelFrequency: 'occasional',
    spendingCategories: ['groceries_restaurants', 'everyday_purchases'],
    annualFeeComfort: 'zero_only',
  };

  const results = recommendCards(profile, prefs, NBC_CARDS);
  assert.equal(results[0].card.annualFee, 0);
  const worldElite = results.find((r) => r.card.id === 'world_elite')!;
  assert.equal(worldElite.eligible, true);
  assert.ok(worldElite.valueEstimate.netAnnualValueCad > results[0].valueEstimate.netAnnualValueCad);

  // Accounting integrity check across every recommendation
  for (const r of results) {
    assert.equal(
      r.valueEstimate.netAnnualValueCad,
      r.valueEstimate.annualRewardsCad +
        r.valueEstimate.annualPerksCad -
        r.valueEstimate.annualFeeCad
    );
  }
});

test('Validation: allows personal email/phone OR AI agent-only spam-free flow', () => {
  const baseContact: ContactAndAgentInfo = {
    clientEmail: '',
    phone: '',
    newsletterOptIn: true,
    aiAgentEnabled: false,
    aiAgentPlatform: 'meta_muse',
    aiAgentEmail: '',
  };

  // Both personal contact empty AND AI Agent disabled -> blocked
  const emptyErrs = validateContactAndAgent(baseContact);
  assert.equal(hasValidationErrors(emptyErrs), true);
  assert.ok(emptyErrs.contact);

  // Personal contact empty + AI Agent enabled with valid agent email -> ALLOWED (spam-free)
  const agentOnlyValidErrs = validateContactAndAgent({
    ...baseContact,
    aiAgentEnabled: true,
    aiAgentPlatform: 'meta_muse',
    aiAgentEmail: 'alex.agent@muse.ai',
  });
  assert.equal(hasValidationErrors(agentOnlyValidErrs), false);

  // Email only -> allowed
  const emailOnlyErrs = validateContactAndAgent({
    ...baseContact,
    clientEmail: 'alex.tremblay@example.com',
  });
  assert.equal(hasValidationErrors(emailOnlyErrs), false);

  // Phone only -> allowed
  const phoneOnlyErrs = validateContactAndAgent({
    ...baseContact,
    phone: '(514) 555-0192',
  });
  assert.equal(hasValidationErrors(phoneOnlyErrs), false);

  // Both valid + agent -> allowed
  const bothErrs = validateContactAndAgent({
    ...baseContact,
    clientEmail: 'alex@nbc-demo.ca',
    phone: '514-555-0192',
    aiAgentEnabled: true,
    aiAgentPlatform: 'openclaw',
    aiAgentEmail: 'claw@openclaw.ai',
  });
  assert.equal(hasValidationErrors(bothErrs), false);

  // Invalid email & short phone -> blocked
  const invalidFormatErrs = validateContactAndAgent({
    ...baseContact,
    clientEmail: 'not-an-email',
    phone: '12345',
  });
  assert.equal(hasValidationErrors(invalidFormatErrs), true);
  assert.ok(invalidFormatErrs.clientEmail);
  assert.ok(invalidFormatErrs.phone);
  assert.equal(isValidEmail('bad@email'), false);
  assert.equal(isValidPhone('514-555-0192'), true);

  // AI Agent enabled without email -> blocked (even when personal contact is empty)
  const agentMissingErrs = validateContactAndAgent({
    ...baseContact,
    aiAgentEnabled: true,
    aiAgentPlatform: 'openai_dots',
    aiAgentEmail: '',
  });
  assert.equal(hasValidationErrors(agentMissingErrs), true);
  assert.ok(agentMissingErrs.aiAgentEmail);
  assert.equal(agentMissingErrs.contact, undefined);

  // AI Agent enabled with invalid email -> blocked
  const agentBadErrs = validateContactAndAgent({
    ...baseContact,
    clientEmail: 'alex@example.com',
    aiAgentEnabled: true,
    aiAgentPlatform: 'openclaw',
    aiAgentEmail: 'claw@invalid',
  });
  assert.equal(hasValidationErrors(agentBadErrs), true);
  assert.ok(agentBadErrs.aiAgentEmail);
});

test('Payload builder conforms to submits-handler-spec.md structure', () => {
  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Montreal',
    incomeBracket: '120k_plus',
    householdIncome150kPlus: false,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'travel_lounges',
    travelFrequency: 'frequent',
    spendingCategories: ['groceries_restaurants', 'travel_hotels'],
    annualFeeComfort: 'premium_perks',
  };
  const recs = recommendCards(profile, prefs, NBC_CARDS);

  const payload = buildSubmitsPayload({
    profile,
    preferences: prefs,
    selectedRecommendation: recs[0],
    isTopMatch: true,
    contact: {
      clientEmail: 'alex@example.com',
      phone: '',
      newsletterOptIn: true,
      aiAgentEnabled: true,
      aiAgentPlatform: 'openclaw',
      aiAgentEmail: 'claw@openclaw.ai',
    },
    agentOptions: AI_AGENT_OPTIONS,
  });

  assert.equal(payload.submit_type, 'product_picker');
  assert.equal(payload.submit_subtype, 'credit_card');
  assert.equal(payload.recaptcha_token, 'mock-valid-token');
  assert.equal(payload.payload.client_email, 'alex@example.com');
  assert.equal(payload.payload.phone, undefined);
  assert.equal(payload.payload.recommended_card.card_id, 'world_elite');
  assert.equal(payload.payload.recommended_card.selected_by_user, false);
  assert.deepEqual(payload.payload.ai_agent, {
    subscribed: true,
    platform: 'openclaw',
    platform_name: 'OpenClaw',
    agent_email: 'claw@openclaw.ai',
  });

  // Also test AI-agent-only spam-free payload (personal email & phone omitted)
  const agentOnlyPayload = buildSubmitsPayload({
    profile,
    preferences: prefs,
    selectedRecommendation: recs[0],
    isTopMatch: true,
    contact: {
      clientEmail: '',
      phone: '',
      newsletterOptIn: true,
      aiAgentEnabled: true,
      aiAgentPlatform: 'meta_muse',
      aiAgentEmail: 'my-muse@muse.ai',
    },
    agentOptions: AI_AGENT_OPTIONS,
  });

  assert.equal(agentOnlyPayload.payload.client_email, undefined);
  assert.equal(agentOnlyPayload.payload.phone, undefined);
  assert.equal(agentOnlyPayload.payload.ai_agent.subscribed, true);
  assert.equal(agentOnlyPayload.payload.ai_agent.agent_email, 'my-muse@muse.ai');
});

test('Submit client generates nbc-<uuidv7> confirmation numbers and supports async callbacks', async () => {
  const uuidV7Regex =
    /^nbc-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  const localId = generateLocalSubmissionId();
  assert.match(localId, uuidV7Regex);

  const profile: UserProfile = {
    lifeStage: 'full_time',
    ageBracket: '35-49',
    province: 'Quebec',
    city: 'Montreal',
    incomeBracket: '120k_plus',
    householdIncome150kPlus: true,
  };
  const prefs: CardPreferences = {
    primaryPriority: 'travel_lounges',
    travelFrequency: 'frequent',
    spendingCategories: ['groceries_restaurants', 'travel_hotels'],
    annualFeeComfort: 'premium_perks',
  };
  const recs = recommendCards(profile, prefs, NBC_CARDS);
  const payload = buildSubmitsPayload({
    profile,
    preferences: prefs,
    selectedRecommendation: recs[0],
    isTopMatch: true,
    contact: {
      clientEmail: '',
      phone: '',
      newsletterOptIn: true,
      aiAgentEnabled: true,
      aiAgentPlatform: 'meta_muse',
      aiAgentEmail: 'agent@muse.ai',
    },
    agentOptions: AI_AGENT_OPTIONS,
  });

  // 1. Standalone local mode returns valid nbc-<uuidv7>
  const localResp = await submitProductPickerRegistration(payload, {
    simulatedDelayMs: 0,
  });
  assert.match(localResp.submission_id, uuidV7Regex);

  // 2. Custom callback returning backend submission_id preserves exact server ID
  const customResp = await submitProductPickerRegistration(payload, {
    onSubmitPayload: async () => ({
      submission_id: 'nbc-019a1234-5678-7abc-8def-1234567890ab',
      status: 'PENDING',
    }),
  });
  assert.equal(customResp.submission_id, 'nbc-019a1234-5678-7abc-8def-1234567890ab');
});
