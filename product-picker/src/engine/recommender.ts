import {
  CardPreferences,
  CardRecommendation,
  CardValueEstimate,
  IncomeBracket,
  NbcCard,
  SpendingCategory,
  UserProfile,
} from '../types/picker';

const INCOME_MIN_MAP: Record<IncomeBracket, number> = {
  under_25k: 0,
  '25k_50k': 25000,
  '50k_80k': 50000,
  '80k_120k': 80000,
  '120k_plus': 120000,
};

const BASE_MONTHLY_SPEND: Record<IncomeBracket, number> = {
  under_25k: 850,
  '25k_50k': 1500,
  '50k_80k': 2300,
  '80k_120k': 3400,
  '120k_plus': 4800,
};

interface MonthlySpendBreakdown {
  total: number;
  groceries: number;
  restaurants: number;
  online: number;
  gasEv: number;
  recurringBills: number;
  travel: number;
  everyday: number;
}

function getEstimatedPersonalIncome(bracket: IncomeBracket): number {
  return INCOME_MIN_MAP[bracket];
}

export function estimateMonthlySpend(profile: UserProfile): number {
  let spend = BASE_MONTHLY_SPEND[profile.incomeBracket];

  if (profile.householdIncome150kPlus) {
    spend = Math.max(spend, profile.incomeBracket === '120k_plus' ? 5500 : 4200);
  }

  if (profile.lifeStage === 'business_owner' || profile.lifeStage === 'self_employed') {
    spend = Math.round(spend * 1.12);
  }

  if (
    profile.lifeStage === 'student' &&
    (profile.incomeBracket === 'under_25k' || profile.incomeBracket === '25k_50k')
  ) {
    spend = Math.min(spend, 1100);
  }

  return spend;
}

function allocateMonthlySpend(
  monthlySpend: number,
  preferences: CardPreferences
): MonthlySpendBreakdown {
  const travelBase =
    preferences.travelFrequency === 'frequent'
      ? 0.2
      : preferences.travelFrequency === 'occasional'
      ? 0.12
      : 0.06;

  const weights: Record<SpendingCategory, number> = {
    groceries_restaurants: 0.3,
    online_gas: 0.22,
    recurring_bills: 0.16,
    travel_hotels: travelBase,
    everyday_purchases: 0.2,
  };

  for (const cat of preferences.spendingCategories) {
    weights[cat] += 0.18;
  }

  const totalWeight = Object.values(weights).reduce((sum, w) => sum + w, 0);
  const share = (cat: SpendingCategory) => (monthlySpend * weights[cat]) / totalWeight;

  const groceriesDining = share('groceries_restaurants');
  const onlineGas = share('online_gas');

  return {
    total: monthlySpend,
    groceries: groceriesDining * 0.6,
    restaurants: groceriesDining * 0.4,
    online: onlineGas * 0.55,
    gasEv: onlineGas * 0.45,
    recurringBills: share('recurring_bills'),
    travel: share('travel_hotels'),
    everyday: share('everyday_purchases'),
  };
}

function getAlaCartePointValue(preferences: CardPreferences): {
  valuePerPoint: number;
  note: string;
} {
  if (
    preferences.primaryPriority === 'travel_lounges' ||
    preferences.travelFrequency === 'frequent'
  ) {
    return {
      valuePerPoint: 0.01,
      note: 'Valued at 1.0¢/pt via À la carte Travel',
    };
  }
  if (preferences.travelFrequency === 'occasional') {
    return {
      valuePerPoint: 0.0092,
      note: 'Valued at ~0.92¢/pt (Travel & NBC Investments blend)',
    };
  }
  return {
    valuePerPoint: 0.0083,
    note: 'Valued at 0.83¢/pt redeemed to NBC RRSP/TFSA/FHSA',
  };
}

export function calculateCardValueEstimate(
  card: NbcCard,
  profile: UserProfile,
  preferences: CardPreferences
): CardValueEstimate {
  const monthlySpend = estimateMonthlySpend(profile);
  const annualSpend = monthlySpend * 12;
  const s = allocateMonthlySpend(monthlySpend, preferences);
  const alaCarte = getAlaCartePointValue(preferences);

  let annualRewardsCad = 0;
  let annualPerksCad = 0;
  let redemptionNote = '';
  let annualDonationCad: number | undefined;

  if (card.id === 'world_elite') {
    // 5 pts/$1 on groceries & restaurants applies within the first $2,500/mo gross spend, then 2 pts/$1
    const cappedRatio = Math.min(1, 2500 / monthlySpend);
    const groceriesDiningMonthly = s.groceries + s.restaurants;
    const bonusDiningPts = groceriesDiningMonthly * cappedRatio * 5;
    const overflowDiningPts = groceriesDiningMonthly * (1 - cappedRatio) * 2;
    const midTierPts = (s.gasEv + s.recurringBills + s.travel) * 2;
    const basePts = (s.online + s.everyday) * 1;
    const annualPts = (bonusDiningPts + overflowDiningPts + midTierPts + basePts) * 12;

    annualRewardsCad = Math.round(annualPts * alaCarte.valuePerPoint);

    const travelCredit =
      preferences.travelFrequency === 'frequent'
        ? 150
        : preferences.travelFrequency === 'occasional'
        ? 125
        : preferences.annualFeeComfort === 'premium_perks'
        ? 40
        : 0;
    const loungeValue =
      preferences.travelFrequency === 'frequent'
        ? 100
        : preferences.travelFrequency === 'occasional'
        ? 45
        : 0;
    const travelInsValue =
      preferences.travelFrequency === 'frequent'
        ? 160
        : preferences.travelFrequency === 'occasional'
        ? 90
        : 0;
    const mobileWarrantyValue = preferences.annualFeeComfort === 'premium_perks' ? 95 : 75;

    annualPerksCad = travelCredit + loungeValue + travelInsValue + mobileWarrantyValue;
    redemptionNote = `${alaCarte.note} · based on ~$${monthlySpend.toLocaleString('en-CA')}/mo spend`;
  } else if (card.id === 'platinum') {
    // 2 pts/$1 on groceries & dining within first $1,000/mo total gross spend, then 1.5 pts/$1
    const cappedRatio = Math.min(1, 1000 / monthlySpend);
    const groceriesDiningMonthly = s.groceries + s.restaurants;
    const bonusDiningPts = groceriesDiningMonthly * cappedRatio * 2;
    const overflowDiningPts = groceriesDiningMonthly * (1 - cappedRatio) * 1.5;
    const midTierPts = (s.gasEv + s.recurringBills + s.travel) * 1.5;
    const basePts = (s.online + s.everyday) * (1 / 1.5);
    const annualPts = (bonusDiningPts + overflowDiningPts + midTierPts + basePts) * 12;

    annualRewardsCad = Math.round(annualPts * alaCarte.valuePerPoint);

    const travelInsValue =
      preferences.travelFrequency === 'frequent'
        ? 90
        : preferences.travelFrequency === 'occasional'
        ? 75
        : 0;
    const mobileWarrantyValue = 70;

    annualPerksCad = travelInsValue + mobileWarrantyValue;
    redemptionNote = `${alaCarte.note} · based on ~$${monthlySpend.toLocaleString('en-CA')}/mo spend`;
  } else if (card.id === 'echo') {
    // 1.5% on gas, groceries & online capped at $25,000/yr combined, then 1.0%; 1.0% on all else
    const annualElevatedSpend = (s.groceries + s.gasEv + s.online) * 12;
    const cappedElevated = Math.min(annualElevatedSpend, 25000);
    const excessElevated = Math.max(0, annualElevatedSpend - 25000);
    const annualOtherSpend = (s.restaurants + s.recurringBills + s.travel + s.everyday) * 12;

    annualRewardsCad = Math.round(
      cappedElevated * 0.015 + excessElevated * 0.01 + annualOtherSpend * 0.01
    );
    annualPerksCad = 20; // 90-day purchase protection & double warranty
    redemptionNote = `Direct statement cashback (1.5% cap $25k/yr) · ~$${monthlySpend.toLocaleString('en-CA')}/mo spend`;
  } else if (card.id === 'mycredit') {
    const annualElevated = (s.restaurants + s.recurringBills) * 12;
    const annualOther = Math.max(0, annualSpend - annualElevated);

    annualRewardsCad = Math.round(annualElevated * 0.01 + annualOther * 0.005);
    annualPerksCad = 50; // 2-yr mobile device protection + 90-day purchase protection
    redemptionNote = `Automatic monthly cashback + 2-yr mobile protection · ~$${monthlySpend.toLocaleString('en-CA')}/mo spend`;
  } else {
    // Allure: 1 pt/$2 = 0.5% annual cashback + up to 1% NBC donation
    annualRewardsCad = Math.round(annualSpend * 0.005);
    annualPerksCad = 30; // Partner lifestyle perks + 90-day purchase protection
    annualDonationCad = Math.round(annualSpend * 0.01);
    redemptionNote = `Annual cashback + up to $${annualDonationCad}/yr donated by NBC · ~$${monthlySpend.toLocaleString('en-CA')}/mo spend`;
  }

  const netAnnualValueCad = annualRewardsCad + annualPerksCad - card.annualFee;

  return {
    estimatedMonthlySpendCad: monthlySpend,
    annualRewardsCad,
    annualPerksCad,
    annualFeeCad: card.annualFee,
    netAnnualValueCad,
    redemptionNote,
    ...(annualDonationCad !== undefined ? { annualDonationCad } : {}),
  };
}

export function isEligibleForCard(
  card: NbcCard,
  profile: UserProfile
): { eligible: boolean; note?: string } {
  const personalMin = getEstimatedPersonalIncome(profile.incomeBracket);

  if (card.minPersonalIncome === null && card.minHouseholdIncome === null) {
    return { eligible: true };
  }

  const meetsPersonal =
    card.minPersonalIncome !== null && personalMin >= card.minPersonalIncome;
  const meetsHousehold =
    card.minHouseholdIncome !== null &&
    profile.householdIncome150kPlus &&
    card.minHouseholdIncome <= 150000;

  if (meetsPersonal || meetsHousehold) {
    return { eligible: true };
  }

  return {
    eligible: false,
    note: card.incomeRequirementNote,
  };
}

function buildReasons(
  card: NbcCard,
  profile: UserProfile,
  prefs: CardPreferences,
  eligible: boolean,
  valueEstimate: CardValueEstimate
): string[] {
  const reasons: string[] = [];
  const netStr = `$${valueEstimate.netAnnualValueCad.toLocaleString('en-CA')}/yr`;

  if (card.id === 'world_elite') {
    if (eligible) {
      reasons.push(
        `Delivers an estimated ${netStr} net value after its $150 fee based on your spending profile.`
      );
    }
    if (prefs.primaryPriority === 'everyday_cashback') {
      reasons.push(
        '5 pts/$1 on groceries & dining plus 2 pts/$1 on gas & bills redeemed to Travel or NBC RRSP/TFSA out-earns flat cashback cards.'
      );
    } else if (prefs.primaryPriority === 'travel_lounges' || prefs.travelFrequency !== 'rarely') {
      reasons.push(
        'Includes up to $150/year in travel fee reimbursements, Montréal-Trudeau lounge access, and 60-day travel medical insurance.'
      );
    }
    if (profile.householdIncome150kPlus || profile.incomeBracket === '120k_plus' || profile.incomeBracket === '80k_120k') {
      reasons.push(
        profile.householdIncome150kPlus
          ? 'Your $150k+ household income qualifies for National Bank’s flagship World Elite tier.'
          : 'Your personal income qualifies for National Bank’s flagship World Elite tier.'
      );
    }
  } else if (card.id === 'platinum') {
    reasons.push(
      `Estimated ${netStr} net annual value with strong 10-day travel coverage & $1,000 mobile protection.`
    );
    if (prefs.travelFrequency === 'occasional' || prefs.primaryPriority === 'travel_lounges') {
      reasons.push(
        'Unlocks À la carte Rewards travel & investment redemptions with no minimum income threshold.'
      );
    }
    if (
      prefs.spendingCategories.includes('groceries_restaurants') ||
      prefs.spendingCategories.includes('recurring_bills')
    ) {
      reasons.push('2 pts/$1 on groceries & dining and 1.5 pts/$1 on gas, EV charging & bills.');
    }
  } else if (card.id === 'echo') {
    reasons.push(
      `Estimated ${netStr} net annual value in straightforward statement cashback.`
    );
    if (prefs.spendingCategories.includes('online_gas')) {
      reasons.push('Standout 1.5% cashback on online purchases, gas, and groceries (up to $25k/yr).');
    }
    reasons.push('Low $30/year fee with $0 for an additional authorized card.');
  } else if (card.id === 'mycredit') {
    if (profile.lifeStage === 'student') {
      reasons.push('Built for students and newcomers establishing or building credit with $0 annual fee.');
    } else {
      reasons.push(`Keep 100% of your rewards with a $0 annual fee (est. ${netStr} combined value).`);
    }
    reasons.push('1% automatic cashback on restaurants & recurring bills plus 2-year mobile device protection.');
  } else if (card.id === 'allure') {
    reasons.push(
      `Supports the Quebec Breast Cancer Foundation (~$${valueEstimate.annualDonationCad ?? 0}/yr donated by NBC) at $0 annual fee.`
    );
    reasons.push(
      `Estimated ${netStr} combined cashback & lifestyle perk value with automatic annual payout.`
    );
  }

  if (reasons.length < 2 && card.highlights.length > 0) {
    reasons.push(card.highlights[0]);
  }

  return reasons.slice(0, 3);
}

function getIntentFitScore(
  card: NbcCard,
  profile: UserProfile,
  prefs: CardPreferences
): number {
  let fit = 0;

  switch (prefs.primaryPriority) {
    case 'travel_lounges':
      if (card.id === 'world_elite') fit += 22;
      else if (card.id === 'platinum') fit += 18;
      else if (card.id === 'echo') fit += 2;
      break;
    case 'everyday_cashback':
      // Cashback preference favors ECHO at modest spend, while allowing World Elite's net value to win at high spend
      if (card.id === 'echo') fit += 15;
      else if (card.id === 'world_elite') fit += 12;
      else if (card.id === 'platinum') fit += 8;
      else if (card.id === 'mycredit') fit += 8;
      else fit += 4;
      break;
    case 'no_fee_build_credit':
      if (card.id === 'mycredit') fit += 24;
      else if (card.id === 'allure') fit += 14;
      else if (card.id === 'echo') fit += 4;
      else fit -= 12;
      break;
    case 'support_cause':
      if (card.id === 'allure') fit += 32;
      break;
  }

  if (prefs.annualFeeComfort === 'zero_only') {
    if (card.annualFee === 0) fit += 26;
    else fit -= 28;
  } else if (prefs.annualFeeComfort === 'moderate_fee') {
    if (card.id === 'platinum') fit += 8;
    else if (card.id === 'world_elite') fit += 6;
    else if (card.id === 'echo') fit += 6;
  } else if (prefs.annualFeeComfort === 'premium_perks') {
    if (card.id === 'world_elite') fit += 16;
    else if (card.id === 'platinum') fit += 8;
    else if (card.id === 'echo') fit -= 6;
    else fit -= 10;
  }

  if (profile.lifeStage === 'student') {
    if (card.id === 'mycredit') fit += 16;
    else if (card.id === 'world_elite') fit -= 12;
  }

  return fit;
}

function getCommercialTierScore(
  card: NbcCard,
  profile: UserProfile,
  prefs: CardPreferences,
  eligible: boolean,
  worldEliteEligible: boolean
): number {
  if (!eligible || prefs.annualFeeComfort === 'zero_only') {
    return 0;
  }

  const isAffluent =
    profile.incomeBracket === '120k_plus' || profile.householdIncome150kPlus;

  if (card.id === 'world_elite') {
    if (prefs.annualFeeComfort === 'premium_perks' || isAffluent) return 15;
    return 9;
  }

  if (card.id === 'platinum') {
    return worldEliteEligible ? 5 : 9;
  }

  if (card.id === 'echo' && !worldEliteEligible && prefs.primaryPriority === 'everyday_cashback') {
    return 3;
  }

  return 0;
}

export function recommendCards(
  profile: UserProfile,
  preferences: CardPreferences,
  cards: NbcCard[]
): CardRecommendation[] {
  const evaluated = cards.map((card) => {
    const { eligible, note } = isEligibleForCard(card, profile);
    const valueEstimate = calculateCardValueEstimate(card, profile, preferences);
    return { card, eligible, note, valueEstimate };
  });

  const worldEliteEligible =
    evaluated.find((e) => e.card.id === 'world_elite')?.eligible ?? false;

  const eligibleNetValues = evaluated
    .filter((e) => e.eligible)
    .map((e) => e.valueEstimate.netAnnualValueCad);
  const maxNet = eligibleNetValues.length > 0 ? Math.max(...eligibleNetValues) : 1;
  const minNet = eligibleNetValues.length > 0 ? Math.min(...eligibleNetValues) : 0;
  const netSpread = Math.max(1, maxNet - minNet);

  const scored = evaluated.map(({ card, eligible, note, valueEstimate }) => {
    // 1. Economic Value Score (12..55 pts across eligible cards)
    const valueRatio = eligible
      ? Math.max(0, (valueEstimate.netAnnualValueCad - minNet) / netSpread)
      : 0;
    const economicScore = 12 + valueRatio * 43;

    // 2. Intent & Lifestyle Fit
    const intentScore = getIntentFitScore(card, profile, preferences);

    // 3. Commercial Tier-Fit (rewards higher-tier NBC products when client qualifies & accepts fee)
    const tierScore = getCommercialTierScore(
      card,
      profile,
      preferences,
      eligible,
      worldEliteEligible
    );

    const composite = economicScore + intentScore + tierScore;
    const rawScore = eligible ? composite : Math.min(composite, 58) - 25;

    return {
      card,
      rawScore,
      eligible,
      eligibilityNote: note,
      valueEstimate,
      reasons: buildReasons(card, profile, preferences, eligible, valueEstimate),
    };
  });

  scored.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (Math.abs(b.rawScore - a.rawScore) > 0.001) return b.rawScore - a.rawScore;
    if (b.valueEstimate.netAnnualValueCad !== a.valueEstimate.netAnnualValueCad) {
      return b.valueEstimate.netAnnualValueCad - a.valueEstimate.netAnnualValueCad;
    }
    return b.card.annualFee - a.card.annualFee;
  });

  const topEligibleRaw =
    scored.find((s) => s.eligible)?.rawScore ?? scored[0]?.rawScore ?? 100;
  const topDisplayScore = Math.min(
    98,
    Math.max(86, Math.round(62 + Math.max(0, topEligibleRaw) * 0.34))
  );

  return scored.map(({ rawScore, ...rest }) => {
    const matchScore = rest.eligible
      ? Math.max(52, Math.round(topDisplayScore - (topEligibleRaw - rawScore) * 0.65))
      : Math.max(38, Math.min(62, Math.round(rawScore)));

    return {
      ...rest,
      matchScore,
    };
  });
}
