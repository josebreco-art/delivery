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

export interface PromotionMessage {
  id: string;
  title: string;
  message: string;
  promoCode?: string;
  discountPercent?: number;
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
  openTime: string; // "10:00"
  closeTime: string; // "21:00"
  expressEnabled: boolean;
  pickupEnabled: boolean;
}

export interface HolidaySchedule {
  id: string;
  date: string; // "2026-12-25"
  name: string; // "Navidad"
  closed: boolean;
  openTime?: string;
  closeTime?: string;
}

export interface RestaurantSchedule {
  weekly: Record<string, DaySchedule>; // '1' (Mon) through '0' or '7' (Sun)
  holidays: HolidaySchedule[];
  specialMessageClosed?: string;
}

export const DEFAULT_RESTAURANT_SCHEDULE: RestaurantSchedule = {
  weekly: {
    '1': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true },
    '2': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true },
    '3': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true },
    '4': { enabled: true, openTime: '10:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true },
    '5': { enabled: true, openTime: '10:00', closeTime: '22:00', expressEnabled: true, pickupEnabled: true },
    '6': { enabled: true, openTime: '10:00', closeTime: '22:00', expressEnabled: true, pickupEnabled: true },
    '0': { enabled: true, openTime: '11:00', closeTime: '21:00', expressEnabled: true, pickupEnabled: true },
  },
  holidays: [
    { id: 'h1', date: '2026-12-25', name: 'Navidad', closed: true },
    { id: 'h2', date: '2027-01-01', name: 'Año Nuevo', closed: true },
  ],
  specialMessageClosed: 'El restaurante se encuentra cerrado en este momento. ¡Te esperamos en nuestro horario habitual!',
};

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

