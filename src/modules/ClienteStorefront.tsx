import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  BootstrapState,
  MenuCategory,
  MenuItem,
  Order,
  OrderMode,
  PaymentMethod,
  Coordinates,
  DeliveryQuote,
  DEFAULT_DELIVERY_PRICING,
  RESTAURANT_COORDS,
  calculateDistanceKm,
  calculateDeliveryFee,
  estimateRoadDistanceKm,
  isWithinDeliveryCoverage,
  formatCurrency,
  formatPromoBenefitSummary,
  evaluatePromotionForCart,
  evaluateScheduleForMode,
  resolvePromoBenefitType,
  getOrderCode,
  getPaymentMethodLabel,
  getStatusLabel,
} from '../types.ts';
import { downloadOrderReceiptPdf } from '../lib/pdfReceipt.ts';
import { InteractiveMap, MapGpsNotice, RouteInfo } from '../components/InteractiveMap.tsx';
import {
  ShoppingBag,
  Star,
  Download,
  MessageSquare,
  Send,
  Plus,
  Minus,
  X,
  Check,
  Copy,
  Gift,
  Navigation,
  Bell,
  Store,
  Bike,
  CreditCard,
  Banknote,
  Smartphone,
  AlertCircle,
  UtensilsCrossed,
  ChevronRight,
  ChevronLeft,
  MapPin,
  Loader2,
  BookmarkCheck,
  Trash2,
  Zap,
  Phone,
  Mail,
  Tag,
} from 'lucide-react';
import {
  syncCustomerProfileToFirestore,
  syncOrderToFirestore,
  syncOrderMessageToFirestore,
} from '../lib/firestoreSync.ts';

interface CartEntry {
  key: string;
  menuItem: MenuItem;
  quantity: number;
  selectedModifierIds: string[];
  notes: string;
}

interface ClienteStorefrontProps {
  data: BootstrapState;
  onOrderCreated: (order: Order) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
}

type ClienteTab = 'menu' | 'tracking' | 'historial' | 'fidelidad';
type CheckoutStep = 1 | 2 | 3;
type GpsStatus = 'idle' | 'locating' | 'detected' | 'approximate' | 'denied' | 'unsupported';

const CUSTOMER_STORAGE_KEY = 'sabor_cervanteno_customer_v1';
const PLUS_CODE_PREFIX_RE =
  /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}(?:,\s*|\s+)?/i;
const GENERIC_HIGHWAY_RE = /^Ruta Nacional Primaria \d+,\s*Provincia de /i;

function isStaleAutoAddress(addr: string): boolean {
  const t = addr.trim();
  return PLUS_CODE_PREFIX_RE.test(t) || GENERIC_HIGHWAY_RE.test(t);
}

interface NearbyGooglePlace {
  placeId: string;
  name: string;
  formattedAddress: string;
  distanceMeters: number;
  coords: Coordinates;
  isArea?: boolean;
}

interface SavedCustomerStorage {
  name: string;
  phone: string;
  email: string;
  address: string;
  reference: string;
  coords?: Coordinates;
  orderMode: OrderMode;
  paymentMethod: PaymentMethod;
  hasManualAddress?: boolean;
  updatedAt: string;
}

function loadSavedCustomer(): SavedCustomerStorage | null {
  try {
    const raw = window.localStorage.getItem(CUSTOMER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedCustomerStorage>;
    const rawAddr = typeof parsed.address === 'string' ? parsed.address : '';
    const wasUnconfirmedPlusCode = PLUS_CODE_PREFIX_RE.test(rawAddr.trim()) && !parsed.hasManualAddress;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      address: wasUnconfirmedPlusCode ? '' : rawAddr,
      reference: typeof parsed.reference === 'string' ? parsed.reference : '',
      coords:
        !wasUnconfirmedPlusCode &&
        parsed.coords &&
        typeof parsed.coords.lat === 'number' &&
        typeof parsed.coords.lng === 'number'
          ? parsed.coords
          : undefined,
      orderMode: parsed.orderMode === 'pickup' ? 'pickup' : 'express',
      paymentMethod:
        parsed.paymentMethod === 'tarjeta_entrega' ||
        parsed.paymentMethod === 'sinpe' ||
        parsed.paymentMethod === 'tarjeta_online'
          ? parsed.paymentMethod
          : 'efectivo',
      hasManualAddress: wasUnconfirmedPlusCode ? false : Boolean(parsed.hasManualAddress),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export const ClienteStorefront: React.FC<ClienteStorefrontProps> = ({
  data,
  onOrderCreated,
  onNotify,
  cartOpen,
  setCartOpen,
}) => {
  const initialSaved = useMemo(() => loadSavedCustomer(), []);

  const [activeTab, setActiveTab] = useState<ClienteTab>('menu');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');

  // Cart & Product Modal
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [modalItem, setModalItem] = useState<MenuItem | null>(null);
  const [modalMods, setModalMods] = useState<string[]>([]);
  const [modalNotes, setModalNotes] = useState('');
  const [modalQty, setModalQty] = useState(1);

  // Location & Saved Profile Quick Modal (view/edit map & saved profile right from storefront)
  const [locationModalOpen, setLocationModalOpen] = useState(false);

  // Sequential Checkout State (Paso 1: Productos -> Paso 2: Entrega y Datos -> Paso 3: Pago)
  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>(1);
  const [orderMode, setOrderMode] = useState<OrderMode>(initialSaved?.orderMode || 'express');
  const [custName, setCustName] = useState(initialSaved?.name || '');
  const [custPhone, setCustPhone] = useState(initialSaved?.phone || '');
  const [custEmail, setCustEmail] = useState(initialSaved?.email || '');
  const [custAddress, setCustAddress] = useState(initialSaved?.address || '');
  const [custRef, setCustRef] = useState(initialSaved?.reference || '');
  const [custCoords, setCustCoords] = useState<Coordinates>(
    initialSaved?.coords || data.restaurantCoords || RESTAURANT_COORDS
  );
  const [hasManualAddress, setHasManualAddress] = useState<boolean>(
    Boolean(initialSaved?.hasManualAddress)
  );
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('idle');
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [gpsNotice, setGpsNotice] = useState<MapGpsNotice | null>(null);
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyGooglePlace[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    initialSaved?.paymentMethod || 'efectivo'
  );
  const [cashGiven, setCashGiven] = useState<string>('10000');
  const [sinpeRef, setSinpeRef] = useState('');
  const [cardNumber, setCardNumber] = useState('4532 •••• •••• 8821');
  const [cardExp, setCardExp] = useState('08/28');
  const [cardCvv, setCardCvv] = useState('412');
  const [redeemPoints, setRedeemPoints] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedSinpe, setCopiedSinpe] = useState(false);

  // Tracking, Chat & Rating
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [trackingRouteInfo, setTrackingRouteInfo] = useState<RouteInfo | null>(null);
  const [supportDraft, setSupportDraft] = useState('');
  const [driverChatDraft, setDriverChatDraft] = useState('');
  const [sendingDriverMsg, setSendingDriverMsg] = useState(false);
  const [foodStars, setFoodStars] = useState(5);
  const [driverStars, setDriverStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');

  const hasManualAddressRef = useRef(hasManualAddress);
  hasManualAddressRef.current = hasManualAddress;
  const custAddressRef = useRef(custAddress);
  custAddressRef.current = custAddress;
  const userMovedPinRef = useRef(false);

  const reverseGeocodePoint = useCallback(
    async (coords: Coordinates, forceOverwrite: boolean, keepCurrentAddress = false) => {
      try {
        const res = await fetch(
          `/api/geocode/reverse?lat=${encodeURIComponent(coords.lat)}&lng=${encodeURIComponent(
            coords.lng
          )}`
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          formattedAddress?: string;
          nearbyPlaces?: NearbyGooglePlace[];
        };
        if (Array.isArray(json.nearbyPlaces)) {
          setNearbyPlaces(json.nearbyPlaces);
        }
        if (
          !keepCurrentAddress &&
          json.formattedAddress &&
          (forceOverwrite ||
            !hasManualAddressRef.current ||
            !custAddressRef.current.trim() ||
            isStaleAutoAddress(custAddressRef.current))
        ) {
          setCustAddress(json.formattedAddress);
        }
      } catch {
        // Keep coordinates silently if offline
      }
    },
    []
  );

  const detectCurrentLocation = useCallback(
    (opts?: { silent?: boolean; forceAddressOverwrite?: boolean }) => {
      const silent = Boolean(opts?.silent);
      const forceAddressOverwrite = Boolean(opts?.forceAddressOverwrite);

      if (!navigator.geolocation) {
        setGpsStatus('unsupported');
        setGpsNotice({
          tone: 'info',
          message: 'Tu navegador no soporta GPS; busca tu dirección o toca el mapa.',
        });
        return;
      }

      const handleSuccess = (pos: GeolocationPosition) => {
        const coords: Coordinates = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        const accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 9999;
        const isUnusableCountryIp = accuracy > 15000;
        const isApproximateNetwork = accuracy > 150;

        if (isUnusableCountryIp) {
          setGpsStatus('approximate');
          setGpsAccuracyMeters(null);
          setGpsNotice({
            tone: 'warning',
            message: `Señal muy imprecisa (±${Math.round(
              accuracy / 1000
            )} km). Usa el buscador de Google Maps o toca el mapa para fijar tu punto.`,
          });
          if (forceAddressOverwrite) {
            setCustCoords(coords);
            setHasManualAddress(false);
            reverseGeocodePoint(coords, true);
          }
          return;
        }

        if (forceAddressOverwrite || !userMovedPinRef.current) {
          setCustCoords(coords);
        }
        if (forceAddressOverwrite) {
          setHasManualAddress(false);
        }

        if (isApproximateNetwork) {
          setGpsStatus('approximate');
          setGpsAccuracyMeters(Math.round(accuracy));
          setGpsNotice({
            tone: 'warning',
            message: `Ubicación por red/Wi-Fi (±${Math.round(
              accuracy
            )} m). Si estás en computadora, arrastra el pin rojo o busca tu lugar para precisión exacta.`,
          });
        } else {
          setGpsStatus('detected');
          setGpsAccuracyMeters(null);
          setGpsNotice({
            tone: 'success',
            message: `GPS exacto detectado (±${Math.round(accuracy)} m).`,
          });
        }

        reverseGeocodePoint(coords, forceAddressOverwrite);
        if (!silent) {
          onNotify(
            isApproximateNetwork
              ? 'Zona detectada en el mapa; puedes mover el pin rojo para afinar tu casa.'
              : 'Ubicación exacta detectada en el mapa.',
            'success'
          );
        }
      };

      const handleFailure = () => {
        setGpsStatus('denied');
        setGpsNotice({
          tone: 'info',
          message:
            'No pudimos acceder a tu GPS automático. Busca tu dirección arriba o toca el mapa.',
        });
      };

      setGpsStatus('locating');
      navigator.geolocation.getCurrentPosition(
        handleSuccess,
        (err) => {
          // Retry once with lower-accuracy network/Wi-Fi lookup on timeout/unavailable
          if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
            navigator.geolocation.getCurrentPosition(
              handleSuccess,
              handleFailure,
              { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
            );
          } else {
            handleFailure();
          }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    },
    [onNotify, reverseGeocodePoint]
  );

  // Automatic geolocation immediately when opening the app
  useEffect(() => {
    detectCurrentLocation({ silent: true, forceAddressOverwrite: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically save customer profile & location changes in localStorage on every update
  useEffect(() => {
    try {
      const payload: SavedCustomerStorage = {
        name: custName,
        phone: custPhone,
        email: custEmail,
        address: custAddress,
        reference: custRef,
        coords: custCoords,
        orderMode,
        paymentMethod,
        hasManualAddress,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }, [
    custName,
    custPhone,
    custEmail,
    custAddress,
    custRef,
    custCoords,
    orderMode,
    paymentMethod,
    hasManualAddress,
  ]);

  const syncProfileToServer = useCallback(() => {
    if (!custName.trim() && !custPhone.trim() && !custAddress.trim()) return;
    fetch('/api/customer/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: custName,
        phone: custPhone,
        email: custEmail,
        address: custAddress,
        reference: custRef,
        coords: custCoords,
        preferredMode: orderMode,
        preferredPayment: paymentMethod,
      }),
    }).catch(() => {
      // LocalStorage already preserves full state cleanly
    });

    // Also mirror profile (address, reference, coords, preferences, points) to Firebase Firestore when signed in
    syncCustomerProfileToFirestore({
      id: data.customerProfile.id,
      name: custName,
      phone: custPhone,
      email: custEmail,
      address: custAddress,
      reference: custRef,
      coords: custCoords,
      preferredMode: orderMode,
      preferredPayment: paymentMethod,
      points: data.customerProfile.points,
    }).catch(() => {});
  }, [
    custName,
    custPhone,
    custEmail,
    custAddress,
    custRef,
    custCoords,
    orderMode,
    paymentMethod,
    data.customerProfile.id,
    data.customerProfile.points,
  ]);

  // If saved coordinates exist on load, refresh nearby Google Maps places (and upgrade any stale generic highway address)
  useEffect(() => {
    if (initialSaved?.coords) {
      reverseGeocodePoint(initialSaved.coords, isStaleAutoAddress(initialSaved.address));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMapPickCoords = useCallback(
    (coords: Coordinates, resolvedAddress?: string) => {
      userMovedPinRef.current = true;
      setCustCoords(coords);
      setGpsStatus('detected');
      setGpsAccuracyMeters(null);
      if (resolvedAddress) {
        setCustAddress(resolvedAddress);
        setHasManualAddress(false);
        setGpsNotice({
          tone: 'success',
          message: `Ubicado en Google Maps: ${resolvedAddress}`,
        });
        // Refresh 1-tap nearby places silently while keeping the exact chosen Google Maps name
        reverseGeocodePoint(coords, false, true);
        return;
      }
      setHasManualAddress(false);
      setGpsNotice({
        tone: 'success',
        message: 'Pin actualizado. Guardando el nombre exacto de Google Maps...',
      });
      reverseGeocodePoint(coords, true);
    },
    [reverseGeocodePoint]
  );

  const handleSelectNearbyPlace = useCallback((place: NearbyGooglePlace) => {
    userMovedPinRef.current = true;
    setCustCoords(place.coords);
    setCustAddress(place.formattedAddress);
    setHasManualAddress(false);
    setGpsStatus('detected');
    setGpsAccuracyMeters(null);
    setGpsNotice({
      tone: 'success',
      message: `Ubicación guardada: ${place.name}`,
    });
  }, []);

  const handleClearSavedData = () => {
    try {
      window.localStorage.removeItem(CUSTOMER_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustAddress('');
    setCustRef('');
    setHasManualAddress(false);
    userMovedPinRef.current = false;
    detectCurrentLocation({ silent: true, forceAddressOverwrite: true });
    onNotify('Datos guardados limpiados. Detectando ubicación actual...', 'info');
  };

  const hasSavedCheckoutProfile = useMemo(() => {
    const basicOk = Boolean(custName.trim() && custPhone.trim());
    if (!basicOk) return false;
    return orderMode === 'pickup' ? true : Boolean(custAddress.trim());
  }, [custName, custPhone, custAddress, orderMode]);

  const activePromos = useMemo(
    () => data.promotions.filter((p) => p.active !== false),
    [data.promotions]
  );

  const [scheduleTick, setScheduleTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setScheduleTick((t) => t + 1), 30000);
    return () => window.clearInterval(id);
  }, []);

  const expressScheduleStatus = useMemo(
    () => evaluateScheduleForMode(data.restaurantSchedule, 'express', new Date()),
    [data.restaurantSchedule, scheduleTick]
  );

  const pickupScheduleStatus = useMemo(
    () => evaluateScheduleForMode(data.restaurantSchedule, 'pickup', new Date()),
    [data.restaurantSchedule, scheduleTick]
  );

  const activeModeScheduleStatus =
    orderMode === 'pickup' ? pickupScheduleStatus : expressScheduleStatus;

  const activeOrder = useMemo(() => {
    if (selectedOrderId) {
      return data.orders.find((o) => o.id === selectedOrderId) || data.orders[0];
    }
    return data.orders[0];
  }, [data.orders, selectedOrderId]);

  const activeCategories = useMemo(() => {
    return [...data.categories]
      .filter((c) => c.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [data.categories]);

  const activeCategoryIds = useMemo(
    () => new Set(activeCategories.map((c) => c.id)),
    [activeCategories]
  );

  const visibleMenuProducts = useMemo(
    () => data.menu.filter((item) => item.active && activeCategoryIds.has(item.categoryId)),
    [data.menu, activeCategoryIds]
  );

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    visibleMenuProducts.forEach((m) => {
      map.set(m.categoryId, (map.get(m.categoryId) || 0) + 1);
    });
    return map;
  }, [visibleMenuProducts]);

  // Quick upsell suggestions inside Step 1 of Cart (Adicionales / Refrescos without required modifiers)
  const upsellItems = useMemo(() => {
    return visibleMenuProducts
      .filter(
        (m) =>
          m.available &&
          (m.categoryId === 'cat-1788749616761' || m.categoryId === 'cat-1788127817694') &&
          !cart.some((c) => c.menuItem.id === m.id)
      )
      .slice(0, 4);
  }, [visibleMenuProducts, cart]);

  // Group products by category in commercial sort order
  const groupedMenuSections = useMemo(() => {
    const catsToShow =
      selectedCategoryId === 'ALL'
        ? activeCategories
        : activeCategories.filter((c) => c.id === selectedCategoryId);

    const sections: { category: MenuCategory; items: MenuItem[] }[] = [];
    for (const cat of catsToShow) {
      const items = visibleMenuProducts.filter((item) => item.categoryId === cat.id);
      if (items.length > 0) {
        sections.push({ category: cat, items });
      }
    }
    return sections;
  }, [activeCategories, visibleMenuProducts, selectedCategoryId]);

  const deliveryPricing = data.deliveryPricing || DEFAULT_DELIVERY_PRICING;
  const [liveDeliveryQuote, setLiveDeliveryQuote] = useState<DeliveryQuote | null>(null);
  const [quotingDelivery, setQuotingDelivery] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setQuotingDelivery(true);
      try {
        const res = await fetch(
          `/api/delivery/quote?lat=${encodeURIComponent(custCoords.lat)}&lng=${encodeURIComponent(custCoords.lng)}`
        );
        if (res.ok) {
          const json = (await res.json()) as { quote?: DeliveryQuote };
          if (!cancelled && json.quote) {
            setLiveDeliveryQuote(json.quote);
          }
        }
      } catch {
        // Fallback estimate handles offline smoothly
      } finally {
        if (!cancelled) setQuotingDelivery(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    custCoords.lat,
    custCoords.lng,
    deliveryPricing.baseFee,
    deliveryPricing.baseDistanceKm,
    deliveryPricing.referenceMaxFee,
    deliveryPricing.referenceMaxDistanceKm,
    deliveryPricing.maxCoverageKm,
    deliveryPricing.roundingStep,
  ]);

  const expressQuote = useMemo<DeliveryQuote>(() => {
    const straightLineKm = calculateDistanceKm(data.restaurantCoords, custCoords);
    if (liveDeliveryQuote && Math.abs(liveDeliveryQuote.straightLineKm - straightLineKm) <= 0.15) {
      return liveDeliveryQuote;
    }
    const estKm = estimateRoadDistanceKm(
      data.restaurantCoords,
      custCoords,
      deliveryPricing.roadFallbackFactor
    );
    return {
      distanceKm: estKm,
      straightLineKm,
      durationMinutes: Math.max(2, Math.round((estKm / 28) * 60 + 2)),
      deliveryFee: calculateDeliveryFee(estKm, 'express', deliveryPricing),
      withinCoverage: isWithinDeliveryCoverage(estKm, 'express', deliveryPricing),
      maxCoverageKm: deliveryPricing.maxCoverageKm,
      isFallbackAlgorithm: true,
      source: 'estimate',
    };
  }, [data.restaurantCoords, custCoords, liveDeliveryQuote, deliveryPricing]);

  const cartCalculations = useMemo(() => {
    const subtotal = cart.reduce((sum, entry) => {
      const liveItem = data.menu.find((m) => m.id === entry.menuItem.id) || entry.menuItem;
      const modsPrice = entry.selectedModifierIds.reduce((mSum, id) => {
        const mod = liveItem.modifiers.find((m) => m.id === id);
        return mSum + (mod?.price || 0);
      }, 0);
      return sum + (liveItem.price + modsPrice) * entry.quantity;
    }, 0);

    const promoEval = evaluatePromotionForCart({
      promotions: data.promotions,
      menu: data.menu,
      subtotal,
      enteredCode: appliedPromoCode,
    });
    const promoDiscount = promoEval.promoDiscount || 0;

    const distanceKm = orderMode === 'express' ? expressQuote.distanceKm : 0;
    const deliveryFee = orderMode === 'express' ? expressQuote.deliveryFee : 0;
    const withinCoverage = orderMode === 'pickup' ? true : expressQuote.withinCoverage;

    const postPromoSubtotal = Math.max(0, subtotal - promoDiscount);
    const maxPointsDiscount = Math.floor(postPromoSubtotal * 0.5);
    const availableDiscount = Math.floor(data.customerProfile.points / 10) * 100;
    const loyaltyDiscount = redeemPoints ? Math.min(maxPointsDiscount, availableDiscount) : 0;
    const pointsToRedeem = Math.floor(loyaltyDiscount / 100) * 10;

    const total = Math.max(0, subtotal + deliveryFee - promoDiscount - loyaltyDiscount);
    const pointsToEarn = Math.floor(total / 500);

    const cashNum = Number(cashGiven) || 0;
    const changeDue = paymentMethod === 'efectivo' ? Math.max(0, cashNum - total) : 0;
    const cashInsufficient = paymentMethod === 'efectivo' && cashNum < total;

    return {
      subtotal,
      promoEval,
      promoDiscount,
      distanceKm,
      deliveryFee,
      withinCoverage,
      maxCoverageKm: expressQuote.maxCoverageKm,
      durationMinutes: expressQuote.durationMinutes,
      routeSource: expressQuote.source,
      loyaltyDiscount,
      pointsToRedeem,
      total,
      pointsToEarn,
      changeDue,
      cashInsufficient,
      itemCount: cart.reduce((acc, i) => acc + i.quantity, 0),
    };
  }, [
    cart,
    data.menu,
    data.promotions,
    data.customerProfile.points,
    appliedPromoCode,
    orderMode,
    expressQuote,
    redeemPoints,
    cashGiven,
    paymentMethod,
  ]);

  const getPlainCartQty = (menuItemId: string) => {
    const key = `${menuItemId}____`;
    return cart.find((e) => e.key === key)?.quantity || 0;
  };

  const quickAddPlainItem = (item: MenuItem, delta: number) => {
    if (!item.available && delta > 0) {
      onNotify(`"${item.name}" fue marcado como agotado por cocina.`, 'error');
      return;
    }
    const key = `${item.id}____`;
    setCart((prev) => {
      const existing = prev.find((e) => e.key === key);
      if (existing) {
        return prev
          .map((e) => (e.key === key ? { ...e, quantity: e.quantity + delta } : e))
          .filter((e) => e.quantity > 0);
      }
      if (delta <= 0) return prev;
      return [
        ...prev,
        {
          key,
          menuItem: item,
          quantity: delta,
          selectedModifierIds: [],
          notes: '',
        },
      ];
    });
    if (delta > 0) {
      onNotify(`${item.name} agregado al pedido`, 'success');
    }
  };

  const openProductModal = (item: MenuItem) => {
    if (!item.available) {
      onNotify(`"${item.name}" fue marcado como agotado por cocina.`, 'error');
      return;
    }
    setModalItem(item);
    setModalMods([]);
    setModalNotes('');
    setModalQty(1);
  };

  const handleCardAction = (item: MenuItem) => {
    if (!item.available) {
      onNotify(`"${item.name}" fue marcado como agotado por cocina.`, 'error');
      return;
    }
    if (item.modifiers.length === 0) {
      quickAddPlainItem(item, 1);
    } else {
      openProductModal(item);
    }
  };

  const addModalItemToCart = () => {
    if (!modalItem) return;
    const sortedMods = [...modalMods].sort().join(',');
    const key = `${modalItem.id}__${sortedMods}__${modalNotes.trim()}`;

    setCart((prev) => {
      const existing = prev.find((e) => e.key === key);
      if (existing) {
        return prev.map((e) => (e.key === key ? { ...e, quantity: e.quantity + modalQty } : e));
      }
      return [
        ...prev,
        {
          key,
          menuItem: modalItem,
          quantity: modalQty,
          selectedModifierIds: modalMods,
          notes: modalNotes.trim(),
        },
      ];
    });
    setModalItem(null);
    onNotify(`${modalItem.name} agregado al pedido`, 'success');
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((e) => (e.key === key ? { ...e, quantity: e.quantity + delta } : e))
        .filter((e) => e.quantity > 0)
    );
  };

  const openCheckoutDrawer = () => {
    setCheckoutStep(1);
    setCartOpen(true);
  };

  const handleGoToStep3 = () => {
    if (!activeModeScheduleStatus.isOpen) {
      onNotify(
        activeModeScheduleStatus.reason || 'Esta modalidad está fuera de horario en este momento.',
        'error'
      );
      return;
    }
    if (!custName.trim() || !custPhone.trim()) {
      onNotify('Ingresa tu nombre completo y teléfono para continuar al pago.', 'error');
      return;
    }
    if (orderMode === 'express' && !custAddress.trim()) {
      onNotify('Ingresa la dirección exacta de entrega para el envío Express.', 'error');
      return;
    }
    if (orderMode === 'express' && !cartCalculations.withinCoverage) {
      onNotify(
        `Tu ubicación (${cartCalculations.distanceKm} km por carretera) supera la cobertura máxima Express de ${cartCalculations.maxCoverageKm} km. Puedes elegir Retiro en el local.`,
        'error'
      );
      return;
    }
    syncProfileToServer();
    setCheckoutStep(3);
  };

  const handleUseBrowserGps = () => {
    detectCurrentLocation({ silent: false, forceAddressOverwrite: true });
  };

  const handleCopySinpe = () => {
    navigator.clipboard?.writeText(data.posConfig.sinpePhone);
    setCopiedSinpe(true);
    setTimeout(() => setCopiedSinpe(false), 2000);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    if (!custName.trim() || !custPhone.trim()) {
      setCheckoutStep(2);
      onNotify('Ingresa tu nombre y teléfono para continuar.', 'error');
      return;
    }
    if (orderMode === 'express' && !custAddress.trim()) {
      setCheckoutStep(2);
      onNotify('Ingresa la dirección exacta para el envío Express.', 'error');
      return;
    }
    if (orderMode === 'express' && !cartCalculations.withinCoverage) {
      setCheckoutStep(2);
      onNotify(
        `Tu ubicación (${cartCalculations.distanceKm} km por carretera) supera la cobertura máxima Express (${cartCalculations.maxCoverageKm} km).`,
        'error'
      );
      return;
    }
    if (orderMode === 'express' && paymentMethod === 'efectivo' && cartCalculations.cashInsufficient) {
      onNotify('El monto en efectivo debe cubrir el total del pedido.', 'error');
      return;
    }
    if (orderMode === 'express' && paymentMethod === 'sinpe' && !sinpeRef.trim()) {
      onNotify('Ingresa el número de comprobante SINPE Móvil.', 'error');
      return;
    }

    syncProfileToServer();
    setSubmitting(true);
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: orderMode,
          redeemPoints: cartCalculations.pointsToRedeem,
          promoCode: appliedPromoCode || undefined,
          customer: {
            name: custName,
            phone: custPhone,
            email: orderMode === 'express' ? custEmail : '',
            address: orderMode === 'express' ? custAddress : '',
            reference: orderMode === 'express' ? custRef : '',
            coords: custCoords,
          },
          items: cart.map((entry) => ({
            menuItemId: entry.menuItem.id,
            quantity: entry.quantity,
            selectedModifierIds: entry.selectedModifierIds,
            notes: entry.notes,
          })),
          payment:
            orderMode === 'pickup'
              ? { method: 'pago_en_local' as PaymentMethod }
              : {
                  method: paymentMethod,
                  cashGiven: paymentMethod === 'efectivo' ? Number(cashGiven) : undefined,
                  sinpeReference: paymentMethod === 'sinpe' ? sinpeRef : undefined,
                  cardLast4: paymentMethod === 'tarjeta_online' ? cardNumber.slice(-4) : undefined,
                },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo procesar el pedido.', 'error');
        return;
      }

      setCart([]);
      setAppliedPromoCode('');
      setPromoCodeInput('');
      setCheckoutStep(1);
      setCartOpen(false);
      setSelectedOrderId(json.order.id);
      setActiveTab('tracking');
      onOrderCreated(json.order);
      syncOrderToFirestore(json.order).catch(() => {});
      onNotify(
        `Pedido ${getOrderCode(json.order)} enviado a cocina. Esperando confirmación.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión al enviar el pedido.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !supportDraft.trim()) return;
    try {
      const res = await fetch(`/api/orders/${activeOrder.id}/support`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: 'cliente',
          authorName: activeOrder.customer.name,
          text: supportDraft,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.message) {
          syncOrderMessageToFirestore(activeOrder.id, json.message, 'soporte').catch(() => {});
        }
        setSupportDraft('');
      }
    } catch {
      onNotify('Error enviando mensaje de soporte.', 'error');
    }
  };

  const handleSendDriverChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !driverChatDraft.trim() || sendingDriverMsg) return;
    setSendingDriverMsg(true);
    try {
      const res = await fetch(`/api/orders/${activeOrder.id}/driver-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: 'cliente',
          authorName: activeOrder.customer.name,
          text: driverChatDraft.trim(),
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.message) {
          syncOrderMessageToFirestore(activeOrder.id, json.message, 'motorizado').catch(() => {});
        }
        setDriverChatDraft('');
      } else {
        const json = await res.json().catch(() => ({}));
        onNotify(json.error || 'No se pudo enviar el mensaje al motorizado.', 'error');
      }
    } catch {
      onNotify('Error de conexión enviando mensaje al motorizado.', 'error');
    } finally {
      setSendingDriverMsg(false);
    }
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder) return;
    try {
      const res = await fetch(`/api/orders/${activeOrder.id}/rating`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          foodStars,
          driverStars,
          comment: ratingComment,
        }),
      });
      if (res.ok) {
        onNotify('¡Gracias! Tu calificación fue registrada.', 'success');
        setRatingComment('');
      }
    } catch {
      onNotify('No se pudo guardar la calificación.', 'error');
    }
  };

  const enableBrowserNotifications = async () => {
    if (!('Notification' in window)) {
      onNotify('Las alertas en vivo ya están activas en esta pantalla.', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      onNotify('Notificaciones Push del navegador activadas.', 'success');
    } else {
      onNotify('Seguirás viendo las notificaciones en vivo dentro de la app.', 'info');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171614]">
      {/* Animated Brand Banner with Pollo Motorizado */}
      <div className="relative overflow-hidden bg-black text-white border-b border-[#272420]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_50%,rgba(217,78,40,0.18),transparent_55%)]" />
        <div className="relative mx-auto flex max-w-6xl items-center justify-between gap-4 px-3 sm:px-6 py-2.5 sm:py-3.5">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <div className="relative flex flex-col items-center shrink-0">
              <div className="relative flex items-center">
                <img
                  src="/pollo-motorizado.png?v=1"
                  alt="Pollo Motorizado Sabor Cervanteño"
                  className="h-16 sm:h-20 w-auto object-contain animate-pollo-ride select-none"
                />
                <div className="hidden sm:flex flex-col gap-1 -ml-1.5 opacity-80 pointer-events-none" aria-hidden="true">
                  <span className="block h-0.5 w-4 rounded-full bg-[#FBBF24] animate-speed-streak" />
                  <span className="block h-0.5 w-6 rounded-full bg-[#EF4444] animate-speed-streak" />
                  <span className="block h-0.5 w-3 rounded-full bg-[#FBBF24] animate-speed-streak" />
                </div>
              </div>
              <div className="w-24 sm:w-28 h-1 overflow-hidden mt-0.5 opacity-70" aria-hidden="true">
                <div className="flex gap-2 w-[200%] animate-road-scroll">
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/70 shrink-0" />
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/40 shrink-0" />
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/70 shrink-0" />
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/40 shrink-0" />
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/70 shrink-0" />
                  <span className="h-0.5 w-4 rounded-full bg-[#FBBF24]/40 shrink-0" />
                </div>
              </div>
            </div>

            <div className="min-w-0 space-y-0.5">
              <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.14em] text-[#FBBF24]">
                Sabor Cervanteño · Con Gusto
              </p>
              <h1 className="font-display text-lg sm:text-2xl lg:text-[26px] font-extrabold tracking-tight text-white leading-tight truncate">
                {data.restaurantName}
              </h1>
              <p className="text-[11px] sm:text-xs text-neutral-300 truncate">
                Pedidos Express a domicilio y retiro en local
              </p>
            </div>
          </div>

          <div className="hidden md:flex flex-col items-end text-right shrink-0 space-y-0.5">
            <div className="flex items-center gap-3 text-[11px] font-semibold">
              <span className={expressScheduleStatus.isOpen ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}>
                Express: {expressScheduleStatus.openTime}–{expressScheduleStatus.closeTime}
                {!expressScheduleStatus.isOpen ? ' (Cerrado)' : ''}
              </span>
              <span className="text-neutral-600">·</span>
              <span className={pickupScheduleStatus.isOpen ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}>
                Retiro: {pickupScheduleStatus.openTime}–{pickupScheduleStatus.closeTime}
                {!pickupScheduleStatus.isOpen ? ' (Cerrado)' : ''}
              </span>
            </div>
            <span className="text-[11px] text-neutral-400 max-w-[300px] truncate">
              {data.restaurantAddress}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-navigation bar for Customer sections */}
      <div className="border-b border-[#E5E2DC] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-3 sm:px-6 py-2.5 sm:py-3">
          <div className="flex items-center gap-1 overflow-x-auto max-w-full">
            {[
              { id: 'menu', label: 'Menú' },
              { id: 'tracking', label: 'Seguimiento' },
              { id: 'historial', label: `Pedidos (${data.orders.length})` },
              { id: 'fidelidad', label: `Puntos (${data.customerProfile.points})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as ClienteTab)}
                className={`px-3 py-1.5 sm:px-3.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-[#171614] text-white'
                    : 'text-[#5C5852] hover:bg-[#EFECE6] hover:text-[#171614]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={openCheckoutDrawer}
            className="w-full sm:w-auto flex items-center justify-between sm:justify-center gap-3 rounded-xl bg-[#D94E28] px-5 py-3 sm:px-7 sm:py-3.5 text-sm sm:text-base font-extrabold text-white shadow-md hover:bg-[#BF3F1D] hover:shadow-lg active:scale-[0.99] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <ShoppingBag className="h-5 w-5 shrink-0" />
              <span>Carrito</span>
              <span className="inline-flex min-w-[1.5rem] h-6 items-center justify-center rounded-md bg-black/25 px-1.5 font-mono text-xs sm:text-sm font-bold tabular-nums">
                {cartCalculations.itemCount}
              </span>
            </span>
            <span className="font-mono text-sm sm:text-base font-extrabold tabular-nums">
              {formatCurrency(cartCalculations.subtotal)}
            </span>
          </button>
        </div>
      </div>

      {/* TAB 1: MOBILE-FIRST MENU STOREFRONT (PASO 1: ELEGIR PRODUCTOS) */}
      {activeTab === 'menu' && (
        <main className="mx-auto max-w-6xl px-3 sm:px-6 pt-4 sm:pt-8 pb-28 sm:pb-12 space-y-5 sm:space-y-8">
          {/* Compact Automatic Location & Saved Profile Bar (visible immediately on app launch) */}
          <section className="rounded-xl border border-[#E5E2DC] bg-white px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-lg shrink-0 ${
                  gpsStatus === 'detected'
                    ? 'bg-[#F0FDF4] text-[#15803D]'
                    : 'bg-[#FFF5F2] text-[#D94E28]'
                }`}
              >
                {gpsStatus === 'locating' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MapPin className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-[#5C5852]">
                  <span>
                    {gpsStatus === 'locating'
                      ? 'Detectando tu ubicación actual...'
                      : gpsStatus === 'detected'
                      ? 'Ubicación exacta detectada'
                      : gpsStatus === 'approximate'
                      ? 'Ubicación aproximada (ajusta en mapa)'
                      : 'Ubicación de entrega'}
                  </span>
                  {hasSavedCheckoutProfile && (
                    <span className="inline-flex items-center gap-1 text-[#15803D]">
                      <BookmarkCheck className="h-3 w-3" />
                      Datos guardados ({custName.split(' ')[0]})
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm font-semibold text-[#171614] truncate">
                  {orderMode === 'pickup'
                    ? `Retiro en local · ${data.restaurantAddress}`
                    : custAddress.trim() ||
                      `GPS ${custCoords.lat.toFixed(5)}, ${custCoords.lng.toFixed(5)}`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleUseBrowserGps}
                className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] px-2.5 py-1.5 text-xs font-semibold text-[#5C5852] hover:bg-[#F8F7F4] hover:text-[#171614]"
              >
                <Navigation className="h-3 w-3 text-[#D94E28]" />
                Actualizar GPS
              </button>
              <button
                type="button"
                onClick={() => setLocationModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors whitespace-nowrap"
              >
                <MapPin className="h-3.5 w-3.5" />
                Ver mapa y datos
              </button>
              <button
                onClick={() => setActiveTab('tracking')}
                className="sm:hidden rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1.5 text-[11px] font-semibold text-[#171614] whitespace-nowrap shrink-0"
              >
                {activeOrder ? getOrderCode(activeOrder) : 'Seguimiento'}
              </button>
            </div>
          </section>

          {/* Top Promotions or Welcome Banner */}
          {activePromos.length > 0 ? (
            <section className="space-y-2.5">
              <div
                className={`grid gap-3 ${
                  activePromos.length === 1
                    ? 'grid-cols-1'
                    : activePromos.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {activePromos.map((promo) => {
                  const benefitType = resolvePromoBenefitType(promo);
                  const summary = formatPromoBenefitSummary(promo, data.menu);
                  return (
                    <div
                      key={promo.id}
                      className="rounded-2xl border border-[#F5C2B3] bg-gradient-to-br from-[#FFF5F2] via-white to-white px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="font-display text-sm sm:text-base font-bold text-[#171614] leading-snug">
                            {promo.title}
                          </h2>
                          {promo.promoCode && (
                            <span className="rounded bg-[#171614] px-2 py-0.5 font-mono text-[11px] font-bold text-white shrink-0">
                              {promo.promoCode}
                            </span>
                          )}
                        </div>
                        {benefitType !== 'announcement' && (
                          <p className="text-xs sm:text-sm font-semibold text-[#D94E28]">
                            {summary}
                          </p>
                        )}
                        {promo.message && (
                          <p className="text-xs text-[#5C5852] leading-relaxed">
                            {promo.message}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#5C5852]">
                        <span>
                          {promo.promoCode && promo.autoApply === false
                            ? 'Aplica el código en tu carrito'
                            : benefitType !== 'announcement'
                            ? 'Se aplica automáticamente en tu carrito'
                            : 'Promoción vigente'}
                        </span>
                        {promo.promoCode && (
                          <button
                            type="button"
                            onClick={() => {
                              const code = promo.promoCode || '';
                              setPromoCodeInput(code);
                              setAppliedPromoCode(code);
                              setCartOpen(true);
                              onNotify(`Código ${code} aplicado en tu carrito.`, 'success');
                            }}
                            className="rounded-lg bg-[#D94E28] px-3 py-1.5 font-mono text-[11px] font-bold text-white hover:bg-[#BF3F1D] transition-colors shrink-0"
                          >
                            Usar {promo.promoCode}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-[#E5E2DC] bg-white px-5 py-4 sm:px-6 sm:py-5">
              <h1 className="font-display text-lg sm:text-2xl font-bold tracking-tight text-[#171614]">
                Bienvenido Pollo Frito Sabor Cervanteño
              </h1>
            </section>
          )}

          {/* Sticky Mobile & Desktop Category Tabs */}
          <div className="sticky top-[52px] z-30 -mx-3 sm:mx-0 px-3 sm:px-0 py-2.5 bg-[#F8F7F4]/95 backdrop-blur border-b sm:border-b-0 border-[#E5E2DC]">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                onClick={() => setSelectedCategoryId('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  selectedCategoryId === 'ALL'
                    ? 'bg-[#D94E28] text-white'
                    : 'bg-white border border-[#E5E2DC] text-[#5C5852] hover:text-[#171614]'
                }`}
              >
                Todos ({visibleMenuProducts.length})
              </button>
              {activeCategories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategoryId(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    selectedCategoryId === cat.id
                      ? 'bg-[#D94E28] text-white'
                      : 'bg-white border border-[#E5E2DC] text-[#5C5852] hover:text-[#171614]'
                  }`}
                >
                  {cat.name} ({categoryCounts.get(cat.id) || 0})
                </button>
              ))}
            </div>
          </div>

          {/* Menu Sections Grouped by Category */}
          {groupedMenuSections.length === 0 ? (
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-10 text-center text-sm text-[#5C5852]">
              No encontramos productos con ese filtro.
            </div>
          ) : (
            <div className="space-y-8">
              {groupedMenuSections.map(({ category, items }) => (
                <section key={category.id} className="space-y-3 sm:space-y-4">
                  <div className="flex items-baseline justify-between border-b border-[#E5E2DC] pb-2">
                    <h2 className="font-display text-base sm:text-xl font-bold tracking-tight text-[#171614]">
                      {category.name}
                    </h2>
                    <span className="text-xs font-mono text-[#6B665F] tabular-nums">
                      {items.length} opciones
                    </span>
                  </div>

                  {/* MOBILE COMPACT HORIZONTAL LIST (< md) */}
                  <div className="grid grid-cols-1 gap-2.5 md:hidden">
                    {items.map((item) => {
                      const plainQty = item.modifiers.length === 0 ? getPlainCartQty(item.id) : 0;
                      return (
                        <article
                          key={item.id}
                          onClick={() => {
                            if (item.modifiers.length > 0 && item.available) {
                              openProductModal(item);
                            }
                          }}
                          className={`flex items-center justify-between gap-3 rounded-xl border border-[#E5E2DC] bg-white p-3 transition-colors ${
                            !item.available ? 'opacity-65' : 'active:bg-[#FAF9F6]'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <h3 className="font-display text-sm font-bold text-[#171614] leading-snug">
                              {item.name}
                            </h3>
                            <p className="text-[11px] text-[#6B665F] line-clamp-1">
                              {item.description ||
                                (item.modifiers.length > 0
                                  ? `${item.modifiers.length} opciones para personalizar`
                                  : 'Agregado rápido en 1 toque')}
                            </p>
                            <div className="flex items-center gap-2 pt-0.5">
                              <span className="font-mono text-sm font-bold text-[#171614] tabular-nums">
                                {formatCurrency(item.price)}
                              </span>
                              {!item.available && (
                                <span className="text-[11px] font-semibold text-[#B91C1C]">
                                  · Agotado
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {item.modifiers.length === 0 && plainQty > 0 ? (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="flex items-center rounded-lg border border-[#D94E28] bg-[#FFF5F2]"
                              >
                                <button
                                  type="button"
                                  onClick={() => quickAddPlainItem(item, -1)}
                                  className="p-2 text-[#D94E28]"
                                  aria-label="Restar"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="px-1.5 font-mono text-xs font-bold text-[#171614] tabular-nums">
                                  {plainQty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!item.available}
                                  onClick={() => quickAddPlainItem(item, 1)}
                                  className="p-2 text-[#D94E28] disabled:opacity-40"
                                  aria-label="Sumar"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="relative h-20 w-20 rounded-lg border border-[#E5E2DC] bg-[#EFECE6] overflow-hidden flex items-center justify-center">
                                {item.image ? (
                                  <img
                                    src={item.image}
                                    alt={item.name}
                                    className={`h-full w-full object-cover ${
                                      !item.available ? 'grayscale' : ''
                                    }`}
                                  />
                                ) : (
                                  <UtensilsCrossed className="h-6 w-6 text-[#9CA3AF]" />
                                )}
                                {item.available && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCardAction(item);
                                    }}
                                    aria-label={`Agregar ${item.name}`}
                                    className="absolute bottom-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-[#171614] text-white shadow-md active:bg-[#D94E28]"
                                  >
                                    <Plus className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* DESKTOP 3-COLUMN GRID (>= md) */}
                  <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {items.map((item) => {
                      const plainQty = item.modifiers.length === 0 ? getPlainCartQty(item.id) : 0;
                      return (
                        <article
                          key={item.id}
                          className={`flex flex-col overflow-hidden rounded-xl border border-[#E5E2DC] bg-white transition-transform duration-150 ${
                            item.available ? 'hover:-translate-y-0.5 hover:shadow-md' : 'opacity-70'
                          }`}
                        >
                          <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFECE6] flex items-center justify-center">
                            {item.image ? (
                              <img
                                src={item.image}
                                alt={item.name}
                                className={`h-full w-full object-cover ${
                                  !item.available ? 'grayscale' : ''
                                }`}
                              />
                            ) : (
                              <UtensilsCrossed className="h-10 w-10 text-[#9CA3AF]" />
                            )}
                            {!item.available && (
                              <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                                <span className="rounded-md bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white">
                                  Agotado en cocina
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                            <div className="space-y-1">
                              <div className="text-xs text-[#6B665F] tabular-nums">
                                {item.posSku}
                                {item.modifiers.length > 0
                                  ? ` · ${item.modifiers.length} opciones`
                                  : ''}
                              </div>
                              <h3 className="font-display text-lg font-semibold text-[#171614]">
                                {item.name}
                              </h3>
                              {item.description && (
                                <p className="text-sm leading-relaxed text-[#5C5852] line-clamp-2">
                                  {item.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-[#F0EDE7]">
                              <span className="font-mono text-base font-semibold text-[#171614] tabular-nums">
                                {formatCurrency(item.price)}
                              </span>

                              {item.modifiers.length === 0 && plainQty > 0 ? (
                                <div className="flex items-center rounded-lg border border-[#D94E28] bg-[#FFF5F2]">
                                  <button
                                    type="button"
                                    onClick={() => quickAddPlainItem(item, -1)}
                                    className="px-2.5 py-1.5 text-[#D94E28] hover:bg-[#FEE2E2]/40"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="px-2 font-mono text-xs font-bold tabular-nums">
                                    {plainQty}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={!item.available}
                                    onClick={() => quickAddPlainItem(item, 1)}
                                    className="px-2.5 py-1.5 text-[#D94E28] hover:bg-[#FEE2E2]/40 disabled:opacity-40"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  disabled={!item.available}
                                  onClick={() => handleCardAction(item)}
                                  className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                    item.available
                                      ? 'bg-[#171614] text-white hover:bg-[#D94E28]'
                                      : 'bg-[#E5E2DC] text-[#6B665F] cursor-not-allowed'
                                  }`}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  {item.available
                                    ? item.modifiers.length > 0
                                      ? 'Elegir'
                                      : 'Agregar'
                                    : 'No disponible'}
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </main>
      )}

      {/* STICKY MOBILE BOTTOM CART BAR */}
      {activeTab === 'menu' && cart.length > 0 && !cartOpen && !modalItem && (
        <div className="sm:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#E5E2DC] bg-white/95 backdrop-blur px-3 py-3 shadow-xl">
          <button
            type="button"
            onClick={openCheckoutDrawer}
            className="w-full flex items-center justify-between rounded-2xl bg-[#D94E28] px-5 py-4 text-base font-extrabold text-white shadow-md active:bg-[#BF3F1D]"
          >
            <span className="flex items-center gap-2.5 tabular-nums">
              <ShoppingBag className="h-5 w-5 shrink-0" />
              <span>Ver mi pedido ({cartCalculations.itemCount})</span>
            </span>
            <span className="flex items-center gap-1.5 font-mono text-base font-extrabold tabular-nums">
              {formatCurrency(cartCalculations.subtotal)}
              <ChevronRight className="h-5 w-5 shrink-0" />
            </span>
          </button>
        </div>
      )}

      {/* TAB 2: LIVE TRACKING + MAP + SUPPORT + RATING + PDF */}
      {activeTab === 'tracking' && (
        <main className="mx-auto max-w-6xl px-3 sm:px-6 py-6 sm:py-8">
          {!activeOrder ? (
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-10 text-center space-y-3">
              <p className="font-display text-lg font-semibold">Aún no tienes pedidos activos</p>
              <button
                onClick={() => setActiveTab('menu')}
                className="rounded-lg bg-[#D94E28] px-4 py-2 text-sm font-semibold text-white"
              >
                Ir al Menú
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-6">
                <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-xs font-extrabold tabular-nums ${
                            activeOrder.mode === 'express'
                              ? 'bg-[#FFF5F2] text-[#D94E28] border border-[#F9C6B8]'
                              : 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                          }`}
                        >
                          {getOrderCode(activeOrder)}
                        </span>
                        <span className="text-xs font-medium text-[#5C5852]">
                          {activeOrder.mode === 'express'
                            ? 'Express a domicilio'
                            : 'Retiro en el local'}
                        </span>
                        <span className="text-xs text-[#6B665F] tabular-nums">
                          ·{' '}
                          {new Date(activeOrder.createdAt).toLocaleTimeString('es-CR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <h2 className="font-display text-2xl font-bold text-[#171614] mt-1">
                        {getStatusLabel(activeOrder.status)}
                      </h2>
                      <p className="mt-0.5 text-xs text-[#5C5852]">
                        A nombre de <strong className="text-[#171614]">{activeOrder.customer.name}</strong>
                        {activeOrder.mode === 'pickup' &&
                          ` · Indica el código ${getOrderCode(activeOrder)} al retirar en mostrador`}
                      </p>
                      {activeOrder.status === 'RECHAZADO' && activeOrder.rejectReason && (
                        <p className="mt-1 text-sm font-medium text-[#B91C1C]">
                          Motivo: {activeOrder.rejectReason}
                        </p>
                      )}
                      {activeOrder.prepMinutes && activeOrder.status === 'PREPARANDO' && (
                        <p className="mt-1 text-sm text-[#5C5852] tabular-nums">
                          Tiempo estimado de cocina: {activeOrder.prepMinutes} minutos
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={enableBrowserNotifications}
                        className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-2 text-xs font-medium text-[#171614] hover:bg-[#F8F7F4] whitespace-nowrap shrink-0"
                      >
                        <Bell className="h-3.5 w-3.5 text-[#D94E28]" />
                        Alertas Push
                      </button>
                      <button
                        onClick={() =>
                          downloadOrderReceiptPdf(
                            activeOrder,
                            data.restaurantName,
                            data.restaurantAddress
                          )
                        }
                        className="flex items-center gap-1.5 rounded-lg bg-[#171614] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Recibo PDF
                      </button>
                    </div>
                  </div>

                  {activeOrder.status !== 'RECHAZADO' && (
                    <div className="grid grid-cols-4 gap-2 pt-2">
                      {[
                        { key: 'PENDIENTE', label: 'Recibido' },
                        { key: 'PREPARANDO', label: 'En Cocina' },
                        {
                          key: activeOrder.mode === 'express' ? 'EN_CAMINO' : 'LISTO_RECOGER',
                          label: activeOrder.mode === 'express' ? 'En Camino' : 'Listo Retiro',
                        },
                        { key: 'ENTREGADO', label: 'Entregado' },
                      ].map((step, idx) => {
                        const orderFlow =
                          activeOrder.mode === 'express'
                            ? ['PENDIENTE', 'PREPARANDO', 'LISTO_DESPACHO', 'EN_CAMINO', 'ENTREGADO']
                            : ['PENDIENTE', 'PREPARANDO', 'LISTO_RECOGER', 'ENTREGADO'];
                        const curIdx = orderFlow.indexOf(activeOrder.status);
                        const stepIdx = orderFlow.indexOf(step.key);
                        const done = curIdx >= stepIdx;
                        return (
                          <div key={step.key} className="space-y-1.5">
                            <div
                              className={`h-2 rounded-full transition-colors ${
                                done ? 'bg-[#15803D]' : 'bg-[#E5E2DC]'
                              }`}
                            />
                            <p
                              className={`text-xs font-medium ${
                                done ? 'text-[#171614]' : 'text-[#8C877E]'
                              }`}
                            >
                              {idx + 1}. {step.label}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {activeOrder.mode === 'express' && (() => {
                    const assignedDriver = activeOrder.driverId
                      ? data.drivers.find((d) => d.id === activeOrder.driverId)
                      : undefined;
                    const driverName = assignedDriver?.name || activeOrder.driverName;
                    const driverPhone = assignedDriver?.phone || activeOrder.driverPhone;
                    const driverEmail = assignedDriver?.email || activeOrder.driverEmail;
                    const driverVehicle = assignedDriver?.vehicle || activeOrder.driverVehicle;
                    const driverPlate = assignedDriver?.plate || activeOrder.driverPlate;
                    const driverRating = assignedDriver?.ratingAvg ?? activeOrder.driverRatingAvg;
                    const hasAssignedDriver = Boolean(driverName || activeOrder.driverId);
                    const driverDigits = (driverPhone || '').replace(/\D/g, '');
                    const whatsappNumber = driverDigits
                      ? driverDigits.length === 8
                        ? `506${driverDigits}`
                        : driverDigits
                      : '';
                    const driverMessages = activeOrder.driverMessages || [];

                    const liveDriverCoords =
                      activeOrder.driverCoords ||
                      (activeOrder.status === 'EN_CAMINO' ? assignedDriver?.coords : undefined);
                    const isLiveEnRoute =
                      activeOrder.status === 'EN_CAMINO' && Boolean(liveDriverCoords);

                    return (
                      <div className="space-y-3">
                        {/* Driver Profile & Direct Contact Card */}
                        <div className="rounded-xl border border-[#E5E2DC] bg-[#FAF9F6] p-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0">
                              <div
                                className={`flex h-11 w-11 items-center justify-center rounded-xl shrink-0 ${
                                  isLiveEnRoute
                                    ? 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                                    : 'bg-[#FFF5F2] text-[#D94E28] border border-[#FBD5C8]'
                                }`}
                              >
                                <Bike className="h-5 w-5" />
                              </div>
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="text-sm font-bold text-[#171614] truncate">
                                    {driverName || 'Asignando motorizado...'}
                                  </p>
                                  {driverRating !== undefined && hasAssignedDriver && (
                                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#B45309]">
                                      <Star className="h-3 w-3 fill-[#F59E0B] text-[#F59E0B]" />
                                      {driverRating.toFixed(1)}
                                    </span>
                                  )}
                                  {isLiveEnRoute && (
                                    <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 text-[10px] font-bold text-[#15803D]">
                                      <span className="h-1.5 w-1.5 rounded-full bg-[#15803D] animate-pulse" />
                                      En camino en vivo
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#5C5852]">
                                  {driverVehicle
                                    ? `${driverVehicle}${driverPlate ? ` · Placa ${driverPlate}` : ''}`
                                    : activeOrder.status === 'LISTO_DESPACHO'
                                    ? 'Pedido listo en restaurante esperando retiro del repartidor'
                                    : 'Cocina prepara tu orden para despacho Express'}
                                </p>
                                {hasAssignedDriver && (driverPhone || driverEmail) && (
                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-[#171614]">
                                    {driverPhone && (
                                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                        <Phone className="h-3 w-3 text-[#15803D]" />
                                        {driverPhone}
                                      </span>
                                    )}
                                    {driverEmail && (
                                      <span className="inline-flex items-center gap-1 text-[#5C5852] break-all">
                                        <Mail className="h-3 w-3 text-[#D94E28] shrink-0" />
                                        {driverEmail}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {trackingRouteInfo &&
                              activeOrder.status !== 'ENTREGADO' &&
                              activeOrder.status !== 'RECHAZADO' && (
                                <div className="rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-right tabular-nums shrink-0">
                                  <p className="font-mono text-xs font-bold text-[#171614]">
                                    ~{trackingRouteInfo.durationMinutes} min
                                  </p>
                                  <p className="text-[10px] text-[#5C5852]">
                                    {trackingRouteInfo.distanceKm} km restantes
                                  </p>
                                </div>
                              )}
                          </div>

                          {/* Quick Direct Contact Actions */}
                          {hasAssignedDriver && (driverPhone || driverEmail) && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E2DC]">
                              {driverPhone && (
                                <a
                                  href={`tel:${driverPhone}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors whitespace-nowrap"
                                >
                                  <Phone className="h-3.5 w-3.5" />
                                  Llamar al motorizado
                                </a>
                              )}
                              {whatsappNumber && (
                                <a
                                  href={`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
                                    `Hola ${driverName || ''}, te contacto por mi pedido ${getOrderCode(activeOrder)} de Pollo Frito Sabor Cervanteño.`
                                  )}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-1.5 text-xs font-semibold text-[#15803D] hover:bg-[#DCFCE7] transition-colors whitespace-nowrap"
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                  WhatsApp
                                </a>
                              )}
                              {driverEmail && (
                                <a
                                  href={`mailto:${driverEmail}?subject=${encodeURIComponent(
                                    `Pedido ${getOrderCode(activeOrder)} — Pollo Frito Sabor Cervanteño`
                                  )}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] transition-colors whitespace-nowrap"
                                >
                                  <Mail className="h-3.5 w-3.5 text-[#D94E28]" />
                                  Correo
                                </a>
                              )}
                            </div>
                          )}

                          {/* In-App Direct Chat with Assigned Driver */}
                          {hasAssignedDriver && (
                            <div className="rounded-lg border border-[#E5E2DC] bg-white p-3 space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-bold text-[#171614] flex items-center gap-1.5">
                                  <MessageSquare className="h-3.5 w-3.5 text-[#15803D]" />
                                  Chat directo en la app con {driverName || 'tu motorizado'}
                                </p>
                                <span className="text-[11px] text-[#6B665F]">
                                  {driverMessages.length === 0
                                    ? 'Envía indicaciones de entrega'
                                    : `${driverMessages.length} mensaje${driverMessages.length === 1 ? '' : 's'}`}
                                </span>
                              </div>

                              <div className="max-h-40 overflow-y-auto rounded-lg bg-[#F8F7F4] border border-[#EFECE6] p-2.5 space-y-2">
                                {driverMessages.length === 0 ? (
                                  <p className="text-[11px] text-[#6B665F] text-center py-3">
                                    ¿Necesitas indicar el portón, timbre o punto de encuentro? Escríbele aquí directamente a tu repartidor.
                                  </p>
                                ) : (
                                  driverMessages.map((msg) => (
                                    <div
                                      key={msg.id}
                                      className={`flex flex-col ${
                                        msg.sender === 'cliente' ? 'items-end' : 'items-start'
                                      }`}
                                    >
                                      <div
                                        className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs ${
                                          msg.sender === 'cliente'
                                            ? 'bg-[#171614] text-white'
                                            : 'bg-[#F0FDF4] border border-[#BBF7D0] text-[#171614]'
                                        }`}
                                      >
                                        <p className="font-semibold text-[10px] opacity-75">
                                          {msg.authorName}
                                        </p>
                                        <p>{msg.text}</p>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>

                              <form onSubmit={handleSendDriverChat} className="flex gap-2">
                                <input
                                  type="text"
                                  value={driverChatDraft}
                                  onChange={(e) => setDriverChatDraft(e.target.value)}
                                  placeholder={`Escribe un mensaje para ${driverName || 'el motorizado'}...`}
                                  className="flex-1 rounded-lg border border-[#E5E2DC] px-3 py-1.5 text-xs focus:border-[#15803D] focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={sendingDriverMsg || !driverChatDraft.trim()}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                                >
                                  <Send className="h-3 w-3" />
                                  Enviar
                                </button>
                              </form>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5C5852]">
                          <span>
                            Distancia base: {activeOrder.distanceKm} km
                          </span>
                          <span className="font-mono text-[11px] tabular-nums">
                            {liveDriverCoords
                              ? `GPS Motorizado: ${liveDriverCoords.lat.toFixed(5)}, ${liveDriverCoords.lng.toFixed(5)}`
                              : `Destino: ${activeOrder.customer.coords.lat.toFixed(5)}, ${activeOrder.customer.coords.lng.toFixed(5)}`}
                          </span>
                        </div>

                        <InteractiveMap
                          restaurantCoords={data.restaurantCoords}
                          customerCoords={activeOrder.customer.coords}
                          driverCoords={liveDriverCoords}
                          showRoute={
                            activeOrder.status !== 'ENTREGADO' &&
                            activeOrder.status !== 'RECHAZADO'
                          }
                          liveTrackingBadge={isLiveEnRoute}
                          onRouteInfo={setTrackingRouteInfo}
                          customerLabel={activeOrder.customer.name}
                          driverLabel={assignedDriver?.name || activeOrder.driverName || 'Motorizado'}
                          heightClass="h-72"
                        />
                      </div>
                    );
                  })()}

                  {activeOrder.mode === 'pickup' && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5C5852]">
                        <span>Modalidad: Retiro en el local ({data.restaurantAddress})</span>
                      </div>
                      <InteractiveMap
                        restaurantCoords={data.restaurantCoords}
                        customerCoords={activeOrder.customer.coords}
                        customerLabel={activeOrder.customer.name}
                        heightClass="h-64"
                      />
                    </div>
                  )}
                </div>

                {activeOrder.status === 'ENTREGADO' && (
                  <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
                    <h3 className="font-display text-lg font-bold">Califica tu experiencia</h3>
                    {activeOrder.rating ? (
                      <div className="space-y-2 text-sm text-[#5C5852]">
                        <div className="flex items-center gap-6 tabular-nums">
                          <span>
                            Comida:{' '}
                            <strong className="text-[#171614]">
                              {activeOrder.rating.foodStars}/5 estrellas
                            </strong>
                          </span>
                          <span>
                            Entrega:{' '}
                            <strong className="text-[#171614]">
                              {activeOrder.rating.driverStars}/5 estrellas
                            </strong>
                          </span>
                        </div>
                        {activeOrder.rating.comment && (
                          <p className="italic text-[#171614]">"{activeOrder.rating.comment}"</p>
                        )}
                      </div>
                    ) : (
                      <form onSubmit={handleSubmitRating} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-[#5C5852] mb-1.5">
                              Calidad de la comida
                            </label>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <button
                                  type="button"
                                  key={s}
                                  onClick={() => setFoodStars(s)}
                                  className="p-1"
                                >
                                  <Star
                                    className={`h-5 w-5 ${
                                      s <= foodStars
                                        ? 'fill-[#D94E28] text-[#D94E28]'
                                        : 'text-[#D6D3CD]'
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#5C5852] mb-1.5">
                              Servicio del motorizado
                            </label>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <button
                                  type="button"
                                  key={s}
                                  onClick={() => setDriverStars(s)}
                                  className="p-1"
                                >
                                  <Star
                                    className={`h-5 w-5 ${
                                      s <= driverStars
                                        ? 'fill-[#D94E28] text-[#D94E28]'
                                        : 'text-[#D6D3CD]'
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                        <input
                          type="text"
                          value={ratingComment}
                          onChange={(e) => setRatingComment(e.target.value)}
                          placeholder="Cuéntanos qué te pareció tu pedido..."
                          className="w-full rounded-lg border border-[#E5E2DC] px-3.5 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-[#171614] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors"
                        >
                          Enviar Calificación
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-6">
                <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
                  <h3 className="font-display text-lg font-bold">Resumen del Pedido</h3>
                  <div className="divide-y divide-[#F0EDE7] text-sm">
                    {activeOrder.items.map((item, idx) => (
                      <div key={idx} className="py-2.5 flex justify-between gap-3">
                        <div>
                          <p className="font-medium text-[#171614]">
                            {item.quantity}x {item.name}
                          </p>
                          {item.selectedModifiers.length > 0 && (
                            <p className="text-xs text-[#6B665F]">
                              + {item.selectedModifiers.map((m) => m.name).join(', ')}
                            </p>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[#171614]">
                          {formatCurrency(item.lineTotal)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-[#E5E2DC] pt-3 space-y-1.5 text-sm">
                    <div className="flex justify-between text-[#5C5852]">
                      <span>Envío ({activeOrder.distanceKm} km)</span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(activeOrder.deliveryFee)}
                      </span>
                    </div>
                    {activeOrder.loyaltyDiscount > 0 && (
                      <div className="flex justify-between text-[#15803D]">
                        <span>Descuento por puntos</span>
                        <span className="font-mono tabular-nums">
                          -{formatCurrency(activeOrder.loyaltyDiscount)}
                        </span>
                      </div>
                    )}
                    {(activeOrder.promoDiscount || 0) > 0 && (
                      <div className="flex justify-between text-[#15803D]">
                        <span>
                          Promoción ({activeOrder.appliedPromoCode || activeOrder.appliedPromoTitle})
                        </span>
                        <span className="font-mono tabular-nums">
                          -{formatCurrency(activeOrder.promoDiscount || 0)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between font-display text-base font-bold pt-1">
                      <span>Total</span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(activeOrder.total)}
                      </span>
                    </div>
                    <p className="text-xs text-[#5C5852] pt-1">
                      Pago: {getPaymentMethodLabel(activeOrder.payment.method)}
                      {activeOrder.payment.changeDue !== undefined &&
                        ` · Paga con ${formatCurrency(activeOrder.payment.cashGiven || 0)} (Vuelto ${formatCurrency(activeOrder.payment.changeDue)})`}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-lg font-bold flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-[#D94E28]" />
                      Soporte en Tiempo Real
                    </h3>
                    <span className="text-xs text-[#6B665F]">Respuesta directa del local</span>
                  </div>

                  <div className="h-52 overflow-y-auto rounded-lg bg-[#F8F7F4] border border-[#E5E2DC] p-3 space-y-2.5">
                    {activeOrder.supportMessages.length === 0 ? (
                      <p className="text-xs text-[#6B665F] text-center py-12">
                        ¿Tienes algún inconveniente o indicación adicional? Escríbenos aquí.
                      </p>
                    ) : (
                      activeOrder.supportMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            msg.sender === 'cliente' ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`max-w-[85%] rounded-lg px-3 py-2 text-xs ${
                              msg.sender === 'cliente'
                                ? 'bg-[#171614] text-white'
                                : 'bg-white border border-[#E5E2DC] text-[#171614]'
                            }`}
                          >
                            <p className="font-semibold mb-0.5 text-[10px] opacity-75">
                              {msg.authorName}
                            </p>
                            <p>{msg.text}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <form onSubmit={handleSendSupport} className="flex gap-2">
                    <input
                      type="text"
                      value={supportDraft}
                      onChange={(e) => setSupportDraft(e.target.value)}
                      placeholder="Escribe tu mensaje de soporte..."
                      className="flex-1 rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="flex items-center gap-1.5 rounded-lg bg-[#D94E28] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Enviar
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}
        </main>
      )}

      {/* TAB 3: ORDER HISTORY & PDF RECEIPTS */}
      {activeTab === 'historial' && (
        <main className="mx-auto max-w-6xl px-3 sm:px-6 py-6 sm:py-8 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl sm:text-2xl font-bold">
              Historial de Pedidos y Recibos
            </h2>
            <span className="text-xs text-[#5C5852] tabular-nums">
              {data.orders.length} pedidos registrados
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E5E2DC] bg-[#F8F7F4] text-xs font-semibold text-[#5C5852]">
                <tr>
                  <th className="px-4 py-3">Pedido</th>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Modalidad / Pago</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EDE7]">
                {data.orders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums">
                      {getOrderCode(ord)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#5C5852] tabular-nums">
                      {new Date(ord.createdAt).toLocaleString('es-CR')}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-medium text-[#171614]">
                        {ord.mode === 'express' ? 'Express' : 'Recoger'}
                      </span>{' '}
                      · {getPaymentMethodLabel(ord.payment.method)}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      <span
                        className={
                          ord.status === 'ENTREGADO'
                            ? 'text-[#15803D]'
                            : ord.status === 'RECHAZADO'
                            ? 'text-[#B91C1C]'
                            : 'text-[#B45309]'
                        }
                      >
                        {getStatusLabel(ord.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                      {formatCurrency(ord.total)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => {
                            setSelectedOrderId(ord.id);
                            setActiveTab('tracking');
                          }}
                          className="rounded-md border border-[#E5E2DC] px-2.5 py-1.5 text-xs font-medium hover:bg-[#EFECE6] whitespace-nowrap shrink-0"
                        >
                          Ver Tracking
                        </button>
                        <button
                          onClick={() =>
                            downloadOrderReceiptPdf(
                              ord,
                              data.restaurantName,
                              data.restaurantAddress
                            )
                          }
                          className="flex items-center gap-1 rounded-md bg-[#171614] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#D94E28] whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3 w-3" />
                          PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </main>
      )}

      {/* TAB 4: LOYALTY POINTS & PROMOTIONS */}
      {activeTab === 'fidelidad' && (
        <main className="mx-auto max-w-6xl px-3 sm:px-6 py-6 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#D94E28]">
              <Gift className="h-5 w-5" />
              <span className="text-xs font-semibold">Programa de Fidelidad</span>
            </div>
            <h2 className="font-display text-3xl font-bold tabular-nums">
              {data.customerProfile.points} puntos disponibles
            </h2>
            <p className="text-sm text-[#5C5852] leading-relaxed">
              Ganas <strong>1 punto por cada ₡500</strong> de compra confirmada por cocina. Cada{' '}
              <strong>10 puntos equivalen a ₡100</strong> de descuento directo en tu carrito (hasta
              50% del subtotal).
            </p>
            <div className="border-t border-[#F0EDE7] pt-4 text-xs text-[#5C5852] space-y-1">
              <p>Cliente guardado: {custName || data.customerProfile.name || 'Sin configurar'}</p>
              <p>Teléfono: {custPhone || data.customerProfile.phone || 'Sin configurar'}</p>
              {custAddress && <p>Dirección: {custAddress}</p>}
              <p>
                Valor canjeable actual:{' '}
                <strong className="text-[#171614] font-mono tabular-nums">
                  {formatCurrency(Math.floor(data.customerProfile.points / 10) * 100)}
                </strong>
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-4">
            <h3 className="font-display text-xl font-bold">Mensajes y Promociones Recibidas</h3>
            <div className="divide-y divide-[#F0EDE7]">
              {data.promotions
                .filter((p) => p.active !== false)
                .map((promo) => {
                  const hasBenefit = resolvePromoBenefitType(promo) !== 'announcement';
                  return (
                    <div key={promo.id} className="py-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-semibold text-[#171614]">{promo.title}</h4>
                        <span className="text-xs text-[#6B665F] tabular-nums">
                          {new Date(promo.sentAt).toLocaleString('es-CR')}
                        </span>
                      </div>
                      {hasBenefit && (
                        <p className="text-xs font-semibold text-[#15803D]">
                          {formatPromoBenefitSummary(promo, data.menu)}
                        </p>
                      )}
                      <p className="text-sm text-[#5C5852]">{promo.message}</p>
                      {promo.promoCode && (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <p className="text-xs font-mono font-semibold text-[#D94E28]">
                            Código promocional: {promo.promoCode}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              const code = promo.promoCode || '';
                              setPromoCodeInput(code);
                              setAppliedPromoCode(code);
                              setCartOpen(true);
                              onNotify(`Código ${code} aplicado en tu carrito.`, 'success');
                            }}
                            className="rounded-lg bg-[#FFF5F2] border border-[#D94E28]/30 px-2.5 py-1 text-xs font-semibold text-[#D94E28] hover:bg-[#D94E28] hover:text-white transition-colors"
                          >
                            Aplicar en carrito
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        </main>
      )}

      {/* PRODUCT MODIFIER BOTTOM SHEET (MOBILE) / MODAL (DESKTOP) */}
      {modalItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 sm:p-4">
          <div className="w-full sm:max-w-lg overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white border border-[#E5E2DC] shadow-xl">
            <div className="relative h-40 sm:h-48 bg-[#EFECE6] flex items-center justify-center">
              {modalItem.image ? (
                <img
                  src={modalItem.image}
                  alt={modalItem.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <UtensilsCrossed className="h-12 w-12 text-[#8C877E]" />
              )}
              <button
                onClick={() => setModalItem(null)}
                className="absolute top-3 right-3 rounded-full bg-white/95 p-2 text-[#171614] shadow"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 max-h-[72vh] overflow-y-auto">
              <div>
                <p className="text-xs font-mono text-[#6B665F]">
                  {modalItem.category} · {modalItem.posSku}
                </p>
                <h3 className="font-display text-xl font-bold mt-0.5">{modalItem.name}</h3>
                {modalItem.description && (
                  <p className="text-sm text-[#5C5852] mt-1">{modalItem.description}</p>
                )}
              </div>

              {modalItem.modifiers.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#5C5852]">
                    Personaliza tu orden (opcional)
                  </p>
                  <div className="divide-y divide-[#F0EDE7] border border-[#E5E2DC] rounded-lg">
                    {modalItem.modifiers.map((mod) => {
                      const checked = modalMods.includes(mod.id);
                      return (
                        <label
                          key={mod.id}
                          className="flex items-center justify-between px-3.5 py-3 text-sm cursor-pointer hover:bg-[#FAF9F6]"
                        >
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) setModalMods((p) => [...p, mod.id]);
                                else setModalMods((p) => p.filter((x) => x !== mod.id));
                              }}
                              className="h-4 w-4 accent-[#D94E28]"
                            />
                            <span>{mod.name}</span>
                          </div>
                          <span className="font-mono text-xs text-[#5C5852] tabular-nums">
                            {mod.price > 0 ? `+${formatCurrency(mod.price)}` : 'Incluido'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#5C5852] mb-1.5">
                  Notas para cocina
                </label>
                <input
                  type="text"
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  placeholder="Ej. Sin cebolla, salsa aparte..."
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-4 pt-2">
                <div className="flex items-center rounded-lg border border-[#E5E2DC]">
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                    className="p-2.5 hover:bg-[#F8F7F4]"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="px-3 font-mono font-semibold tabular-nums">{modalQty}</span>
                  <button
                    type="button"
                    onClick={() => setModalQty((q) => q + 1)}
                    className="p-2.5 hover:bg-[#F8F7F4]"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                <button
                  onClick={addModalItemToCart}
                  className="flex-1 rounded-xl bg-[#D94E28] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BF3F1D] transition-colors tabular-nums"
                >
                  Agregar ·{' '}
                  {formatCurrency(
                    (modalItem.price +
                      modalMods.reduce(
                        (sum, id) =>
                          sum + (modalItem.modifiers.find((m) => m.id === id)?.price || 0),
                        0
                      )) *
                      modalQty
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SEQUENTIAL 3-STEP CHECKOUT DRAWER (PASO 1: PRODUCTOS -> PASO 2: ENTREGA Y DATOS -> PASO 3: PAGO) */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            {/* Checkout Drawer Header + Stepper */}
            <div className="border-b border-[#E5E2DC] px-5 sm:px-6 py-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">
                  {checkoutStep === 1 && 'Paso 1: Tu Pedido'}
                  {checkoutStep === 2 && 'Paso 2: Entrega y Tus Datos'}
                  {checkoutStep === 3 && 'Paso 3: Método de Pago'}
                </h2>
                <button
                  onClick={() => setCartOpen(false)}
                  className="rounded-lg p-1.5 text-[#5C5852] hover:bg-[#F8F7F4]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {cart.length > 0 && (
                <div className={`grid gap-2 ${orderMode === 'pickup' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {(orderMode === 'pickup'
                    ? [
                        { step: 1 as CheckoutStep, label: '1. Productos' },
                        { step: 2 as CheckoutStep, label: '2. Entrega y Datos' },
                      ]
                    : [
                        { step: 1 as CheckoutStep, label: '1. Productos' },
                        { step: 2 as CheckoutStep, label: '2. Entrega y Datos' },
                        { step: 3 as CheckoutStep, label: '3. Pago' },
                      ]
                  ).map((s) => {
                    const active = checkoutStep === s.step;
                    const done = checkoutStep > s.step;
                    return (
                      <button
                        type="button"
                        key={s.step}
                        disabled={s.step > checkoutStep}
                        onClick={() => {
                          if (s.step < checkoutStep) setCheckoutStep(s.step);
                        }}
                        className="text-left space-y-1 disabled:cursor-default"
                      >
                        <div
                          className={`h-1.5 rounded-full transition-colors ${
                            active
                              ? 'bg-[#D94E28]'
                              : done
                              ? 'bg-[#15803D]'
                              : 'bg-[#E5E2DC]'
                          }`}
                        />
                        <p
                          className={`text-[11px] font-semibold truncate ${
                            active
                              ? 'text-[#D94E28]'
                              : done
                              ? 'text-[#15803D]'
                              : 'text-[#8C877E]'
                          }`}
                        >
                          {s.label}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
                {cart.length === 0 ? (
                  <div className="py-16 text-center space-y-3">
                    <ShoppingBag className="mx-auto h-10 w-10 text-[#C9C4BA]" />
                    <p className="text-sm text-[#5C5852]">Tu carrito está vacío.</p>
                    <button
                      type="button"
                      onClick={() => setCartOpen(false)}
                      className="rounded-lg bg-[#171614] px-4 py-2 text-xs font-semibold text-white"
                    >
                      Volver al Menú
                    </button>
                  </div>
                ) : (
                  <>
                    {/* PASO 1: REVISAR PRODUCTOS ELEGIDOS */}
                    {checkoutStep === 1 && (
                      <div className="space-y-6">
                        <div className="divide-y divide-[#F0EDE7] border-b border-[#E5E2DC] pb-2">
                          {cart.map((entry) => {
                            const liveItem =
                              data.menu.find((m) => m.id === entry.menuItem.id) || entry.menuItem;
                            const modsSum = entry.selectedModifierIds.reduce(
                              (s, id) => s + (liveItem.modifiers.find((m) => m.id === id)?.price || 0),
                              0
                            );
                            const lineTotal = (liveItem.price + modsSum) * entry.quantity;
                            return (
                              <div
                                key={entry.key}
                                className="py-3 flex items-start justify-between gap-3"
                              >
                                <div className="space-y-0.5">
                                  <p className="text-sm font-semibold text-[#171614]">
                                    {liveItem.name}
                                    {!liveItem.available && (
                                      <span className="ml-2 text-xs text-[#B91C1C]">(Agotado)</span>
                                    )}
                                  </p>
                                  {entry.selectedModifierIds.length > 0 && (
                                    <p className="text-xs text-[#6B665F]">
                                      +{' '}
                                      {entry.selectedModifierIds
                                        .map((id) => liveItem.modifiers.find((m) => m.id === id)?.name)
                                        .join(', ')}
                                    </p>
                                  )}
                                  {entry.notes && (
                                    <p className="text-xs italic text-[#6B665F]">
                                      Nota: {entry.notes}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <div className="flex items-center rounded border border-[#E5E2DC]">
                                    <button
                                      type="button"
                                      onClick={() => updateCartQty(entry.key, -1)}
                                      className="px-2.5 py-1 text-xs hover:bg-[#F8F7F4]"
                                    >
                                      -
                                    </button>
                                    <span className="px-2 font-mono text-xs tabular-nums">
                                      {entry.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => updateCartQty(entry.key, 1)}
                                      className="px-2.5 py-1 text-xs hover:bg-[#F8F7F4]"
                                    >
                                      +
                                    </button>
                                  </div>
                                  <span className="font-mono text-sm font-semibold tabular-nums w-20 text-right">
                                    {formatCurrency(lineTotal)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}

                          {/* Free Promo Gift Item Row */}
                          {cartCalculations.promoEval.appliedPromo &&
                            cartCalculations.promoEval.benefitType === 'free_item' &&
                            cartCalculations.promoEval.freeItem && (
                              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2.5">
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-[#15803D] flex items-center gap-1.5">
                                    <Gift className="h-3.5 w-3.5 shrink-0" />
                                    {cartCalculations.promoEval.freeItem.name} (PROMO GRATIS)
                                  </p>
                                  <p className="text-[11px] text-[#166534]">
                                    Regalo desbloqueado: {cartCalculations.promoEval.appliedPromo.title}
                                  </p>
                                </div>
                                <span className="font-mono text-xs font-bold text-[#15803D] shrink-0">
                                  GRATIS
                                </span>
                              </div>
                            )}
                        </div>

                        {/* Promo Progress / Applied Discount & Coupon Input */}
                        {(cartCalculations.promoEval.appliedPromo ||
                          cartCalculations.promoEval.nextAutoPromo ||
                          data.promotions.some(
                            (p) =>
                              p.active !== false &&
                              Boolean(p.promoCode) &&
                              resolvePromoBenefitType(p) !== 'announcement'
                          )) && (
                          <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 space-y-2.5">
                            {cartCalculations.promoEval.appliedPromo && (
                              <div className="flex items-start justify-between gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs">
                                <div className="space-y-0.5">
                                  <p className="font-bold text-[#15803D] flex items-center gap-1.5">
                                    <Tag className="h-3.5 w-3.5 shrink-0" />
                                    Promoción aplicada: {cartCalculations.promoEval.appliedPromo.title}
                                  </p>
                                  <p className="text-[#166534]">
                                    {cartCalculations.promoDiscount > 0
                                      ? `Descuento directo de ${formatCurrency(cartCalculations.promoDiscount)}`
                                      : formatPromoBenefitSummary(
                                          cartCalculations.promoEval.appliedPromo,
                                          data.menu
                                        )}
                                  </p>
                                </div>
                                {appliedPromoCode && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAppliedPromoCode('');
                                      setPromoCodeInput('');
                                    }}
                                    className="text-[11px] font-semibold text-[#5C5852] hover:text-[#B91C1C] shrink-0"
                                  >
                                    Quitar
                                  </button>
                                )}
                              </div>
                            )}

                            {!cartCalculations.promoEval.appliedPromo &&
                              cartCalculations.promoEval.nextAutoPromo && (
                                <div className="space-y-1.5 text-xs">
                                  <p className="font-semibold text-[#171614] flex items-center gap-1.5">
                                    <Gift className="h-3.5 w-3.5 text-[#D94E28] shrink-0" />
                                    Te faltan{' '}
                                    <span className="font-mono text-[#D94E28] tabular-nums">
                                      {formatCurrency(cartCalculations.promoEval.missingForNextAuto)}
                                    </span>{' '}
                                    para ganar:{' '}
                                    {formatPromoBenefitSummary(
                                      cartCalculations.promoEval.nextAutoPromo,
                                      data.menu
                                    )}
                                  </p>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2DC]">
                                    <div
                                      className="h-full bg-[#D94E28] transition-all"
                                      style={{
                                        width: `${Math.min(
                                          100,
                                          Math.round(
                                            (cartCalculations.subtotal /
                                              Math.max(
                                                1,
                                                cartCalculations.promoEval.nextAutoPromo
                                                  .minPurchaseAmount || 1
                                              )) *
                                              100
                                          )
                                        )}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              )}

                            {data.promotions.some(
                              (p) =>
                                p.active !== false &&
                                Boolean(p.promoCode) &&
                                resolvePromoBenefitType(p) !== 'announcement'
                            ) && (
                              <div className="space-y-1.5">
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={promoCodeInput}
                                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                                    placeholder="Código de cupón (opcional)"
                                    className="flex-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 font-mono text-xs uppercase focus:border-[#D94E28] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const clean = promoCodeInput.trim().toUpperCase();
                                      if (!clean) {
                                        setAppliedPromoCode('');
                                        return;
                                      }
                                      setAppliedPromoCode(clean);
                                    }}
                                    className="rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors shrink-0"
                                  >
                                    Aplicar
                                  </button>
                                </div>
                                {cartCalculations.promoEval.codeStatus === 'invalid' && (
                                  <p className="text-[11px] font-medium text-[#B91C1C]">
                                    El código ingresado no existe o ya no está activo.
                                  </p>
                                )}
                                {cartCalculations.promoEval.codeStatus === 'below_minimum' &&
                                  cartCalculations.promoEval.codeTargetPromo && (
                                    <p className="text-[11px] font-medium text-[#D97706]">
                                      Te faltan{' '}
                                      {formatCurrency(cartCalculations.promoEval.missingForCode)} en
                                      productos para activar este cupón.
                                    </p>
                                  )}
                                {cartCalculations.promoEval.codeStatus === 'unavailable' && (
                                  <p className="text-[11px] font-medium text-[#B91C1C]">
                                    El producto de regalo de este cupón está agotado temporalmente.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Fast-checkout summary when customer details are already saved */}
                        {hasSavedCheckoutProfile && (
                          <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-0.5 text-xs">
                                <p className="font-bold text-[#15803D] flex items-center gap-1.5">
                                  <Zap className="h-3.5 w-3.5" />
                                  Compra rápida con tus datos guardados
                                </p>
                                <p className="font-semibold text-[#171614]">
                                  {custName} · {custPhone}
                                </p>
                                <p className="text-[#5C5852]">
                                  {orderMode === 'express'
                                    ? `${custAddress} · ${getPaymentMethodLabel(paymentMethod)}`
                                    : 'Retiro en el local · Pago al retirar en el local'}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setCheckoutStep(2)}
                                className="text-xs font-semibold text-[#D94E28] hover:underline shrink-0"
                              >
                                Editar
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Quick Upsell: Refrescos & Adicionales */}
                        {upsellItems.length > 0 && (
                          <div className="space-y-2.5">
                            <p className="text-xs font-semibold text-[#5C5852]">
                              ¿Deseas acompañar con bebida o adicional?
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              {upsellItems.map((up) => (
                                <button
                                  type="button"
                                  key={up.id}
                                  onClick={() => handleCardAction(up)}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-2 text-left hover:border-[#D94E28] transition-colors"
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-[#171614] truncate">
                                      {up.name}
                                    </p>
                                    <p className="font-mono text-[11px] text-[#5C5852] tabular-nums">
                                      {formatCurrency(up.price)}
                                    </p>
                                  </div>
                                  <Plus className="h-4 w-4 text-[#D94E28] shrink-0" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* PASO 2: MODALIDAD (EXPRESS O RETIRO), DATOS PERSONALES Y DIRECCIÓN */}
                    {checkoutStep === 2 && (
                      <div className="space-y-5">
                        {/* Delivery mode choice */}
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-[#5C5852]">
                            1. ¿Cómo deseas recibir tu pedido?
                          </label>
                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => setOrderMode('express')}
                              className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-3 py-3 text-xs font-semibold transition-colors ${
                                orderMode === 'express'
                                  ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                                  : 'border-[#E5E2DC] text-[#5C5852]'
                              }`}
                            >
                              <Bike className="h-5 w-5" />
                              <span>Express a domicilio</span>
                              <span className="font-mono text-[11px] font-normal tabular-nums">
                                {expressQuote.withinCoverage
                                  ? `${formatCurrency(expressQuote.deliveryFee)} · ${expressQuote.distanceKm} km`
                                  : `Fuera de cobertura (${expressQuote.distanceKm} km)`}
                              </span>
                              <span
                                className={`font-mono text-[10px] tabular-nums ${
                                  expressScheduleStatus.isOpen ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {expressScheduleStatus.modeDisabled
                                  ? 'Hoy no disponible'
                                  : `Horario ${expressScheduleStatus.openTime}–${expressScheduleStatus.closeTime}${
                                      !expressScheduleStatus.isOpen ? ' (Cerrado)' : ''
                                    }`}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setOrderMode('pickup')}
                              className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-3 py-3 text-xs font-semibold transition-colors ${
                                orderMode === 'pickup'
                                  ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                                  : 'border-[#E5E2DC] text-[#5C5852]'
                              }`}
                            >
                              <Store className="h-5 w-5" />
                              <span>Retiro en el local</span>
                              <span className="text-[11px] font-normal text-[#5C5852]">
                                Sin costo de envío
                              </span>
                              <span
                                className={`font-mono text-[10px] tabular-nums ${
                                  pickupScheduleStatus.isOpen ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {pickupScheduleStatus.modeDisabled
                                  ? 'Hoy no disponible'
                                  : `Horario ${pickupScheduleStatus.openTime}–${pickupScheduleStatus.closeTime}${
                                      !pickupScheduleStatus.isOpen ? ' (Cerrado)' : ''
                                    }`}
                              </span>
                            </button>
                          </div>

                          {!activeModeScheduleStatus.isOpen && (
                            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">
                                {activeModeScheduleStatus.reason}
                              </span>
                              {orderMode === 'express' && pickupScheduleStatus.isOpen && (
                                <button
                                  type="button"
                                  onClick={() => setOrderMode('pickup')}
                                  className="rounded-lg bg-[#15803D] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#166534] shrink-0"
                                >
                                  Cambiar a Retiro en el local
                                </button>
                              )}
                              {orderMode === 'pickup' && expressScheduleStatus.isOpen && (
                                <button
                                  type="button"
                                  onClick={() => setOrderMode('express')}
                                  className="rounded-lg bg-[#D94E28] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#BF3F1D] shrink-0"
                                >
                                  Cambiar a Express
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Saved profile status bar inside Step 2 */}
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3 py-2 text-xs">
                          <span className="flex items-center gap-1.5 font-medium text-[#15803D]">
                            <BookmarkCheck className="h-3.5 w-3.5 shrink-0" />
                            Tus datos se guardan automáticamente para tus próximas compras
                          </span>
                          {(custName || custPhone || custEmail || custAddress) && (
                            <button
                              type="button"
                              onClick={handleClearSavedData}
                              className="flex items-center gap-1 text-[11px] font-semibold text-[#5C5852] hover:text-[#B91C1C] shrink-0"
                            >
                              <Trash2 className="h-3 w-3" />
                              Limpiar
                            </button>
                          )}
                        </div>

                        {/* Customer details */}
                        <div className="space-y-3">
                          <label className="block text-xs font-semibold text-[#5C5852]">
                            2. Tus datos de contacto
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <input
                              required
                              type="text"
                              autoComplete="name"
                              value={custName}
                              onChange={(e) => setCustName(e.target.value)}
                              placeholder="Nombre completo *"
                              className="rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                            />
                            <input
                              required
                              type="tel"
                              autoComplete="tel"
                              value={custPhone}
                              onChange={(e) => setCustPhone(e.target.value)}
                              placeholder="Teléfono / WhatsApp *"
                              className="rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                            />
                          </div>
                          {orderMode === 'express' && (
                            <input
                              type="email"
                              autoComplete="email"
                              value={custEmail}
                              onChange={(e) => setCustEmail(e.target.value)}
                              placeholder="Correo electrónico (para recibos PDF y promociones)"
                              className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                            />
                          )}
                        </div>

                        {/* Specific delivery address only if Express */}
                        {orderMode === 'express' ? (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-semibold text-[#5C5852]">
                                3. Ubicación de entrega en Google Maps
                              </label>
                              <button
                                type="button"
                                onClick={handleUseBrowserGps}
                                className="flex items-center gap-1 text-xs font-semibold text-[#D94E28] hover:underline whitespace-nowrap"
                              >
                                <Navigation className="h-3 w-3" />
                                Actualizar GPS actual
                              </button>
                            </div>
                            <InteractiveMap
                              restaurantCoords={data.restaurantCoords}
                              customerCoords={custCoords}
                              interactiveMode="pick_customer"
                              onPickCoords={handleMapPickCoords}
                              onRecenterGps={handleUseBrowserGps}
                              gpsLocating={gpsStatus === 'locating'}
                              gpsAccuracyMeters={gpsAccuracyMeters}
                              gpsNotice={gpsNotice}
                              heightClass="h-64"
                            />
                            {nearbyPlaces.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-[11px] font-medium text-[#5C5852]">
                                  Toca un lugar de Google Maps cercano para elegirlo sin escribir:
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {nearbyPlaces.map((place) => {
                                    const selected = custAddress === place.formattedAddress;
                                    return (
                                      <button
                                        key={place.placeId}
                                        type="button"
                                        onClick={() => handleSelectNearbyPlace(place)}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                          selected
                                            ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                                            : 'border-[#E5E2DC] bg-[#FAF9F6] text-[#171614] hover:border-[#D94E28]'
                                        }`}
                                      >
                                        <MapPin className="h-3 w-3 shrink-0 text-[#D94E28]" />
                                        <span className="truncate max-w-[190px]">{place.name}</span>
                                        {!place.isArea && place.distanceMeters > 0 && (
                                          <span className="font-mono text-[10px] font-normal text-[#6B665F]">
                                            {place.distanceMeters}m
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                            <input
                              required
                              type="text"
                              autoComplete="street-address"
                              value={custAddress}
                              onChange={(e) => {
                                setHasManualAddress(true);
                                setCustAddress(e.target.value);
                              }}
                              placeholder="Ubicación seleccionada en Google Maps *"
                              className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={custRef}
                              onChange={(e) => setCustRef(e.target.value)}
                              placeholder="Señas adicionales (opcional: portón, color de casa...)"
                              className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                            />
                            <div className="flex items-center justify-between text-xs text-[#5C5852] tabular-nums">
                              <span>
                                {quotingDelivery
                                  ? 'Calculando ruta real...'
                                  : `Ruta real: ${cartCalculations.distanceKm} km (~${cartCalculations.durationMinutes} min)`}
                              </span>
                              <span
                                className={`font-semibold ${
                                  cartCalculations.withinCoverage ? 'text-[#171614]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {cartCalculations.withinCoverage
                                  ? `Envío Express: ${formatCurrency(cartCalculations.deliveryFee)}`
                                  : `Límite máx.: ${cartCalculations.maxCoverageKm} km`}
                              </span>
                            </div>

                            {!cartCalculations.withinCoverage && (
                              <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] space-y-2">
                                <p className="font-semibold">
                                  Fuera del rango máximo de entrega Express ({cartCalculations.maxCoverageKm} km por carretera)
                                </p>
                                <p>
                                  Tu pin está a <strong>{cartCalculations.distanceKm} km</strong> desde{' '}
                                  {data.restaurantName}. Mueve el pin dentro del área de cobertura o elige
                                  retirar tu pedido directamente en el local.
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setOrderMode('pickup')}
                                  className="rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors"
                                >
                                  Cambiar a Retiro en el local
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-4">
                            <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-4 space-y-1 text-xs">
                              <p className="font-semibold text-[#171614]">
                                Retiro directo en {data.restaurantName}
                              </p>
                              <p className="text-[#5C5852]">{data.restaurantAddress}</p>
                              <p className="text-[#15803D] font-medium pt-1">
                                Cancelas directamente en caja al retirar con el método de pago que prefieras.
                              </p>
                            </div>

                            {data.customerProfile.points >= 10 && (
                              <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 cursor-pointer">
                                <div className="space-y-0.5">
                                  <span className="text-xs font-semibold text-[#171614] block">
                                    Canjear puntos de fidelidad ({data.customerProfile.points} pts)
                                  </span>
                                  <span className="text-xs text-[#5C5852]">
                                    Aplica descuento inmediato de hasta{' '}
                                    {formatCurrency(Math.floor(data.customerProfile.points / 10) * 100)}
                                  </span>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={redeemPoints}
                                  onChange={(e) => setRedeemPoints(e.target.checked)}
                                  className="h-4 w-4 accent-[#D94E28]"
                                />
                              </label>
                            )}

                            <div className="border-t border-[#E5E2DC] pt-3.5 space-y-1.5 text-sm">
                              <div className="flex justify-between text-[#5C5852]">
                                <span>Subtotal productos</span>
                                <span className="font-mono tabular-nums">
                                  {formatCurrency(cartCalculations.subtotal)}
                                </span>
                              </div>
                              {cartCalculations.promoDiscount > 0 && (
                                <div className="flex justify-between text-[#15803D]">
                                  <span>
                                    Promoción (
                                    {cartCalculations.promoEval.appliedPromo?.title || 'Activa'})
                                  </span>
                                  <span className="font-mono tabular-nums">
                                    -{formatCurrency(cartCalculations.promoDiscount)}
                                  </span>
                                </div>
                              )}
                              {cartCalculations.promoEval.benefitType === 'free_item' &&
                                cartCalculations.promoEval.freeItem && (
                                  <div className="flex justify-between text-[#15803D]">
                                    <span>
                                      Regalo: {cartCalculations.promoEval.freeItem.name}
                                    </span>
                                    <span className="font-mono font-semibold">GRATIS</span>
                                  </div>
                                )}
                              {cartCalculations.loyaltyDiscount > 0 && (
                                <div className="flex justify-between text-[#15803D]">
                                  <span>Canje ({cartCalculations.pointsToRedeem} pts)</span>
                                  <span className="font-mono tabular-nums">
                                    -{formatCurrency(cartCalculations.loyaltyDiscount)}
                                  </span>
                                </div>
                              )}
                              <div className="flex justify-between font-display text-lg font-bold pt-1">
                                <span>Total a pagar en el local</span>
                                <span className="font-mono tabular-nums">
                                  {formatCurrency(cartCalculations.total)}
                                </span>
                              </div>
                              <p className="text-xs text-[#15803D] tabular-nums">
                                Ganarás +{cartCalculations.pointsToEarn} puntos de fidelidad con este pedido
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* PASO 3: MÉTODO DE PAGO, PUNTOS Y CONFIRMACIÓN */}
                    {checkoutStep === 3 && (
                      <div className="space-y-5">
                        {/* Compact delivery summary */}
                        <div className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 flex items-start justify-between gap-3 text-xs">
                          <div className="space-y-0.5">
                            <p className="font-semibold text-[#171614]">
                              {orderMode === 'express'
                                ? `Express (${cartCalculations.distanceKm} km)`
                                : 'Retiro en el local'}{' '}
                              · {custName} ({custPhone})
                            </p>
                            <p className="text-[#5C5852]">
                              {orderMode === 'express' ? custAddress : data.restaurantAddress}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setCheckoutStep(2)}
                            className="font-semibold text-[#D94E28] hover:underline shrink-0"
                          >
                            Cambiar
                          </button>
                        </div>

                        {/* Loyalty Points Redemption */}
                        {data.customerProfile.points >= 10 && (
                          <label className="flex items-center justify-between rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 cursor-pointer">
                            <div className="space-y-0.5">
                              <span className="text-xs font-semibold text-[#171614] block">
                                Canjear puntos de fidelidad ({data.customerProfile.points} pts)
                              </span>
                              <span className="text-xs text-[#5C5852]">
                                Aplica descuento inmediato de hasta{' '}
                                {formatCurrency(Math.floor(data.customerProfile.points / 10) * 100)}
                              </span>
                            </div>
                            <input
                              type="checkbox"
                              checked={redeemPoints}
                              onChange={(e) => setRedeemPoints(e.target.checked)}
                              className="h-4 w-4 accent-[#D94E28]"
                            />
                          </label>
                        )}

                        {/* Payment Methods */}
                        <div className="space-y-3">
                          <label className="block text-xs font-semibold text-[#5C5852]">
                            Elige tu método de pago
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            {[
                              { id: 'efectivo', label: 'Efectivo', icon: Banknote },
                              {
                                id: 'tarjeta_entrega',
                                label:
                                  orderMode === 'express'
                                    ? 'Tarjeta al repartidor'
                                    : 'Tarjeta en caja',
                                icon: CreditCard,
                              },
                              { id: 'sinpe', label: 'SINPE Móvil', icon: Smartphone },
                              { id: 'tarjeta_online', label: 'Tarjeta en línea', icon: CreditCard },
                            ].map((pm) => {
                              const Icon = pm.icon;
                              const active = paymentMethod === pm.id;
                              return (
                                <button
                                  type="button"
                                  key={pm.id}
                                  onClick={() => setPaymentMethod(pm.id as PaymentMethod)}
                                  className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                    active
                                      ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                                      : 'border-[#E5E2DC] text-[#5C5852]'
                                  }`}
                                >
                                  <Icon className="h-4 w-4 shrink-0" />
                                  <span className="truncate">{pm.label}</span>
                                </button>
                              );
                            })}
                          </div>

                          {paymentMethod === 'efectivo' && (
                            <div className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-semibold text-[#171614]">
                                  ¿Con cuánto pagas en efectivo?
                                </label>
                                <div className="flex gap-1.5">
                                  {[
                                    { label: 'Exacto', val: cartCalculations.total },
                                    { label: '₡10 mil', val: 10000 },
                                    { label: '₡20 mil', val: 20000 },
                                  ].map((preset) => (
                                    <button
                                      type="button"
                                      key={preset.label}
                                      onClick={() => setCashGiven(String(preset.val))}
                                      className="rounded border border-[#E5E2DC] bg-white px-2 py-1 text-[11px] font-medium hover:bg-[#EFECE6]"
                                    >
                                      {preset.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <input
                                type="number"
                                min={0}
                                value={cashGiven}
                                onChange={(e) => setCashGiven(e.target.value)}
                                className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-sm tabular-nums focus:border-[#D94E28] focus:outline-none"
                              />
                              {cartCalculations.cashInsufficient ? (
                                <p className="flex items-center gap-1.5 text-xs font-medium text-[#B91C1C]">
                                  <AlertCircle className="h-3.5 w-3.5" />
                                  El monto ingresado es menor al total (
                                  {formatCurrency(cartCalculations.total)}).
                                </p>
                              ) : (
                                <p className="text-xs font-medium text-[#15803D] tabular-nums">
                                  El repartidor llevará tu vuelto exacto de:{' '}
                                  <strong>{formatCurrency(cartCalculations.changeDue)}</strong>
                                </p>
                              )}
                            </div>
                          )}

                          {paymentMethod === 'tarjeta_entrega' && (
                            <p className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3 text-xs text-[#5C5852]">
                              Enviaremos el datáfono inalámbrico con el repartidor para que pagues
                              con Visa, Mastercard o Apple Pay al recibir tu pedido.
                            </p>
                          )}

                          {paymentMethod === 'sinpe' && (
                            <div className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <div className="text-xs">
                                  <p className="font-semibold text-[#171614]">
                                    SINPE Móvil: {data.posConfig.sinpePhone}
                                  </p>
                                  <p className="text-[#5C5852]">{data.posConfig.sinpeAccountName}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={handleCopySinpe}
                                  className="flex items-center gap-1 rounded border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-[#EFECE6]"
                                >
                                  {copiedSinpe ? (
                                    <>
                                      <Check className="h-3.5 w-3.5 text-[#15803D]" />
                                      Copiado
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3.5 w-3.5" />
                                      Copiar
                                    </>
                                  )}
                                </button>
                              </div>
                              <input
                                required
                                type="text"
                                value={sinpeRef}
                                onChange={(e) => setSinpeRef(e.target.value)}
                                placeholder="Número de comprobante SINPE *"
                                className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                              />
                            </div>
                          )}

                          {paymentMethod === 'tarjeta_online' && (
                            <div className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-3.5 space-y-2.5">
                              <p className="text-xs font-semibold text-[#171614]">
                                Pago cifrado en línea (Pasarela 3DS)
                              </p>
                              <input
                                type="text"
                                value={cardNumber}
                                onChange={(e) => setCardNumber(e.target.value)}
                                placeholder="Número de tarjeta"
                                className="w-full rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-xs"
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={cardExp}
                                  onChange={(e) => setCardExp(e.target.value)}
                                  placeholder="MM/AA"
                                  className="rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-xs"
                                />
                                <input
                                  type="text"
                                  value={cardCvv}
                                  onChange={(e) => setCardCvv(e.target.value)}
                                  placeholder="CVV"
                                  className="rounded-lg border border-[#E5E2DC] bg-white px-3 py-2 font-mono text-xs"
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Final Breakdown */}
                        <div className="border-t border-[#E5E2DC] pt-4 space-y-1.5 text-sm">
                          <div className="flex justify-between text-[#5C5852]">
                            <span>Subtotal productos</span>
                            <span className="font-mono tabular-nums">
                              {formatCurrency(cartCalculations.subtotal)}
                            </span>
                          </div>
                          <div className="flex justify-between text-[#5C5852]">
                            <span>
                              {orderMode === 'express'
                                ? `Envío Express (${cartCalculations.distanceKm} km)`
                                : 'Retiro en el local'}
                            </span>
                            <span className="font-mono tabular-nums">
                              {orderMode === 'express'
                                ? formatCurrency(cartCalculations.deliveryFee)
                                : 'Gratis'}
                            </span>
                          </div>
                          {cartCalculations.promoDiscount > 0 && (
                            <div className="flex justify-between text-[#15803D]">
                              <span>
                                Promoción (
                                {cartCalculations.promoEval.appliedPromo?.title || 'Activa'})
                              </span>
                              <span className="font-mono tabular-nums">
                                -{formatCurrency(cartCalculations.promoDiscount)}
                              </span>
                            </div>
                          )}
                          {cartCalculations.promoEval.benefitType === 'free_item' &&
                            cartCalculations.promoEval.freeItem && (
                              <div className="flex justify-between text-[#15803D]">
                                <span>
                                  Regalo: {cartCalculations.promoEval.freeItem.name}
                                </span>
                                <span className="font-mono font-semibold">GRATIS</span>
                              </div>
                            )}
                          {cartCalculations.loyaltyDiscount > 0 && (
                            <div className="flex justify-between text-[#15803D]">
                              <span>Canje ({cartCalculations.pointsToRedeem} pts)</span>
                              <span className="font-mono tabular-nums">
                                -{formatCurrency(cartCalculations.loyaltyDiscount)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between font-display text-lg font-bold pt-1">
                            <span>Total a pagar</span>
                            <span className="font-mono tabular-nums">
                              {formatCurrency(cartCalculations.total)}
                            </span>
                          </div>
                          <p className="text-xs text-[#15803D] tabular-nums">
                            Ganarás +{cartCalculations.pointsToEarn} puntos de fidelidad con este
                            pedido
                          </p>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Drawer Sticky Step Footer */}
              {cart.length > 0 && (
                <div className="border-t border-[#E5E2DC] bg-white px-5 sm:px-6 py-4">
                  {checkoutStep === 1 && (
                    <div className="space-y-2">
                      {hasSavedCheckoutProfile &&
                        (orderMode === 'pickup' ? (
                          <button
                            type="submit"
                            disabled={submitting}
                            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] py-3.5 text-sm font-bold text-white hover:bg-[#BF3F1D] disabled:opacity-50 transition-colors tabular-nums"
                          >
                            <Zap className="h-4 w-4" />
                            {submitting
                              ? 'Enviando pedido a cocina...'
                              : `Confirmar retiro en local (${formatCurrency(cartCalculations.total)})`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              syncProfileToServer();
                              setCheckoutStep(3);
                            }}
                            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] py-3.5 text-sm font-bold text-white hover:bg-[#BF3F1D] transition-colors tabular-nums"
                          >
                            <Zap className="h-4 w-4" />
                            Ir directo a Pagar ({formatCurrency(cartCalculations.total)})
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        ))}
                      <button
                        type="button"
                        onClick={() => setCheckoutStep(2)}
                        className={`w-full flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition-colors tabular-nums ${
                          hasSavedCheckoutProfile
                            ? 'border border-[#E5E2DC] bg-[#F8F7F4] text-[#171614] hover:bg-[#EFECE6]'
                            : 'bg-[#D94E28] py-3.5 text-white hover:bg-[#BF3F1D]'
                        }`}
                      >
                        {hasSavedCheckoutProfile
                          ? 'Revisar o editar entrega y datos'
                          : `Continuar a Entrega y Datos (${formatCurrency(
                              Math.max(0, cartCalculations.subtotal - cartCalculations.promoDiscount)
                            )})`}
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {checkoutStep === 2 && (
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setCheckoutStep(1)}
                        className="flex items-center gap-1 rounded-xl border border-[#E5E2DC] px-4 py-3.5 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4]"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Productos
                      </button>
                      {orderMode === 'pickup' ? (
                        <button
                          type="submit"
                          disabled={submitting}
                          className="flex-1 rounded-xl bg-[#D94E28] py-3.5 text-sm font-bold text-white hover:bg-[#BF3F1D] disabled:opacity-50 transition-colors tabular-nums"
                        >
                          {submitting
                            ? 'Enviando pedido a cocina...'
                            : `Confirmar Pedido · ${formatCurrency(cartCalculations.total)}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!cartCalculations.withinCoverage}
                          onClick={handleGoToStep3}
                          className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[#D94E28] py-3.5 text-sm font-bold text-white hover:bg-[#BF3F1D] disabled:opacity-45 disabled:cursor-not-allowed transition-colors tabular-nums"
                        >
                          {cartCalculations.withinCoverage
                            ? 'Continuar a Método de Pago'
                            : 'Fuera de cobertura Express'}
                          {cartCalculations.withinCoverage && <ChevronRight className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  )}

                  {checkoutStep === 3 && (
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setCheckoutStep(2)}
                        className="flex items-center gap-1 rounded-xl border border-[#E5E2DC] px-4 py-3.5 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4]"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Entrega
                      </button>
                      <button
                        type="submit"
                        disabled={submitting || cartCalculations.cashInsufficient}
                        className="flex-1 rounded-xl bg-[#D94E28] py-3.5 text-sm font-bold text-white hover:bg-[#BF3F1D] disabled:opacity-50 transition-colors tabular-nums"
                      >
                        {submitting
                          ? 'Enviando pedido a cocina...'
                          : `Confirmar Pedido · ${formatCurrency(cartCalculations.total)}`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* STANDALONE MAP & SAVED PROFILE MODAL (direct access upon opening app) */}
      {locationModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4">
          <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white border border-[#E5E2DC] shadow-2xl max-h-[92vh]">
            <div className="flex items-center justify-between border-b border-[#E5E2DC] px-5 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#171614]">
                  Tu Ubicación y Datos Guardados
                </h2>
                <p className="text-xs text-[#5C5852]">
                  Todo lo que configures queda guardado en la app para comprar más rápido.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLocationModalOpen(false)}
                className="rounded-lg p-1.5 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <InteractiveMap
                restaurantCoords={data.restaurantCoords}
                customerCoords={custCoords}
                interactiveMode="pick_customer"
                onPickCoords={handleMapPickCoords}
                onRecenterGps={handleUseBrowserGps}
                gpsLocating={gpsStatus === 'locating'}
                gpsAccuracyMeters={gpsAccuracyMeters}
                gpsNotice={gpsNotice}
                heightClass="h-64"
              />

              {nearbyPlaces.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[#5C5852]">
                    Lugares en Google Maps cerca de tu pin (toca para elegir sin escribir):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {nearbyPlaces.map((place) => {
                      const selected = custAddress === place.formattedAddress;
                      return (
                        <button
                          key={place.placeId}
                          type="button"
                          onClick={() => handleSelectNearbyPlace(place)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                            selected
                              ? 'border-[#D94E28] bg-[#FFF5F2] text-[#D94E28]'
                              : 'border-[#E5E2DC] bg-[#FAF9F6] text-[#171614] hover:border-[#D94E28]'
                          }`}
                        >
                          <MapPin className="h-3 w-3 shrink-0 text-[#D94E28]" />
                          <span className="truncate max-w-[200px]">{place.name}</span>
                          {!place.isArea && place.distanceMeters > 0 && (
                            <span className="font-mono text-[10px] font-normal text-[#6B665F]">
                              {place.distanceMeters}m
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  autoComplete="name"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="Nombre completo *"
                  className="rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                />
                <input
                  type="tel"
                  autoComplete="tel"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  placeholder="Teléfono / WhatsApp *"
                  className="rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <input
                type="email"
                autoComplete="email"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
                placeholder="Correo electrónico"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
              />

              <input
                type="text"
                autoComplete="street-address"
                value={custAddress}
                onChange={(e) => {
                  setHasManualAddress(true);
                  setCustAddress(e.target.value);
                }}
                placeholder="Dirección exacta de entrega"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
              />

              <input
                type="text"
                value={custRef}
                onChange={(e) => setCustRef(e.target.value)}
                placeholder="Señas adicionales (portón, edificio, punto de referencia...)"
                className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2.5 text-sm focus:border-[#D94E28] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#E5E2DC] bg-[#F8F7F4] px-5 py-3.5">
              <button
                type="button"
                onClick={handleClearSavedData}
                className="flex items-center gap-1 text-xs font-semibold text-[#5C5852] hover:text-[#B91C1C]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpiar datos
              </button>
              <button
                type="button"
                onClick={() => {
                  syncProfileToServer();
                  setLocationModalOpen(false);
                  onNotify('Ubicación y datos personales guardados en la aplicación.', 'success');
                }}
                className="rounded-xl bg-[#D94E28] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#BF3F1D] transition-colors"
              >
                Guardar y continuar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
