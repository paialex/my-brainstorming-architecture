import { AiAgentOption } from '../types/picker';

/**
 * Supported personal AI Agent platforms for automated NBC perk, rate, and product-update
 * monitoring. Logo assets are stored under /public/assets/agents/.
 */
export const AI_AGENT_OPTIONS: AiAgentOption[] = [
  {
    id: 'meta_muse',
    name: 'Meta Muse',
    domainHint: '@muse.ai',
    placeholder: 'alex.agent@muse.ai',
    description:
      'Meta’s personal AI agent that monitors rate notices, card perks, and seasonal bonus categories.',
    helperHint: 'Enter your Meta Muse agent inbox (e.g., yourname@muse.ai).',
    logoPath: '/assets/agents/meta-muse.svg',
  },
  {
    id: 'openai_dots',
    name: 'OpenAI Dots',
    domainHint: '@dots.openai.com',
    placeholder: 'alex-assistant@dots.openai.com',
    description:
      'Always-on OpenAI agent that tracks card fee changes, travel credits, and renewal alerts.',
    helperHint: 'Enter your OpenAI Dots email handle (e.g., agent@dots.openai.com).',
    logoPath: '/assets/agents/openai-dots.svg',
  },
  {
    id: 'openclaw',
    name: 'OpenClaw',
    domainHint: '@openclaw.ai',
    placeholder: 'claw-finance@openclaw.ai',
    description:
      'Open-source personal assistant running on your own devices via your preferred chat channels.',
    helperHint: 'Enter your OpenClaw agent mail address (e.g., claw@openclaw.ai).',
    logoPath: '/assets/agents/openclaw.svg',
  },
  {
    id: 'custom',
    name: 'Custom Agent',
    domainHint: 'any agent email',
    placeholder: 'finance-bot@yourdomain.com',
    description:
      'Bring any personal AI agent, webhook-to-email bridge, or custom MCP mail endpoint.',
    helperHint: 'Enter the dedicated email address monitored by your custom AI agent.',
    logoPath: '/assets/agents/custom-agent.svg',
  },
];
