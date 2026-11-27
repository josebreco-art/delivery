import fs from 'node:fs';
import path from 'node:path';
import {
  BootstrapState,
  MenuCategory,
  MenuItem,
  Order,
  Driver,
  PromotionMessage,
  PrinterConfig,
  PosConfig,
  DEFAULT_DELIVERY_PRICING,
  DEFAULT_DELIVERY_ZONES,
  DEFAULT_RESTAURANT_SCHEDULE,
  RESTAURANT_COORDS,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'foodflow-db.json');
export const ATTACHED_BACKUP_FILE = path.resolve(
  process.cwd(),
  'public/assets/aistudio/respaldo_menu_sabor_cervanteno_2026-11-23__3__1b45c405.json'
);

interface RawBackupCategory {
  id: string;
  name: string;
  sortOrder?: number;
  iconName?: string;
  active?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface RawBackupModifier {
  id: string;
  name: string;
  price?: number;
}

interface RawBackupProduct {
  id: string;
  name: string;
  description?: string;
  categoryId: string;
  price: number;
  netPrice?: number;
  taxRate?: number;
  taxAmount?: number;
  cost?: number;
  sku?: string;
  commercialCode?: string;
  cabysCode?: string;
  station?: string;
  inventory?: number;
  active?: boolean;
  askModifiersOnSelection?: boolean;
  modifiers?: RawBackupModifier[];
  image?: string;
}

export interface RawPosBackup {
  restaurant?: string;
  system?: string;
  taxId?: string;
  categories?: RawBackupCategory[];
  products?: RawBackupProduct[];
}

export function parsePosBackupPayload(raw: RawPosBackup): {
  restaurantOwner: string;
  posSystemName: string;
  taxId: string;
  categories: MenuCategory[];
  menu: MenuItem[];
} {
  const rawCats = Array.isArray(raw.categories) ? raw.categories : [];
  const categories: MenuCategory[] = rawCats
    .map((c, idx) => ({
      id: String(c.id),
      name: String(c.name).trim(),
      sortOrder: typeof c.sortOrder === 'number' ? c.sortOrder : idx + 1,
      iconName: c.iconName || 'Utensils',
      active: c.active !== undefined ? Boolean(c.active) : true,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const rawProds = Array.isArray(raw.products) ? raw.products : [];
  const menu: MenuItem[] = rawProds.map((p) => {
    const taxRate = typeof p.taxRate === 'number' ? p.taxRate : 0.13;
    const price = Number(p.price) || 0;
    const netPrice =
      typeof p.netPrice === 'number'
        ? p.netPrice
        : Number((price / (1 + taxRate)).toFixed(2));
    const taxAmount =
      typeof p.taxAmount === 'number'
        ? p.taxAmount
        : Number((price - netPrice).toFixed(2));
    const isActive = p.active !== undefined ? Boolean(p.active) : true;

    return {
      id: String(p.id),
      posSku: String(p.sku || p.commercialCode || p.id).trim(),
      commercialCode: p.commercialCode ? String(p.commercialCode).trim() : undefined,
      cabysCode: p.cabysCode ? String(p.cabysCode).trim() : '6332000000000',
      name: String(p.name).trim(),
      description: String(p.description || '').trim(),
      categoryId: String(p.categoryId),
      category: catMap.get(String(p.categoryId)) || 'SIN CATEGORÍA',
      price,
      netPrice,
      taxRate,
      taxAmount,
      cost: typeof p.cost === 'number' ? p.cost : undefined,
      station: p.station || 'ALL',
      inventory: typeof p.inventory === 'number' ? p.inventory : 0,
      image: p.image || undefined,
      active: isActive,
      available: isActive,
      prepMinutes: p.station === 'PLANCHA_ARMADO' ? 15 : 12,
      askModifiersOnSelection: Boolean(p.askModifiersOnSelection),
      modifiers: Array.isArray(p.modifiers)
        ? p.modifiers.map((m, idx) => ({
            id: String(m.id || `mod_${p.id}_${idx}`),
            name: String(m.name).trim(),
            price: Number(m.price) || 0,
          }))
        : [],
    };
  });

  return {
    restaurantOwner: String(raw.restaurant || 'Gladys Coto Arias').trim(),
    posSystemName: String(
      raw.system || 'Pollo Frito Sabor Cervanteño POS & Facturación Electrónica DGT v4.4'
    ).trim(),
    taxId: String(raw.taxId || '302680311').trim(),
    categories,
    menu,
  };
}

const EXCLUDED_CATEGORY_IDS = new Set([
  'cat-1788749600908', // BEBIDAS CALIENTES
  'cat-1788807933557', // EXPRESS
]);

const COMMERCIAL_SORT_ORDER: Record<string, number> = {
  'cat-1787257504257': 1, // POLLO FRITO
  'cat-1787235621141': 2, // HAMBURGUESAS Y SANDWICHES
  'cat-empanadas': 3,     // EMPANADAS
  'cat-tacos': 4,         // TACOS
  'cat-1788127807241': 5, // PAPAS
  'cat-1788127817694': 6, // REFRESCOS
  'cat-1788749616761': 7, // ADICIONALES
};

export function loadAttachedBackup(): ReturnType<typeof parsePosBackupPayload> {
  const rawContent = fs.readFileSync(ATTACHED_BACKUP_FILE, 'utf8');
  const parsed = JSON.parse(rawContent) as RawPosBackup;
  const result = parsePosBackupPayload(parsed);
  return {
    ...result,
    categories: result.categories
      .filter((c) => !EXCLUDED_CATEGORY_IDS.has(c.id))
      .map((c) => ({
        ...c,
        sortOrder: COMMERCIAL_SORT_ORDER[c.id] ?? c.sortOrder,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder),
    menu: result.menu.filter((m) => !EXCLUDED_CATEGORY_IDS.has(m.categoryId)),
  };
}

const INITIAL_DRIVERS: Driver[] = [
  {
    id: 'drv_carlos',
    name: 'Carlos Mora',
    email: 'carlos.mora@saborcervanteno.cr',
    phone: '8842-1930',
    vehicle: 'Moto Honda Navi 110',
    plate: 'M-482910',
    online: true,
    coords: { lat: 9.8863, lng: -83.8072 },
    ratingAvg: 4.9,
  },
  {
    id: 'drv_elena',
    name: 'Elena Vargas',
    email: 'elena.vargas@saborcervanteno.cr',
    phone: '8715-6402',
    vehicle: 'Moto Yamaha FZ 150',
    plate: 'M-519033',
    online: true,
    coords: { lat: 9.8856, lng: -83.8081 },
    ratingAvg: 4.8,
  },
];

const INITIAL_PROMOTIONS: PromotionMessage[] = [
  {
    id: 'promo_cervanteno_bienvenida',
    title: 'Promos activas de Pollo Frito Sabor Cervanteño',
    message:
      'Acumula puntos de fidelidad en tus pedidos de Pollo Frito, Empanadas, Tacos y Hamburguesas directamente desde nuestra cocina.',
    promoCode: 'CERVANTENO',
    discountPercent: 0,
    sentAt: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
  },
];

const INITIAL_PRINTER: PrinterConfig = {
  name: 'Impresora Cocina Epson TM-T88VI',
  ip: '192.168.1.200',
  port: 9100,
  paperWidth: '80mm',
  autoPrintOnAccept: true,
  connectionType: 'REST_BRIDGE',
  restEndpoint: '/api/printer/queue',
};

function createInitialOrders(menu: MenuItem[]): Order[] {
  const fourPieces = menu.find((m) => m.id === 'prod-1788128567490') || menu[0];
  const papasGrandes = menu.find((m) => m.id === 'prod-1788646333800') || menu[1] || menu[0];
  const gaseosaGrande = menu.find((m) => m.id === 'prod-1788758791802') || menu[2] || menu[0];

  if (!fourPieces) return [];

  const items = [
    {
      menuItemId: fourPieces.id,
      posSku: fourPieces.posSku,
      name: fourPieces.name,
      unitPrice: fourPieces.price,
      quantity: 1,
      selectedModifiers: [],
      lineTotal: fourPieces.price,
    },
    ...(papasGrandes && papasGrandes.id !== fourPieces.id
      ? [
          {
            menuItemId: papasGrandes.id,
            posSku: papasGrandes.posSku,
            name: papasGrandes.name,
            unitPrice: papasGrandes.price,
            quantity: 1,
            selectedModifiers: [],
            lineTotal: papasGrandes.price,
          },
        ]
      : []),
    ...(gaseosaGrande && gaseosaGrande.id !== fourPieces.id
      ? [
          {
            menuItemId: gaseosaGrande.id,
            posSku: gaseosaGrande.posSku,
            name: gaseosaGrande.name,
            unitPrice: gaseosaGrande.price,
            quantity: 1,
            selectedModifiers: [],
            lineTotal: gaseosaGrande.price,
          },
        ]
      : []),
  ];

  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const deliveryFee = 1000;
  const total = subtotal + deliveryFee;

  return [
    {
      id: 'ord_seed_1001',
      orderNumber: 1001,
      createdAt: new Date(Date.now() - 1000 * 60 * 50).toISOString(),
      updatedAt: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
      status: 'ENTREGADO',
      mode: 'express',
      customer: {
        name: 'Sofía Méndez',
        phone: '8891-4420',
        email: 'sofia.mendez@correo.cr',
        address: 'Barrio El Alto, Cervantes, 150m norte de la plaza',
        reference: 'Casa portón café frente a la esquina',
        coords: { lat: 9.8884, lng: -83.8045 },
      },
      items,
      subtotal,
      deliveryFee,
      distanceKm: 0.43,
      loyaltyDiscount: 0,
      pointsRedeemed: 0,
      pointsEarned: Math.floor(total / 500),
      total,
      payment: {
        method: 'sinpe',
        sinpeReference: '492817',
        paidOnline: true,
      },
      prepMinutes: 15,
      acceptedAt: new Date(Date.now() - 1000 * 60 * 46).toISOString(),
      driverId: 'drv_carlos',
      driverName: 'Carlos Mora',
      driverEarnings: deliveryFee,
      driverCoords: { lat: 9.8884, lng: -83.8045 },
      printStatus: 'COLA_REST',
      posSynced: true,
      supportMessages: [
        {
          id: 'msg_seed_1',
          sender: 'cliente',
          authorName: 'Sofía Méndez',
          text: '¿Me confirman si las papas llevan la salsa aparte?',
          timestamp: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
        },
        {
          id: 'msg_seed_2',
          sender: 'soporte',
          authorName: 'Cocina Sabor Cervanteño',
          text: '¡Confirmado! Todo empacado aparte con el motorizado Carlos.',
          timestamp: new Date(Date.now() - 1000 * 60 * 33).toISOString(),
        },
      ],
      rating: {
        foodStars: 5,
        driverStars: 5,
        comment: 'Pollo bien crujiente y entrega puntual en Cervantes.',
        createdAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
      },
    },
  ];
}

function createDefaultState(): BootstrapState {
  const backup = loadAttachedBackup();
  const posConfig: PosConfig = {
    posName: backup.posSystemName,
    webhookUrl: 'http://localhost:8080/api/pos/incoming-order',
    apiKey: 'pos_live_key_9f82a1c4',
    autoSyncOnAccept: true,
    sinpePhone: '8800-4520',
    sinpeAccountName: backup.restaurantOwner,
  };

  return {
    restaurantCoords: RESTAURANT_COORDS,
    restaurantName: 'Pollo Frito Sabor Cervanteño',
    restaurantTaxId: backup.taxId,
    posSystemName: backup.posSystemName,
    restaurantAddress: 'Ruta Nacional Primaria 10, Cervantes, Alvarado, Cartago',
    categories: backup.categories,
    menu: backup.menu,
    orders: createInitialOrders(backup.menu),
    drivers: INITIAL_DRIVERS,
    shiftClosures: [],
    customerProfile: {
      id: 'cust_demo_01',
      name: 'Sofía Méndez',
      phone: '8891-4420',
      email: 'sofia.mendez@correo.cr',
      points: 120,
    },
    promotions: INITIAL_PROMOTIONS,
    printerConfig: INITIAL_PRINTER,
    printLogs: [],
    posConfig,
    posSyncLogs: [
      {
        id: 'pos_log_seed',
        event: 'POS_BACKUP_IMPORTED',
        endpoint: '/respaldo_menu_sabor_cervanteno',
        status: 'SINCRONIZADO',
        payloadSummary: `${backup.categories.length} categorías y ${backup.menu.length} productos cargados desde respaldo oficial POS (${backup.restaurantOwner})`,
        createdAt: new Date().toISOString(),
      },
    ],
    appRelease: {
      version: '1.0.0',
      notes: 'App de Clientes Sabor Cervanteño lista para instalar con actualizaciones instantáneas OTA.',
      publishedAt: new Date().toISOString(),
      targetModules: ['cliente', 'motorizado', 'cocina', 'pos'],
    },
    playStoreConfig: {
      packageName: 'cr.saborcervanteno.clientes',
      sha256CertFingerprints: [],
    },
    deliveryPricing: { ...DEFAULT_DELIVERY_PRICING },
    deliveryZones: [...DEFAULT_DELIVERY_ZONES],
    restaurantSchedule: { ...DEFAULT_RESTAURANT_SCHEDULE },
  };
}

let cachedState: BootstrapState | null = null;

export function loadState(): BootstrapState {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as BootstrapState;
      const isLegacySeed =
        !Array.isArray(parsed.categories) ||
        parsed.categories.length === 0 ||
        parsed.menu?.some((m) => m.id === 'item_smash_doble');

      if (!isLegacySeed) {
        let needsSave = false;
        const hasExcluded =
          parsed.categories.some((c) => EXCLUDED_CATEGORY_IDS.has(c.id)) ||
          parsed.menu.some((m) => EXCLUDED_CATEGORY_IDS.has(m.categoryId));

        if (hasExcluded) {
          parsed.categories = parsed.categories.filter((c) => !EXCLUDED_CATEGORY_IDS.has(c.id));
          parsed.menu = parsed.menu.filter((m) => !EXCLUDED_CATEGORY_IDS.has(m.categoryId));
          needsSave = true;
        }

        const isOldRestaurantCoords =
          !parsed.restaurantCoords ||
          (Math.abs(parsed.restaurantCoords.lat - 9.8938) < 0.0005 &&
            Math.abs(parsed.restaurantCoords.lng - -83.8096) < 0.0005);
        if (isOldRestaurantCoords) {
          parsed.restaurantCoords = { ...RESTAURANT_COORDS };
          if (parsed.restaurantAddress === 'Cervantes Centro, Alvarado, Cartago') {
            parsed.restaurantAddress = 'Ruta Nacional Primaria 10, Cervantes, Alvarado, Cartago';
          }
          parsed.drivers = (parsed.drivers || []).map((d) => {
            const isOldSeedPos =
              (Math.abs(d.coords.lat - 9.895) < 0.0005 && Math.abs(d.coords.lng - -83.808) < 0.0005) ||
              (Math.abs(d.coords.lat - 9.8915) < 0.0005 && Math.abs(d.coords.lng - -83.813) < 0.0005);
            if (!isOldSeedPos) return d;
            return {
              ...d,
              coords:
                d.id === 'drv_carlos'
                  ? { lat: 9.8863, lng: -83.8072 }
                  : { lat: 9.8856, lng: -83.8081 },
            };
          });
          needsSave = true;
        }

        if (!parsed.appRelease || !parsed.appRelease.version) {
          parsed.appRelease = {
            version: '1.0.0',
            notes: 'App de Clientes Sabor Cervanteño lista para instalar con actualizaciones instantáneas OTA.',
            publishedAt: new Date().toISOString(),
            targetModules: ['cliente', 'motorizado', 'cocina', 'pos'],
          };
          needsSave = true;
        }

        if (!parsed.playStoreConfig) {
          parsed.playStoreConfig = {
            packageName: 'cr.saborcervanteno.clientes',
            sha256CertFingerprints: [],
          };
          needsSave = true;
        }

        if (!parsed.deliveryPricing) {
          parsed.deliveryPricing = { ...DEFAULT_DELIVERY_PRICING };
          needsSave = true;
        }

        if (!parsed.deliveryZones) {
          parsed.deliveryZones = [...DEFAULT_DELIVERY_ZONES];
          needsSave = true;
        }

        if (!parsed.restaurantSchedule) {
          parsed.restaurantSchedule = { ...DEFAULT_RESTAURANT_SCHEDULE };
          needsSave = true;
        }

        // Backfill email on legacy driver profiles
        if (Array.isArray(parsed.drivers)) {
          parsed.drivers = parsed.drivers.map((d) => {
            if (d.email && d.email.trim()) return d;
            needsSave = true;
            const slug = d.name
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^a-z0-9]+/g, '.')
              .replace(/^\.|\.$/g, '');
            return {
              ...d,
              email: `${slug || d.id}@saborcervanteno.cr`,
            };
          });
        }

        if (!Array.isArray(parsed.shiftClosures)) {
          parsed.shiftClosures = [];
          needsSave = true;
        }

        // Backfill driverMessages, deliveredAt, and driver contact snapshots on orders
        if (Array.isArray(parsed.orders)) {
          const drvById = new Map((parsed.drivers || []).map((d) => [d.id, d]));
          parsed.orders = parsed.orders.map((o) => {
            let changed = false;
            const next = { ...o };
            if (!Array.isArray(next.driverMessages)) {
              next.driverMessages = [];
              changed = true;
            }
            if (next.status === 'ENTREGADO' && !next.deliveredAt) {
              next.deliveredAt = next.updatedAt || next.createdAt;
              changed = true;
            }
            if (next.driverId) {
              const drv = drvById.get(next.driverId);
              if (drv && (!next.driverPhone || !next.driverEmail || !next.driverVehicle || !next.driverPlate)) {
                next.driverName = next.driverName || drv.name;
                next.driverPhone = next.driverPhone || drv.phone;
                next.driverEmail = next.driverEmail || drv.email;
                next.driverVehicle = next.driverVehicle || drv.vehicle;
                next.driverPlate = next.driverPlate || drv.plate;
                next.driverRatingAvg = next.driverRatingAvg ?? drv.ratingAvg;
                changed = true;
              }
            }
            if (changed) needsSave = true;
            return next;
          });
        }

        if (needsSave) {
          cachedState = parsed;
          saveState(cachedState);
          return cachedState;
        }

        cachedState = parsed;
        return cachedState;
      }
      console.log('Migrating database to Pollo Frito Sabor Cervanteño POS catalog...');
    }
  } catch (err) {
    console.error('Error reading DB file, falling back to attached POS seed:', err);
  }
  cachedState = createDefaultState();
  saveState(cachedState);
  return cachedState;
}

export function saveState(state: BootstrapState): void {
  cachedState = state;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempFile, DB_FILE);
  } catch (err) {
    console.error('Error persisting DB file:', err);
  }
}

export function getNextOrderNumber(orders: Order[]): number {
  if (orders.length === 0) return 1001;
  return Math.max(...orders.map((o) => o.orderNumber)) + 1;
}
