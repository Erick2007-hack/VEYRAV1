const URL_PATTERN =
  /(https?:\/\/|www\.|wa\.me|t\.me|discord\.gg|bit\.ly|[a-z0-9-]+\.(com|net|org|co|gg|io|me|xyz)(\/|\b))/i;
const PHONE_PATTERN = /(\+?\d[\d\s\-.]{6,}\d)/;
const EMAIL_PATTERN = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i;

const ANTI_SCAM_KEYWORDS: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(pagar\s+por\s+fuera|pago\s+por\s+fuera|por\s+fuera)\b/i, label: 'pagos por fuera' },
  { pattern: /\b(fuera\s+de\s+(la\s+)?plataforma|fuera\s+de\s+veyra)\b/i, label: 'acuerdos fuera de Veyra' },
  { pattern: /\b(telegram|t\.me|tg)\b/i, label: 'Telegram' },
  { pattern: /\b(whatsapp|whatssap|wsp|wasap|guatsap)\b/i, label: 'WhatsApp' },
  { pattern: /\b(discord|instagram|facebook|tiktok)\b/i, label: 'redes externas' },
  { pattern: /\b(nequi\s+directo|binance\s+directo|transferencia\s+directa|sin\s+comisi[oó]n)\b/i, label: 'transferencia directa sin Escrow' },
];

export interface ChatValidationResult {
  valid: boolean;
  reason?: string;
  matchedTerm?: string;
}

export function validateChatMessage(text: string): ChatValidationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, reason: 'El mensaje no puede estar vacío.' };
  }
  if (trimmed.length > 800) {
    return { valid: false, reason: 'El mensaje supera el máximo de 800 caracteres.' };
  }
  if (URL_PATTERN.test(trimmed)) {
    return {
      valid: false,
      matchedTerm: 'enlace externo',
      reason:
        'Alerta antifraude: No se permiten enlaces externos. El sistema Escrow de Veyra solo protege transacciones pagadas y coordinadas dentro de la plataforma.',
    };
  }
  if (EMAIL_PATTERN.test(trimmed)) {
    return {
      valid: false,
      matchedTerm: 'correo electrónico',
      reason:
        'Alerta antifraude: Por seguridad Escrow, no compartas correos electrónicos personales en el chat.',
    };
  }
  if (PHONE_PATTERN.test(trimmed)) {
    return {
      valid: false,
      matchedTerm: 'número telefónico',
      reason:
        'Alerta antifraude: No se permite compartir números de teléfono o WhatsApp. Mantén tu conversación dentro del chat Escrow.',
    };
  }
  for (const rule of ANTI_SCAM_KEYWORDS) {
    if (rule.pattern.test(trimmed)) {
      return {
        valid: false,
        matchedTerm: rule.label,
        reason: `Alerta antifraude (${rule.label}): Nunca pagues ni continúes tratos por fuera de Veyra; perderías la protección Escrow.`,
      };
    }
  }
  return { valid: true };
}

export function getLiveChatScamWarning(draftText: string): string | null {
  if (!draftText.trim()) return null;
  const check = validateChatMessage(draftText);
  return check.valid ? null : check.reason || 'Mensaje bloqueado por seguridad antifraude.';
}
