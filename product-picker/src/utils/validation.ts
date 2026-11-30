import { ContactAndAgentInfo } from '../types/picker';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ContactValidationErrors {
  contact?: string;
  clientEmail?: string;
  phone?: string;
  aiAgentEmail?: string;
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function isValidPhone(phone: string): boolean {
  const digits = normalizePhoneDigits(phone);
  return digits.length >= 10 && digits.length <= 15;
}

export function validateContactAndAgent(
  info: ContactAndAgentInfo
): ContactValidationErrors {
  const errors: ContactValidationErrors = {};
  const trimmedEmail = info.clientEmail.trim();
  const trimmedPhone = info.phone.trim();

  if (!trimmedEmail && !trimmedPhone && !info.aiAgentEnabled) {
    errors.contact =
      'Please provide your email or phone number — or toggle on your personal AI Agent below to receive updates without sharing personal contact details.';
  }

  if (trimmedEmail && !isValidEmail(trimmedEmail)) {
    errors.clientEmail = 'Please enter a valid email address (e.g., alex@example.com).';
  }

  if (trimmedPhone && !isValidPhone(trimmedPhone)) {
    errors.phone = 'Please enter a valid 10-digit phone number (e.g., 514-555-0192).';
  }

  if (info.aiAgentEnabled) {
    const trimmedAgentEmail = info.aiAgentEmail.trim();
    if (!trimmedAgentEmail) {
      errors.aiAgentEmail = 'Please enter your AI Agent email address.';
    } else if (!isValidEmail(trimmedAgentEmail)) {
      errors.aiAgentEmail =
        'Please enter a valid email address for your AI Agent (e.g., name@muse.ai).';
    }
  }

  return errors;
}

export function hasValidationErrors(errors: ContactValidationErrors): boolean {
  return Object.keys(errors).length > 0;
}
