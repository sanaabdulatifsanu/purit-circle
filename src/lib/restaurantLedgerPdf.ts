import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Manager, RestaurantReferral, SalesTransaction } from '../types';

const formatInrAscii = (amount: number): string => {
  const rounded = Math.round(Number(amount) || 0);
  return `Rs. ${rounded.toLocaleString('en-IN')}`;
};

const safePdfText = (value: unknown): string =>
  String(value ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const formatStatusLabel = (status: RestaurantReferral['status']): string => {
  if (status === 'active') return 'Active';
  if (status === 'approved') return 'Approved';
  if (status === 'pending') return 'Pending Approval';
  if (status === 'deactivated') return 'Deactivated';
  if (status === 'rejected') return 'Rejected';
  return 'Inactive';
};

export interface ExportRestaurantLedgerPdfParams {
  restaurant: RestaurantReferral;
  manager: Pick<Manager, 'name' | 'referralCode'>;
  sales: SalesTransaction[];
  fallbackCommissionRate: number;
}

/**
 * Generates and downloads a formatted PDF sales & reward ledger for a restaurant.
 */
export const exportRestaurantLedgerPdf = ({
  restaurant,
  manager,
  sales,
  fallbackCommissionRate,
}: ExportRestaurantLedgerPdfParams): void => {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const exportDate = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  // 1. Header Banner
  doc.setFillColor(18, 60, 50); // #123C32
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(213, 174, 98); // #D5AE62 gold accent bar
  doc.rect(0, 26, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('Purit Circle - Restaurant Sales & Reward Ledger', margin, 12.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(226, 233, 227);
  doc.text(`Generated on ${safePdfText(exportDate)}`, margin, 19.5);
  if (restaurant.mappedPurityId) {
    doc.text(
      `Purit ID: ${safePdfText(restaurant.mappedPurityId)}`,
      pageWidth - margin,
      19.5,
      { align: 'right' }
    );
  }

  // 2. Restaurant Details Card
  const detailsTop = 33;
  const detailsHeight = 25;
  doc.setFillColor(247, 245, 239); // #F7F5EF
  doc.setDrawColor(226, 233, 227); // #E2E9E3
  doc.roundedRect(margin, detailsTop, contentWidth, detailsHeight, 2.5, 2.5, 'FD');

  const mgrName = safePdfText(restaurant.managerName || manager.name || 'Manager');
  const mgrCode = safePdfText(restaurant.managerReferralCode || manager.referralCode || '-');
  const locationText = safePdfText(
    [restaurant.city, restaurant.state].filter(Boolean).join(', ') || 'India'
  );

  doc.setFontSize(8.5);
  doc.setTextColor(120, 132, 125);
  doc.setFont('helvetica', 'bold');
  doc.text('RESTAURANT NAME', margin + 4, detailsTop + 6);
  doc.text('MANAGER NAME / CODE', margin + contentWidth * 0.52, detailsTop + 6);

  doc.setFontSize(10);
  doc.setTextColor(18, 60, 50);
  doc.text(safePdfText(restaurant.restaurantName || 'Restaurant'), margin + 4, detailsTop + 11);
  doc.text(`${mgrName} (${mgrCode})`, margin + contentWidth * 0.52, detailsTop + 11);

  doc.setFontSize(8.5);
  doc.setTextColor(120, 132, 125);
  doc.text('STATUS', margin + 4, detailsTop + 17.5);
  doc.text('EXPORT DATE & LOCATION', margin + contentWidth * 0.52, detailsTop + 17.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(32, 43, 39);
  doc.text(formatStatusLabel(restaurant.status), margin + 4, detailsTop + 22);
  doc.text(
    `${safePdfText(exportDate)} | ${locationText}`,
    margin + contentWidth * 0.52,
    detailsTop + 22
  );

  // 3. Build Table Rows & Compute Totals
  interface LedgerRow {
    date: string;
    productName: string;
    category: string;
    qty: number;
    saleAmount: number;
    commissionPct: number;
    rewardAmount: number;
  }

  const rows: LedgerRow[] = [];
  sales.forEach(tx => {
    if (tx.items && tx.items.length > 0) {
      tx.items.forEach(item => {
        const pct = item.commissionPercent ?? fallbackCommissionRate;
        const itemReward =
          item.rewardAmount !== undefined
            ? item.rewardAmount
            : Math.round(item.totalAmount * (pct / 100));
        rows.push({
          date: safePdfText(tx.date || '-'),
          productName: safePdfText(item.productName || 'Product'),
          category: safePdfText(item.category || 'Hygiene Supplies'),
          qty: Number(item.unitsSold) || 0,
          saleAmount: Number(item.totalAmount) || 0,
          commissionPct: Number(pct) || 0,
          rewardAmount: Number(itemReward) || 0,
        });
      });
    } else {
      const appliedRate = tx.appliedCommissionPercent ?? fallbackCommissionRate;
      rows.push({
        date: safePdfText(tx.date || '-'),
        productName: 'Direct Invoice',
        category: 'General',
        qty: 1,
        saleAmount: Number(tx.amount) || 0,
        commissionPct: Number(appliedRate) || 0,
        rewardAmount: Number(tx.rewardAmount) || 0,
      });
    }
  });

  const computedTotalSales =
    rows.length > 0
      ? rows.reduce((sum, r) => sum + r.saleAmount, 0)
      : restaurant.totalSales > 0
        ? restaurant.totalSales
        : restaurant.monthlySales;
  const computedTotalRewards =
    rows.length > 0
      ? rows.reduce((sum, r) => sum + r.rewardAmount, 0)
      : restaurant.totalRewardsGenerated;
  const totalQty = rows.reduce((sum, r) => sum + r.qty, 0);

  // 4. KPI Summary Strip
  const kpiTop = detailsTop + detailsHeight + 5;
  const kpiGap = 4;
  const kpiWidth = (contentWidth - kpiGap * 2) / 3;
  const kpiHeight = 18;

  const kpis = [
    {
      label: 'TOTAL SALES',
      value: formatInrAscii(computedTotalSales),
      bg: [255, 255, 255] as const,
      border: [226, 233, 227] as const,
      labelColor: [120, 132, 125] as const,
      valueColor: [18, 60, 50] as const,
    },
    {
      label: 'EARNED REWARDS',
      value: formatInrAscii(computedTotalRewards),
      bg: [18, 60, 50] as const,
      border: [213, 174, 98] as const,
      labelColor: [213, 174, 98] as const,
      valueColor: [255, 255, 255] as const,
    },
    {
      label: 'TOTAL ORDERS',
      value: `${sales.length} (${totalQty} items)`,
      bg: [255, 255, 255] as const,
      border: [226, 233, 227] as const,
      labelColor: [120, 132, 125] as const,
      valueColor: [27, 107, 80] as const,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (kpiWidth + kpiGap);
    doc.setFillColor(kpi.bg[0], kpi.bg[1], kpi.bg[2]);
    doc.setDrawColor(kpi.border[0], kpi.border[1], kpi.border[2]);
    doc.roundedRect(x, kpiTop, kpiWidth, kpiHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(kpi.labelColor[0], kpi.labelColor[1], kpi.labelColor[2]);
    doc.text(kpi.label, x + 4, kpiTop + 6);

    doc.setFontSize(11.5);
    doc.setTextColor(kpi.valueColor[0], kpi.valueColor[1], kpi.valueColor[2]);
    doc.text(kpi.value, x + 4, kpiTop + 13.5);
  });

  // 5. Orders & Items Table
  const tableStartY = kpiTop + kpiHeight + 6;
  const tableBody =
    rows.length > 0
      ? rows.map(r => [
          r.date,
          r.productName,
          r.category,
          String(r.qty),
          formatInrAscii(r.saleAmount),
          `${r.commissionPct}%`,
          formatInrAscii(r.rewardAmount),
        ])
      : [['-', 'No recorded orders yet for this restaurant.', '-', '0', 'Rs. 0', '-', 'Rs. 0']];

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: margin, right: margin, bottom: 18 },
    head: [
      [
        'Date',
        'Product Name',
        'Category',
        'Qty',
        'Sale Amount (Rs.)',
        'Commission %',
        'Earned Reward (Rs.)',
      ],
    ],
    body: tableBody,
    foot: [
      [
        'Grand Total',
        `${sales.length} ${sales.length === 1 ? 'Order' : 'Orders'}`,
        '',
        String(totalQty),
        formatInrAscii(computedTotalSales),
        '-',
        formatInrAscii(computedTotalRewards),
      ],
    ],
    showFoot: 'lastPage',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.6,
      textColor: [32, 43, 39],
      lineColor: [226, 233, 227],
      lineWidth: 0.25,
    },
    headStyles: {
      fillColor: [18, 60, 50],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [249, 250, 249],
    },
    footStyles: {
      fillColor: [247, 245, 239],
      textColor: [18, 60, 50],
      fontStyle: 'bold',
      fontSize: 9,
      lineColor: [213, 174, 98],
      lineWidth: 0.4,
    },
    columnStyles: {
      0: { cellWidth: 23 },
      1: { cellWidth: 46 },
      2: { cellWidth: 28 },
      3: { cellWidth: 14, halign: 'right' },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 21, halign: 'right' },
      6: { cellWidth: 24, halign: 'right', fontStyle: 'bold', textColor: [33, 134, 90] },
    },
  });

  // Draw accurate page X of Y footer across all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 132, 125);
    doc.setFont('helvetica', 'normal');
    doc.text('Purit Circle Partner Portal - Sales & Reward Ledger', margin, pageHeight - 8);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  const slug =
    String(restaurant.restaurantName || 'restaurant')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'restaurant';

  doc.save(`${slug}-ledger.pdf`);
};
