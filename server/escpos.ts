import net from 'node:net';
import {
  Order,
  PrinterConfig,
  PrintJobLog,
  formatCurrency,
  getKitchenStationLabel,
  getOrderCode,
  getPaymentMethodLabel,
} from '../src/types.ts';

function padRight(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  return text + ' '.repeat(width - text.length);
}

function padRow(left: string, right: string, width: number): string {
  const maxLeft = Math.max(1, width - right.length - 1);
  const clippedLeft = left.length > maxLeft ? left.slice(0, maxLeft - 1) + '.' : left;
  const spaces = Math.max(1, width - clippedLeft.length - right.length);
  return `${clippedLeft}${' '.repeat(spaces)}${right}`;
}

export function formatThermalTicketText(order: Order, restaurantName: string, widthMode: '80mm' | '58mm'): string {
  const cols = widthMode === '80mm' ? 42 : 32;
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);
  const orderCode = getOrderCode(order);
  const totalUnits = order.items.reduce((sum, i) => sum + i.quantity, 0);

  const lines: string[] = [
    restaurantName.toUpperCase(),
    doubleDivider,
    order.mode === 'express' ? '*** EXPRESS A DOMICILIO ***' : '*** RETIRO EN EL LOCAL ***',
    `COMANDA COCINA: ${orderCode}`,
    `HORA: ${new Date(order.createdAt).toLocaleString('es-CR')}`,
    doubleDivider,
    `CLIENTE: ${order.customer.name.toUpperCase()}`,
    `TEL: ${order.customer.phone}`,
    `TIEMPO EST.: ${order.prepMinutes ?? 20} MIN`,
  ];

  if (order.mode === 'express') {
    lines.push(divider);
    lines.push(`DIR: ${order.customer.address}`);
    if (order.customer.reference) {
      lines.push(`SENAS: ${order.customer.reference}`);
    }
    lines.push(`DISTANCIA: ${order.distanceKm} km`);
  }

  lines.push(doubleDivider);
  lines.push(padRow(`ARTICULOS (${totalUnits})`, 'TOTAL', cols));
  lines.push(divider);

  for (const item of order.items) {
    const stationLabel = getKitchenStationLabel(item.station, item.category);
    lines.push(
      padRow(
        `${item.quantity}x ${item.name}`,
        item.isPromoGift ? 'GRATIS' : formatCurrency(item.lineTotal),
        cols
      )
    );
    lines.push(`   [${stationLabel}] SKU: ${item.posSku}`);
    for (const mod of item.selectedModifiers) {
      lines.push(`   + ${mod.name} (${formatCurrency(mod.price)})`);
    }
    if (item.notes) {
      lines.push(`   *** NOTA: ${item.notes} ***`);
    }
  }

  lines.push(divider);
  lines.push(padRow('SUBTOTAL', formatCurrency(order.subtotal), cols));
  if (order.deliveryFee > 0) {
    lines.push(padRow('ENVIO EXPRESS', formatCurrency(order.deliveryFee), cols));
  }
  if ((order.promoDiscount || 0) > 0) {
    const promoTag = order.appliedPromoCode ? `PROMO (${order.appliedPromoCode})` : 'DESCUENTO PROMO';
    lines.push(padRow(promoTag, `-${formatCurrency(order.promoDiscount || 0)}`, cols));
  }
  if (order.loyaltyDiscount > 0) {
    lines.push(padRow('CANJE PUNTOS', `-${formatCurrency(order.loyaltyDiscount)}`, cols));
  }
  lines.push(padRow('TOTAL A PAGAR', formatCurrency(order.total), cols));
  lines.push(doubleDivider);
  lines.push(`PAGO: ${getPaymentMethodLabel(order.payment.method).toUpperCase()}`);

  if (order.payment.method === 'pago_en_local') {
    lines.push('** COBRAR EN CAJA AL RETIRAR **');
  }
  if (order.payment.method === 'efectivo' && order.payment.cashGiven) {
    lines.push(padRow('PAGA CON:', formatCurrency(order.payment.cashGiven), cols));
    lines.push(padRow('VUELTO / CAMBIO:', formatCurrency(order.payment.changeDue ?? 0), cols));
  }
  if (order.payment.method === 'sinpe' && order.payment.sinpeReference) {
    lines.push(`REF. SINPE: ${order.payment.sinpeReference}`);
  }
  if (order.payment.method === 'tarjeta_entrega') {
    lines.push('** LLEVAR DATAFONO MOVIL **');
  }
  if (order.payment.paidOnline) {
    lines.push('** PAGADO EN LINEA **');
  }

  lines.push(divider);
  lines.push(padRight(`Identificador: ${orderCode} | +${order.pointsEarned} pts`, cols));
  lines.push('Gracias por su preferencia');
  lines.push('');

  return lines.join('\n');
}

export function buildEscPosBuffer(ticketText: string): Buffer {
  const ESC = 0x1b;
  const GS = 0x1d;
  const initCmd = Buffer.from([ESC, 0x40]); // ESC @ - Initialize printer
  const boldOn = Buffer.from([ESC, 0x45, 0x01]);
  const boldOff = Buffer.from([ESC, 0x45, 0x00]);
  const feedAndCut = Buffer.from([0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00]); // GS V 66 0 - Partial cut

  const bodyLines = ticketText.split('\n');
  const headerBuf = Buffer.from(bodyLines.slice(0, 5).join('\n') + '\n', 'utf8');
  const restBuf = Buffer.from(bodyLines.slice(5).join('\n') + '\n', 'utf8');

  return Buffer.concat([initCmd, boldOn, headerBuf, boldOff, restBuf, feedAndCut]);
}

export async function dispatchThermalPrint(
  order: Order,
  printer: PrinterConfig,
  restaurantName: string
): Promise<PrintJobLog> {
  const escposPreview = formatThermalTicketText(order, restaurantName, printer.paperWidth);
  const escposBuffer = buildEscPosBuffer(escposPreview);

  let status: 'ENVIADO_TCP' | 'ENCOLADO_REST' = 'ENCOLADO_REST';
  let mode: 'TCP_RAW' | 'REST_QUEUE' = printer.connectionType === 'WIFI_TCP_9100' ? 'TCP_RAW' : 'REST_QUEUE';
  let detail = '';

  if (printer.connectionType === 'WIFI_TCP_9100' && printer.ip) {
    const isPrivateLocal =
      printer.ip.startsWith('192.168.') ||
      printer.ip.startsWith('10.') ||
      printer.ip.startsWith('127.');

    if (isPrivateLocal) {
      const sent = await new Promise<{ ok: boolean; msg: string }>((resolve) => {
        const socket = new net.Socket();
        let settled = false;
        const finish = (ok: boolean, msg: string) => {
          if (!settled) {
            settled = true;
            socket.destroy();
            resolve({ ok, msg });
          }
        };
        socket.setTimeout(900);
        socket.connect(printer.port || 9100, printer.ip, () => {
          socket.write(escposBuffer, () => {
            finish(true, `Bytes ESC/POS enviados a ${printer.ip}:${printer.port}`);
          });
        });
        socket.on('error', (err: NodeJS.ErrnoException) => {
          finish(false, `Red local no alcanzable desde servidor nube (${err.code || err.message}); trabajo encolado en REST Bridge`);
        });
        socket.on('timeout', () => {
          finish(false, `Timeout TCP 900ms hacia ${printer.ip}:${printer.port}; trabajo encolado en REST Bridge`);
        });
      });

      if (sent.ok) {
        status = 'ENVIADO_TCP';
        detail = sent.msg;
      } else {
        status = 'ENCOLADO_REST';
        mode = 'REST_QUEUE';
        detail = sent.msg;
      }
    } else {
      status = 'ENCOLADO_REST';
      mode = 'REST_QUEUE';
      detail = `Ticket ESC/POS (${escposBuffer.length} bytes) listo en cola REST para Print Bridge local (${printer.ip})`;
    }
  } else {
    status = 'ENCOLADO_REST';
    mode = 'REST_QUEUE';
    detail = `Ticket ESC/POS (${escposBuffer.length} bytes) despachado vía cola API REST (${printer.restEndpoint})`;
  }

  return {
    id: `prt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    kitchenCode: getOrderCode(order),
    printerIp: `${printer.ip}:${printer.port}`,
    paperWidth: printer.paperWidth,
    mode,
    status,
    detail,
    escposPreview,
    escposHexBytes: escposBuffer.length,
    createdAt: new Date().toISOString(),
  };
}
