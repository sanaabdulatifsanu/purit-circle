import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Manager, RestaurantReferral, SalesTransaction } from '../types';

const BAR_GREEN: [number, number, number] = [22, 163, 74]; // #16A34A
const TEXT_GREEN: [number, number, number] = [21, 128, 61]; // #15803D
const MINT_BG: [number, number, number] = [240, 253, 244]; // #F0FDF4
const MINT_BORDER: [number, number, number] = [134, 239, 172]; // #86EFAC
const CHARCOAL: [number, number, number] = [31, 41, 55]; // #1F2937
const TEXT_BODY: [number, number, number] = [55, 65, 81]; // #374151
const TEXT_MUTED: [number, number, number] = [107, 114, 128]; // #6B7280
const FOOTER_GRAY: [number, number, number] = [156, 163, 175]; // #9CA3AF
const CARD_BORDER: [number, number, number] = [229, 231, 235]; // #E5E7EB
const ROW_DIVIDER: [number, number, number] = [243, 244, 246]; // #F3F4F6

const formatInrAscii = (amount: number): string => {
  const num = Number(amount) || 0;
  const hasDecimals = Math.abs(num - Math.round(num)) >= 0.005;
  const formatted = num.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `Rs. ${formatted}`;
};

const safePdfText = (value: unknown): string =>
  String(value ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();

const formatDisplayDate = (rawDate?: string, rawCreatedAt?: string): string => {
  const candidate = rawCreatedAt || rawDate || '';
  const parsed = Date.parse(candidate);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const dateLabel = d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    if (rawCreatedAt && rawCreatedAt.includes('T')) {
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${dateLabel}\n${hh}:${mm}`;
    }
    return dateLabel;
  }
  return safePdfText(rawDate || '-');
};

const formatOrderBillNo = (tx: SalesTransaction): string => {
  const raw = safePdfText(tx.invoiceNumber || tx.id || '-');
  const stripped = raw.replace(/^#/, '').trim();
  if (!stripped) return '-';
  if (tx.invoiceNumber) {
    return `#${stripped.slice(0, 12).toUpperCase()}`;
  }
  const shortTail = stripped.slice(-8).toUpperCase();
  return `#${shortTail}`;
};

const formatStatusWord = (status: RestaurantReferral['status']): string => {
  if (status === 'active' || status === 'approved') return 'Active';
  if (status === 'pending') return 'Pending';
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
 * Generates and downloads an A4 ledger report styled to match the Purit Sales Report PDF.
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
  const margin = 12;
  const contentWidth = pageWidth - margin * 2; // 186mm

  const now = new Date();
  const datePart = now.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const generatedStamp = `${safePdfText(datePart)}, ${timePart}`;

  const restaurantName = safePdfText(restaurant.restaurantName || 'Restaurant Outlet');
  const mgrName = safePdfText(restaurant.managerName || manager.name || 'Manager');
  const mgrCode = safePdfText(restaurant.managerReferralCode || manager.referralCode || '-');
  const statusLabel = formatStatusWord(restaurant.status);
  const locationOrId = safePdfText(
    restaurant.mappedPurityId ||
      [restaurant.city, restaurant.state].filter(Boolean).join(', ') ||
      'Kochi'
  );

  // 1. Page 1 Top Green Accent Bar
  doc.setFillColor(BAR_GREEN[0], BAR_GREEN[1], BAR_GREEN[2]);
  doc.rect(0, 0, pageWidth, 3.2, 'F');

  // 2. Two-Column Header
  // Left Header Block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
  doc.text('PURIT CIRCLE', margin, 12.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('Restaurant Sales & Reward Ledger', margin, 17.5);

  doc.setFontSize(7.8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  const metaLine = `Restaurant: ${restaurantName} | Manager: ${mgrName} (${mgrCode})`;
  const wrappedMeta = doc.splitTextToSize(metaLine, contentWidth - 78);
  doc.text(wrappedMeta, margin, 22);

  // Right Mint-Green Info Box
  const rightBoxW = 72;
  const rightBoxH = 18.5;
  const rightBoxX = pageWidth - margin - rightBoxW;
  const rightBoxY = 7.5;

  doc.setFillColor(MINT_BG[0], MINT_BG[1], MINT_BG[2]);
  doc.setDrawColor(MINT_BORDER[0], MINT_BORDER[1], MINT_BORDER[2]);
  doc.setLineWidth(0.35);
  doc.roundedRect(rightBoxX, rightBoxY, rightBoxW, rightBoxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(TEXT_GREEN[0], TEXT_GREEN[1], TEXT_GREEN[2]);
  doc.text('PURIT LEDGER REPORT', rightBoxX + rightBoxW / 2, rightBoxY + 5.8, {
    align: 'center',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
  doc.text(
    safePdfText(`Status: ${statusLabel} | ${locationOrId}`),
    rightBoxX + rightBoxW / 2,
    rightBoxY + 10.8,
    { align: 'center', maxWidth: rightBoxW - 6 }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(`Generated: ${generatedStamp}`, rightBoxX + rightBoxW / 2, rightBoxY + 15.2, {
    align: 'center',
  });

  // 3. Compute Ledger Rows & KPI Aggregates
  interface LedgerRow {
    dateLabel: string;
    billNo: string;
    itemsBreakdown: string;
    saleAmount: number;
    rateLabel: string;
    rewardAmount: number;
  }

  const rows: LedgerRow[] = sales.map(tx => {
    const items = Array.isArray(tx.items) ? tx.items : [];
    const saleAmount = Number(tx.amount) || items.reduce((s, it) => s + (Number(it.totalAmount) || 0), 0);

    let rewardAmount = Number(tx.rewardAmount);
    if (!Number.isFinite(rewardAmount) || (rewardAmount === 0 && items.length > 0)) {
      rewardAmount = items.reduce((sum, it) => {
        const pct = it.commissionPercent ?? fallbackCommissionRate;
        const r =
          it.rewardAmount !== undefined
            ? Number(it.rewardAmount) || 0
            : Math.round((Number(it.totalAmount) || 0) * (pct / 100));
        return sum + r;
      }, 0);
    }

    const itemsBreakdown =
      items.length > 0
        ? items
            .map(it => `${safePdfText(it.productName)} x ${Number(it.unitsSold) || 0} pcs`)
            .join('\n')
        : 'Direct Invoice';

    let rateLabel = `${tx.appliedCommissionPercent ?? fallbackCommissionRate}%`;
    if (items.length > 0) {
      const uniqueRates = Array.from(
        new Set(items.map(it => it.commissionPercent ?? fallbackCommissionRate))
      );
      if (uniqueRates.length === 1) {
        rateLabel = `${uniqueRates[0]}%`;
      } else if (uniqueRates.length <= 3) {
        rateLabel = items
          .map(it => `${it.commissionPercent ?? fallbackCommissionRate}%`)
          .join('\n');
      } else if (saleAmount > 0) {
        const eff = Math.round((rewardAmount / saleAmount) * 1000) / 10;
        rateLabel = `${eff}%`;
      }
    }

    return {
      dateLabel: formatDisplayDate(tx.date, tx.createdAt),
      billNo: formatOrderBillNo(tx),
      itemsBreakdown,
      saleAmount,
      rateLabel,
      rewardAmount,
    };
  });

  const totalSales =
    rows.length > 0
      ? rows.reduce((sum, r) => sum + r.saleAmount, 0)
      : restaurant.totalSales > 0
        ? restaurant.totalSales
        : restaurant.monthlySales;

  const totalRewards =
    rows.length > 0
      ? rows.reduce((sum, r) => sum + r.rewardAmount, 0)
      : restaurant.totalRewardsGenerated;

  const avgCommissionPct =
    totalSales > 0
      ? Math.round((totalRewards / totalSales) * 1000) / 10
      : fallbackCommissionRate;

  // 4. KPI Summary Cards Row (4 Equal-Width Bordered Cards)
  const kpiTop = 30;
  const kpiGap = 3;
  const kpiW = (contentWidth - kpiGap * 3) / 4; // 44.25mm
  const kpiH = 14.5;

  const kpiCards = [
    {
      label: 'TOTAL ORDERS',
      value: `${sales.length} ${sales.length === 1 ? 'Order' : 'Orders'}`,
      valueColor: CHARCOAL,
    },
    {
      label: 'TOTAL SALES',
      value: formatInrAscii(totalSales),
      valueColor: CHARCOAL,
    },
    {
      label: 'EARNED REWARDS',
      value: formatInrAscii(totalRewards),
      valueColor: TEXT_GREEN,
    },
    {
      label: 'AVG COMMISSION',
      value: `${avgCommissionPct}%`,
      valueColor: TEXT_GREEN,
    },
  ];

  kpiCards.forEach((card, idx) => {
    const x = margin + idx * (kpiW + kpiGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(CARD_BORDER[0], CARD_BORDER[1], CARD_BORDER[2]);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, kpiTop, kpiW, kpiH, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(card.label, x + 3.2, kpiTop + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(card.valueColor[0], card.valueColor[1], card.valueColor[2]);
    doc.text(card.value, x + 3.2, kpiTop + 11.2, { maxWidth: kpiW - 6 });
  });

  // 5. Full-Width Green-Header Ledger Table
  const tableStartY = kpiTop + kpiH + 4.5;
  const colWidths = {
    date: 25,
    billNo: 27,
    items: 65,
    saleAmt: 25,
    rate: 16,
    reward: 28,
  }; // Sum = 186mm

  const tableBody =
    rows.length > 0
      ? rows.map(r => [
          r.dateLabel,
          r.billNo,
          r.itemsBreakdown,
          formatInrAscii(r.saleAmount),
          r.rateLabel,
          formatInrAscii(r.rewardAmount),
        ])
      : [['-', '-', 'No orders recorded yet for this restaurant.', 'Rs. 0', '-', 'Rs. 0']];

  let lastCursorY = tableStartY + 16;

  autoTable(doc, {
    startY: tableStartY,
    margin: { top: 20, left: margin, right: margin, bottom: 20 },
    head: [
      ['DATE', 'ORDER / BILL NO', 'ITEMS & QTY', 'SALE AMOUNT', 'RATE %', 'REWARD EARNED'],
    ],
    body: tableBody,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: { top: 2.8, right: 2.5, bottom: 2.8, left: 2.5 },
      textColor: TEXT_BODY,
      lineColor: ROW_DIVIDER,
      lineWidth: { top: 0, right: 0, bottom: 0.35, left: 0 },
      valign: 'top',
    },
    headStyles: {
      fillColor: BAR_GREEN,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      valign: 'middle',
      cellPadding: { top: 2.8, right: 2.5, bottom: 2.8, left: 2.5 },
      lineWidth: 0,
    },
    columnStyles: {
      0: { cellWidth: colWidths.date },
      1: { cellWidth: colWidths.billNo, fontStyle: 'bold', textColor: CHARCOAL },
      2: { cellWidth: colWidths.items },
      3: {
        cellWidth: colWidths.saleAmt,
        halign: 'right',
        fontStyle: 'bold',
        textColor: CHARCOAL,
      },
      4: { cellWidth: colWidths.rate, halign: 'right', textColor: TEXT_MUTED },
      5: {
        cellWidth: colWidths.reward,
        halign: 'right',
        fontStyle: 'bold',
        textColor: TEXT_GREEN,
      },
    },
    didDrawPage: data => {
      if (data.cursor?.y) {
        lastCursorY = data.cursor.y;
      }
      if (data.pageNumber > 1) {
        // Repeat top green bar + continuation header on page 2+
        doc.setFillColor(BAR_GREEN[0], BAR_GREEN[1], BAR_GREEN[2]);
        doc.rect(0, 0, pageWidth, 3.2, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
        doc.text('PURIT CIRCLE - LEDGER REPORT (Cont.)', margin, 11.5);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
        doc.text(`${restaurantName} | Status: ${statusLabel}`, pageWidth - margin, 11.5, {
          align: 'right',
        });

        doc.setDrawColor(CARD_BORDER[0], CARD_BORDER[1], CARD_BORDER[2]);
        doc.setLineWidth(0.3);
        doc.line(margin, 15, pageWidth - margin, 15);
      }
    },
  });

  // 6. Highlighted Totals Summary Footer Row
  const docWithTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
  let totalsY = (docWithTable.lastAutoTable?.finalY ?? lastCursorY) + 2;
  const totalsH = 9;

  if (totalsY + totalsH > pageHeight - 16) {
    doc.addPage();
    doc.setFillColor(BAR_GREEN[0], BAR_GREEN[1], BAR_GREEN[2]);
    doc.rect(0, 0, pageWidth, 3.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
    doc.text('PURIT CIRCLE - LEDGER REPORT (Cont.)', margin, 11.5);

    doc.setDrawColor(CARD_BORDER[0], CARD_BORDER[1], CARD_BORDER[2]);
    doc.setLineWidth(0.3);
    doc.line(margin, 15, pageWidth - margin, 15);
    totalsY = 20;
  }

  doc.setFillColor(MINT_BG[0], MINT_BG[1], MINT_BG[2]);
  doc.setDrawColor(MINT_BORDER[0], MINT_BORDER[1], MINT_BORDER[2]);
  doc.setLineWidth(0.35);
  doc.rect(margin, totalsY, contentWidth, totalsH, 'FD');

  const textBaselineY = totalsY + 5.8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(TEXT_GREEN[0], TEXT_GREEN[1], TEXT_GREEN[2]);
  doc.text(
    `TOTALS (${sales.length} ${sales.length === 1 ? 'ORDER' : 'ORDERS'})`,
    margin + 3,
    textBaselineY
  );

  // Align totals directly underneath SALE AMOUNT and REWARD EARNED columns
  const saleAmtRightX = margin + colWidths.date + colWidths.billNo + colWidths.items + colWidths.saleAmt - 2.5;
  const rewardRightX = pageWidth - margin - 2.5;

  doc.text(formatInrAscii(totalSales), saleAmtRightX, textBaselineY, { align: 'right' });
  doc.text(formatInrAscii(totalRewards), rewardRightX, textBaselineY, { align: 'right' });

  // 7. Page Footer on Every Page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(ROW_DIVIDER[0], ROW_DIVIDER[1], ROW_DIVIDER[2]);
    doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(FOOTER_GRAY[0], FOOTER_GRAY[1], FOOTER_GRAY[2]);
    doc.text(`Purit Circle Ledger - ${restaurantName}`, margin, pageHeight - 8);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 8, {
      align: 'right',
    });
  }

  const slug =
    String(restaurant.restaurantName || 'restaurant')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'restaurant';

  doc.save(`${slug}-ledger.pdf`);
};
