import { useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Mail,
  Phone,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  AiAgentOption,
  CardRecommendation,
  ContactAndAgentInfo,
} from '../types/picker';

interface Step6ConfirmationProps {
  selectedRecommendation: CardRecommendation;
  contact: ContactAndAgentInfo;
  agentOptions: AiAgentOption[];
  confirmationNumber: string | null;
  onStartOver: () => void;
}

export function Step6Confirmation({
  selectedRecommendation,
  contact,
  agentOptions,
  confirmationNumber,
  onStartOver,
}: Step6ConfirmationProps) {
  const [copied, setCopied] = useState(false);

  const selectedAgent = agentOptions.find((a) => a.id === contact.aiAgentPlatform);
  const hasPersonalEmail = Boolean(contact.clientEmail.trim());
  const hasPhone = Boolean(contact.phone.trim());
  const hasPersonalContact = hasPersonalEmail || hasPhone;

  const handleCopyConfirmation = async () => {
    if (!confirmationNumber) return;
    try {
      await navigator.clipboard.writeText(confirmationNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="animate-step-enter space-y-6">
      {/* Confirmation Card */}
      <div className="overflow-hidden rounded-3xl border border-[#E2E5E8] bg-white shadow-md">
        <div className="bg-gradient-to-r from-[#E41C23] to-[#B4141A] px-6 py-6 text-white sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#E41C23] shadow-sm">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-white/85">
                Recommendation Saved
              </p>
              <h1 className="text-2xl font-extrabold sm:text-3xl">
                You are all set!
              </h1>
            </div>
          </div>
        </div>

        <div className="grid gap-6 p-6 sm:p-8 lg:grid-cols-12">
          {/* Card Preview */}
          <div className="flex flex-col items-center justify-center rounded-2xl bg-[#F6F6F4] p-5 text-center lg:col-span-5">
            <img
              src={selectedRecommendation.card.imagePath}
              alt={selectedRecommendation.card.name}
              className="h-36 w-auto rounded-xl object-contain drop-shadow"
            />
            <h2 className="mt-3 text-base font-extrabold text-[#1D252C]">
              {selectedRecommendation.card.name}
            </h2>
            <p className="mt-1 text-xs font-semibold text-[#E41C23]">
              {selectedRecommendation.matchScore}% Match ·{' '}
              {selectedRecommendation.card.annualFeeDisplay}
            </p>
          </div>

          {/* Subscription & AI Agent Summary */}
          <div className="space-y-4 lg:col-span-7">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#4A5560]">
              Subscription Summary
            </h3>

            {hasPersonalContact ? (
              <div className="space-y-2.5 rounded-2xl border border-[#E2E5E8] bg-[#F9FAFB] p-4 text-sm">
                {hasPersonalEmail && (
                  <div className="flex items-center gap-2.5 text-[#1D252C]">
                    <Mail className="h-4 w-4 text-[#E41C23]" />
                    <span className="font-medium">Email:</span>
                    <span className="font-semibold">{contact.clientEmail.trim()}</span>
                  </div>
                )}
                {hasPhone && (
                  <div className="flex items-center gap-2.5 text-[#1D252C]">
                    <Phone className="h-4 w-4 text-[#E41C23]" />
                    <span className="font-medium">Phone:</span>
                    <span className="font-semibold">{contact.phone.trim()}</span>
                  </div>
                )}
                <div className="text-xs text-[#4A5560]">
                  Product updates &amp; offers:{' '}
                  <span className="font-semibold text-[#1D252C]">
                    {contact.newsletterOptIn ? 'Subscribed' : 'Opted out'}
                  </span>
                </div>
              </div>
            ) : (
              <div
                data-testid="spam-free-summary"
                className="flex items-start gap-3 rounded-2xl border border-[#E2E5E8] bg-[#F9FAFB] p-4"
              >
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#E41C23]" />
                <div>
                  <p className="text-sm font-bold text-[#1D252C]">Spam-Free Mode Active</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#4A5560]">
                    Your personal inbox and phone stay completely private — all product news, rate updates, and perks will go straight to your AI Agent.
                  </p>
                </div>
              </div>
            )}

            {contact.aiAgentEnabled && selectedAgent ? (
              <div
                data-testid="confirmed-ai-agent-badge"
                className="flex items-center gap-3.5 rounded-2xl border border-[#1D252C]/15 bg-[#1D252C] p-4 text-white"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white p-1.5">
                  <img
                    src={selectedAgent.logoPath}
                    alt={selectedAgent.name}
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#E41C23]">
                      AI Agent Subscribed
                    </span>
                  </div>
                  <p className="truncate text-sm font-bold">
                    {selectedAgent.name} · {contact.aiAgentEmail.trim()}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 rounded-2xl border border-dashed border-[#D4D9DF] p-3.5 text-xs text-[#6B7680]">
                <Bot className="h-4 w-4" />
                No personal AI Agent subscribed for this session.
              </div>
            )}
          </div>
        </div>

        {/* Subtle Small-Font Confirmation Reference Footer */}
        {confirmationNumber && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF0] bg-[#FAFBFB] px-6 py-3 sm:px-8">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B7680]">
              <span>Confirmation number:</span>
              <span
                data-testid="confirmation-number"
                className="font-mono font-medium text-[#4A5560]"
              >
                {confirmationNumber}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyConfirmation}
              data-testid="copy-confirmation-btn"
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#6B7680] transition hover:bg-[#ECEEF0] hover:text-[#1D252C] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copy
                </>
              )}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onStartOver}
          data-testid="start-over-btn"
          className="inline-flex items-center gap-2 rounded-xl border border-[#D4D9DF] bg-white px-5 py-2.5 text-sm font-semibold text-[#1D252C] transition hover:bg-[#F6F6F4] cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" />
          Start Over
        </button>

        <a
          href={selectedRecommendation.card.officialUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="view-on-nbc-btn"
          className="inline-flex items-center gap-2 rounded-xl bg-[#E41C23] px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#C4141B]"
        >
          View Card on nbc.ca
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>
    </section>
  );
}
