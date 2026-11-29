import { useEffect, useState, useRef, useCallback } from 'react';
import {
  AppModule,
  AppReleaseInfo,
  BootstrapState,
  Coordinates,
  DeliveryPricingConfig,
  DeliveryZone,
  RestaurantSchedule,
  Order,
  MenuCategory,
  MenuItem,
  Driver,
  DriverShiftClosure,
  PromotionMessage,
  PrintJobLog,
  PosSyncLog,
  CustomerProfile,
  PrinterConfig,
  PosConfig,
  PlayStoreConfig,
  SupportMessage,
  PWA_APP_CATALOG,
  getOrderCode,
  getStatusLabel,
} from './types.ts';
import { ClienteStorefront } from './modules/ClienteStorefront.tsx';
import { KitchenKDSView } from './modules/KitchenKDSView.tsx';
import { DriverAppView } from './modules/DriverAppView.tsx';
import { PosBridgeView } from './modules/PosBridgeView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { CheckCircle2, AlertCircle, Info, LogIn, LogOut, Cloud } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  isAdminUser,
} from './lib/firebase.ts';
import {
  subscribeCustomerProfileFromFirestore,
  syncAdminCatalogSnapshotToFirestore,
  syncDriverToFirestore,
  syncDriverShiftToFirestore,
} from './lib/firestoreSync.ts';

interface ToastNotice {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'error';
}

function getLockedModuleFromContext(): AppModule | null {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  // Clean standalone app routes (no ? or = needed) + backwards compatibility
  if (path === '/appcliente' || path === '/app/cliente' || params.get('app') === 'cliente') {
    return 'cliente';
  }
  if (path === '/appmotorizado' || path === '/motorizado' || path === '/app/motorizado') {
    return 'motorizado';
  }
  if (path === '/appcocina' || path === '/cocina' || path === '/app/cocina') {
    return 'cocina';
  }
  if (path === '/apppos' || path === '/pos' || path === '/admin' || path === '/app/pos') {
    return 'pos';
  }

  // Explicit multi-module query always keeps all 4 module tabs visible
  if (params.has('modulo')) {
    return null;
  }

  // Only treat display-mode: standalone as an installed top-level app when NOT inside an iframe
  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }

  const isStandalone =
    !isInIframe &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true);

  if (isStandalone) {
    return 'cliente';
  }

  return null;
}

function getInitialModule(locked: AppModule | null): AppModule {
  if (locked) return locked;
  const params = new URLSearchParams(window.location.search);
  const mod = params.get('modulo');
  if (mod === 'cocina' || mod === 'motorizado' || mod === 'pos' || mod === 'cliente') {
    return mod;
  }
  return 'cliente';
}

export default function App() {
  const [lockedModule] = useState<AppModule | null>(getLockedModuleFromContext);
  const [activeModule, setActiveModule] = useState<AppModule>(() => getInitialModule(lockedModule));
  const [data, setData] = useState<BootstrapState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);

  const pushToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [{ id, text, tone }, ...prev].slice(0, 3));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  // Switch module & sync URL query parameter when not in locked standalone mobile app mode
  const switchModule = (mod: AppModule) => {
    if (lockedModule) return;
    setActiveModule(mod);
    const url = new URL(window.location.href);
    url.searchParams.set('modulo', mod);
    window.history.replaceState({}, '', url.toString());
  };

  // Initial HTTP fetch + WebSocket real-time synchronization
  useEffect(() => {
    let active = true;
    fetch('/api/bootstrap')
      .then((r) => r.json())
      .then((boot: BootstrapState) => {
        if (active) setData(boot);
      })
      .catch(() => pushToast('Error cargando estado inicial del servidor.', 'error'));

    let reconnectTimer: number | undefined;

    function connectWs() {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (active) setWsConnected(true);
      };

      ws.onclose = () => {
        if (active) {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 2000);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (!active) return;

          if (msg.type === 'sync:full') {
            setData(msg.payload as BootstrapState);
          } else if (msg.type === 'order:created') {
            const newOrder = msg.payload as Order;
            setData((prev) => {
              if (!prev) return prev;
              if (prev.orders.some((o) => o.id === newOrder.id)) return prev;
              return { ...prev, orders: [newOrder, ...prev.orders] };
            });
          } else if (msg.type === 'order:updated') {
            const updated = msg.payload as Order;
            setData((prev) => {
              if (!prev) return prev;
              const exists = prev.orders.some((o) => o.id === updated.id);
              const orders = exists
                ? prev.orders.map((o) => (o.id === updated.id ? updated : o))
                : [updated, ...prev.orders];
              return { ...prev, orders };
            });
          } else if (msg.type === 'order:location') {
            const { orderId, coords } = msg.payload as {
              orderId: string;
              coords: Coordinates;
            };
            setData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                orders: prev.orders.map((o) =>
                  o.id === orderId ? { ...o, driverCoords: coords } : o
                ),
              };
            });
          } else if (msg.type === 'driver:location') {
            const { driverId, coords } = msg.payload as {
              driverId: string;
              coords: Coordinates;
            };
            setData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                drivers: prev.drivers.map((d) =>
                  d.id === driverId ? { ...d, coords } : d
                ),
                orders: prev.orders.map((o) =>
                  o.status === 'EN_CAMINO' && o.driverId === driverId
                    ? { ...o, driverCoords: coords }
                    : o
                ),
              };
            });
          } else if (msg.type === 'driver:dispatched') {
            const { order: dispatchedOrder } = msg.payload as {
              order: Order;
              targetDriverId?: string | null;
            };
            setData((prev) => {
              if (!prev) return prev;
              const exists = prev.orders.some((o) => o.id === dispatchedOrder.id);
              const orders = exists
                ? prev.orders.map((o) => (o.id === dispatchedOrder.id ? dispatchedOrder : o))
                : [dispatchedOrder, ...prev.orders];
              return { ...prev, orders };
            });
          } else if (msg.type === 'order:support') {
            const { orderId, message } = msg.payload as {
              orderId: string;
              message: SupportMessage;
            };
            setData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                orders: prev.orders.map((o) => {
                  if (o.id !== orderId) return o;
                  if (o.supportMessages.some((m) => m.id === message.id)) return o;
                  return { ...o, supportMessages: [...o.supportMessages, message] };
                }),
              };
            });
          } else if (msg.type === 'order:driver_message') {
            const { orderId, message } = msg.payload as {
              orderId: string;
              message: SupportMessage;
            };
            setData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                orders: prev.orders.map((o) => {
                  if (o.id !== orderId) return o;
                  const existing = o.driverMessages || [];
                  if (existing.some((m) => m.id === message.id)) return o;
                  return { ...o, driverMessages: [...existing, message] };
                }),
              };
            });
          } else if (msg.type === 'categories:updated') {
            const categories = msg.payload as MenuCategory[];
            setData((prev) => (prev ? { ...prev, categories } : prev));
          } else if (msg.type === 'menu:updated') {
            const menu = msg.payload as MenuItem[];
            setData((prev) => (prev ? { ...prev, menu } : prev));
          } else if (msg.type === 'drivers:updated') {
            const drivers = msg.payload as Driver[];
            setData((prev) => (prev ? { ...prev, drivers } : prev));
          } else if (msg.type === 'driver:shift_closed') {
            const { shiftClosures } = msg.payload as {
              closure: DriverShiftClosure;
              shiftClosures: DriverShiftClosure[];
            };
            setData((prev) => (prev ? { ...prev, shiftClosures } : prev));
          } else if (msg.type === 'customer:profile') {
            const customerProfile = msg.payload as CustomerProfile;
            setData((prev) => (prev ? { ...prev, customerProfile } : prev));
          } else if (msg.type === 'promotion:created') {
            const promo = msg.payload as PromotionMessage;
            setData((prev) => {
              if (!prev) return prev;
              if (prev.promotions.some((p) => p.id === promo.id)) return prev;
              return { ...prev, promotions: [promo, ...prev.promotions] };
            });
          } else if (msg.type === 'promotions:updated') {
            const promotions = msg.payload as PromotionMessage[];
            setData((prev) => (prev ? { ...prev, promotions } : prev));
          } else if (msg.type === 'printer:job') {
            const job = msg.payload as PrintJobLog;
            setData((prev) => {
              if (!prev) return prev;
              if (prev.printLogs.some((j) => j.id === job.id)) return prev;
              return { ...prev, printLogs: [job, ...prev.printLogs] };
            });
          } else if (msg.type === 'printer:config') {
            const printerConfig = msg.payload as PrinterConfig;
            setData((prev) => (prev ? { ...prev, printerConfig } : prev));
          } else if (msg.type === 'pos:config') {
            const posConfig = msg.payload as PosConfig;
            setData((prev) => (prev ? { ...prev, posConfig } : prev));
          } else if (msg.type === 'pos:log') {
            const log = msg.payload as PosSyncLog;
            setData((prev) => {
              if (!prev) return prev;
              if (prev.posSyncLogs.some((l) => l.id === log.id)) return prev;
              return { ...prev, posSyncLogs: [log, ...prev.posSyncLogs] };
            });
          } else if (msg.type === 'app:update') {
            const release = msg.payload as AppReleaseInfo;
            setData((prev) => (prev ? { ...prev, appRelease: release } : prev));
          } else if (msg.type === 'playstore:config') {
            const playStoreConfig = msg.payload as PlayStoreConfig;
            setData((prev) => (prev ? { ...prev, playStoreConfig } : prev));
          } else if (msg.type === 'delivery:pricing') {
            const deliveryPricing = msg.payload as DeliveryPricingConfig;
            setData((prev) => (prev ? { ...prev, deliveryPricing } : prev));
          } else if (msg.type === 'delivery:zones') {
            const deliveryZones = msg.payload as DeliveryZone[];
            setData((prev) => (prev ? { ...prev, deliveryZones } : prev));
          } else if (msg.type === 'restaurant:schedule') {
            const restaurantSchedule = msg.payload as RestaurantSchedule;
            setData((prev) => (prev ? { ...prev, restaurantSchedule } : prev));
          }
        } catch (err) {
          console.error('WS parse error', err);
        }
      };
    }

    connectWs();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [pushToast]);

  // Firebase Auth listener & real-time Firestore profile sync
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsubAuth();
  }, []);

  // Subscribe to customer cloud profile in Firestore once signed in
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    let unsubProfile: (() => void) | undefined;
    try {
      unsubProfile = subscribeCustomerProfileFromFirestore(firebaseUser.uid, (cloudProfile) => {
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            customerProfile: {
              ...prev.customerProfile,
              ...cloudProfile,
              uid: firebaseUser.uid,
              points:
                typeof cloudProfile.points === 'number'
                  ? Math.max(prev.customerProfile.points, cloudProfile.points)
                  : prev.customerProfile.points,
            },
          };
        });
      });
    } catch {
      // Handled by handleFirestoreError / ErrorBoundary
    }
    return () => {
      if (unsubProfile) unsubProfile();
    };
  }, [authReady, firebaseUser]);

  // Mirror admin catalog & drivers to Firestore when admin signs in
  const adminSyncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdminUser(firebaseUser) || !data) return;
    if (adminSyncedRef.current === firebaseUser.uid) return;
    adminSyncedRef.current = firebaseUser.uid;

    syncAdminCatalogSnapshotToFirestore({
      categories: data.categories,
      menu: data.menu,
      deliveryZones: data.deliveryZones,
      restaurantName: data.restaurantName,
      restaurantAddress: data.restaurantAddress,
      sinpePhone: data.posConfig?.sinpePhone,
      sinpeAccountName: data.posConfig?.sinpeAccountName,
      deliveryPricing: data.deliveryPricing,
      restaurantSchedule: data.restaurantSchedule,
    }).catch(() => {});

    data.drivers.forEach((drv) => {
      syncDriverToFirestore(drv).catch(() => {});
    });
    (data.shiftClosures || []).forEach((shift) => {
      syncDriverShiftToFirestore(shift).catch(() => {});
    });
  }, [authReady, firebaseUser, data]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      const user = await signInWithGoogle();
      pushToast(
        `Sesión sincronizada en la nube como ${user.displayName || user.email}`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        pushToast('No se pudo iniciar sesión con Google.', 'error');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      await signOutUser();
      adminSyncedRef.current = null;
      pushToast('Sesión cerrada.', 'info');
    } catch {
      pushToast('No se pudo cerrar sesión.', 'error');
    }
  };

  const sendWsLocation = useCallback((orderId: string, coords: Coordinates) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'driver:location',
          payload: { orderId, coords },
        })
      );
    } else {
      fetch(`/api/orders/${orderId}/location`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(coords),
      }).catch(() => {});
    }
  }, []);

  const sendDriverLocation = useCallback(
    (driverId: string, coords: Coordinates, orderId?: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'driver:location',
            payload: { driverId, orderId, coords },
          })
        );
      } else {
        fetch(`/api/drivers/${driverId}/location`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(coords),
        }).catch(() => {});
      }
    },
    []
  );

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F7F4] text-[#5C5852] text-sm">
        Conectando plataforma con servidor POS...
      </div>
    );
  }

  const moduleLinks: { id: AppModule; label: string }[] = [
    { id: 'cliente', label: 'Tienda Cliente' },
    { id: 'cocina', label: 'Cocina KDS' },
    { id: 'motorizado', label: 'Motorizado' },
    { id: 'pos', label: 'POS & Red' },
  ];

  const currentAppMeta = PWA_APP_CATALOG[activeModule];

  return (
    <div className="min-h-screen flex flex-col">
      <OfflineIndicator />

      {/* Header: Pure Customer App / Dedicated Team Console OR 3-zone Management Top Bar */}
      <header className="sticky top-0 z-40 border-b border-[#E5E2DC] bg-white px-3 sm:px-5 py-2.5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {lockedModule ? (
            <>
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/assets/aistudio/logo_pollos_c1f7995a.jpg"
                  alt="Logo Pollo Frito Sabor Cervanteño"
                  width={48}
                  height={32}
                  className="h-8 w-12 rounded-md border border-[#E5E2DC] bg-white object-contain p-0.5 shrink-0"
                />
                <div className="min-w-0">
                  <p className="font-display text-sm sm:text-base font-extrabold tracking-tight text-[#171614] truncate leading-tight">
                    Sabor Cervanteño
                  </p>
                  <p className="text-[11px] font-semibold text-[#5C5852] truncate leading-tight">
                    {lockedModule === 'cliente'
                      ? `Pedidos Express · v${data.appRelease?.version || '1.0.0'}`
                      : currentAppMeta.shortName}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {lockedModule === 'cliente' || lockedModule === 'motorizado' ? (
                  <PWAInstallButton compact module={lockedModule} />
                ) : (
                  <span className="text-xs font-medium text-[#5C5852]">
                    {wsConnected ? 'Sincronizado en vivo' : 'Reconectando...'}
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Zone 1: Brand Logo Icon + Wordmark */}
              <a
                href={`?modulo=${activeModule}`}
                onClick={(e) => {
                  e.preventDefault();
                  switchModule('cliente');
                }}
                className="order-1 flex items-center gap-2 whitespace-nowrap shrink-0 group"
              >
                <img
                  src="/assets/aistudio/logo_pollos_c1f7995a.jpg"
                  alt="Logo Pollo Frito Sabor Cervanteño"
                  width={48}
                  height={32}
                  className="h-8 w-12 rounded-md border border-[#E5E2DC] bg-white object-contain p-0.5 shrink-0"
                />
                <span className="font-display text-sm sm:text-base font-extrabold tracking-tight text-[#171614] group-hover:text-[#D94E28] transition-colors">
                  Sabor Cervanteño
                </span>
              </a>

              {/* Zone 2: 4 Connected Modules — always visible on desktop and mobile */}
              <nav className="order-3 w-full md:order-2 md:w-auto flex items-center justify-between md:justify-center gap-3 lg:gap-5 overflow-x-auto border-t border-[#F0EDE7] pt-2 md:border-t-0 md:pt-0">
                {moduleLinks.map((link) => {
                  const active = activeModule === link.id;
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => switchModule(link.id)}
                      className={`text-xs sm:text-sm font-semibold pb-0.5 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                        active
                          ? 'border-[#D94E28] text-[#171614]'
                          : 'border-transparent text-[#5C5852] hover:text-[#171614]'
                      }`}
                    >
                      {link.label}
                    </button>
                  );
                })}
              </nav>

              {/* Zone 3: Cloud Account & Primary Action */}
              <div
                className="order-2 md:order-3 flex items-center gap-2 shrink-0"
                title={wsConnected ? 'Sincronizado en vivo' : 'Reconectando'}
              >
                {firebaseUser ? (
                  <button
                    type="button"
                    onClick={handleGoogleSignOut}
                    title={`Sincronizado con Firebase: ${firebaseUser.email || ''}. Clic para cerrar sesión`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] whitespace-nowrap cursor-pointer"
                  >
                    <Cloud className="h-3.5 w-3.5 text-[#15803D]" />
                    <span className="max-w-[96px] truncate hidden sm:inline">
                      {firebaseUser.displayName?.split(' ')[0] || firebaseUser.email?.split('@')[0]}
                    </span>
                    <LogOut className="h-3 w-3 text-[#6B665F]" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={signingIn}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#FFF5F2] hover:border-[#D94E28] hover:text-[#D94E28] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{signingIn ? 'Conectando...' : 'Cuenta Google'}</span>
                  </button>
                )}

                {activeModule === 'cliente' ? (
                  <PWAInstallButton compact />
                ) : (
                  <a
                    href={currentAppMeta.path}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-2.5 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#EFECE6] whitespace-nowrap"
                  >
                    Abrir {currentAppMeta.shortName} aparte
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Active Decoupled Module Viewport */}
      <div className="flex-1">
        {activeModule === 'cliente' && (
          <ClienteStorefront
            data={data}
            onOrderCreated={(order) => {
              setData((prev) => {
                if (!prev) return prev;
                if (prev.orders.some((o) => o.id === order.id)) return prev;
                return { ...prev, orders: [order, ...prev.orders] };
              });
            }}
            onNotify={pushToast}
            cartOpen={cartOpen}
            setCartOpen={setCartOpen}
          />
        )}

        {activeModule === 'cocina' && (
          <KitchenKDSView data={data} onNotify={pushToast} />
        )}

        {activeModule === 'motorizado' && (
          <DriverAppView
            data={data}
            sendWsLocation={sendWsLocation}
            sendDriverLocation={sendDriverLocation}
            onNotify={pushToast}
          />
        )}

        {activeModule === 'pos' && (
          <PosBridgeView data={data} onNotify={pushToast} />
        )}
      </div>

      {/* Live Toast Feed (positioned at top so it never overlaps mobile bottom action bars) */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed top-3 inset-x-3 sm:inset-x-auto sm:top-4 sm:right-4 z-50 flex flex-col items-stretch sm:items-end gap-2 sm:max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-[#2F2C28] bg-[#171614]/95 backdrop-blur px-4 py-3 text-xs font-medium text-white shadow-xl"
            >
              {t.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-[#4ADE80] shrink-0" />
              ) : t.tone === 'error' ? (
                <AlertCircle className="h-4 w-4 text-[#F87171] shrink-0" />
              ) : (
                <Info className="h-4 w-4 text-[#F97316] shrink-0" />
              )}
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
