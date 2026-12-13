const URL_PATTERN = /(https?:\/\/|www\.|wa\.me|t\.me|discord\.gg|bit\.ly|[a-z0-9-]+\.(com|net|org|co|gg|io|me|xyz)(\/|\b))/i;
const PHONE_PATTERN = /(\+?\d[\d\s\-.]{6,}\d)/;

export interface ChatValidationResult {
  valid: boolean;
  reason?: string;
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
      reason:
        'Por seguridad Escrow, no se permiten enlaces externos ni invitaciones fuera de la plataforma.',
    };
  }
  if (PHONE_PATTERN.test(trimmed)) {
    return {
      valid: false,
      reason:
        'Por seguridad Escrow, no se permite compartir números de teléfono o WhatsApp en el chat.',
    };
  }
  return { valid: true };
}
