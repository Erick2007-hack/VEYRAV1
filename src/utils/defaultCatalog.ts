import type { ConfiguracionGeneral, ConfiguracionPagos, Juego } from '../types';

export const HERO_IMAGE_PATH = '/src/assets/images/hero_gaming_vault_1797131002978.jpg';

export const DEFAULT_CONFIG: ConfiguracionGeneral = {
  tasaCOP: 4200,
  comisionCompradorPct: 2,
  comisionVendedorPct: 3,
  sandboxMode: false,
  nowpaymentsApiKey: 'YR192SB-337MHQZ-H6YTT03-3KNZCKC',
  preferredNetwork: 'usdtbsc',
  paymentMode: 'automatic',
  autoWithdrawEnabled: true,
  maxAutoWithdrawUSD: 50,
  minWithdrawUSD: 5,
  tiempoLiberacionEscrowHoras: 12,
  retiroFeePct: 0.4,
  retiroFeeFijoUSD: 0.5,
  retiroFeeFijoCOP: 500,
  referidosActivos: true,
  referidoTipo: 'fijo',
  referidoBonoUSD: 0.5,
  referidoPorcentajeComision: 0.5,
  destacadoPrecioUSD: 2,
  destacadoDias: 7,
};

export const DEFAULT_PAYMENT_CONFIG: ConfiguracionPagos = {
  binancePayId: '984210554',
  imagenQrUrl: '',
  nequiNumero: '3000000000',
  nequiTitular: 'Veyra Escrow',
  instrucciones:
    'Envía el monto exacto en USDT a nuestro Binance Pay ID (o Nequi en COP si está disponible). Luego ingresa el ID de transacción y sube la captura del comprobante.',
  soporteWhatsapp: '573000000000',
  soporteTelegram: 'Veyra_Soporte',
};

export const DEFAULT_GAMES: Omit<Juego, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'valorant',
    nombre: 'Valorant',
    slug: 'valorant',
    imagenUrl: '/src/assets/images/game_tactical_shooter_1797131000989.jpg',
    categorias: ['Cuentas', 'Recargas', 'Boosting'],
    activo: true,
    orden: 1,
  },
  {
    id: 'roblox',
    nombre: 'Roblox',
    slug: 'roblox',
    imagenUrl: '/src/assets/images/game_sandbox_world_1797131001864.jpg',
    categorias: ['Monedas', 'Ítems', 'Cuentas', 'Recargas'],
    activo: true,
    orden: 2,
  },
  {
    id: 'free-fire',
    nombre: 'Free Fire',
    slug: 'free-fire',
    imagenUrl: '/src/assets/images/game_battle_royale_1797130999747.jpg',
    categorias: ['Recargas', 'Cuentas', 'Ítems'],
    activo: true,
    orden: 3,
  },
  {
    id: 'ea-sports-fc',
    nombre: 'EA Sports FC',
    slug: 'ea-sports-fc',
    imagenUrl: '/src/assets/images/game_football_stadium_1797131001617.jpg',
    categorias: ['Monedas', 'Cuentas', 'Boosting'],
    activo: true,
    orden: 4,
  },
  {
    id: 'world-of-warcraft',
    nombre: 'World of Warcraft',
    slug: 'world-of-warcraft',
    imagenUrl: '/src/assets/images/game_fantasy_mmorpg_1797130999894.jpg',
    categorias: ['Monedas', 'Ítems', 'Cuentas', 'Boosting'],
    activo: true,
    orden: 5,
  },
  {
    id: 'fortnite',
    nombre: 'Fortnite',
    slug: 'fortnite',
    imagenUrl: '',
    categorias: ['Recargas', 'Cuentas', 'Ítems', 'Boosting'],
    activo: true,
    orden: 6,
  },
];
