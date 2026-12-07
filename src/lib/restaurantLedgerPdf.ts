import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Manager, RestaurantReferral, SalesTransaction } from '../types';

const PURIT_GREEN: [number, number, number] = [21, 71, 52]; // #154734
const PURIT_GOLD: [number, number, number] = [212, 175, 55]; // #D4AF37
const PURIT_CREAM: [number, number, number] = [243, 231, 201]; // #F3E7C9
const PURIT_CREAM_SOFT: [number, number, number] = [251, 247, 238];
const TEXT_DARK: [number, number, number] = [31, 41, 37];
const TEXT_MUTED: [number, number, number] = [108, 120, 114];
const BORDER_LIGHT: [number, number, number] = [225, 230, 227];
const STATUS_GREEN_BG: [number, number, number] = [230, 244, 236];
const STATUS_AMBER_BG: [number, number, number] = [253, 243, 224];
const STATUS_AMBER_TEXT: [number, number, number] = [180, 110, 20];
const STATUS_RED_BG: [number, number, number] = [252, 234, 234];
const STATUS_RED_TEXT: [number, number, number] = [185, 55, 50];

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

const formatStatementId = (restaurantId: string): string => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const suffixRaw = String(restaurantId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-4)
    .toUpperCase();
  const suffix = (suffixRaw || '0001').padStart(4, '0');
  return `LED-${yyyy}${mm}-${suffix}`;
};

const getStatusBadgeConfig = (
  status: RestaurantReferral['status']
): { label: string; bg: [number, number, number]; text: [number, number, number]; border: [number, number, number] } => {
  if (status === 'active' || status === 'approved') {
    return {
      label: 'ACTIVE / VERIFIED',
      bg: STATUS_GREEN_BG,
      text: PURIT_GREEN,
      border: [167, 215, 187],
    };
  }
  if (status === 'pending') {
    return {
      label: 'PENDING APPROVAL',
      bg: STATUS_AMBER_BG,
      text: STATUS_AMBER_TEXT,
      border: [238, 203, 145],
    };
  }
  if (status === 'deactivated' || status === 'rejected') {
    return {
      label: status === 'deactivated' ? 'DEACTIVATED' : 'REJECTED',
      bg: STATUS_RED_BG,
      text: STATUS_RED_TEXT,
      border: [235, 180, 178],
    };
  }
  return {
    label: 'INACTIVE',
    bg: [241, 243, 242],
    text: TEXT_MUTED,
    border: BORDER_LIGHT,
  };
};

const drawDecorativeCorners = (doc: jsPDF, pageWidth: number, pageHeight: number) => {
  // Subtle curved corner accents in warm cream/gold and Purit dark green
  doc.setFillColor(PURIT_CREAM[0], PURIT_CREAM[1], PURIT_CREAM[2]);
  doc.circle(pageWidth + 4, -4, 30, 'F');
  doc.setFillColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.circle(pageWidth + 10, -10, 22, 'F');

  doc.setFillColor(PURIT_CREAM[0], PURIT_CREAM[1], PURIT_CREAM[2]);
  doc.circle(-4, pageHeight + 4, 28, 'F');
  doc.setFillColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.circle(-10, pageHeight + 10, 20, 'F');
};

export interface ExportRestaurantLedgerPdfParams {
  restaurant: RestaurantReferral;
  manager: Pick<Manager, 'name' | 'referralCode'>;
  sales: SalesTransaction[];
  fallbackCommissionRate: number;
}

/**
 * Generates and downloads an A4 Purit Circle sales & reward statement PDF.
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
  const statementNo = formatStatementId(restaurant.id);

  // 1. Decorative Corner Curves
  drawDecorativeCorners(doc, pageWidth, pageHeight);

  // 2. Top Header Row: PURIT CIRCLE badge (left) + Statement Metadata (right)
  doc.setFillColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.setDrawColor(PURIT_GOLD[0], PURIT_GOLD[1], PURIT_GOLD[2]);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, 12, 42, 9.5, 2, 2, 'FD');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('PURIT CIRCLE', margin + 21, 18, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.text(`Statement #: ${statementNo}`, pageWidth - margin - 14, 15.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(`Export Date: ${safePdfText(exportDate)}`, pageWidth - margin - 14, 20.5, {
    align: 'right',
  });

  // 3. Centered Document Title & Subtitle
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.text('SALES & REWARD LEDGER', pageWidth / 2, 34, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('Restaurant Partner Statement', pageWidth / 2, 39.5, { align: 'center' });

  doc.setDrawColor(PURIT_GOLD[0], PURIT_GOLD[1], PURIT_GOLD[2]);
  doc.setLineWidth(0.6);
  doc.line(margin, 43.5, pageWidth - margin, 43.5);

  // 4. Billed / Restaurant & Manager Info Row
  const infoTop = 49;
  const mgrName = safePdfText(restaurant.managerName || manager.name || 'Manager');
  const mgrCode = safePdfText(restaurant.managerReferralCode || manager.referralCode || '-');
  const locationParts = [restaurant.city, restaurant.state].filter(Boolean).join(', ');
  const idAndLocation = [
    restaurant.mappedPurityId ? safePdfText(restaurant.mappedPurityId) : '',
    safePdfText(locationParts || 'India'),
  ]
    .filter(Boolean)
    .join(' - ');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('RESTAURANT DETAILS', margin, infoTop);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.text(safePdfText(restaurant.restaurantName || 'Restaurant Outlet'), margin, infoTop + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text(idAndLocation, margin, infoTop + 11.5);
  doc.text(`Manager: ${mgrName} (${mgrCode})`, margin, infoTop + 16.5);

  // Right-aligned Status Pill
  const badge = getStatusBadgeConfig(restaurant.status);
  const badgeW = 42;
  const badgeH = 8.5;
  const badgeX = pageWidth - margin - badgeW;
  const badgeY = infoTop + 2;

  doc.setFillColor(badge.bg[0], badge.bg[1], badge.bg[2]);
  doc.setDrawColor(badge.border[0], badge.border[1], badge.border[2]);
  doc.setLineWidth(0.35);
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(badge.text[0], badge.text[1], badge.text[2]);
  doc.text(badge.label, badgeX + badgeW / 2, badgeY + 5.5, { align: 'center' });

  doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
  doc.setLineWidth(0.3);
  doc.line(margin, infoTop + 21, pageWidth - margin, infoTop + 21);

  // 5. Build Itemized Purchase & Commission Rows
  interface StatementRow {
    date: string;
    description: string;
    qty: number;
    saleAmount: number;
    ratePct: number;
    rewardAmount: number;
  }

  const rows: StatementRow[] = [];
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
          description: safePdfText(
            item.category ? `${item.productName} (${item.category})` : item.productName
          ),
          qty: Number(item.unitsSold) || 0,
          saleAmount: Number(item.totalAmount) || 0,
          ratePct: Number(pct) || 0,
          rewardAmount: Number(itemReward) || 0,
        });
      });
    } else {
      const appliedRate = tx.appliedCommissionPercent ?? fallbackCommissionRate;
      rows.push({
        date: safePdfText(tx.date || '-'),
        description: safePdfText(tx.invoiceNumber ? `Invoice ${tx.invoiceNumber}` : 'Direct Invoice'),
        qty: 1,
        saleAmount: Number(tx.amount) || 0,
        ratePct: Number(appliedRate) || 0,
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
  const totalItemsQty = rows.reduce((sum, r) => sum + r.qty, 0);

  const tableBody =
    rows.length > 0
      ? rows.map(r => [
          r.date,
          r.description,
          String(r.qty),
          formatInrAscii(r.saleAmount),
          `${r.ratePct}%`,
          formatInrAscii(r.rewardAmount),
        ])
      : [['-', 'No sales transactions recorded yet for this restaurant.', '0', 'Rs. 0', '-', 'Rs. 0']];

  let lastCursorY = infoTop + 50;
  autoTable(doc, {
    startY: infoTop + 26,
    margin: { left: margin, right: margin, bottom: 26 },
    head: [
      [
        'DATE',
        'PRODUCT DESCRIPTION',
        'QTY',
        'SALE AMOUNT (INR)',
        'RATE %',
        'REWARD (INR)',
      ],
    ],
    body: tableBody,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
      textColor: TEXT_DARK,
      lineColor: BORDER_LIGHT,
      lineWidth: { top: 0, right: 0, bottom: 0.25, left: 0 },
    },
    headStyles: {
      fillColor: PURIT_GREEN,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      lineColor: PURIT_GOLD,
      lineWidth: { top: 0, right: 0, bottom: 0.5, left: 0 },
    },
    alternateRowStyles: {
      fillColor: [250, 251, 250],
    },
    columnStyles: {
      0: { cellWidth: 25 },
      1: { cellWidth: 64 },
      2: { cellWidth: 15, halign: 'right' },
      3: { cellWidth: 31, halign: 'right' },
      4: { cellWidth: 19, halign: 'right' },
      5: { cellWidth: 28, halign: 'right', fontStyle: 'bold', textColor: PURIT_GREEN },
    },
    didDrawPage: data => {
      if (data.cursor?.y) {
        lastCursorY = data.cursor.y;
      }
    },
  });

  // 6. Right-Aligned Totals Summary Block + Soft Cream Callout Box
  const docWithTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
  const lastTableY = docWithTable.lastAutoTable?.finalY ?? lastCursorY;
  let blockY = lastTableY + 8;

  // Ensure Totals + Summary Box fit cleanly without colliding with bottom footer
  if (blockY + 56 > pageHeight - 16) {
    doc.addPage();
    drawDecorativeCorners(doc, pageWidth, pageHeight);
    blockY = 20;
  }

  const summaryBoxW = 84;
  const summaryX = pageWidth - margin - summaryBoxW;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('Total Sales:', summaryX, blockY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text(formatInrAscii(computedTotalSales), pageWidth - margin, blockY, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text('Total Orders / Items:', summaryX, blockY + 6);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  doc.text(
    `${sales.length} ${sales.length === 1 ? 'order' : 'orders'} / ${totalItemsQty} items`,
    pageWidth - margin,
    blockY + 6,
    { align: 'right' }
  );

  doc.setDrawColor(PURIT_GOLD[0], PURIT_GOLD[1], PURIT_GOLD[2]);
  doc.setLineWidth(0.5);
  doc.line(summaryX, blockY + 9.5, pageWidth - margin, blockY + 9.5);

  doc.setFillColor(STATUS_GREEN_BG[0], STATUS_GREEN_BG[1], STATUS_GREEN_BG[2]);
  doc.roundedRect(summaryX - 2, blockY + 11.5, summaryBoxW + 2, 10, 2, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.text('TOTAL EARNED REWARDS:', summaryX + 1, blockY + 18);
  doc.setFontSize(11);
  doc.text(formatInrAscii(computedTotalRewards), pageWidth - margin - 2, blockY + 18, {
    align: 'right',
  });

  // 7. Reward & Payout Summary Callout Box
  const calloutY = blockY + 28;
  const calloutH = 22;
  doc.setFillColor(PURIT_CREAM_SOFT[0], PURIT_CREAM_SOFT[1], PURIT_CREAM_SOFT[2]);
  doc.setDrawColor(PURIT_GOLD[0], PURIT_GOLD[1], PURIT_GOLD[2]);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, calloutY, contentWidth, calloutH, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(PURIT_GREEN[0], PURIT_GREEN[1], PURIT_GREEN[2]);
  doc.text('REWARD & PAYOUT SUMMARY', margin + 4, calloutY + 6.5);

  const eligibilityNote =
    restaurant.status === 'active' || restaurant.status === 'approved'
      ? 'This restaurant partner is verified and active. Commission rewards are accrued automatically per invoiced order and are eligible for wallet redemption once the payout threshold is met.'
      : restaurant.status === 'pending'
        ? 'This restaurant application is currently pending Admin verification. Commission rewards begin accruing automatically once verified and active.'
        : 'This restaurant outlet is currently inactive/deactivated for new commissions. Historical verified rewards remain preserved in the partner ledger.';

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(TEXT_DARK[0], TEXT_DARK[1], TEXT_DARK[2]);
  const wrappedNote = doc.splitTextToSize(safePdfText(eligibilityNote), contentWidth - 8);
  doc.text(wrappedNote, margin + 4, calloutY + 12);

  // 8. Clean Bottom Footer Across All Pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(BORDER_LIGHT[0], BORDER_LIGHT[1], BORDER_LIGHT[2]);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 14, pageWidth - margin, pageHeight - 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(
      'Purit Circle Partner Network  |  Computer-generated ledger statement  |  No signature required',
      pageWidth / 2,
      pageHeight - 8.5,
      { align: 'center' }
    );
    if (totalPages > 1) {
      doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 8.5, {
        align: 'right',
      });
    }
  }

  const slug =
    String(restaurant.restaurantName || 'restaurant')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'restaurant';

  doc.save(`${slug}-ledger.pdf`);
};
