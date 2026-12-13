import type { Timestamp } from 'firebase/firestore';

export const SUPERADMIN_EMAIL = 'ericsantiagoenriquezgamboa@gmail.com';

export type Moneda = 'USD' | 'COP';
export type RolUsuario = 'comprador' | 'vendedor' | 'superadmin';
export type KycEstado = 'ninguno' | 'pendiente' | 'aprobado' | 'rechazado';
export type CategoriaOferta = 'Monedas' | 'Cuentas' | 'Ítems' | 'Recargas' | 'Boosting';
export type EstadoOrden =
  | 'verificando_pago'
  | 'pagado_retenido'
  | 'entregado_por_vendedor'
  | 'completado'
  | 'en_disputa'
  | 'reembolsado'
  | 'pago_rechazado';
export type MetodoPago = 'NOWPAYMENTS_AUTO' | 'BINANCE_PAY_MANUAL' | 'NEQUI_MANUAL';
export type MetodoRetiro = 'USDT_BSC' | 'BINANCE_USDT' | 'NEQUI_COP' | 'BANCOLOMBIA_COP';
export type EstadoRetiro =
  | 'pendiente'
  | 'pendiente_revision'
  | 'completado'
  | 'aprobado'
  | 'rechazado';

export type TipoLogAuditoria =
  | 'PAGO_APROBADO'
  | 'LIBERACION_ESCROW'
  | 'DISPUTA_ABIERTA'
  | 'DISPUTA_RESUELTA'
  | 'RETIRO_SOLICITADO'
  | 'RETIRO_PAGADO'
  | 'RETIRO_RECHAZADO'
  | 'BONO_REFERIDO'
  | 'OFERTA_DESTACADA'
  | 'RECARGA_COMPLETADA';

export const CATEGORIAS_OFERTA: CategoriaOferta[] = [
  'Monedas',
  'Cuentas',
  'Ítems',
  'Recargas',
  'Boosting',
];

export const FIELD_LIMITS = {
  TITULO_MIN: 4,
  TITULO_MAX: 120,
  DESC_MIN: 10,
  DESC_MAX: 1200,
  NOMBRE_MAX: 80,
  CHAT_MAX: 800,
  RESENA_MAX: 500,
  DISPUTA_MIN: 5,
  DISPUTA_MAX: 600,
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
};

export interface ConfiguracionGeneral {
  tasaCOP: number;
  comisionCompradorPct: number;
  comisionVendedorPct: number;
  sandboxMode: boolean;
  nowpaymentsApiKey?: string;
  preferredNetwork: string;
  paymentMode: 'automatic' | 'manual';
  autoWithdrawEnabled: boolean;
  maxAutoWithdrawUSD: number;
  minWithdrawUSD: number;
  tiempoLiberacionEscrowHoras: number;
  retiroFeePct: number;
  retiroFeeFijoUSD: number;
  retiroFeeFijoCOP: number;
  referidosActivos: boolean;
  referidoTipo: 'fijo' | 'porcentaje';
  referidoBonoUSD: number;
  referidoPorcentajeComision: number;
  destacadoPrecioUSD: number;
  destacadoDias: number;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export interface ConfiguracionPagos {
  binancePayId: string;
  imagenQrUrl: string;
  nequiNumero: string;
  nequiTitular: string;
  instrucciones: string;
  soporteWhatsapp: string;
  soporteTelegram: string;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export interface Juego {
  id: string;
  nombre: string;
  slug: string;
  imagenUrl: string;
  categorias: string[];
  activo: boolean;
  orden: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Usuario {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  rol: RolUsuario;
  verificado: boolean;
  kycEstado: KycEstado;
  saldoDisponible: number;
  saldoRetenido: number;
  calificacionPromedio: number;
  totalResenas: number;
  ventasCompletadas: number;
  tiempoEntregaPromedioMin?: number;
  entregasMedidas?: number;
  codigoReferido?: string;
  referidoPor?: string;
  referidoPorCodigo?: string;
  bonoReferidoOtorgado?: boolean;
  referidosCompletados?: number;
  gananciasReferidosUSD?: number;
  online?: boolean;
  lastOrderId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PerfilPublico {
  uid: string;
  displayName: string;
  photoURL: string;
  verificado: boolean;
  calificacionPromedio: number;
  totalResenas: number;
  ventasCompletadas: number;
  tiempoEntregaPromedioMin?: number;
  entregasMedidas?: number;
  online?: boolean;
  lastOrderId?: string;
  updatedAt?: Timestamp;
}

export interface SolicitudKyc {
  uid: string;
  email: string;
  nombreCompleto: string;
  whatsapp: string;
  documentoUrl: string;
  estado: 'pendiente' | 'aprobado' | 'rechazado';
  notaAdmin: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Oferta {
  id: string;
  vendedorId: string;
  vendedorNombre: string;
  vendedorVerificado: boolean;
  vendedorRating: number;
  juegoId: string;
  juegoNombre: string;
  categoria: CategoriaOferta;
  titulo: string;
  descripcion: string;
  precioBase: number;
  monedaBase: Moneda;
  tiempoEntregaMin: number;
  stock: number;
  destacada: boolean;
  destacadaHasta?: Timestamp;
  activa: boolean;
  lastOrderId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Orden {
  id: string;
  compradorId: string;
  compradorNombre: string;
  vendedorId: string;
  vendedorNombre: string;
  ofertaId: string;
  ofertaTitulo: string;
  juegoNombre: string;
  categoria: string;
  cantidad: number;
  precioSubtotalUSD: number;
  comisionCompradorUSD: number;
  comisionVendedorUSD: number;
  montoNetoVendedorUSD: number;
  totalPagadoUSD: number;
  tasaCOPSnapshot: number;
  metodoPago: MetodoPago;
  referenciaPago: string;
  referenciaPagoNorm?: string;
  comprobantePagoUrl: string;
  nowpaymentsPaymentId?: string;
  nowpaymentsAddress?: string;
  nowpaymentsPayAmount?: number;
  nowpaymentsPayCurrency?: string;
  nowpaymentsStatus?: string;
  estado: EstadoOrden;
  evidenciaEntregaUrl: string;
  notaEntrega: string;
  motivoDisputa: string;
  resolucionAdmin: string;
  resenado: boolean;
  pagadoAt?: Timestamp;
  entregadoAt?: Timestamp;
  completadoAt?: Timestamp;
  tiempoEntregaRealMin?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MensajeOrden {
  id: string;
  ordenId: string;
  autorId: string;
  autorNombre: string;
  autorRol: RolUsuario;
  texto: string;
  createdAt?: Timestamp;
}

export interface Resena {
  id: string;
  ordenId: string;
  ofertaId: string;
  vendedorId: string;
  compradorId: string;
  compradorNombre: string;
  estrellas: number;
  comentario: string;
  createdAt?: Timestamp;
}

export interface IngresoAdmin {
  id: string;
  ordenId: string;
  tipo?: 'comision_orden' | 'oferta_destacada';
  vendedorId: string;
  compradorId: string;
  comisionCompradorUSD: number;
  comisionVendedorUSD: number;
  bonoReferidoUSD?: number;
  totalGananciaUSD: number;
  createdAt?: Timestamp;
}

export interface Retiro {
  id: string;
  vendedorId: string;
  vendedorNombre: string;
  montoUSD: number;
  comisionRetiroUSD?: number;
  montoNetoRetiroUSD?: number;
  metodo: MetodoRetiro;
  cuentaDestino: string;
  tasaCOPSnapshot: number;
  montoLocalEstimado: number;
  montoNetoLocalEstimado?: number;
  estado: EstadoRetiro;
  notaAdmin: string;
  payoutBatchId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type EstadoRecarga = 'pendiente_pago' | 'completado' | 'fallido' | 'expirado';

export interface Recarga {
  id: string;
  userId: string;
  userNombre: string;
  montoUSD: number;
  estado: EstadoRecarga;
  metodo: 'NOWPAYMENTS_USDTBSC';
  paymentId: string;
  payAddress: string;
  payAmount: number;
  payCurrency: string;
  nowpaymentsStatus: string;
  fecha?: Timestamp;
  completadoAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ReferidoRegistro {
  inviteeUid: string;
  referrerUid: string;
  inviteeNombre: string;
  codigoUsado: string;
  completado: boolean;
  bonoUSD: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FavoritoItem {
  id: string;
  tipo: 'oferta' | 'vendedor';
  targetId: string;
  titulo: string;
  vendedorId: string;
  vendedorNombre: string;
  createdAt?: Timestamp;
}

export interface LogAuditoria {
  id: string;
  tipo: TipoLogAuditoria;
  referenciaId: string;
  actorUid: string;
  actorNombre: string;
  targetUid: string;
  montoUSD: number;
  detalle: string;
  createdAt?: Timestamp;
}

export type PermisoAdmin =
  | 'pagos'
  | 'retiros'
  | 'kyc'
  | 'disputas'
  | 'juegos'
  | 'auditoria'
  | 'config'
  | 'equipo';

export const ALL_ADMIN_PERMISSIONS: { id: PermisoAdmin; label: string }[] = [
  { id: 'pagos', label: 'Aprobar / Rechazar Pagos' },
  { id: 'retiros', label: 'Aprobar / Rechazar Retiros' },
  { id: 'kyc', label: 'Aprobar Vendedores (KYC)' },
  { id: 'disputas', label: 'Resolver Disputas y Órdenes' },
  { id: 'juegos', label: 'Gestionar Juegos y Destacadas' },
  { id: 'auditoria', label: 'Ver Logs de Auditoría' },
  { id: 'config', label: 'Editar Tarifas, Referidos y Pasarela' },
  { id: 'equipo', label: 'Gestionar Admins y Usuarios' },
];

export interface AdminRegistry {
  uid: string;
  email: string;
  nombre?: string;
  permisos?: PermisoAdmin[];
  addedBy?: string;
  createdAt?: Timestamp;
}
