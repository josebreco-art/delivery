export type AppModule = 'cliente' | 'cocina' | 'motorizado' | 'pos';

export type OrderMode = 'express' | 'pickup';

export type PaymentMethod =
  | 'efectivo'
  | 'tarjeta_entrega'
  | 'sinpe'
  | 'tarjeta_online'
  | 'pago_en_local';

export type OrderStatus =
  | 'PENDIENTE'
  | 'PREPARANDO'
  | 'LISTO_DESPACHO'
  | 'LISTO_RECOGER'
  | 'EN_CAMINO'
  | 'ENTREGADO'
  | 'RECHAZADO';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  iconName?: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface MenuModifier {
  id: string;
  name: string;
  price: number;
}

export interface MenuItem {
  id: string;
  posSku: string;
  commercialCode?: string;
  cabysCode?: string;
  name: string;
  description: string;
  categoryId: string;
  category: string;
  price: number;
  netPrice?: number;
  taxRate?: number;
  taxAmount?: number;
  cost?: number;
  station?: string;
  inventory?: number;
  image?: string;
  active: boolean;
  available: boolean;
  prepMinutes: number;
  askModifiersOnSelection?: boolean;
  modifiers: MenuModifier[];
}

export interface OrderLineItem {
  menuItemId: string;
  posSku: string;
  name: string;
  category?: string;
  station?: string;
  unitPrice: number;
  quantity: number;
  selectedModifiers: MenuModifier[];
  notes?: string;
  lineTotal: number;
  isPromoGift?: boolean;
  promoTitle?: string;
}

export interface SupportMessage {
  id: string;
  sender: 'cliente' | 'soporte' | 'motorizado';
  authorName: string;
  text: string;
  timestamp: string;
}

export interface OrderRating {
  foodStars: number;
  driverStars: number;
  comment: string;
  createdAt: string;
}

export interface Order {
  id: string;
  orderNumber: number;
  kitchenCode?: string;
  createdAt: string;
  updatedAt: string;
  status: OrderStatus;
  mode: OrderMode;
  customerUid?: string;
  customer: {
    name: string;
    phone: string;
    email: string;
    address: string;
    reference: string;
    coords: Coordinates;
  };
  items: OrderLineItem[];
  subtotal: number;
  deliveryFee: number;
  distanceKm: number;
  loyaltyDiscount: number;
  pointsRedeemed: number;
  pointsEarned: number;
  promoDiscount?: number;
  appliedPromoId?: string;
  appliedPromoTitle?: string;
  appliedPromoCode?: string;
  appliedPromoBenefitType?: PromoBenefitType;
  total: number;
  payment: {
    method: PaymentMethod;
    cashGiven?: number;
    changeDue?: number;
    sinpeReference?: string;
    cardLast4?: string;
    paidOnline: boolean;
  };
  prepMinutes?: number;
  acceptedAt?: string;
  deliveredAt?: string;
  rejectReason?: string;
  driverId?: string;
  driverUid?: string;
  driverName?: string;
  driverPhone?: string;
  driverEmail?: string;
  driverVehicle?: string;
  driverPlate?: string;
  driverRatingAvg?: number;
  driverEarnings: number;
  driverCoords?: Coordinates;
  printStatus: 'NO_IMPRESO' | 'IMPRESO_RED' | 'COLA_REST';
  posSynced: boolean;
  supportMessages: SupportMessage[];
  driverMessages?: SupportMessage[];
  rating?: OrderRating;
}

export interface Driver {
  id: string;
  name: string;
  email: string;
  phone: string;
  vehicle: string;
  plate: string;
  online: boolean;
  coords: Coordinates;
  ratingAvg: number;
  uid?: string;
  notes?: string;
  updatedAt?: string;
}

export interface DriverShiftClosure {
  id: string;
  driverId: string;
  driverUid?: string;
  driverName: string;
  driverEmail?: string;
  driverPhone?: string;
  businessDate: string; // YYYY-MM-DD in America/Costa_Rica
  closedAt: string;
  tripsCount: number;
  totalEarnings: number;
  cashToSettle: number;
  sinpeTotal: number;
  cardTotal: number;
  orderIds: string[];
  notes?: string;
}

export interface CustomerProfile {
  id: string;
  uid?: string;
  name: string;
  phone: string;
  email: string;
  address?: string;
  reference?: string;
  coords?: Coordinates;
  preferredMode?: OrderMode;
  preferredPayment?: PaymentMethod;
  points: number;
  updatedAt?: string;
}

export type PromoBenefitType = 'announcement' | 'fixed_amount' | 'percent' | 'free_item';

export interface PromotionMessage {
  id: string;
  title: string;
  message: string;
  promoCode?: string;
  benefitType?: PromoBenefitType;
  discountAmount?: number;
  discountPercent?: number;
  maxDiscountAmount?: number;
  freeMenuItemId?: string;
  freeMenuItemName?: string;
  minPurchaseAmount?: number;
  autoApply?: boolean;
  active?: boolean;
  sentAt: string;
}

export interface PrinterConfig {
  name: string;
  ip: string;
  port: number;
  paperWidth: '80mm' | '58mm';
  autoPrintOnAccept: boolean;
  connectionType: 'WIFI_TCP_9100' | 'REST_BRIDGE';
  restEndpoint: string;
}

export interface PrintJobLog {
  id: string;
  orderId: string;
  orderNumber: number;
  kitchenCode?: string;
  printerIp: string;
  paperWidth: '80mm' | '58mm';
  mode: 'TCP_RAW' | 'REST_QUEUE';
  status: 'ENVIADO_TCP' | 'ENCOLADO_REST';
  detail: string;
  escposPreview: string;
  escposHexBytes: number;
  createdAt: string;
}

export interface PosConfig {
  posName: string;
  webhookUrl: string;
  apiKey: string;
  autoSyncOnAccept: boolean;
  sinpePhone: string;
  sinpeAccountName: string;
}

export interface PosSyncLog {
  id: string;
  event: string;
  endpoint: string;
  status: 'SINCRONIZADO' | 'REGISTRADO_LOCAL';
  payloadSummary: string;
  createdAt: string;
}

export interface AppReleaseInfo {
  version: string;
  notes: string;
  publishedAt: string;
  targetModules: AppModule[];
}

export interface PlayStoreConfig {
  packageName: string;
  sha256CertFingerprints: string[];
  updatedAt?: string;
}

export interface PwaAppDescriptor {
  id: AppModule;
  path: string;
  manifestUrl: string;
  name: string;
  shortName: string;
  audience: string;
  description: string;
  themeColor: string;
  icon192: string;
  appleTouchIcon: string;
}

export const PWA_APP_CATALOG: Record<AppModule, PwaAppDescriptor> = {
  cliente: {
    id: 'cliente',
    path: '/appcliente',
    manifestUrl: '/manifest-cliente.webmanifest',
    name: 'Pollo Frito Sabor Cervanteño — Pedidos',
    shortName: 'Sabor App',
    audience: 'Celular del Cliente',
    description: 'Menú en vivo, ubicación GPS automática, pedido Express o Retiro y rastreo del motorizado.',
    themeColor: '#D94E28',
    icon192: '/icons/cliente-192.png?v=2',
    appleTouchIcon: '/icons/cliente-apple-180.png?v=2',
  },
  motorizado: {
    id: 'motorizado',
    path: '/appmotorizado',
    manifestUrl: '/manifest-motorizado.webmanifest',
    name: 'Sabor Cervanteño — App Motorizados Express',
    shortName: 'Express App',
    audience: 'Celular del Motorizado',
    description: 'Despacho de pedidos en vivo, navegación a Google Maps / Waze y transmisión GPS continua.',
    themeColor: '#15803D',
    icon192: '/icons/motorizado-192.png?v=2',
    appleTouchIcon: '/icons/motorizado-apple-180.png?v=2',
  },
  cocina: {
    id: 'cocina',
    path: '/appcocina',
    manifestUrl: '/manifest-cocina.webmanifest',
    name: 'Sabor Cervanteño — Cocina KDS',
    shortName: 'Cocina KDS',
    audience: 'Tablet / Pantalla de Cocina',
    description: 'Comandas entrantes con alerta sonora, aceptación rápida, impresión térmica y despacho.',
    themeColor: '#171614',
    icon192: '/icons/cocina-192.png?v=2',
    appleTouchIcon: '/icons/cocina-apple-180.png?v=2',
  },
  pos: {
    id: 'pos',
    path: '/apppos',
    manifestUrl: '/manifest-pos.webmanifest',
    name: 'Sabor Cervanteño — POS Admin & Red',
    shortName: 'POS Admin',
    audience: 'Administración / Caja',
    description: 'Gestor de menú, impresora térmica, promociones, soporte y publicación de actualizaciones OTA.',
    themeColor: '#2563EB',
    icon192: '/icons/pos-192.png?v=2',
    appleTouchIcon: '/icons/pos-apple-180.png?v=2',
  },
};

export interface DeliveryPricingConfig {
  baseFee: number;
  baseDistanceKm: number;
  referenceMaxFee: number;
  referenceMaxDistanceKm: number;
  maxCoverageKm: number;
  roundingStep: number;
  roadFallbackFactor: number;
}

export interface DeliveryZone {
  id: string;
  name: string; // e.g. "La Flor", "Birrisito", "Santiago"
  fee: number; // e.g. 1400, 2100, 3200
  center: Coordinates; // Center lat/lng
  radiusKm: number; // Radius in km (e.g. 1.2 km circle coverage)
  color?: string; // UI badge color
  shapeType?: 'circle' | 'polygon';
  polygonPoints?: Coordinates[];
  minOrderAmount?: number;
}

export function isPointInPolygon(point: Coordinates, polygon: Coordinates[]): boolean {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng, yi = polygon[i].lat;
    const xj = polygon[j].lng, yj = polygon[j].lat;
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface DeliveryQuote {
  distanceKm: number;
  straightLineKm: number;
  durationMinutes: number;
  deliveryFee: number;
  matchedZoneName?: string;
  isFallbackAlgorithm: boolean;
  withinCoverage: boolean;
  maxCoverageKm: number;
  source: 'routes_api' | 'estimate' | 'zone_match';
}

export const DEFAULT_DELIVERY_ZONES: DeliveryZone[] = [
  { id: 'z1', name: 'Centro Cervantes', fee: 900, center: { lat: 9.886006, lng: -83.807596 }, radiusKm: 1.5, color: '#F97316' },
  { id: 'z2', name: 'La Bomba y El Bajo', fee: 1000, center: { lat: 9.8912, lng: -83.8145 }, radiusKm: 1.2, color: '#EF4444' },
  { id: 'z3', name: 'Calle La Trinidad', fee: 1150, center: { lat: 9.8795, lng: -83.8160 }, radiusKm: 1.2, color: '#06B6D4' },
  { id: 'z4', name: 'La Flor y Alrededores', fee: 1650, center: { lat: 9.8682, lng: -83.8151 }, radiusKm: 1.5, color: '#10B981' },
  { id: 'z5', name: 'Santiago Down Town', fee: 1950, center: { lat: 9.8664, lng: -83.8016 }, radiusKm: 1.4, color: '#3B82F6' },
  { id: 'z6', name: 'San Fra y El Yas', fee: 1950, center: { lat: 9.8616, lng: -83.8212 }, radiusKm: 1.5, color: '#EAB308' },
  { id: 'z7', name: 'San Isidro y Birrisito', fee: 3200, center: { lat: 9.8461, lng: -83.8513 }, radiusKm: 1.8, color: '#8B5CF6' },
  { id: 'z8', name: 'Piedra Azul', fee: 3200, center: { lat: 9.8599, lng: -83.8090 }, radiusKm: 1.3, color: '#111827' },
  { id: 'z9', name: 'Pacayas y Capellades', fee: 2800, center: { lat: 9.9120, lng: -83.8350 }, radiusKm: 2.2, color: '#65A30D' },
];

export const DEFAULT_DELIVERY_PRICING: DeliveryPricingConfig = {
  baseFee: 900,
  baseDistanceKm: 2.0,
  referenceMaxFee: 3200,
  referenceMaxDistanceKm: 8.31,
  maxCoverageKm: 10.0,
  roundingStep: 50,
  roadFallbackFactor: 1.27,
};

export interface DaySchedule {
  enabled: boolean;
  openTime: string; // Express / default open time "10:00"
  closeTime: string; // Express / default close time "21:00"
  expressEnabled: boolean;
  pickupEnabled: boolean;
  pickupOpenTime?: string; // Separate pickup open time "09:30" (defaults to openTime)
  pickupCloseTime?: string; // Separate pickup close time "21:30" (defaults to closeTime)
}

export interface HolidaySchedule {
  id: string;
  date: string; // "2026-12-25"
  name: string; // "Navidad"
  closed: boolean;
  openTime?: string;
  closeTime?: string;
  pickupOpenTime?: string;
  pickupCloseTime?: string;
}

export interface RestaurantSchedule {
  weekly: Record<string, DaySchedule>; // '1' (Mon) through '0' (Sun)
  holidays: HolidaySchedule[];
  specialMessageClosed?: string;
}

export const DEFAULT_RESTAURANT_SCHEDULE: RestaurantSchedule = {
  weekly: {
    '1': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '21:00' },
    '2': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '21:00' },
    '3': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '21:00' },
    '4': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '21:00' },
    '5': { enabled: true, openTime: '10:00', closeTime: '22:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '22:00' },
    '6': { enabled: true, openTime: '10:00', closeTime: '22:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '10:00', pickupCloseTime: '22:00' },
    '0': { enabled: true, openTime: '11:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true, pickupOpenTime: '11:00', pickupCloseTime: '21:00' },
  },
  holidays: [
    { id: 'h1', date: '2026-12-25', name: 'Navidad', closed: true },
    { id: 'h2', date: '2027-01-01', name: 'Año Nuevo', closed: true },
  ],
  specialMessageClosed: 'El restaurante se encuentra cerrado en este momento. ¡Te esperamos en nuestro horario habitual!',
};

export interface ScheduleCheckResult {
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  reason?: string;
  holidayName?: string;
  dayClosed?: boolean;
  modeDisabled?: boolean;
}

function parseClockMinutes(timeStr: string, fallbackMinutes: number, isClose = false): number {
  const parts = String(timeStr || '').split(':').map(Number);
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return fallbackMinutes;
  }
  const mins = parts[0] * 60 + parts[1];
  if (isClose && mins === 0) return 24 * 60;
  return mins;
}

function getCostaRicaClockParts(now: Date): {
  dateStr: string;
  dayOfWeek: string;
  currentMinutes: number;
} {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Costa_Rica',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    });
    const parts = dtf.formatToParts(now);
    const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value || '';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hourRaw = Number(get('hour'));
    const hour = hourRaw === 24 ? 0 : hourRaw;
    const minute = Number(get('minute'));
    const weekdayShort = get('weekday').toLowerCase();
    const weekdayMap: Record<string, string> = {
      sun: '0',
      mon: '1',
      tue: '2',
      wed: '3',
      thu: '4',
      fri: '5',
      sat: '6',
    };
    const dayOfWeek = weekdayMap[weekdayShort.slice(0, 3)] ?? String(now.getDay());
    return {
      dateStr: `${year}-${month}-${day}`,
      dayOfWeek,
      currentMinutes: hour * 60 + minute,
    };
  } catch {
    return {
      dateStr: now.toISOString().slice(0, 10),
      dayOfWeek: String(now.getDay()),
      currentMinutes: now.getHours() * 60 + now.getMinutes(),
    };
  }
}

export function evaluateScheduleForMode(
  scheduleInput: RestaurantSchedule | undefined,
  mode: OrderMode,
  now: Date = new Date()
): ScheduleCheckResult {
  const schedule = scheduleInput || DEFAULT_RESTAURANT_SCHEDULE;
  const { dateStr, dayOfWeek, currentMinutes } = getCostaRicaClockParts(now);

  const holiday = (schedule.holidays || []).find((h) => h.date === dateStr);
  const dayConfig = schedule.weekly?.[dayOfWeek];

  const openTime =
    mode === 'pickup'
      ? holiday?.pickupOpenTime || dayConfig?.pickupOpenTime || holiday?.openTime || dayConfig?.openTime || '10:00'
      : holiday?.openTime || dayConfig?.openTime || '10:00';
  const closeTime =
    mode === 'pickup'
      ? holiday?.pickupCloseTime || dayConfig?.pickupCloseTime || holiday?.closeTime || dayConfig?.closeTime || '21:00'
      : holiday?.closeTime || dayConfig?.closeTime || '21:00';

  if (holiday && holiday.closed) {
    return {
      isOpen: false,
      openTime,
      closeTime,
      holidayName: holiday.name,
      dayClosed: true,
      reason: `Lo sentimos, hoy (${holiday.name}) el restaurante se encuentra cerrado por día festivo.`,
    };
  }

  if (!dayConfig) {
    return { isOpen: true, openTime, closeTime };
  }

  if (!dayConfig.enabled) {
    return {
      isOpen: false,
      openTime,
      closeTime,
      dayClosed: true,
      reason: schedule.specialMessageClosed || 'El restaurante se encuentra cerrado hoy.',
    };
  }

  if (mode === 'express' && !dayConfig.expressEnabled) {
    return {
      isOpen: false,
      openTime,
      closeTime,
      modeDisabled: true,
      reason:
        'El servicio Express a domicilio no está disponible hoy. Puedes elegir Retiro en el local.',
    };
  }

  if (mode === 'pickup' && !dayConfig.pickupEnabled) {
    return {
      isOpen: false,
      openTime,
      closeTime,
      modeDisabled: true,
      reason:
        'El retiro en el local no está disponible hoy. Puedes elegir Express a domicilio.',
    };
  }

  const openMinutes = parseClockMinutes(openTime, 10 * 60, false);
  const closeMinutes = parseClockMinutes(closeTime, 21 * 60, true);

  const withinHours =
    closeMinutes >= openMinutes
      ? currentMinutes >= openMinutes && currentMinutes <= closeMinutes
      : currentMinutes >= openMinutes || currentMinutes <= closeMinutes;

  if (!withinHours) {
    const modeLabel = mode === 'pickup' ? 'Retiro en el local' : 'Express a domicilio';
    return {
      isOpen: false,
      openTime,
      closeTime,
      reason: `Fuera de horario de ${modeLabel} (${openTime} a ${closeTime}). ${
        schedule.specialMessageClosed || ''
      }`.trim(),
    };
  }

  return {
    isOpen: true,
    openTime,
    closeTime,
  };
}

export interface BootstrapState {
  restaurantCoords: Coordinates;
  restaurantName: string;
  restaurantTaxId?: string;
  posSystemName?: string;
  restaurantAddress: string;
  categories: MenuCategory[];
  menu: MenuItem[];
  orders: Order[];
  drivers: Driver[];
  shiftClosures?: DriverShiftClosure[];
  customerProfile: CustomerProfile;
  promotions: PromotionMessage[];
  printerConfig: PrinterConfig;
  printLogs: PrintJobLog[];
  posConfig: PosConfig;
  posSyncLogs: PosSyncLog[];
  appRelease: AppReleaseInfo;
  playStoreConfig?: PlayStoreConfig;
  deliveryPricing?: DeliveryPricingConfig;
  deliveryZones?: DeliveryZone[];
  restaurantSchedule?: RestaurantSchedule;
}

export const RESTAURANT_COORDS: Coordinates = {
  lat: 9.886006,
  lng: -83.807596,
};

export function formatCurrency(amount: number): string {
  return `₡${Math.round(amount).toLocaleString('es-CR')}`;
}

export function calculateDistanceKm(a: Coordinates, b: Coordinates): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Number((R * c).toFixed(2));
}

export function estimateRoadDistanceKm(
  a: Coordinates,
  b: Coordinates,
  factor = DEFAULT_DELIVERY_PRICING.roadFallbackFactor
): number {
  return Number((calculateDistanceKm(a, b) * factor).toFixed(2));
}

export function getExtraKmRate(config: DeliveryPricingConfig = DEFAULT_DELIVERY_PRICING): number {
  const spanKm = Math.max(0.5, config.referenceMaxDistanceKm - config.baseDistanceKm);
  const feeDiff = Math.max(0, config.referenceMaxFee - config.baseFee);
  return feeDiff / spanKm;
}

export function isWithinDeliveryCoverage(
  distanceKm: number,
  mode: OrderMode,
  config: DeliveryPricingConfig = DEFAULT_DELIVERY_PRICING
): boolean {
  if (mode === 'pickup') return true;
  return distanceKm <= config.maxCoverageKm;
}

export function calculateDeliveryFee(
  distanceKm: number,
  mode: OrderMode,
  config: DeliveryPricingConfig = DEFAULT_DELIVERY_PRICING
): number {
  if (mode === 'pickup') return 0;
  if (distanceKm <= config.baseDistanceKm) return config.baseFee;
  const extraKm = Math.max(0, distanceKm - config.baseDistanceKm);
  const raw = config.baseFee + extraKm * getExtraKmRate(config);
  const step = Math.max(1, config.roundingStep || 50);
  return Math.max(config.baseFee, Math.round(raw / step) * step);
}

export function getStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'PENDIENTE':
      return 'Pendiente de confirmación';
    case 'PREPARANDO':
      return 'En preparación';
    case 'LISTO_DESPACHO':
      return 'Listo para motorizado';
    case 'LISTO_RECOGER':
      return 'Listo para recoger';
    case 'EN_CAMINO':
      return 'En camino';
    case 'ENTREGADO':
      return 'Entregado';
    case 'RECHAZADO':
      return 'Rechazado';
  }
}

export function getPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'efectivo':
      return 'Efectivo contra entrega';
    case 'tarjeta_entrega':
      return 'Tarjeta (datáfono al entregar)';
    case 'sinpe':
      return 'SINPE Móvil';
    case 'tarjeta_online':
      return 'Tarjeta en línea';
    case 'pago_en_local':
      return 'Pago al retirar en el local';
  }
}

export function getOrderCode(
  order: Pick<Order, 'orderNumber' | 'mode' | 'kitchenCode'>
): string {
  if (order.kitchenCode && order.kitchenCode.trim()) {
    return order.kitchenCode.trim();
  }
  const prefix = order.mode === 'express' ? 'EXP' : 'RET';
  return `${prefix}-${order.orderNumber}`;
}

export function getKitchenStationLabel(station?: string, category?: string): string {
  if (station === 'PLANCHA_ARMADO') return 'PLANCHA';
  if (station && station !== 'ALL') return station.replace(/_/g, ' ').toUpperCase();
  const cat = (category || '').toUpperCase();
  if (cat.includes('POLLO')) return 'FREIDORA';
  if (cat.includes('BEBIDA') || cat.includes('REFRESCO')) return 'BEBIDAS';
  if (
    cat.includes('HAMBURGUESA') ||
    cat.includes('SANDWICH') ||
    cat.includes('TACO') ||
    cat.includes('BURRITO') ||
    cat.includes('NACHO')
  ) {
    return 'PLANCHA';
  }
  if (cat.includes('EMPANADA') || cat.includes('PAPA')) return 'FREIDORA';
  return 'COCINA';
}

export const BUSINESS_TIMEZONE = 'America/Costa_Rica';

export function getLocalBusinessDateKey(dateInput: string | Date = new Date()): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function formatBusinessDateLabel(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function resolvePromoBenefitType(promo: PromotionMessage): PromoBenefitType {
  if (promo.benefitType) return promo.benefitType;
  if ((promo.discountAmount || 0) > 0) return 'fixed_amount';
  if ((promo.discountPercent || 0) > 0) return 'percent';
  if (promo.freeMenuItemId) return 'free_item';
  return 'announcement';
}

export function formatPromoBenefitSummary(
  promo: PromotionMessage,
  menu: MenuItem[] = []
): string {
  const kind = resolvePromoBenefitType(promo);
  const minAmt = Math.max(0, Number(promo.minPurchaseAmount) || 0);
  const minText = minAmt > 0 ? ` en compras desde ${formatCurrency(minAmt)}` : '';
  if (kind === 'fixed_amount') {
    return `${formatCurrency(Number(promo.discountAmount) || 0)} de descuento${minText}`;
  }
  if (kind === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(promo.discountPercent) || 0));
    const cap = Number(promo.maxDiscountAmount) || 0;
    const capText = cap > 0 ? ` (máx. ${formatCurrency(cap)})` : '';
    return `${pct}% de descuento${capText}${minText}`;
  }
  if (kind === 'free_item') {
    const item = menu.find((m) => m.id === promo.freeMenuItemId);
    const itemName = item?.name || promo.freeMenuItemName || 'Producto gratis';
    return `${itemName} GRATIS${minText}`;
  }
  return promo.promoCode ? `Cupón informativo: ${promo.promoCode}` : 'Aviso promocional';
}

export interface EvaluatedPromotionResult {
  appliedPromo: PromotionMessage | null;
  benefitType: PromoBenefitType | null;
  promoDiscount: number;
  freeItem: MenuItem | null;
  codeStatus: 'none' | 'applied' | 'invalid' | 'below_minimum' | 'unavailable';
  codeTargetPromo: PromotionMessage | null;
  missingForCode: number;
  nextAutoPromo: PromotionMessage | null;
  missingForNextAuto: number;
}

export function evaluatePromotionForCart(params: {
  promotions: PromotionMessage[];
  menu: MenuItem[];
  subtotal: number;
  enteredCode?: string;
}): EvaluatedPromotionResult {
  const { promotions, menu, subtotal, enteredCode } = params;
  const cleanCode = (enteredCode || '').trim().toUpperCase();
  const activePromos = (promotions || []).filter((p) => p && p.active !== false);

  const computePromoValue = (
    promo: PromotionMessage
  ): {
    eligible: boolean;
    kind: PromoBenefitType;
    discount: number;
    freeItem: MenuItem | null;
    estimatedValue: number;
    unavailableFreeItem: boolean;
  } => {
    const kind = resolvePromoBenefitType(promo);
    if (kind === 'announcement') {
      return {
        eligible: false,
        kind,
        discount: 0,
        freeItem: null,
        estimatedValue: 0,
        unavailableFreeItem: false,
      };
    }

    if (kind === 'fixed_amount') {
      const amt = Math.max(0, Number(promo.discountAmount) || 0);
      const discount = Math.min(subtotal, Math.round(amt));
      return {
        eligible: amt > 0,
        kind,
        discount,
        freeItem: null,
        estimatedValue: amt,
        unavailableFreeItem: false,
      };
    }

    if (kind === 'percent') {
      const pct = Math.min(100, Math.max(0, Number(promo.discountPercent) || 0));
      let raw = Math.floor((subtotal * pct) / 100);
      const cap = Math.max(0, Number(promo.maxDiscountAmount) || 0);
      if (cap > 0) {
        raw = Math.min(raw, cap);
      }
      const discount = Math.min(subtotal, raw);
      return {
        eligible: pct > 0,
        kind,
        discount,
        freeItem: null,
        estimatedValue: discount,
        unavailableFreeItem: false,
      };
    }

    // free_item
    const freeItem =
      menu.find((m) => m.id === promo.freeMenuItemId && m.active && m.available) || null;
    return {
      eligible: Boolean(freeItem),
      kind,
      discount: 0,
      freeItem,
      estimatedValue: freeItem ? freeItem.price : 0,
      unavailableFreeItem: Boolean(promo.freeMenuItemId && !freeItem),
    };
  };

  let codeStatus: EvaluatedPromotionResult['codeStatus'] = 'none';
  let codeTargetPromo: PromotionMessage | null = null;
  let missingForCode = 0;

  if (cleanCode) {
    const matched = activePromos.find(
      (p) =>
        (p.promoCode || '').trim().toUpperCase() === cleanCode &&
        resolvePromoBenefitType(p) !== 'announcement'
    );
    if (!matched) {
      codeStatus = 'invalid';
    } else {
      codeTargetPromo = matched;
      const minAmt = Math.max(0, Number(matched.minPurchaseAmount) || 0);
      const evaluated = computePromoValue(matched);
      if (evaluated.unavailableFreeItem) {
        codeStatus = 'unavailable';
      } else if (subtotal < minAmt) {
        codeStatus = 'below_minimum';
        missingForCode = Math.max(0, minAmt - subtotal);
      } else if (evaluated.eligible) {
        codeStatus = 'applied';
        return {
          appliedPromo: matched,
          benefitType: evaluated.kind,
          promoDiscount: evaluated.discount,
          freeItem: evaluated.freeItem,
          codeStatus,
          codeTargetPromo: matched,
          missingForCode: 0,
          nextAutoPromo: null,
          missingForNextAuto: 0,
        };
      }
    }
  }

  // Evaluate automatic promotions (autoApply === true OR promos with benefit and no promoCode)
  const autoCandidates = activePromos.filter((p) => {
    const kind = resolvePromoBenefitType(p);
    if (kind === 'announcement') return false;
    return p.autoApply === true || !(p.promoCode || '').trim();
  });

  let bestAuto: {
    promo: PromotionMessage;
    kind: PromoBenefitType;
    discount: number;
    freeItem: MenuItem | null;
    score: number;
  } | null = null;

  let nextAutoPromo: PromotionMessage | null = null;
  let missingForNextAuto = 0;

  for (const promo of autoCandidates) {
    const minAmt = Math.max(0, Number(promo.minPurchaseAmount) || 0);
    const ev = computePromoValue(promo);
    if (!ev.eligible) continue;

    if (subtotal >= minAmt) {
      if (!bestAuto || ev.estimatedValue > bestAuto.score) {
        bestAuto = {
          promo,
          kind: ev.kind,
          discount: ev.discount,
          freeItem: ev.freeItem,
          score: ev.estimatedValue,
        };
      }
    } else {
      const missing = minAmt - subtotal;
      if (!nextAutoPromo || missing < missingForNextAuto) {
        nextAutoPromo = promo;
        missingForNextAuto = missing;
      }
    }
  }

  return {
    appliedPromo: bestAuto?.promo || null,
    benefitType: bestAuto?.kind || null,
    promoDiscount: bestAuto?.discount || 0,
    freeItem: bestAuto?.freeItem || null,
    codeStatus,
    codeTargetPromo,
    missingForCode,
    nextAutoPromo,
    missingForNextAuto,
  };
}


