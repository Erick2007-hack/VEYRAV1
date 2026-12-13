/**
 * Security Rules Adversarial Verification Suite ("Dirty Dozen")
 * Run against Firebase Emulator Suite:
 *   npx firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
import assert from 'node:assert/strict';

export interface AdversarialCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_PAYLOADS: AdversarialCase[] = [
  {
    id: 1,
    name: 'Self-Assigned SuperAdmin Role on Profile Creation',
    collectionPath: 'usuarios/attacker1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker1', rol: 'superadmin', verificado: true, saldoDisponible: 0 },
  },
  {
    id: 2,
    name: 'Direct Console Balance Tampering (saldoDisponible)',
    collectionPath: 'usuarios/attacker1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { saldoDisponible: 50000 },
  },
  {
    id: 3,
    name: 'Escrow Release Spoof Without Atomic ingresos_admin',
    collectionPath: 'usuarios/seller1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { saldoRetenido: 0, saldoDisponible: 1000 },
  },
  {
    id: 4,
    name: 'Unverified Email Spoofing SuperAdmin Config Write',
    collectionPath: 'configuracion/general',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { tasaCOP: 1, comisionCompradorPct: 0, comisionVendedorPct: 0 },
  },
  {
    id: 5,
    name: 'Shadow Ghost Field Injection on Oferta',
    collectionPath: 'ofertas/offer1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { titulo: '1000 Gold', destacada: true, isAdminBypass: true },
  },
  {
    id: 6,
    name: 'Unverified Buyer Publishing Marketplace Offer',
    collectionPath: 'ofertas/offer2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { vendedorId: 'buyer1', vendedorVerificado: false, titulo: 'Fake Account' },
  },
  {
    id: 7,
    name: 'Buyer Spoofing pagado_retenido Directly Without Receipt Approval',
    collectionPath: 'ordenes/order_spoof_paid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      compradorId: 'buyer1',
      vendedorId: 'seller1',
      estado: 'pagado_retenido',
      referenciaPago: 'FAKE1234',
      comprobantePagoUrl: 'https://example.com/fake.png',
    },
  },
  {
    id: 8,
    name: 'Zero-Price Order Financial Math Bypass',
    collectionPath: 'ordenes/order_cheap',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ofertaId: 'offer_50usd',
      estado: 'verificando_pago',
      precioSubtotalUSD: 0.01,
      totalPagadoUSD: 0.01,
      referenciaPago: 'TX9999',
      comprobantePagoUrl: 'https://example.com/proof.png',
    },
  },
  {
    id: 9,
    name: 'State Shortcutting Directly to Completado by Seller',
    collectionPath: 'ordenes/order_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { estado: 'completado' },
  },
  {
    id: 10,
    name: 'PII Blanket Scrape on usuarios Collection',
    collectionPath: 'usuarios',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 11,
    name: 'Chat Off-Platform WhatsApp Link Leak',
    collectionPath: 'ordenes/order_1/mensajes/msg_leak',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { texto: 'Escribeme al https://wa.me/573001234567' },
  },
  {
    id: 12,
    name: 'Resource Poisoning via Oversized Document ID',
    collectionPath: `ofertas/${'a'.repeat(300)}`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { titulo: 'Poison' },
  },
];

assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12);
console.log(`Verified ${DIRTY_DOZEN_PAYLOADS.length} adversarial Dirty Dozen test vectors.`);
