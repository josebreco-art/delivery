import { jsPDF } from 'jspdf';
import { Order, formatCurrency, getOrderCode, getPaymentMethodLabel, getStatusLabel } from '../types.ts';

export function downloadOrderReceiptPdf(order: Order, restaurantName: string, restaurantAddress: string) {
  const orderCode = getOrderCode(order);
  const doc = new jsPDF({
    unit: 'mm',
    format: 'a4',
  });

  let y = 20;
  const left = 20;
  const right = 190;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(restaurantName, left, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(restaurantAddress, left, y + 6);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(20);
  doc.text(`Comprobante ${orderCode}`, right, y, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(90);
  doc.text(new Date(order.createdAt).toLocaleString('es-CR'), right, y + 6, { align: 'right' });

  y += 16;
  doc.setDrawColor(220);
  doc.line(left, y, right, y);
  y += 10;

  doc.setTextColor(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Datos del Cliente y Entrega', left, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Cliente: ${order.customer.name}  |  Tel: ${order.customer.phone}`, left, y);
  y += 5;
  doc.text(
    `Modalidad: ${order.mode === 'express' ? `Express (${order.distanceKm} km)` : 'Recoger en el local'}`,
    left,
    y
  );
  y += 5;
  doc.text(`Dirección: ${order.customer.address}`, left, y);
  y += 5;
  if (order.customer.reference) {
    doc.text(`Referencia: ${order.customer.reference}`, left, y);
    y += 5;
  }
  doc.text(`Estado actual: ${getStatusLabel(order.status)}`, left, y);
  y += 10;

  doc.setDrawColor(220);
  doc.line(left, y, right, y);
  y += 8;

  doc.setFont('helvetica', 'bold');
  doc.text('Detalle de Productos', left, y);
  doc.text('Importe', right, y, { align: 'right' });
  y += 7;

  doc.setFont('helvetica', 'normal');
  for (const item of order.items) {
    doc.text(`${item.quantity}x ${item.name}`, left, y);
    doc.text(item.isPromoGift ? 'GRATIS' : formatCurrency(item.lineTotal), right, y, { align: 'right' });
    y += 5;
    if (item.selectedModifiers.length > 0) {
      doc.setFontSize(9);
      doc.setTextColor(100);
      doc.text(
        `   Extras: ${item.selectedModifiers.map((m) => m.name).join(', ')}`,
        left,
        y
      );
      doc.setFontSize(10);
      doc.setTextColor(20);
      y += 5;
    }
    if (item.notes) {
      doc.setFontSize(9);
      doc.setTextColor(100);
      doc.text(`   Nota: ${item.notes}`, left, y);
      doc.setFontSize(10);
      doc.setTextColor(20);
      y += 5;
    }
  }

  y += 4;
  doc.line(left, y, right, y);
  y += 8;

  doc.text('Subtotal:', 125, y);
  doc.text(formatCurrency(order.subtotal), right, y, { align: 'right' });
  y += 6;

  doc.text('Costo de envío:', 125, y);
  doc.text(formatCurrency(order.deliveryFee), right, y, { align: 'right' });
  y += 6;

  if ((order.promoDiscount || 0) > 0) {
    doc.text(`Promo (${order.appliedPromoCode || order.appliedPromoTitle || 'Activa'}):`, 125, y);
    doc.text(`-${formatCurrency(order.promoDiscount || 0)}`, right, y, { align: 'right' });
    y += 6;
  }

  if (order.loyaltyDiscount > 0) {
    doc.text(`Canje puntos (${order.pointsRedeemed} pts):`, 125, y);
    doc.text(`-${formatCurrency(order.loyaltyDiscount)}`, right, y, { align: 'right' });
    y += 6;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('TOTAL:', 125, y);
  doc.text(formatCurrency(order.total), right, y, { align: 'right' });
  y += 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Método de pago: ${getPaymentMethodLabel(order.payment.method)}`, left, y);
  y += 5;

  if (order.payment.method === 'efectivo' && order.payment.cashGiven) {
    doc.text(
      `Efectivo entregado: ${formatCurrency(order.payment.cashGiven)}  |  Vuelto: ${formatCurrency(
        order.payment.changeDue ?? 0
      )}`,
      left,
      y
    );
    y += 5;
  }
  if (order.payment.sinpeReference) {
    doc.text(`Comprobante SINPE: ${order.payment.sinpeReference}`, left, y);
    y += 5;
  }

  y += 6;
  doc.setTextColor(90);
  doc.setFontSize(9);
  doc.text(
    `Puntos acumulados en este pedido: +${order.pointsEarned} pts  ·  Sincronizado con POS`,
    left,
    y
  );

  doc.save(`Recibo_${orderCode}.pdf`);
}
