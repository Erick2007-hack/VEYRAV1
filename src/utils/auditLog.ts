import { doc, serverTimestamp } from 'firebase/firestore';
import type { Transaction, WriteBatch } from 'firebase/firestore';
import { db } from '../firebase';
import type { TipoLogAuditoria } from '../types';

export interface AuditLogInput {
  tipo: TipoLogAuditoria;
  referenciaId: string;
  actorUid: string;
  actorNombre: string;
  targetUid: string;
  montoUSD: number;
  detalle: string;
}

export function createAuditLogId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'log';
  return `${cleanPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function buildAuditLogPayload(input: AuditLogInput) {
  return {
    tipo: input.tipo,
    referenciaId: (input.referenciaId || 'sistema').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
    actorUid: (input.actorUid || 'sistema').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
    actorNombre: (input.actorNombre || 'Sistema').trim().slice(0, 80) || 'Sistema',
    targetUid: (input.targetUid || 'plataforma').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
    montoUSD: Number((Math.max(0, Number(input.montoUSD) || 0)).toFixed(4)),
    detalle: (input.detalle || 'Evento financiero registrado').trim().slice(0, 400),
    createdAt: serverTimestamp(),
  };
}

export function setAuditLogInTransaction(
  tx: Transaction,
  input: AuditLogInput,
  customId?: string
): string {
  const id = customId || createAuditLogId(input.tipo.toLowerCase());
  tx.set(doc(db, 'logs_auditoria', id), buildAuditLogPayload(input));
  return id;
}

export function setAuditLogInBatch(
  batch: WriteBatch,
  input: AuditLogInput,
  customId?: string
): string {
  const id = customId || createAuditLogId(input.tipo.toLowerCase());
  batch.set(doc(db, 'logs_auditoria', id), buildAuditLogPayload(input));
  return id;
}
