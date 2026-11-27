import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  BootstrapState,
  Order,
  formatCurrency,
  getKitchenStationLabel,
  getOrderCode,
  getPaymentMethodLabel,
  getStatusLabel,
} from '../types.ts';
import {
  Volume2,
  VolumeX,
  BellRing,
  CheckCircle2,
  XCircle,
  Printer,
  Clock,
  UtensilsCrossed,
  Bike,
  Store,
  AlertTriangle,
  Phone,
  MapPin,
  Search,
  Package,
  CreditCard,
  Banknote,
} from 'lucide-react';

interface KitchenKDSViewProps {
  data: BootstrapState;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const REJECT_REASONS = [
  'Cocina saturada temporalmente',
  'Ingrediente agotado',
  'Fuera de zona de cobertura',
  'Cierre de turno de cocina',
];

let sharedKitchenAudioCtx: AudioContext | null = null;

function getKitchenAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedKitchenAudioCtx || sharedKitchenAudioCtx.state === 'closed') {
    sharedKitchenAudioCtx = new AudioCtx();
  }
  return sharedKitchenAudioCtx;
}

async function unlockKitchenAudio(): Promise<boolean> {
  try {
    const ctx = getKitchenAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function strikeKitchenBell(ctx: AudioContext, startTime: number, pitchScale = 1) {
  // Metallic service-counter bell harmonics so it cuts through kitchen noise
  const partials = [
    { freq: 1046.5 * pitchScale, amp: 0.28, decay: 0.48, type: 'triangle' as OscillatorType },
    { freq: 1567.98 * pitchScale, amp: 0.22, decay: 0.42, type: 'sine' as OscillatorType },
    { freq: 2093.0 * pitchScale, amp: 0.16, decay: 0.34, type: 'sine' as OscillatorType },
    { freq: 3135.96 * pitchScale, amp: 0.08, decay: 0.22, type: 'sine' as OscillatorType },
  ];

  partials.forEach(({ freq, amp, decay, type }) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(amp, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + decay);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + decay + 0.02);
  });
}

async function playKitchenChime(): Promise<boolean> {
  try {
    const ctx = getKitchenAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return false;

    const now = ctx.currentTime + 0.02;
    // Urgent triple-ring burst: Ding-Ding-Diiing!
    strikeKitchenBell(ctx, now, 1.0);
    strikeKitchenBell(ctx, now + 0.26, 1.06);
    strikeKitchenBell(ctx, now + 0.52, 1.18);
    return true;
  } catch {
    return false;
  }
}

function getElapsedMinutes(isoDate: string, nowMs: number): number {
  const diff = nowMs - new Date(isoDate).getTime();
  return Math.max(0, Math.floor(diff / 60000));
}

function formatArrivalTime(isoDate: string): string {
  return new Date(isoDate).toLocaleTimeString('es-CR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getPaymentSummaryBadge(order: Order): { label: string; toneClass: string } {
  if (order.payment.method === 'pago_en_local') {
    return {
      label: 'COBRAR EN CAJA AL RETIRAR',
      toneClass: 'border-[#22C55E]/40 bg-[#14532D]/40 text-[#86EFAC]',
    };
  }
  if (order.payment.paidOnline) {
    return {
      label:
        order.payment.method === 'sinpe' && order.payment.sinpeReference
          ? `PAGADO SINPE · Ref ${order.payment.sinpeReference}`
          : 'PAGADO EN LÍNEA',
      toneClass: 'border-[#22C55E]/40 bg-[#14532D]/40 text-[#86EFAC]',
    };
  }
  if (order.payment.method === 'efectivo') {
    const change = order.payment.changeDue ?? 0;
    return {
      label:
        order.payment.cashGiven !== undefined
          ? `EFECTIVO · Paga ${formatCurrency(order.payment.cashGiven)} · Vuelto ${formatCurrency(change)}`
          : 'COBRAR EN EFECTIVO',
      toneClass: 'border-[#F59E0B]/40 bg-[#78350F]/40 text-[#FDE68A]',
    };
  }
  if (order.payment.method === 'tarjeta_entrega') {
    return {
      label: 'LLEVAR DATÁFONO MÓVIL',
      toneClass: 'border-[#F97316]/40 bg-[#7C2D12]/40 text-[#FDBA74]',
    };
  }
  return {
    label: getPaymentMethodLabel(order.payment.method).toUpperCase(),
    toneClass: 'border-[#374151] bg-[#1F2937] text-[#D1D5DB]',
  };
}

export const KitchenKDSView: React.FC<KitchenKDSViewProps> = ({ data, onNotify }) => {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [prepTimes, setPrepTimes] = useState<Record<string, number>>({});
  const [dispatchDrivers, setDispatchDrivers] = useState<Record<string, string>>({});
  const [rejectingOrderId, setRejectingOrderId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState(REJECT_REASONS[0]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [menuSearch, setMenuSearch] = useState('');
  const [menuCatFilter, setMenuCatFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'express' | 'pickup'>('ALL');
  const [orderSearch, setOrderSearch] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const onlineDrivers = data.drivers.filter((d) => d.online);

  const kdsFilteredMenu = data.menu.filter((item) => {
    const catOk = menuCatFilter === 'ALL' || item.categoryId === menuCatFilter;
    const q = menuSearch.trim().toLowerCase();
    const qOk =
      !q || item.name.toLowerCase().includes(q) || item.posSku.toLowerCase().includes(q);
    return catOk && qOk;
  });

  const activeKitchenOrders = useMemo(
    () =>
      data.orders.filter(
        (o) =>
          o.status === 'PENDIENTE' ||
          o.status === 'PREPARANDO' ||
          o.status === 'LISTO_DESPACHO' ||
          o.status === 'LISTO_RECOGER' ||
          o.status === 'EN_CAMINO'
      ),
    [data.orders]
  );

  const expressActiveCount = activeKitchenOrders.filter((o) => o.mode === 'express').length;
  const pickupActiveCount = activeKitchenOrders.filter((o) => o.mode === 'pickup').length;

  const matchesOrderFilter = (order: Order) => {
    if (modeFilter !== 'ALL' && order.mode !== modeFilter) return false;
    const q = orderSearch.trim().toLowerCase();
    if (!q) return true;
    const code = getOrderCode(order).toLowerCase();
    return (
      code.includes(q) ||
      String(order.orderNumber).includes(q) ||
      order.customer.name.toLowerCase().includes(q) ||
      order.customer.phone.toLowerCase().includes(q)
    );
  };

  const allPendingOrders = data.orders.filter((o) => o.status === 'PENDIENTE');
  const pendingOrders = allPendingOrders.filter(matchesOrderFilter);
  const preparingOrders = data.orders
    .filter((o) => o.status === 'PREPARANDO')
    .filter(matchesOrderFilter);
  const readyOrders = data.orders
    .filter(
      (o) =>
        o.status === 'LISTO_DESPACHO' ||
        o.status === 'LISTO_RECOGER' ||
        o.status === 'EN_CAMINO'
    )
    .filter(matchesOrderFilter);

  const pendingCount = allPendingOrders.length;
  const pendingCountRef = useRef(pendingCount);
  pendingCountRef.current = pendingCount;

  // Unlock browser Web Audio on the first click/tap/keypress anywhere in KDS
  useEffect(() => {
    const handleUnlock = async () => {
      const prevState = getKitchenAudioContext()?.state;
      const unlocked = await unlockKitchenAudio();
      if (unlocked) {
        setAudioBlocked(false);
        if (prevState !== 'running' && soundEnabled && pendingCountRef.current > 0) {
          void playKitchenChime();
        }
      }
    };
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('keydown', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
    };
  }, [soundEnabled]);

  // Persistent, repetitive bell loop every 4s while there are any PENDIENTE orders
  useEffect(() => {
    if (!soundEnabled || pendingCount === 0) {
      return;
    }

    let cancelled = false;
    const ringOnce = async () => {
      const played = await playKitchenChime();
      if (!cancelled) {
        setAudioBlocked(!played);
      }
    };

    void ringOnce();
    const intervalId = window.setInterval(() => {
      void ringOnce();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [pendingCount, soundEnabled]);

  const handleAccept = async (order: Order) => {
    setBusyId(order.id);
    const prepMinutes = prepTimes[order.id] || 20;
    const code = getOrderCode(order);
    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PREPARANDO', prepMinutes }),
      });
      if (res.ok) {
        onNotify(
          `Pedido ${code} (${order.customer.name}) aceptado (${prepMinutes} min). Comanda enviada a impresora.`,
          'success'
        );
      }
    } catch {
      onNotify('Error al aceptar el pedido.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectingOrderId) return;
    setBusyId(rejectingOrderId);
    try {
      const res = await fetch(`/api/orders/${rejectingOrderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'RECHAZADO', rejectReason }),
      });
      if (res.ok) {
        onNotify('Pedido rechazado y cliente notificado.', 'info');
        setRejectingOrderId(null);
      }
    } catch {
      onNotify('Error al rechazar el pedido.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkReady = async (order: Order) => {
    setBusyId(order.id);
    const nextStatus = order.mode === 'express' ? 'LISTO_DESPACHO' : 'LISTO_RECOGER';
    const chosenDriver = dispatchDrivers[order.id] ?? order.driverId ?? '';
    const code = getOrderCode(order);
    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          ...(order.mode === 'express' && chosenDriver ? { driverId: chosenDriver } : {}),
        }),
      });
      if (res.ok) {
        onNotify(
          order.mode === 'express'
            ? `Pedido ${code} (${order.customer.name}) enviado al módulo de motorizados.`
            : `Pedido ${code} (${order.customer.name}) listo para retiro en local.`,
          'success'
        );
      }
    } catch {
      onNotify('Error actualizando estado.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDispatchExpress = async (order: Order, driverId: string, markReady: boolean) => {
    setBusyId(order.id);
    const code = getOrderCode(order);
    try {
      const res = await fetch(`/api/orders/${order.id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driverId: driverId || null,
          markReady,
        }),
      });
      if (res.ok) {
        const drv = data.drivers.find((d) => d.id === driverId);
        onNotify(
          drv
            ? `Pedido ${code} enviado a ${drv.name}.`
            : `Pedido ${code} enviado a todos los motorizados conectados.`,
          'success'
        );
      }
    } catch {
      onNotify('Error al despachar pedido a motorizado.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCompletePickup = async (order: Order) => {
    setBusyId(order.id);
    const code = getOrderCode(order);
    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ENTREGADO' }),
      });
      if (res.ok) {
        onNotify(`Pedido ${code} (${order.customer.name}) entregado en mostrador.`, 'success');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleReprint = async (order: Order) => {
    const code = getOrderCode(order);
    try {
      const res = await fetch(`/api/printer/print/${order.id}`, { method: 'POST' });
      if (res.ok) {
        onNotify(`Comanda ${code} enviada nuevamente a impresora térmica.`, 'success');
      }
    } catch {
      onNotify('Error enviando trabajo a impresora.', 'error');
    }
  };

  const handleToggleAvailability = async (itemId: string, currentAvailable: boolean) => {
    try {
      const res = await fetch(`/api/menu/${itemId}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ available: !currentAvailable }),
      });
      if (res.ok) {
        onNotify(
          !currentAvailable
            ? 'Producto reactivado en el menú del cliente.'
            : 'Producto marcado como Agotado en la tienda.',
          'info'
        );
      }
    } catch {
      onNotify('No se pudo actualizar disponibilidad.', 'error');
    }
  };

  const renderOrderIdentityHeader = (order: Order, rightAction?: React.ReactNode) => {
    const code = getOrderCode(order);
    const isExpress = order.mode === 'express';
    const elapsedMin = getElapsedMinutes(order.createdAt, nowMs);
    const totalUnits = order.items.reduce((sum, i) => sum + i.quantity, 0);
    const urgencyClass =
      elapsedMin >= 25
        ? 'bg-[#DC2626] text-white'
        : elapsedMin >= 15
        ? 'bg-[#D97706] text-white'
        : 'bg-[#111315]/70 text-[#D1D5DB]';

    return (
      <div className="-mx-4 -mt-4 mb-1 overflow-hidden rounded-t-xl">
        {/* Top unmistakable channel banner */}
        <div
          className={`flex items-center justify-between gap-2 px-4 py-2 border-b text-[11px] font-bold tracking-wide uppercase ${
            isExpress
              ? 'bg-[#F97316]/20 border-[#F97316]/35 text-[#FDBA74]'
              : 'bg-[#22C55E]/20 border-[#22C55E]/35 text-[#86EFAC]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {isExpress ? (
              <>
                <Bike className="h-3.5 w-3.5 text-[#FB923C]" />
                EXPRESS A DOMICILIO
              </>
            ) : (
              <>
                <Store className="h-3.5 w-3.5 text-[#4ADE80]" />
                RETIRO EN EL LOCAL
              </>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap">
            <span className="text-[11px] font-medium text-[#E5E7EB]">
              {formatArrivalTime(order.createdAt)}
            </span>
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${urgencyClass}`}>
              {elapsedMin === 0 ? 'Ahora' : `${elapsedMin} min`}
            </span>
          </span>
        </div>

        {/* Code + Customer + Phone + Items count */}
        <div className="px-4 pt-3 pb-2 bg-[#161920] border-b border-[#262B33] space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-mono text-lg font-extrabold tracking-tight tabular-nums ${
                  isExpress ? 'text-[#FB923C]' : 'text-[#4ADE80]'
                }`}
              >
                {code}
              </span>
              <span className="inline-flex items-center gap-1 rounded bg-[#262B33] px-2 py-0.5 text-[11px] font-semibold text-[#E5E7EB] tabular-nums">
                <Package className="h-3 w-3 text-[#9CA3AF]" />
                {totalUnits} {totalUnits === 1 ? 'ítem' : 'ítems'}
              </span>
            </div>
            {rightAction}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-white leading-snug">{order.customer.name}</p>
            <a
              href={`tel:${order.customer.phone}`}
              className="inline-flex items-center gap-1 rounded border border-[#2E343D] bg-[#1F242C] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#E5E7EB] hover:border-[#F97316] hover:text-white transition-colors tabular-nums"
            >
              <Phone className="h-3 w-3 text-[#9CA3AF]" />
              {order.customer.phone}
            </a>
          </div>

          {isExpress && (
            <div className="flex items-start gap-1.5 pt-0.5 text-[11px] text-[#D1D5DB]">
              <MapPin className="h-3.5 w-3.5 text-[#FB923C] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="leading-snug text-[#E5E7EB]">
                  {order.customer.address}
                  {order.distanceKm > 0 && (
                    <span className="ml-1.5 font-mono text-[#9CA3AF] tabular-nums">
                      ({order.distanceKm} km)
                    </span>
                  )}
                </p>
                {order.customer.reference && (
                  <p className="text-[#FDE68A] mt-0.5">Señas: {order.customer.reference}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderOrderItems = (order: Order, qtyColorClass: string) => (
    <div className="space-y-2.5 border-b border-[#2A303A] pb-3 text-sm">
      {order.items.map((item, idx) => {
        const stationLabel = getKitchenStationLabel(item.station, item.category);
        return (
          <div key={idx} className="space-y-1">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-white leading-snug">
                <span className={`font-mono font-bold mr-1.5 ${qtyColorClass}`}>
                  {item.quantity}x
                </span>
                {item.name}
              </p>
              <span className="rounded border border-[#323842] bg-[#14171C] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#9CA3AF] whitespace-nowrap shrink-0">
                {stationLabel}
              </span>
            </div>
            {item.selectedModifiers.length > 0 && (
              <p className="text-xs text-[#9CA3AF] pl-6">
                + {item.selectedModifiers.map((m) => m.name).join(', ')}
              </p>
            )}
            {item.notes && (
              <p className="ml-6 rounded border border-[#F59E0B]/40 bg-[#78350F]/30 px-2 py-1 text-xs font-medium text-[#FDE68A]">
                Nota: {item.notes}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#111315] text-[#F3F4F6]">
      {/* KDS Top Control Strip */}
      <div className="border-b border-[#262A30] bg-[#171A1F] px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
              Pantalla de Cocina (KDS) & Despacho
            </h1>
            <div className="hidden md:flex items-center gap-3 text-xs text-[#9CA3AF] tabular-nums">
              <span>Pendientes: {allPendingOrders.length}</span>
              <span>·</span>
              <span>En preparación: {preparingOrders.length}</span>
              <span>·</span>
              <span>Listos / En ruta: {readyOrders.length}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1.5 text-[#4ADE80] font-semibold">
                <Bike className="h-3.5 w-3.5" />
                {onlineDrivers.length}/{data.drivers.length} motorizados en línea
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {soundEnabled && pendingCount > 0 && audioBlocked && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await playKitchenChime();
                  setAudioBlocked(!ok);
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#F59E0B] bg-[#F59E0B] px-3 py-1.5 text-xs font-bold text-[#111315] animate-pulse whitespace-nowrap shrink-0"
              >
                <BellRing className="h-3.5 w-3.5" />
                Tocar para sonar timbre ({pendingCount})
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  const ok = await playKitchenChime();
                  setAudioBlocked(!ok);
                }
              }}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                soundEnabled && pendingCount > 0
                  ? 'border-[#F59E0B] bg-[#78350F]/60 text-[#FDE68A]'
                  : soundEnabled
                  ? 'border-[#2E343D] bg-[#21262D] text-white'
                  : 'border-[#2E343D] bg-transparent text-[#9CA3AF]'
              }`}
            >
              {soundEnabled && pendingCount > 0 ? (
                <BellRing className="h-3.5 w-3.5 text-[#FBBF24] animate-bounce" />
              ) : soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-[#22C55E]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              {soundEnabled
                ? pendingCount > 0
                  ? `Timbre sonando (${pendingCount})`
                  : 'Timbre activo'
                : 'Silenciado'}
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await playKitchenChime();
                setAudioBlocked(!ok);
              }}
              className="rounded-lg border border-[#2E343D] bg-[#21262D] px-3 py-1.5 text-xs font-medium text-[#D1D5DB] hover:text-white whitespace-nowrap shrink-0"
            >
              Probar timbre
            </button>
          </div>
        </div>
      </div>

      {/* KDS Order Identification Filter Bar */}
      <div className="border-b border-[#262A30] bg-[#14171C] px-4 sm:px-6 py-2.5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setModeFilter('ALL')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                modeFilter === 'ALL'
                  ? 'border-white/30 bg-white text-[#111315]'
                  : 'border-[#2E343D] bg-[#1B1F26] text-[#D1D5DB] hover:text-white'
              }`}
            >
              Todos activos ({activeKitchenOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setModeFilter('express')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                modeFilter === 'express'
                  ? 'border-[#F97316] bg-[#F97316] text-white'
                  : 'border-[#F97316]/35 bg-[#F97316]/10 text-[#FDBA74] hover:bg-[#F97316]/20'
              }`}
            >
              <Bike className="h-3.5 w-3.5" />
              Express EXP- ({expressActiveCount})
            </button>
            <button
              type="button"
              onClick={() => setModeFilter('pickup')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                modeFilter === 'pickup'
                  ? 'border-[#22C55E] bg-[#16A34A] text-white'
                  : 'border-[#22C55E]/35 bg-[#22C55E]/10 text-[#86EFAC] hover:bg-[#22C55E]/20'
              }`}
            >
              <Store className="h-3.5 w-3.5" />
              Retiro RET- ({pickupActiveCount})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={orderSearch}
              onChange={(e) => setOrderSearch(e.target.value)}
              placeholder="Buscar código (EXP-, RET-), cliente o tel..."
              className="w-full rounded-lg border border-[#2E343D] bg-[#1B1F26] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-[#6B7280] focus:border-[#F97316] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Main KDS Workspace */}
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 9 cols: Orders Columns */}
        <div className="xl:col-span-9 grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Column 1: Incoming Pending */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-[#262A30] pb-2">
              <h2 className="font-display text-sm font-bold text-[#F59E0B] flex items-center gap-2">
                {pendingCount > 0 && (
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B] animate-ping" />
                )}
                Por Aceptar ({pendingOrders.length})
              </h2>
              <span className="text-[11px] text-[#9CA3AF]">
                {pendingCount > 0 && soundEnabled
                  ? 'Campana cada 4s hasta aceptar'
                  : 'Auto-impresión al aceptar'}
              </span>
            </div>

            {pendingOrders.length === 0 ? (
              <div className="rounded-xl border border-[#262A30] bg-[#181B20] p-6 text-center text-xs text-[#9CA3AF]">
                No hay pedidos nuevos esperando confirmación.
              </div>
            ) : (
              pendingOrders.map((order) => {
                const payBadge = getPaymentSummaryBadge(order);
                return (
                  <article
                    key={order.id}
                    className={`rounded-xl border bg-[#1B1F26] p-4 space-y-3.5 ${
                      order.mode === 'express'
                        ? 'border-[#F97316]/60'
                        : 'border-[#22C55E]/60'
                    }`}
                  >
                    {renderOrderIdentityHeader(order)}

                    {/* Dishes with station + notes */}
                    {renderOrderItems(order, 'text-[#F97316]')}

                    {/* Payment & collection summary */}
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#9CA3AF] inline-flex items-center gap-1">
                          {order.payment.method === 'efectivo' ? (
                            <Banknote className="h-3.5 w-3.5 text-[#FBBF24]" />
                          ) : (
                            <CreditCard className="h-3.5 w-3.5 text-[#9CA3AF]" />
                          )}
                          Total pedido:
                        </span>
                        <span className="font-mono text-sm font-bold text-white tabular-nums">
                          {formatCurrency(order.total)}
                        </span>
                      </div>
                      <div
                        className={`rounded-md border px-2.5 py-1.5 text-[11px] font-bold tracking-wide ${payBadge.toneClass}`}
                      >
                        {payBadge.label}
                      </div>
                    </div>

                    {/* Prep time selector */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] text-[#9CA3AF]">
                        Tiempo estimado de preparación
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[15, 20, 30].map((mins) => {
                          const selected = (prepTimes[order.id] || 20) === mins;
                          return (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setPrepTimes((p) => ({ ...p, [order.id]: mins }))}
                              className={`rounded py-1.5 text-xs font-mono font-semibold transition-colors ${
                                selected
                                  ? 'bg-white text-[#111315]'
                                  : 'bg-[#262B33] text-[#D1D5DB] hover:bg-[#323842]'
                              }`}
                            >
                              {mins} min
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        disabled={busyId === order.id}
                        onClick={() => setRejectingOrderId(order.id)}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-[#7F1D1D] bg-[#450A0A]/50 py-2 text-xs font-semibold text-[#FCA5A5] hover:bg-[#7F1D1D] transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Rechazar
                      </button>
                      <button
                        disabled={busyId === order.id}
                        onClick={() => handleAccept(order)}
                        className="flex items-center justify-center gap-1.5 rounded-lg bg-[#16A34A] py-2 text-xs font-semibold text-white hover:bg-[#15803D] transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Aceptar
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </section>

          {/* Column 2: Preparing */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-[#262A30] pb-2">
              <h2 className="font-display text-sm font-bold text-[#60A5FA]">
                En Preparación ({preparingOrders.length})
              </h2>
              <span className="text-[11px] text-[#9CA3AF]">Comanda activa</span>
            </div>

            {preparingOrders.length === 0 ? (
              <div className="rounded-xl border border-[#262A30] bg-[#181B20] p-6 text-center text-xs text-[#9CA3AF]">
                Sin comandas activas en cocina.
              </div>
            ) : (
              preparingOrders.map((order) => {
                const payBadge = getPaymentSummaryBadge(order);
                return (
                  <article
                    key={order.id}
                    className={`rounded-xl border bg-[#1B1F26] p-4 space-y-3 ${
                      order.mode === 'express'
                        ? 'border-[#F97316]/45'
                        : 'border-[#22C55E]/45'
                    }`}
                  >
                    {renderOrderIdentityHeader(
                      order,
                      <button
                        onClick={() => handleReprint(order)}
                        title="Reimprimir comanda"
                        className="rounded border border-[#2E343D] bg-[#262B33] p-1.5 text-[#D1D5DB] hover:text-white shrink-0"
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <div className="flex items-center justify-between text-[11px] text-[#9CA3AF] tabular-nums">
                      <span className="inline-flex items-center gap-1 text-[#93C5FD] font-semibold">
                        <Clock className="h-3 w-3" /> Est. {order.prepMinutes || 20} min
                      </span>
                      <span className="font-mono font-bold text-white">
                        {formatCurrency(order.total)}
                      </span>
                    </div>

                    {/* Dishes with stations + modifiers + notes preserved */}
                    {renderOrderItems(order, 'text-[#60A5FA]')}

                    <div
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] font-bold tracking-wide ${payBadge.toneClass}`}
                    >
                      {payBadge.label}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                      <span>
                        Impresión:{' '}
                        <strong className="text-[#22C55E]">
                          {order.printStatus === 'IMPRESO_RED' ? 'Impreso TCP' : 'Cola REST'}
                        </strong>
                      </span>
                      <span>POS: {order.posSynced ? 'Sincronizado' : 'Pendiente'}</span>
                    </div>

                    {order.mode === 'express' && (
                      <div className="space-y-2 rounded-lg border border-[#262A30] bg-[#14171C] p-2.5">
                        <label className="block text-[11px] font-medium text-[#9CA3AF]">
                          Despacho a motorizado
                        </label>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={dispatchDrivers[order.id] ?? order.driverId ?? ''}
                            onChange={(e) =>
                              setDispatchDrivers((prev) => ({
                                ...prev,
                                [order.id]: e.target.value,
                              }))
                            }
                            className="min-w-0 flex-1 rounded border border-[#2E343D] bg-[#1B1F26] px-2 py-1.5 text-xs text-white focus:border-[#F97316] focus:outline-none"
                          >
                            <option value="">Todos los conectados ({onlineDrivers.length})</option>
                            {data.drivers.map((drv) => (
                              <option key={drv.id} value={drv.id}>
                                {drv.name} ({drv.online ? 'En línea' : 'Desconectado'})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() =>
                              handleDispatchExpress(
                                order,
                                dispatchDrivers[order.id] ?? order.driverId ?? '',
                                false
                              )
                            }
                            className="rounded border border-[#2E343D] bg-[#262B33] px-2.5 py-1.5 text-[11px] font-semibold text-[#FDBA74] hover:bg-[#323842] whitespace-nowrap shrink-0"
                          >
                            Pre-asignar
                          </button>
                        </div>
                        {order.driverName && (
                          <p className="text-[11px] text-[#4ADE80]">
                            Asignado a: {order.driverName}
                          </p>
                        )}
                      </div>
                    )}

                    <button
                      disabled={busyId === order.id}
                      onClick={() => handleMarkReady(order)}
                      className="w-full rounded-lg bg-[#2563EB] py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition-colors"
                    >
                      {order.mode === 'express'
                        ? 'Listo · Enviar a Motorizados'
                        : 'Listo · Avisar para Recoger'}
                    </button>
                  </article>
                );
              })
            )}
          </section>

          {/* Column 3: Ready / Dispatched */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-[#262A30] pb-2">
              <h2 className="font-display text-sm font-bold text-[#34D399]">
                Despacho & Ruta ({readyOrders.length})
              </h2>
              <span className="text-[11px] text-[#9CA3AF]">Entrega</span>
            </div>

            {readyOrders.length === 0 ? (
              <div className="rounded-xl border border-[#262A30] bg-[#181B20] p-6 text-center text-xs text-[#9CA3AF]">
                No hay pedidos esperando retiro o en ruta.
              </div>
            ) : (
              readyOrders.map((order) => {
                const payBadge = getPaymentSummaryBadge(order);
                return (
                  <article
                    key={order.id}
                    className={`rounded-xl border bg-[#1B1F26] p-4 space-y-3 ${
                      order.mode === 'express'
                        ? 'border-[#F97316]/35'
                        : 'border-[#22C55E]/45'
                    }`}
                  >
                    {renderOrderIdentityHeader(
                      order,
                      <span className="text-[11px] font-bold text-[#34D399] text-right">
                        {getStatusLabel(order.status)}
                      </span>
                    )}

                    <div className="flex items-center justify-between text-xs text-[#D1D5DB]">
                      <span className="truncate">
                        {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                      </span>
                      <span className="font-mono font-bold text-white ml-2 shrink-0 tabular-nums">
                        {formatCurrency(order.total)}
                      </span>
                    </div>

                    <div
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${payBadge.toneClass}`}
                    >
                      {payBadge.label}
                    </div>

                    {order.driverName && (
                      <p className="text-xs font-semibold text-[#4ADE80]">
                        Motorizado: {order.driverName}
                      </p>
                    )}

                    {order.status === 'LISTO_DESPACHO' && order.mode === 'express' && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <select
                          value={dispatchDrivers[order.id] ?? order.driverId ?? ''}
                          onChange={(e) =>
                            setDispatchDrivers((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                          className="min-w-0 flex-1 rounded border border-[#2E343D] bg-[#14171C] px-2 py-1.5 text-xs text-white focus:border-[#F97316] focus:outline-none"
                        >
                          <option value="">Todos ({onlineDrivers.length} en línea)</option>
                          {data.drivers.map((drv) => (
                            <option key={drv.id} value={drv.id}>
                              {drv.name} ({drv.online ? 'En línea' : 'Off'})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() =>
                            handleDispatchExpress(
                              order,
                              dispatchDrivers[order.id] ?? order.driverId ?? '',
                              true
                            )
                          }
                          className="rounded bg-[#D94E28] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#BF3F1D] whitespace-nowrap shrink-0"
                        >
                          Enviar
                        </button>
                      </div>
                    )}

                    {order.status === 'LISTO_RECOGER' && (
                      <button
                        disabled={busyId === order.id}
                        onClick={() => handleCompletePickup(order)}
                        className="w-full rounded-lg bg-[#16A34A] py-2 text-xs font-semibold text-white hover:bg-[#15803D]"
                      >
                        Confirmar retiro del cliente ({getOrderCode(order)})
                      </button>
                    )}
                  </article>
                );
              })
            )}
          </section>
        </div>

        {/* Right 3 cols: Instant 86'd / Out-of-Stock Switcher */}
        <aside className="xl:col-span-3 rounded-xl border border-[#262A30] bg-[#171A1F] p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-[#F97316]" />
              Disponibilidad del Menú ({data.menu.length})
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Marca productos como agotados para ocultarlos al instante en la tienda del cliente.
            </p>
          </div>

          <div className="space-y-2">
            <input
              type="search"
              value={menuSearch}
              onChange={(e) => setMenuSearch(e.target.value)}
              placeholder="Buscar producto o SKU..."
              className="w-full rounded-lg border border-[#2E343D] bg-[#111315] px-3 py-1.5 text-xs text-white placeholder:text-[#6B7280] focus:border-[#F97316] focus:outline-none"
            />
            <select
              value={menuCatFilter}
              onChange={(e) => setMenuCatFilter(e.target.value)}
              className="w-full rounded-lg border border-[#2E343D] bg-[#111315] px-3 py-1.5 text-xs text-white focus:border-[#F97316] focus:outline-none"
            >
              <option value="ALL">Todas las categorías ({data.menu.length})</option>
              {[...data.categories]
                .sort((a, b) => a.sortOrder - b.sortOrder)
                .map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="divide-y divide-[#262A30] max-h-[540px] overflow-y-auto pr-1">
            {kdsFilteredMenu.map((item) => (
              <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className={`text-xs font-semibold truncate ${
                      item.available ? 'text-white' : 'text-[#9CA3AF] line-through'
                    }`}
                  >
                    {item.name}
                  </p>
                  <p className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                    {item.posSku} · {formatCurrency(item.price)}
                  </p>
                </div>
                <button
                  onClick={() => handleToggleAvailability(item.id, item.available)}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    item.available
                      ? 'bg-[#16A34A]/20 text-[#4ADE80] border border-[#16A34A]/40 hover:bg-[#16A34A]/30'
                      : 'bg-[#DC2626]/20 text-[#FCA5A5] border border-[#DC2626]/40 hover:bg-[#DC2626]/30'
                  }`}
                >
                  {item.available ? 'Disponible' : 'Agotado'}
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {/* Reject Reason Modal */}
      {rejectingOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#2E343D] bg-[#1B1F26] p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#FCA5A5]">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="font-display text-lg font-bold text-white">Rechazar Pedido</h3>
            </div>
            <p className="text-xs text-[#9CA3AF]">
              Selecciona el motivo para notificar inmediatamente al cliente:
            </p>
            <div className="space-y-2">
              {REJECT_REASONS.map((reason) => (
                <label
                  key={reason}
                  className="flex items-center gap-2.5 rounded-lg border border-[#2E343D] bg-[#111315] px-3 py-2.5 text-xs text-white cursor-pointer"
                >
                  <input
                    type="radio"
                    name="rejectReason"
                    checked={rejectReason === reason}
                    onChange={() => setRejectReason(reason)}
                    className="accent-[#DC2626]"
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setRejectingOrderId(null)}
                className="rounded-lg border border-[#2E343D] px-4 py-2 text-xs font-medium text-[#D1D5DB]"
              >
                Cancelar
              </button>
              <button
                onClick={handleReject}
                className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C]"
              >
                Confirmar Rechazo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
