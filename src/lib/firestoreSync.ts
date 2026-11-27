import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  auth,
  OperationType,
  handleFirestoreError,
  isAdminUser,
} from './firebase.ts';
import type {
  CustomerProfile,
  DeliveryPricingConfig,
  DeliveryZone,
  Driver,
  DriverShiftClosure,
  MenuCategory,
  MenuItem,
  Order,
  RestaurantSchedule,
  SupportMessage,
} from '../types.ts';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeId(raw: string, fallbackPrefix = 'doc'): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return clean && SAFE_ID_REGEX.test(clean) ? clean : `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: unknown, maxLength: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return s.slice(0, maxLength);
}

/**
 * Persists the signed-in customer's profile (address, reference, GPS, preferences, loyalty points)
 * to `/customers/{uid}` in Firebase Firestore so it stays synchronized across devices.
 */
export async function syncCustomerProfileToFirestore(
  profile: CustomerProfile
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const uid = sanitizeId(user.uid, 'usr');
  const docPath = `customers/${uid}`;
  const cleanEmail = clampString(profile.email || user.email || '', 120).toLowerCase();
  const cleanPhone = clampString(profile.phone || '0000-0000', 30);
  const cleanName = clampString(profile.name || user.displayName || 'Cliente', 80);

  if (!EMAIL_REGEX.test(cleanEmail) || cleanPhone.length < 6 || !cleanName) {
    return;
  }

  try {
    const ref = doc(db, 'customers', uid);
    const snap = await getDoc(ref);
    const admin = isAdminUser(user);
    const safePoints = admin
      ? Math.max(0, Math.round(Number(profile.points) || 0))
      : snap.exists()
      ? typeof snap.data().points === 'number'
        ? snap.data().points
        : 0
      : 0;

    const payload: Record<string, unknown> = {
      uid,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      address: clampString(profile.address || '', 240),
      reference: clampString(profile.reference || '', 240),
      lat: Number.isFinite(profile.coords?.lat) ? Number(profile.coords?.lat) : 9.886006,
      lng: Number.isFinite(profile.coords?.lng) ? Number(profile.coords?.lng) : -83.807596,
      preferredMode: profile.preferredMode === 'pickup' ? 'pickup' : 'express',
      preferredPayment:
        profile.preferredPayment &&
        ['efectivo', 'tarjeta_entrega', 'sinpe', 'tarjeta_online', 'pago_en_local'].includes(
          profile.preferredPayment
        )
          ? profile.preferredPayment
          : 'efectivo',
      points: safePoints,
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

/**
 * Subscribes in real time to the signed-in customer's Firestore profile.
 */
export function subscribeCustomerProfileFromFirestore(
  uid: string,
  onProfile: (profile: Partial<CustomerProfile>) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const docPath = `customers/${safeUid}`;
  return onSnapshot(
    doc(db, 'customers', safeUid),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onProfile({
        id: safeUid,
        uid: safeUid,
        name: typeof d.name === 'string' ? d.name : undefined,
        email: typeof d.email === 'string' ? d.email : undefined,
        phone: typeof d.phone === 'string' ? d.phone : undefined,
        address: typeof d.address === 'string' ? d.address : undefined,
        reference: typeof d.reference === 'string' ? d.reference : undefined,
        coords:
          typeof d.lat === 'number' && typeof d.lng === 'number'
            ? { lat: d.lat, lng: d.lng }
            : undefined,
        preferredMode: d.preferredMode === 'pickup' ? 'pickup' : 'express',
        preferredPayment: d.preferredPayment,
        points: typeof d.points === 'number' ? d.points : undefined,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, docPath);
    }
  );
}

/**
 * Persists a Driver profile using the Split Collection strategy:
 * - Public non-PII card at `/drivers/{driverId}`
 * - Isolated PII contact doc (email, phone) at `/drivers/{driverId}/contact/info`
 * Executed atomically in a single Firestore batch.
 */
export async function syncDriverToFirestore(driver: Driver): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const isAdmin = isAdminUser(user);
  const driverId = sanitizeId(driver.id, 'drv');
  const ownerUid = sanitizeId(driver.uid || user.uid, 'usr');
  if (!isAdmin && ownerUid !== user.uid) return;

  const cleanEmail = clampString(driver.email, 120).toLowerCase();
  const cleanPhone = clampString(driver.phone, 30);
  const cleanName = clampString(driver.name, 80);
  const cleanVehicle = clampString(driver.vehicle || 'Moto Express', 80);
  const cleanPlate = clampString(driver.plate || 'PENDIENTE', 24).toUpperCase();
  const cleanNotes = clampString(driver.notes || '', 200);

  if (!cleanName || !EMAIL_REGEX.test(cleanEmail) || cleanPhone.length < 6) {
    return;
  }

  const batch = writeBatch(db);
  const publicRef = doc(db, 'drivers', driverId);
  const contactRef = doc(db, 'drivers', driverId, 'contact', 'info');

  batch.set(publicRef, {
    id: driverId,
    uid: ownerUid,
    name: cleanName,
    vehicle: cleanVehicle,
    plate: cleanPlate,
    online: Boolean(driver.online),
    ratingAvg: Number.isFinite(driver.ratingAvg) ? Number(driver.ratingAvg) : 5.0,
    lat: Number.isFinite(driver.coords?.lat) ? Number(driver.coords.lat) : 9.886006,
    lng: Number.isFinite(driver.coords?.lng) ? Number(driver.coords.lng) : -83.807596,
    updatedAt: serverTimestamp(),
  });

  batch.set(contactRef, {
    driverId,
    uid: ownerUid,
    email: cleanEmail,
    phone: cleanPhone,
    notes: cleanNotes,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${driverId}`);
  }
}

/**
 * Deletes a driver's public + private contact docs atomically (Admin only).
 */
export async function deleteDriverFromFirestore(driverId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isAdminUser(user)) return;

  const safeId = sanitizeId(driverId, 'drv');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'drivers', safeId, 'contact', 'info'));
  batch.delete(doc(db, 'drivers', safeId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `drivers/${safeId}`);
  }
}

/**
 * Reads all drivers from Firestore (for Admin, loads both public card and isolated contact PII).
 */
export function subscribeDriversForAdmin(
  onDrivers: (drivers: Driver[]) => void
): Unsubscribe {
  const colPath = 'drivers';
  return onSnapshot(
    collection(db, colPath),
    async (snap) => {
      if (snap.empty) return;
      const results: Driver[] = [];
      for (const dSnap of snap.docs) {
        const pub = dSnap.data();
        let email = '';
        let phone = '';
        let notes = '';
        try {
          const contactSnap = await getDoc(doc(db, 'drivers', dSnap.id, 'contact', 'info'));
          if (contactSnap.exists()) {
            const c = contactSnap.data();
            email = typeof c.email === 'string' ? c.email : '';
            phone = typeof c.phone === 'string' ? c.phone : '';
            notes = typeof c.notes === 'string' ? c.notes : '';
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `drivers/${dSnap.id}/contact/info`);
        }
        results.push({
          id: dSnap.id,
          uid: typeof pub.uid === 'string' ? pub.uid : undefined,
          name: String(pub.name || ''),
          email,
          phone,
          vehicle: String(pub.vehicle || 'Moto Express'),
          plate: String(pub.plate || ''),
          online: Boolean(pub.online),
          coords: {
            lat: typeof pub.lat === 'number' ? pub.lat : 9.886006,
            lng: typeof pub.lng === 'number' ? pub.lng : -83.807596,
          },
          ratingAvg: typeof pub.ratingAvg === 'number' ? pub.ratingAvg : 5.0,
          notes: notes || undefined,
        });
      }
      if (results.length > 0) {
        onDrivers(results);
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  );
}

/**
 * Persists an Order snapshot (including assigned driver contact snapshot) to `/orders/{orderId}`.
 */
export async function syncOrderToFirestore(order: Order): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const orderId = sanitizeId(order.id, 'ord');
  const docPath = `orders/${orderId}`;
  const customerUid = sanitizeId(order.customerUid || user.uid, 'usr');
  const admin = isAdminUser(user);

  try {
    const ref = doc(db, 'orders', orderId);
    const snap = await getDoc(ref);
    if (snap.exists() && !admin) {
      // Non-admins only create new PENDIENTE orders; subsequent updates go through server/admin or driver action
      return;
    }

    const payload: Record<string, unknown> = {
      id: orderId,
      orderNumber: Number(order.orderNumber) || 1001,
      kitchenCode: clampString(order.kitchenCode || `ORD-${order.orderNumber}`, 20),
      customerUid,
      status: snap.exists() ? order.status : admin ? order.status : 'PENDIENTE',
      mode: order.mode === 'pickup' ? 'pickup' : 'express',
      customerName: clampString(order.customer.name, 80),
      customerPhone: clampString(order.customer.phone, 30),
      customerAddress: clampString(order.customer.address || '', 240),
      subtotal: Number(order.subtotal) || 0,
      deliveryFee: Number(order.deliveryFee) || 0,
      total: Number(order.total) || 0,
      createdAt: snap.exists() ? snap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (order.driverId) payload.driverId = sanitizeId(order.driverId, 'drv');
    if (order.driverUid) payload.driverUid = sanitizeId(order.driverUid, 'usr');
    if (order.driverName) payload.driverName = clampString(order.driverName, 80);
    if (order.driverPhone) payload.driverPhone = clampString(order.driverPhone, 30);
    if (order.driverEmail) payload.driverEmail = clampString(order.driverEmail, 120).toLowerCase();
    if (order.driverVehicle) payload.driverVehicle = clampString(order.driverVehicle, 80);
    if (order.driverPlate) payload.driverPlate = clampString(order.driverPlate, 24).toUpperCase();

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

/**
 * Persists a customer-driver or customer-support chat message in `/orders/{orderId}/messages/{messageId}`.
 */
export async function syncOrderMessageToFirestore(
  orderId: string,
  message: SupportMessage,
  channel: 'motorizado' | 'soporte'
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const safeOrderId = sanitizeId(orderId, 'ord');
  const safeMsgId = sanitizeId(message.id, 'msg');
  const docPath = `orders/${safeOrderId}/messages/${safeMsgId}`;

  try {
    await setDoc(doc(db, 'orders', safeOrderId, 'messages', safeMsgId), {
      id: safeMsgId,
      orderId: safeOrderId,
      senderUid: sanitizeId(user.uid, 'usr'),
      sender: message.sender,
      channel,
      authorName: clampString(message.authorName, 80),
      text: clampString(message.text, 600),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

/**
 * Admin cloud mirror: persists menu categories, products, delivery zones, and public settings to Firestore.
 */
export async function syncAdminCatalogSnapshotToFirestore(params: {
  categories?: MenuCategory[];
  menu?: MenuItem[];
  deliveryZones?: DeliveryZone[];
  restaurantName?: string;
  restaurantAddress?: string;
  sinpePhone?: string;
  sinpeAccountName?: string;
  deliveryPricing?: DeliveryPricingConfig;
  restaurantSchedule?: RestaurantSchedule;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isAdminUser(user)) return;

  const batch = writeBatch(db);
  let opCount = 0;

  if (params.categories) {
    for (const cat of params.categories.slice(0, 60)) {
      const cid = sanitizeId(cat.id, 'cat');
      batch.set(doc(db, 'categories', cid), {
        id: cid,
        name: clampString(cat.name, 80),
        sortOrder: Number(cat.sortOrder) || 1,
        iconName: clampString(cat.iconName || 'Utensils', 40),
        active: Boolean(cat.active),
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }
  }

  if (params.menu) {
    for (const item of params.menu.slice(0, 200)) {
      const iid = sanitizeId(item.id, 'prod');
      batch.set(doc(db, 'menu', iid), {
        id: iid,
        posSku: clampString(item.posSku || iid, 64),
        name: clampString(item.name, 120),
        description: clampString(item.description || '', 400),
        categoryId: sanitizeId(item.categoryId, 'cat'),
        category: clampString(item.category || 'GENERAL', 80),
        price: Number(item.price) || 0,
        active: Boolean(item.active),
        available: Boolean(item.available),
        prepMinutes: Math.max(1, Number(item.prepMinutes) || 12),
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }
  }

  if (params.deliveryZones) {
    for (const z of params.deliveryZones.slice(0, 60)) {
      const zid = sanitizeId(z.id, 'zone');
      batch.set(doc(db, 'deliveryZones', zid), {
        id: zid,
        name: clampString(z.name, 80),
        fee: Math.max(0, Number(z.fee) || 0),
        radiusKm: Math.max(0.1, Number(z.radiusKm) || 1),
        shapeType: z.shapeType === 'polygon' ? 'polygon' : 'circle',
        color: clampString(z.color || '#D94E28', 20),
        minOrderAmount: Math.max(0, Number(z.minOrderAmount) || 0),
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }
  }

  if (params.restaurantName && params.restaurantAddress) {
    batch.set(doc(db, 'settings', 'public'), {
      restaurantName: clampString(params.restaurantName, 120),
      restaurantAddress: clampString(params.restaurantAddress, 200),
      sinpePhone: clampString(params.sinpePhone || '', 30),
      sinpeAccountName: clampString(params.sinpeAccountName || '', 100),
      updatedAt: serverTimestamp(),
    });
    opCount++;
  }

  if (opCount === 0) return;

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'catalog_batch');
  }
}

/**
 * Subscribes to orders belonging to the signed-in customer (`where('customerUid', '==', uid)`).
 */
export function subscribeMyOrdersCount(
  uid: string,
  onCount: (count: number) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const q = query(collection(db, 'orders'), where('customerUid', '==', safeUid));
  return onSnapshot(
    q,
    (snap) => {
      onCount(snap.size);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'orders');
    }
  );
}

/**
 * Persists a driver daily shift closure / settlement summary to `/driverShifts/{shiftId}`.
 */
export async function syncDriverShiftToFirestore(
  closure: DriverShiftClosure
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const shiftId = sanitizeId(closure.id, 'shift');
  const driverId = sanitizeId(closure.driverId, 'drv');
  const driverUid = sanitizeId(closure.driverUid || user.uid, 'usr');
  if (!isAdminUser(user) && driverUid !== user.uid) return;

  const docPath = `driverShifts/${shiftId}`;
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(closure.businessDate)
    ? closure.businessDate
    : new Date().toISOString().slice(0, 10);

  const payload: Record<string, unknown> = {
    id: shiftId,
    driverId,
    driverUid,
    driverName: clampString(closure.driverName, 80),
    businessDate: cleanDate,
    tripsCount: Math.max(0, Math.round(Number(closure.tripsCount) || 0)),
    totalEarnings: Math.max(0, Number(closure.totalEarnings) || 0),
    cashToSettle: Math.max(0, Number(closure.cashToSettle) || 0),
    sinpeTotal: Math.max(0, Number(closure.sinpeTotal) || 0),
    cardTotal: Math.max(0, Number(closure.cardTotal) || 0),
    notes: clampString(closure.notes || '', 200),
    closedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'driverShifts', shiftId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}
