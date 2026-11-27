import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  BootstrapState,
  Driver,
  DriverShiftClosure,
  Order,
  Coordinates,
  formatCurrency,
  getOrderCode,
  getPaymentMethodLabel,
  getStatusLabel,
  getLocalBusinessDateKey,
  formatBusinessDateLabel,
} from '../types.ts';
import { InteractiveMap, RouteInfo } from '../components/InteractiveMap.tsx';
import {
  syncDriverToFirestore,
  syncDriverShiftToFirestore,
  syncOrderMessageToFirestore,
} from '../lib/firestoreSync.ts';
import {
  Bike,
  Phone,
  Mail,
  CheckCircle2,
  MapPin,
  Wallet,
  CreditCard,
  Banknote,
  ExternalLink,
  Volume2,
  VolumeX,
  Crosshair,
  Clock,
  Radio,
  UserPlus,
  Pencil,
  X,
  MessageSquare,
  Send,
  CalendarCheck,
  History,
} from 'lucide-react';

interface DriverAppViewProps {
  data: BootstrapState;
  sendWsLocation: (orderId: string, coords: Coordinates) => void;
  sendDriverLocation: (driverId: string, coords: Coordinates, orderId?: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type DriverGpsState = 'idle' | 'locating' | 'live' | 'denied' | 'unsupported';

function playDriverChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [784, 1046].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.18, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.34);
    });
  } catch {
    // Ignore autoplay restriction prior to interaction
  }
}

export const DriverAppView: React.FC<DriverAppViewProps> = ({
  data,
  sendWsLocation,
  sendDriverLocation,
  onNotify,
}) => {
  const [selectedDriverId, setSelectedDriverId] = useState<string>(
    data.drivers[0]?.id || 'drv_carlos'
  );
  const [gpsState, setGpsState] = useState<DriverGpsState>('idle');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [routeInfos, setRouteInfos] = useState<Record<string, RouteInfo | null>>({});
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [sendingChatId, setSendingChatId] = useState<string | null>(null);
  const [profileModalMode, setProfileModalMode] = useState<'create' | 'edit' | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({
    name: '',
    email: '',
    phone: '',
    vehicle: 'Moto Honda Navi 110',
    plate: '',
    notes: '',
  });
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getLocalBusinessDateKey());
  const [closeShiftModalOpen, setCloseShiftModalOpen] = useState(false);
  const [closingShift, setClosingShift] = useState(false);
  const [shiftCloseNotes, setShiftCloseNotes] = useState('');
  const [shiftGoOffline, setShiftGoOffline] = useState(true);
  const watchIdRef = useRef<number | null>(null);
  const lastEmitRef = useRef<{ coords: Coordinates; ts: number } | null>(null);
  const lastManualPinTsRef = useRef<number>(0);

  // Automatic date rollover check every 30s so counters reset cleanly when midnight passes in Costa Rica
  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextKey = getLocalBusinessDateKey();
      setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const activeDriver = useMemo(
    () => data.drivers.find((d) => d.id === selectedDriverId) || data.drivers[0],
    [data.drivers, selectedDriverId]
  );

  const openCreateProfileModal = () => {
    setProfileForm({
      name: '',
      email: '',
      phone: '',
      vehicle: 'Moto Express',
      plate: '',
      notes: '',
    });
    setProfileModalMode('create');
  };

  const openEditProfileModal = () => {
    if (!activeDriver) return;
    setProfileForm({
      name: activeDriver.name || '',
      email: activeDriver.email || '',
      phone: activeDriver.phone || '',
      vehicle: activeDriver.vehicle || '',
      plate: activeDriver.plate || '',
      notes: activeDriver.notes || '',
    });
    setProfileModalMode('edit');
  };

  const handleSaveDriverProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm.name.trim() || !profileForm.email.trim() || !profileForm.phone.trim()) {
      onNotify('Nombre, correo electrónico y teléfono son obligatorios.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      const isEdit = profileModalMode === 'edit' && activeDriver;
      const url = isEdit ? `/api/drivers/${activeDriver.id}` : '/api/drivers';
      const method = isEdit ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: profileForm.name.trim(),
          email: profileForm.email.trim().toLowerCase(),
          phone: profileForm.phone.trim(),
          vehicle: profileForm.vehicle.trim() || 'Moto Express',
          plate: profileForm.plate.trim().toUpperCase() || 'PENDIENTE',
          notes: profileForm.notes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo guardar el perfil del motorizado.', 'error');
        return;
      }
      const savedDriver = json.driver as Driver;
      if (savedDriver) {
        setSelectedDriverId(savedDriver.id);
        syncDriverToFirestore(savedDriver).catch(() => {});
      }
      setProfileModalMode(null);
      onNotify(
        isEdit
          ? `Perfil de ${savedDriver.name} actualizado. Los clientes ya ven tus datos actualizados.`
          : `Nuevo motorizado ${savedDriver.name} creado y listo para recibir pedidos.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión guardando perfil del motorizado.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendCustomerMessage = async (order: Order, customText?: string) => {
    const draft = (customText ?? chatDrafts[order.id] ?? '').trim();
    if (!draft || !activeDriver || sendingChatId === order.id) return;
    setSendingChatId(order.id);
    try {
      const res = await fetch(`/api/orders/${order.id}/driver-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: 'motorizado',
          authorName: activeDriver.name,
          text: draft,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.message) {
          syncOrderMessageToFirestore(order.id, json.message, 'motorizado').catch(() => {});
        }
        if (!customText) {
          setChatDrafts((prev) => ({ ...prev, [order.id]: '' }));
        }
      } else {
        onNotify('No se pudo enviar el mensaje al cliente.', 'error');
      }
    } catch {
      onNotify('Error enviando mensaje al cliente.', 'error');
    } finally {
      setSendingChatId(null);
    }
  };

  // Express orders ready for pickup (prioritize orders assigned directly to this driver)
  const readyAndAssigned = useMemo(() => {
    const driverId = activeDriver?.id;
    return data.orders
      .filter(
        (o) =>
          o.mode === 'express' &&
          (o.status === 'LISTO_DESPACHO' ||
            (o.status === 'PREPARANDO' && o.driverId && o.driverId === driverId))
      )
      .sort((a, b) => {
        const aMine = a.driverId === driverId ? 1 : 0;
        const bMine = b.driverId === driverId ? 1 : 0;
        if (aMine !== bMine) return bMine - aMine;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [data.orders, activeDriver?.id]);

  // Upcoming Express orders currently in kitchen (not yet assigned to any driver)
  const upcomingExpress = useMemo(
    () =>
      data.orders.filter(
        (o) => o.mode === 'express' && o.status === 'PREPARANDO' && !o.driverId
      ),
    [data.orders]
  );

  const myActiveDeliveries = useMemo(
    () => data.orders.filter((o) => o.status === 'EN_CAMINO' && o.driverId === activeDriver?.id),
    [data.orders, activeDriver?.id]
  );

  const myDriverClosures = useMemo(
    () =>
      (data.shiftClosures || []).filter((s) => s.driverId === activeDriver?.id),
    [data.shiftClosures, activeDriver?.id]
  );

  const settledTodayOrderIds = useMemo(() => {
    const ids = new Set<string>();
    myDriverClosures
      .filter((s) => s.businessDate === todayDateKey)
      .forEach((s) => s.orderIds.forEach((oid) => ids.add(oid)));
    return ids;
  }, [myDriverClosures, todayDateKey]);

  const myCompletedToday = useMemo(
    () =>
      data.orders.filter(
        (o) =>
          o.status === 'ENTREGADO' &&
          o.mode === 'express' &&
          o.driverId === activeDriver?.id &&
          getLocalBusinessDateKey(o.deliveredAt || o.updatedAt || o.createdAt) === todayDateKey &&
          !settledTodayOrderIds.has(o.id)
      ),
    [data.orders, activeDriver?.id, todayDateKey, settledTodayOrderIds]
  );

  const primaryActiveOrderId = myActiveDeliveries[0]?.id;

  const earningsSummary = useMemo(() => {
    const totalEarnings = myCompletedToday.reduce((sum, o) => sum + o.driverEarnings, 0);
    const cashToSettle = myCompletedToday
      .filter((o) => o.payment.method === 'efectivo')
      .reduce((sum, o) => sum + o.total, 0);
    const sinpeTotal = myCompletedToday
      .filter((o) => o.payment.method === 'sinpe')
      .reduce((sum, o) => sum + o.total, 0);
    const cardTotal = myCompletedToday
      .filter((o) => o.payment.method === 'tarjeta_entrega' || o.payment.method === 'tarjeta_online')
      .reduce((sum, o) => sum + o.total, 0);
    return {
      tripsCount: myCompletedToday.length,
      totalEarnings,
      cashToSettle,
      sinpeTotal,
      cardTotal,
    };
  }, [myCompletedToday]);

  const handleConfirmCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDriver || closingShift) return;
    setClosingShift(true);
    try {
      const res = await fetch(`/api/drivers/${activeDriver.id}/close-shift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessDate: todayDateKey,
          goOffline: shiftGoOffline,
          notes: shiftCloseNotes.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || 'No se pudo cerrar la jornada.', 'error');
        return;
      }
      if (json.closure) {
        syncDriverShiftToFirestore(json.closure as DriverShiftClosure).catch(() => {});
      }
      setCloseShiftModalOpen(false);
      setShiftCloseNotes('');
      onNotify(
        `Jornada cerrada (${formatBusinessDateLabel(todayDateKey)}): ${json.closure.tripsCount} entregas liquidadas y contadores reiniciados.`,
        'success'
      );
    } catch {
      onNotify('Error de conexión cerrando la jornada.', 'error');
    } finally {
      setClosingShift(false);
    }
  };

  // Sound alert when new ready/assigned Express orders appear for this driver
  const prevDispatchSignatureRef = useRef<string>(
    readyAndAssigned.map((o) => `${o.id}:${o.status}:${o.driverId || ''}`).join('|')
  );
  useEffect(() => {
    const nextIds = new Set(readyAndAssigned.map((o) => o.id));
    const prevParts = prevDispatchSignatureRef.current.split('|').filter(Boolean);
    const prevIds = new Set(prevParts.map((p) => p.split(':')[0]));
    const hasNewOrder = Array.from(nextIds).some((id) => !prevIds.has(id));
    const newlyAssignedToMe = readyAndAssigned.some((o) => {
      const sig = `${o.id}:${o.status}:${o.driverId || ''}`;
      return o.driverId === activeDriver?.id && !prevParts.includes(sig);
    });

    if ((hasNewOrder || newlyAssignedToMe) && soundEnabled) {
      playDriverChime();
    }
    prevDispatchSignatureRef.current = readyAndAssigned
      .map((o) => `${o.id}:${o.status}:${o.driverId || ''}`)
      .join('|');
  }, [readyAndAssigned, activeDriver?.id, soundEnabled]);

  const emitCoords = useCallback(
    (coords: Coordinates, force = false) => {
      if (!activeDriver) return;
      const now = Date.now();
      const prev = lastEmitRef.current;
      if (!force && prev) {
        const delta =
          Math.abs(prev.coords.lat - coords.lat) + Math.abs(prev.coords.lng - coords.lng);
        if (delta < 0.00005 && now - prev.ts < 2500) {
          return;
        }
      }
      lastEmitRef.current = { coords, ts: now };
      sendDriverLocation(activeDriver.id, coords, primaryActiveOrderId);
    },
    [activeDriver, primaryActiveOrderId, sendDriverLocation]
  );

  const emitCoordsRef = useRef(emitCoords);
  emitCoordsRef.current = emitCoords;

  // Automatic real-time GPS watch whenever the selected driver is online
  useEffect(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    if (!activeDriver?.online) {
      setGpsState('idle');
      return;
    }

    if (!navigator.geolocation) {
      setGpsState('unsupported');
      return;
    }

    setGpsState('locating');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 9999;
        // Ignore coarse desktop/IP geolocation readings (>1km) if driver recently placed pin manually
        if (accuracy > 1000 && Date.now() - lastManualPinTsRef.current < 60000) {
          return;
        }
        const coords: Coordinates = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setGpsState('live');
        emitCoordsRef.current(coords, false);
      },
      () => {
        setGpsState('denied');
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [activeDriver?.id, activeDriver?.online]);

  const handleRefreshMyGps = () => {
    if (!activeDriver) return;
    if (!navigator.geolocation) {
      setGpsState('unsupported');
      onNotify('El navegador no soporta GPS; toca el mapa para fijar tu punto.', 'error');
      return;
    }
    setGpsState('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: Coordinates = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setGpsState('live');
        emitCoords(coords, true);
        onNotify('Ubicación GPS del motorizado actualizada en vivo.', 'success');
      },
      () => {
        setGpsState('denied');
        onNotify(
          'Permiso GPS denegado; puedes tocar o arrastrar tu pin verde en el mapa.',
          'info'
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const toggleOnline = async () => {
    if (!activeDriver) return;
    try {
      const res = await fetch(`/api/drivers/${activeDriver.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ online: !activeDriver.online }),
      });
      if (res.ok) {
        onNotify(
          !activeDriver.online
            ? `${activeDriver.name} conectado. GPS automático y despacho en vivo activos.`
            : `${activeDriver.name} pasó a estado desconectado.`,
          'info'
        );
      }
    } catch {
      onNotify('Error actualizando estado del motorizado.', 'error');
    }
  };

  const handleTakeOrder = async (order: Order) => {
    if (!activeDriver) return;
    if (!activeDriver.online) {
      onNotify('Conéctate primero para tomar pedidos de despacho.', 'error');
      return;
    }
    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'EN_CAMINO', driverId: activeDriver.id }),
      });
      if (res.ok) {
        if (activeDriver.coords) {
          sendWsLocation(order.id, activeDriver.coords);
        }
        onNotify(
          `Pedido ${getOrderCode(order)} en camino. El cliente ya ve tu GPS en tiempo real.`,
          'success'
        );
      }
    } catch {
      onNotify('No se pudo asignar el pedido.', 'error');
    }
  };

  const handleCompleteDelivery = async (order: Order) => {
    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ENTREGADO' }),
      });
      if (res.ok) {
        onNotify(
          `Entrega ${getOrderCode(order)} completada. Ganancia acreditada: ${formatCurrency(
            order.driverEarnings
          )}`,
          'success'
        );
      }
    } catch {
      onNotify('Error al confirmar entrega.', 'error');
    }
  };

  const handleManualPinMove = (coords: Coordinates, orderId?: string) => {
    if (!activeDriver) return;
    lastManualPinTsRef.current = Date.now();
    emitCoords(coords, true);
    if (orderId) {
      sendWsLocation(orderId, coords);
    }
    onNotify('Ubicación actualizada en tiempo real para clientes y cocina.', 'info');
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171614]">
      {/* Driver Top Strip */}
      <div className="border-b border-[#E5E2DC] bg-white px-4 sm:px-6 py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="text-xs font-semibold text-[#5C5852]">Repartidor activo:</label>
            <select
              value={activeDriver?.id || selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-sm font-semibold text-[#171614]"
            >
              {data.drivers.map((drv) => (
                <option key={drv.id} value={drv.id}>
                  {drv.name} · {drv.vehicle}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={openEditProfileModal}
              disabled={!activeDriver}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4] disabled:opacity-50"
            >
              <Pencil className="h-3.5 w-3.5 text-[#D94E28]" />
              Mi perfil
            </button>

            <button
              type="button"
              onClick={openCreateProfileModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Nuevo perfil
            </button>
          </div>

          {activeDriver && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5C5852]">
                <span className="inline-flex items-center gap-1 font-mono text-[#171614]">
                  <Phone className="h-3 w-3 text-[#15803D]" />
                  {activeDriver.phone}
                </span>
                <span className="inline-flex items-center gap-1 text-[#5C5852] hidden md:inline-flex">
                  <Mail className="h-3 w-3 text-[#D94E28]" />
                  {activeDriver.email}
                </span>
                <span className="tabular-nums hidden sm:inline">
                  Placa: <strong className="font-mono text-[#171614]">{activeDriver.plate}</strong>
                </span>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  gpsState === 'live'
                    ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                    : gpsState === 'locating'
                    ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#5C5852]'
                }`}
              >
                <Radio className={`h-3.5 w-3.5 ${gpsState === 'live' ? 'animate-pulse' : ''}`} />
                {gpsState === 'live'
                  ? 'GPS en vivo'
                  : gpsState === 'locating'
                  ? 'Buscando GPS...'
                  : gpsState === 'denied'
                  ? 'GPS manual (toca mapa)'
                  : 'GPS en pausa'}
              </span>

              <button
                type="button"
                onClick={() => {
                  if (!soundEnabled) playDriverChime();
                  setSoundEnabled((s) => !s);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#F8F7F4]"
              >
                {soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-[#15803D]" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-[#6B665F]" />
                )}
                {soundEnabled ? 'Alerta sonora' : 'Silencio'}
              </button>

              <button
                onClick={toggleOnline}
                className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeDriver.online
                    ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                    : 'bg-[#E5E2DC] text-[#5C5852] hover:bg-[#D6D3CD]'
                }`}
              >
                {activeDriver.online ? 'Conectado (Recibiendo)' : 'Desconectado'}
              </button>
            </div>
          )}
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-8">
        {/* Daily Shift Header & Close Shift Action */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#171614] tabular-nums">
              <CalendarCheck className="h-3.5 w-3.5 text-[#D94E28]" />
              Jornada actual: {formatBusinessDateLabel(todayDateKey)}
            </span>
            <span className="text-xs text-[#5C5852]">
              Se reinicia automáticamente al iniciar cada nuevo día.
            </span>
          </div>

          {activeDriver && (
            <button
              type="button"
              onClick={() => {
                setShiftGoOffline(true);
                setShiftCloseNotes('');
                setCloseShiftModalOpen(true);
              }}
              disabled={earningsSummary.tripsCount === 0 || myActiveDeliveries.length > 0}
              title={
                myActiveDeliveries.length > 0
                  ? 'Completa primero tu entrega en camino'
                  : earningsSummary.tripsCount === 0
                  ? 'Sin entregas pendientes de liquidar hoy'
                  : 'Cerrar jornada y reiniciar contadores del turno'
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#D94E28] transition-colors disabled:opacity-40"
            >
              <CalendarCheck className="h-3.5 w-3.5" />
              Finalizar Jornada ({earningsSummary.tripsCount})
            </button>
          )}
        </div>

        {/* Daily Earnings KPI Row */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-1">
            <p className="text-xs font-medium text-[#5C5852]">Ganancias Acumuladas Hoy</p>
            <p className="font-display text-2xl font-bold text-[#15803D] font-mono tabular-nums">
              {formatCurrency(earningsSummary.totalEarnings)}
            </p>
          </div>
          <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-1">
            <p className="text-xs font-medium text-[#5C5852]">Viajes Completados Hoy</p>
            <p className="font-display text-2xl font-bold text-[#171614] font-mono tabular-nums">
              {earningsSummary.tripsCount} entregas
            </p>
          </div>
          <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-1">
            <p className="text-xs font-medium text-[#5C5852]">Efectivo a Liquidar en Caja</p>
            <p className="font-display text-2xl font-bold text-[#171614] font-mono tabular-nums">
              {formatCurrency(earningsSummary.cashToSettle)}
            </p>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 cols: Active Delivery OR Driver Live GPS Radar */}
          <section className="lg:col-span-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold">
                Mi Entrega en Curso ({myActiveDeliveries.length})
              </h2>
              <button
                type="button"
                onClick={handleRefreshMyGps}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#FFF5F2] hover:text-[#D94E28]"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#D94E28]" />
                Mi GPS actual
              </button>
            </div>

            {myActiveDeliveries.length === 0 ? (
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F0FDF4] text-[#15803D]">
                      <Bike className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-[#171614]">
                        Tu GPS ya está compartiéndose con Cocina & Despacho
                      </p>
                      <p className="text-xs text-[#5C5852] font-mono tabular-nums">
                        {activeDriver?.coords
                          ? `Posición actual: ${activeDriver.coords.lat.toFixed(5)}, ${activeDriver.coords.lng.toFixed(5)}`
                          : 'Detectando coordenadas...'}
                      </p>
                    </div>
                  </div>
                </div>

                <InteractiveMap
                  restaurantCoords={data.restaurantCoords}
                  driverCoords={activeDriver?.coords || data.restaurantCoords}
                  interactiveMode="move_driver"
                  onPickCoords={(coords) => handleManualPinMove(coords)}
                  onRecenterGps={handleRefreshMyGps}
                  gpsLocating={gpsState === 'locating'}
                  liveTrackingBadge={gpsState === 'live'}
                  driverLabel={activeDriver?.name || 'Tu moto'}
                  heightClass="h-60"
                />

                <p className="text-xs text-[#5C5852]">
                  Acepta un pedido de la columna derecha para iniciar la ruta hacia el cliente. Tu
                  ubicación en tiempo real se actualizará automáticamente en la pantalla del cliente.
                </p>
              </div>
            ) : (
              myActiveDeliveries.map((order) => {
                const liveDriverCoords = order.driverCoords || activeDriver?.coords || data.restaurantCoords;
                const rInfo = routeInfos[order.id];
                return (
                  <article
                    key={order.id}
                    className="rounded-xl border border-[#E5E2DC] bg-white p-6 space-y-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-lg font-bold tabular-nums text-[#D94E28]">
                          {getOrderCode(order)}
                        </span>
                        <p className="text-sm font-semibold text-[#171614] mt-0.5">
                          Cliente: {order.customer.name}
                        </p>
                        <p className="text-xs text-[#5C5852]">{order.customer.address}</p>
                        {order.customer.reference && (
                          <p className="text-xs text-[#6B665F]">Señas: {order.customer.reference}</p>
                        )}
                      </div>

                      <div className="text-right">
                        <span className="text-xs text-[#5C5852]">Ganancia del viaje</span>
                        <p className="font-mono text-lg font-bold text-[#15803D] tabular-nums">
                          +{formatCurrency(order.driverEarnings)}
                        </p>
                      </div>
                    </div>

                    {/* Clear payment instruction box */}
                    <div className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] p-4 flex items-start gap-3">
                      {order.payment.method === 'efectivo' ? (
                        <Banknote className="h-5 w-5 text-[#B45309] shrink-0 mt-0.5" />
                      ) : order.payment.method === 'tarjeta_entrega' ? (
                        <CreditCard className="h-5 w-5 text-[#D94E28] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="h-5 w-5 text-[#15803D] shrink-0 mt-0.5" />
                      )}
                      <div className="text-xs space-y-1">
                        <p className="font-bold text-[#171614] text-sm">
                          {order.payment.method === 'efectivo' &&
                            `COBRAR EN EFECTIVO: ${formatCurrency(order.total)}`}
                          {order.payment.method === 'tarjeta_entrega' &&
                            `COBRAR CON DATÁFONO MÓVIL: ${formatCurrency(order.total)}`}
                          {(order.payment.method === 'sinpe' ||
                            order.payment.method === 'tarjeta_online') &&
                            'PEDIDO YA PAGADO EN LÍNEA — SOLO ENTREGAR'}
                        </p>
                        {order.payment.method === 'efectivo' && order.payment.cashGiven && (
                          <p className="text-[#B45309] font-semibold tabular-nums">
                            Cliente paga con {formatCurrency(order.payment.cashGiven)} · Debes llevar{' '}
                            {formatCurrency(order.payment.changeDue || 0)} de vuelto
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Quick contact & external turn-by-turn navigation */}
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`tel:${order.customer.phone}`}
                        className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-2 text-xs font-semibold hover:bg-[#F8F7F4]"
                      >
                        <Phone className="h-3.5 w-3.5 text-[#15803D]" />
                        Llamar ({order.customer.phone})
                      </a>
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${order.customer.coords.lat},${order.customer.coords.lng}&travelmode=driving`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-2 text-xs font-semibold hover:bg-[#F8F7F4]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#D94E28]" />
                        Navegar en Google Maps
                      </a>
                      <a
                        href={`https://waze.com/ul?ll=${order.customer.coords.lat},${order.customer.coords.lng}&navigate=yes`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] px-3 py-2 text-xs font-semibold hover:bg-[#F8F7F4]"
                      >
                        <MapPin className="h-3.5 w-3.5 text-[#2563EB]" />
                        Abrir en Waze
                      </a>
                    </div>

                    {/* Live GPS Map + Street Route ETA */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#15803D] flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#15803D] animate-pulse" />
                          Transmitiendo GPS en tiempo real al cliente
                        </span>
                        <span className="font-mono text-[#5C5852] tabular-nums">
                          {rInfo
                            ? `Restante: ${rInfo.distanceKm} km · ~${rInfo.durationMinutes} min`
                            : `Distancia pedido: ${order.distanceKm} km`}
                        </span>
                      </div>

                      <InteractiveMap
                        restaurantCoords={data.restaurantCoords}
                        customerCoords={order.customer.coords}
                        driverCoords={liveDriverCoords}
                        interactiveMode="move_driver"
                        onPickCoords={(coords) => handleManualPinMove(coords, order.id)}
                        onRecenterGps={handleRefreshMyGps}
                        gpsLocating={gpsState === 'locating'}
                        showRoute
                        liveTrackingBadge={gpsState === 'live' || Boolean(order.driverCoords)}
                        onRouteInfo={(info) =>
                          setRouteInfos((prev) => ({ ...prev, [order.id]: info }))
                        }
                        customerLabel={order.customer.name}
                        driverLabel={activeDriver?.name || 'Tú'}
                        heightClass="h-64"
                      />
                    </div>

                    {/* Direct In-App Chat with Customer */}
                    <div className="rounded-xl border border-[#E5E2DC] bg-[#FAF9F6] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-[#171614] flex items-center gap-1.5">
                          <MessageSquare className="h-3.5 w-3.5 text-[#15803D]" />
                          Chat en la app con {order.customer.name}
                        </p>
                        <span className="text-[11px] text-[#6B665F]">
                          {(order.driverMessages || []).length} mensajes
                        </span>
                      </div>

                      <div className="max-h-40 overflow-y-auto rounded-lg border border-[#E5E2DC] bg-white p-2.5 space-y-2">
                        {(!order.driverMessages || order.driverMessages.length === 0) ? (
                          <p className="text-[11px] text-[#6B665F] text-center py-3">
                            El cliente puede escribirte aquí desde la app. Usa un mensaje rápido o escribe abajo.
                          </p>
                        ) : (
                          order.driverMessages.map((msg) => (
                            <div
                              key={msg.id}
                              className={`flex flex-col ${
                                msg.sender === 'motorizado' ? 'items-end' : 'items-start'
                              }`}
                            >
                              <div
                                className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs ${
                                  msg.sender === 'motorizado'
                                    ? 'bg-[#15803D] text-white'
                                    : 'bg-[#F8F7F4] border border-[#E5E2DC] text-[#171614]'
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

                      {/* Quick 1-tap driver responses */}
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Ya voy saliendo del restaurante',
                          'Estoy llegando a tu dirección',
                          '¿Me confirmas color de casa o portón?',
                        ].map((quickText) => (
                          <button
                            key={quickText}
                            type="button"
                            onClick={() => handleSendCustomerMessage(order, quickText)}
                            disabled={sendingChatId === order.id}
                            className="rounded-md border border-[#E5E2DC] bg-white px-2 py-1 text-[11px] font-medium text-[#5C5852] hover:border-[#15803D] hover:text-[#15803D] transition-colors"
                          >
                            {quickText}
                          </button>
                        ))}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSendCustomerMessage(order);
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={chatDrafts[order.id] || ''}
                          onChange={(e) =>
                            setChatDrafts((prev) => ({ ...prev, [order.id]: e.target.value }))
                          }
                          placeholder={`Escribir a ${order.customer.name}...`}
                          className="flex-1 rounded-lg border border-[#E5E2DC] bg-white px-3 py-1.5 text-xs focus:border-[#15803D] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={sendingChatId === order.id || !(chatDrafts[order.id] || '').trim()}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#171614] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
                        >
                          <Send className="h-3 w-3" />
                          Enviar
                        </button>
                      </form>
                    </div>

                    <button
                      onClick={() => handleCompleteDelivery(order)}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#15803D] py-3 text-sm font-bold text-white hover:bg-[#166534] transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Confirmar Entrega y Cobro Completado
                    </button>
                  </article>
                );
              })
            )}
          </section>

          {/* Right 5 cols: Assigned & Ready Express Queue + Upcoming + Trip Ledger */}
          <aside className="lg:col-span-5 space-y-6">
            <div className="space-y-3">
              <h2 className="font-display text-xl font-bold">
                Pedidos Asignados y Listos ({readyAndAssigned.length})
              </h2>
              {readyAndAssigned.length === 0 ? (
                <div className="rounded-xl border border-[#E5E2DC] bg-white p-6 text-center text-xs text-[#5C5852]">
                  Cuando cocina despache un pedido Express o te asigne uno directo, sonará y
                  aparecerá aquí inmediatamente.
                </div>
              ) : (
                readyAndAssigned.map((order) => {
                  const assignedToMe = order.driverId === activeDriver?.id;
                  const assignedToOther = Boolean(order.driverId && !assignedToMe);
                  return (
                    <div
                      key={order.id}
                      className={`rounded-xl border p-4 space-y-3 bg-white ${
                        assignedToMe
                          ? 'border-[#15803D] ring-1 ring-[#15803D]/20'
                          : 'border-[#E5E2DC]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-base tabular-nums text-[#D94E28]">
                              {getOrderCode(order)}
                            </span>
                            {assignedToMe && (
                              <span className="rounded bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 text-[10px] font-bold text-[#15803D]">
                                Asignado directo a ti
                              </span>
                            )}
                            {order.status === 'PREPARANDO' && (
                              <span className="rounded bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 text-[10px] font-semibold text-[#1D4ED8]">
                                {getStatusLabel(order.status)}
                              </span>
                            )}
                            {assignedToOther && (
                              <span className="rounded bg-[#F8F7F4] border border-[#E5E2DC] px-2 py-0.5 text-[10px] font-medium text-[#5C5852]">
                                Asignado a {order.driverName}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-[#171614] mt-1">
                            {order.customer.name} · {order.customer.phone}
                          </p>
                          <p className="text-xs text-[#5C5852] mt-0.5">{order.customer.address}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono text-sm font-bold text-[#15803D] tabular-nums">
                            +{formatCurrency(order.driverEarnings)}
                          </span>
                          <p className="text-[11px] text-[#6B665F] tabular-nums">
                            {order.distanceKm} km
                          </p>
                        </div>
                      </div>

                      <div className="text-xs text-[#5C5852] border-t border-[#F0EDE7] pt-2">
                        Cobro: {getPaymentMethodLabel(order.payment.method)} ·{' '}
                        <strong className="font-mono text-[#171614]">
                          {formatCurrency(order.total)}
                        </strong>
                      </div>

                      <button
                        onClick={() => handleTakeOrder(order)}
                        className="w-full rounded-lg bg-[#D94E28] py-2.5 text-xs font-semibold text-white hover:bg-[#BF3F1D] transition-colors"
                      >
                        Aceptar y Salir a Entregar
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Upcoming Express in Kitchen so drivers anticipate routes */}
            {upcomingExpress.length > 0 && (
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold flex items-center gap-2 text-[#171614]">
                  <Clock className="h-4 w-4 text-[#D94E28]" />
                  Próximos Express en Cocina ({upcomingExpress.length})
                </h3>
                <div className="divide-y divide-[#F0EDE7]">
                  {upcomingExpress.map((order) => (
                    <div key={order.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#171614] truncate">
                          <span className="font-mono text-[#D94E28]">{getOrderCode(order)}</span> · {order.customer.name}
                        </p>
                        <p className="text-[11px] text-[#5C5852] truncate">{order.customer.address}</p>
                      </div>
                      <span className="font-mono font-semibold text-[#15803D] shrink-0 tabular-nums">
                        {order.distanceKm} km
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Daily Trip Earnings Table */}
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-[#D94E28]" />
                  Detalle de Ganancias del Día
                </h3>
              </div>

              {myCompletedToday.length === 0 ? (
                <p className="text-xs text-[#5C5852]">
                  Aún no registras viajes completados en la jornada actual ({formatBusinessDateLabel(todayDateKey)}).
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E2DC] text-[#5C5852]">
                      <tr>
                        <th className="py-2">Pedido</th>
                        <th className="py-2">Distancia</th>
                        <th className="py-2">Cobro</th>
                        <th className="py-2 text-right">Ganancia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EDE7]">
                      {myCompletedToday.map((o) => (
                        <tr key={o.id}>
                          <td className="py-2 font-mono font-semibold tabular-nums">
                            {getOrderCode(o)}
                          </td>
                          <td className="py-2 tabular-nums">{o.distanceKm} km</td>
                          <td className="py-2 text-[#5C5852]">{o.payment.method}</td>
                          <td className="py-2 text-right font-mono font-semibold text-[#15803D] tabular-nums">
                            +{formatCurrency(o.driverEarnings)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Historical Closed Shifts for this Driver */}
            {myDriverClosures.length > 0 && (
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-3">
                <h3 className="font-display text-sm font-bold flex items-center gap-2 text-[#171614]">
                  <History className="h-4 w-4 text-[#D94E28]" />
                  Jornadas Cerradas Anteriores ({myDriverClosures.length})
                </h3>
                <div className="divide-y divide-[#F0EDE7] text-xs">
                  {myDriverClosures.slice(0, 8).map((shift) => (
                    <div key={shift.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#171614] tabular-nums">
                          {formatBusinessDateLabel(shift.businessDate)} · {shift.tripsCount} entregas
                        </p>
                        <p className="text-[11px] text-[#5C5852] tabular-nums">
                          Efectivo liquidado: {formatCurrency(shift.cashToSettle)}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[#15803D] tabular-nums">
                        +{formatCurrency(shift.totalEarnings)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </main>

      {/* Close Shift / End of Day Liquidation Modal */}
      {closeShiftModalOpen && activeDriver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#171614]">
                  Finalizar Jornada — {formatBusinessDateLabel(todayDateKey)}
                </h3>
                <p className="text-xs text-[#5C5852]">
                  Motorizado: {activeDriver.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCloseShiftModalOpen(false)}
                className="rounded-lg p-1.5 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] bg-[#FAF9F6] p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#5C5852]">Entregas completadas en turno:</span>
                <strong className="font-mono text-[#171614]">{earningsSummary.tripsCount}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5C5852]">Ganancia del motorizado:</span>
                <strong className="font-mono text-[#15803D]">
                  {formatCurrency(earningsSummary.totalEarnings)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5C5852]">Efectivo a entregar en caja:</span>
                <strong className="font-mono text-[#171614]">
                  {formatCurrency(earningsSummary.cashToSettle)}
                </strong>
              </div>
              <div className="flex justify-between text-[11px] text-[#6B665F] pt-1 border-t border-[#EFECE6]">
                <span>SINPE: {formatCurrency(earningsSummary.sinpeTotal)}</span>
                <span>Tarjeta: {formatCurrency(earningsSummary.cardTotal)}</span>
              </div>
            </div>

            <form onSubmit={handleConfirmCloseShift} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Observación de cierre (opcional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={shiftCloseNotes}
                  onChange={(e) => setShiftCloseNotes(e.target.value)}
                  placeholder="Ej: Liquidado en caja al final del turno"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-[#171614]">
                <input
                  type="checkbox"
                  checked={shiftGoOffline}
                  onChange={(e) => setShiftGoOffline(e.target.checked)}
                  className="rounded border-[#E5E2DC]"
                />
                Pasar a estado Desconectado al cerrar la jornada
              </label>

              <p className="text-[11px] text-[#5C5852]">
                Al confirmar, se guardará el resumen histórico de esta jornada y tus contadores de hoy volverán a ₡0 para el próximo turno o día.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCloseShiftModalOpen(false)}
                  className="rounded-lg border border-[#E5E2DC] px-4 py-2 text-xs font-semibold text-[#5C5852] hover:bg-[#F8F7F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={closingShift}
                  className="rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
                >
                  {closingShift ? 'Cerrando...' : 'Confirmar Cierre y Reiniciar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Driver Profile Create / Edit Modal */}
      {profileModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#171614]">
                  {profileModalMode === 'edit'
                    ? 'Editar Perfil de Motorizado'
                    : 'Registrar Nuevo Motorizado'}
                </h3>
                <p className="text-xs text-[#5C5852]">
                  Estos datos permiten que el cliente te reconozca y te contacte desde la app.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalMode(null)}
                className="rounded-lg p-1.5 text-[#5C5852] hover:bg-[#F8F7F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDriverProfile} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Nombre completo *
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={profileForm.name}
                  onChange={(e) => setProfileForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Ej: Andrey Solano"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Teléfono / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={30}
                    value={profileForm.phone}
                    onChange={(e) => setProfileForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="Ej: 8899-4422"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Correo electrónico *
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={120}
                    value={profileForm.email}
                    onChange={(e) => setProfileForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="motorizado@correo.com"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Vehículo / Moto *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={profileForm.vehicle}
                    onChange={(e) => setProfileForm((f) => ({ ...f, vehicle: e.target.value }))}
                    placeholder="Ej: Moto Honda Navi 110"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171614] mb-1">
                    Placa *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={profileForm.plate}
                    onChange={(e) =>
                      setProfileForm((f) => ({ ...f, plate: e.target.value.toUpperCase() }))
                    }
                    placeholder="Ej: M-504812"
                    className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm font-mono uppercase focus:border-[#D94E28] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171614] mb-1">
                  Notas o referencia (opcional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={profileForm.notes}
                  onChange={(e) => setProfileForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Ej: Casco rojo, caja térmica negra"
                  className="w-full rounded-lg border border-[#E5E2DC] px-3 py-2 text-sm focus:border-[#D94E28] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileModalMode(null)}
                  className="rounded-lg border border-[#E5E2DC] px-4 py-2 text-xs font-semibold text-[#5C5852] hover:bg-[#F8F7F4]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="rounded-lg bg-[#D94E28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BF3F1D] disabled:opacity-50"
                >
                  {savingProfile
                    ? 'Guardando...'
                    : profileModalMode === 'edit'
                    ? 'Guardar cambios'
                    : 'Crear perfil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

