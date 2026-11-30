import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Loader2,
  Mail,
  Phone,
  Sparkles,
} from 'lucide-react';
import {
  AiAgentOption,
  AiAgentPlatformId,
  CardRecommendation,
  ContactAndAgentInfo,
} from '../types/picker';
import {
  ContactValidationErrors,
  hasValidationErrors,
  validateContactAndAgent,
} from '../utils/validation';

interface Step5ContactAgentProps {
  selectedRecommendation: CardRecommendation;
  contact: ContactAndAgentInfo;
  agentOptions: AiAgentOption[];
  onChange: (next: ContactAndAgentInfo) => void;
  onBack: () => void;
  onSubmit: () => void | Promise<void>;
  isSubmitting?: boolean;
  submitError?: string | null;
}

export function Step5ContactAgent({
  selectedRecommendation,
  contact,
  agentOptions,
  onChange,
  onBack,
  onSubmit,
  isSubmitting = false,
  submitError = null,
}: Step5ContactAgentProps) {
  const [errors, setErrors] = useState<ContactValidationErrors>({});
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  const selectedAgent =
    agentOptions.find((a) => a.id === contact.aiAgentPlatform) ?? agentOptions[0];

  const updateField = <K extends keyof ContactAndAgentInfo>(
    key: K,
    val: ContactAndAgentInfo[K]
  ) => {
    const next = { ...contact, [key]: val };
    onChange(next);
    if (attemptedSubmit) {
      setErrors(validateContactAndAgent(next));
    }
  };

  const handlePlatformSelect = (platformId: AiAgentPlatformId) => {
    const next: ContactAndAgentInfo = {
      ...contact,
      aiAgentPlatform: platformId,
    };
    onChange(next);
    if (attemptedSubmit) {
      setErrors(validateContactAndAgent(next));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAttemptedSubmit(true);
    const validationErrors = validateContactAndAgent(contact);
    setErrors(validationErrors);
    if (!hasValidationErrors(validationErrors)) {
      onSubmit();
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="animate-step-enter space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#E41C23]">
          Step 5 of 6 · Stay Updated & AI Agent
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-[#1D252C] sm:text-3xl">
          Save your {selectedRecommendation.card.shortName} match
        </h1>
        <p className="mt-1.5 text-sm text-[#4A5560]">
          Share your email or phone to stay in the loop — or subscribe your personal AI Agent instead so we update your agent directly without cluttering your inbox.
        </p>
      </div>

      {/* Contact Information Card */}
      <div className="space-y-5 rounded-2xl border border-[#E2E5E8] bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#1D252C]">Your Contact Details</h2>
          <span className="rounded-full bg-[#F0F2F4] px-3 py-1 text-xs font-semibold text-[#4A5560]">
            Optional if using an AI Agent
          </span>
        </div>

        {errors.contact && (
          <div
            role="alert"
            data-testid="contact-error-banner"
            className="flex items-start gap-2.5 rounded-xl border border-[#E41C23]/40 bg-[#FFF5F5] p-3.5 text-sm text-[#B4141A]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errors.contact}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="client-email"
              className="flex items-center gap-1.5 text-sm font-semibold text-[#1D252C]"
            >
              <Mail className="h-4 w-4 text-[#4A5560]" />
              Email address
            </label>
            <input
              id="client-email"
              type="email"
              value={contact.clientEmail}
              onChange={(e) => updateField('clientEmail', e.target.value)}
              placeholder="alex.tremblay@example.com"
              data-testid="input-client-email"
              className={`w-full rounded-xl border px-3.5 py-2.5 text-sm text-[#1D252C] placeholder:text-[#9AA3AC] focus:outline-none focus:ring-2 ${
                errors.clientEmail || errors.contact
                  ? 'border-[#E41C23] focus:ring-[#E41C23]/20'
                  : 'border-[#D4D9DF] focus:border-[#E41C23] focus:ring-[#E41C23]/20'
              }`}
            />
            {errors.clientEmail && (
              <p className="text-xs font-medium text-[#E41C23]">{errors.clientEmail}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="client-phone"
              className="flex items-center gap-1.5 text-sm font-semibold text-[#1D252C]"
            >
              <Phone className="h-4 w-4 text-[#4A5560]" />
              Phone number
            </label>
            <input
              id="client-phone"
              type="tel"
              value={contact.phone}
              onChange={(e) => updateField('phone', e.target.value)}
              placeholder="514-555-0192"
              data-testid="input-client-phone"
              className={`w-full rounded-xl border px-3.5 py-2.5 text-sm text-[#1D252C] placeholder:text-[#9AA3AC] focus:outline-none focus:ring-2 ${
                errors.phone || errors.contact
                  ? 'border-[#E41C23] focus:ring-[#E41C23]/20'
                  : 'border-[#D4D9DF] focus:border-[#E41C23] focus:ring-[#E41C23]/20'
              }`}
            />
            {errors.phone && (
              <p className="text-xs font-medium text-[#E41C23]">{errors.phone}</p>
            )}
          </div>
        </div>

        <label className="flex items-start gap-3 rounded-xl border border-[#E2E5E8] bg-[#F9FAFB] p-3.5 cursor-pointer">
          <input
            type="checkbox"
            checked={contact.newsletterOptIn}
            onChange={(e) => updateField('newsletterOptIn', e.target.checked)}
            data-testid="newsletter-checkbox"
            className="mt-0.5 h-4 w-4 rounded border-[#B6BEC6] accent-[#E41C23]"
          />
          <span className="text-sm text-[#1D252C]">
            Yes, keep me updated with news, offers, and product technology updates for my selected card.
          </span>
        </label>
      </div>

      {/* AI Agent Subscription Feature */}
      <div className="overflow-hidden rounded-2xl border border-[#D4D9DF] bg-white shadow-sm">
        <div className="flex items-center justify-between gap-4 border-b border-[#E2E5E8] bg-gradient-to-r from-[#1D252C] to-[#2C3741] px-5 py-4 text-white sm:px-7">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E41C23] text-white">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold">Tired of inbox clutter &amp; promotional spam?</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                  <Sparkles className="h-3 w-3" /> Spam-Free Option
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-white/85">
                Let your personal AI Agent stay on top of it. Subscribe your agent below — no personal email or phone required — and we will keep your agent informed about every feature, rate update, and perk for your selected card.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={contact.aiAgentEnabled}
            onClick={() => updateField('aiAgentEnabled', !contact.aiAgentEnabled)}
            data-testid="ai-agent-toggle"
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              contact.aiAgentEnabled ? 'bg-[#E41C23]' : 'bg-white/25'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                contact.aiAgentEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {contact.aiAgentEnabled && (
          <div className="space-y-5 p-5 sm:p-7">
            <div className="space-y-2.5">
              <label className="block text-sm font-semibold text-[#1D252C]">
                Choose your AI Agent platform
              </label>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {agentOptions.map((agent) => {
                  const selected = contact.aiAgentPlatform === agent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => handlePlatformSelect(agent.id)}
                      data-testid={`agent-tile-${agent.id}`}
                      className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition cursor-pointer ${
                        selected
                          ? 'border-[#E41C23] bg-[#FCE8E9]/60 ring-1 ring-[#E41C23]'
                          : 'border-[#E2E5E8] bg-white hover:border-[#B6BEC6]'
                      }`}
                    >
                      <div className="mb-2.5 flex w-full items-center justify-between">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E5E8] bg-white p-1.5">
                          <img
                            src={agent.logoPath}
                            alt={agent.name}
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <span className="rounded-md bg-[#F0F2F4] px-2 py-0.5 text-[10px] font-semibold text-[#4A5560]">
                          {agent.domainHint}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-[#1D252C]">{agent.name}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-[#6B7680]">
                        {agent.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedAgent && (
              <div className="space-y-1.5">
                <label
                  htmlFor="ai-agent-email"
                  className="block text-sm font-semibold text-[#1D252C]"
                >
                  Agent Email Address ({selectedAgent.name})
                </label>
                <input
                  id="ai-agent-email"
                  type="email"
                  value={contact.aiAgentEmail}
                  onChange={(e) => updateField('aiAgentEmail', e.target.value)}
                  placeholder={selectedAgent.placeholder}
                  data-testid="input-agent-email"
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-sm text-[#1D252C] placeholder:text-[#9AA3AC] focus:outline-none focus:ring-2 ${
                    errors.aiAgentEmail
                      ? 'border-[#E41C23] focus:ring-[#E41C23]/20'
                      : 'border-[#D4D9DF] focus:border-[#E41C23] focus:ring-[#E41C23]/20'
                  }`}
                />
                <p className="text-xs text-[#6B7680]">{selectedAgent.helperHint}</p>
                {errors.aiAgentEmail && (
                  <p
                    data-testid="agent-email-error"
                    className="text-xs font-medium text-[#E41C23]"
                  >
                    {errors.aiAgentEmail}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {submitError && (
        <div
          role="alert"
          data-testid="submit-error-banner"
          className="flex items-start gap-2.5 rounded-xl border border-[#E41C23]/40 bg-[#FFF5F5] p-3.5 text-sm text-[#B4141A]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="inline-flex items-center gap-2 rounded-xl border border-[#D4D9DF] bg-white px-4 py-2.5 text-sm font-semibold text-[#1D252C] transition hover:bg-[#F6F6F4] disabled:opacity-50 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          data-testid="step5-submit"
          className="inline-flex items-center gap-2 rounded-xl bg-[#E41C23] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B] disabled:opacity-60 cursor-pointer"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Confirming...
            </>
          ) : (
            <>
              Confirm &amp; Finish
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
