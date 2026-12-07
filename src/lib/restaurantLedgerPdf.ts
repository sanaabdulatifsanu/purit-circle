import { jsPDF } from 'jspdf';
import autoTable, { Styles, UserOptions } from 'jspdf-autotable';
import { Manager, RestaurantReferral, SalesTransaction } from '../types';
import { PURIT_CIRCLE_LOGO_GREEN_DATA_URI } from './puritCircleLogoBase64';

const PURIT_DARK_GREEN: [number, number, number] = [17, 56, 41]; // #113829
const PURIT_FOREST_GREEN: [number, number, number] = [21, 71, 52]; // #154734
const SAGE_TINT: [number, number, number] = [242, 246, 244]; // #F2F6F4
const CHARCOAL: [number, number, number] = [31, 41, 55]; // #1F2937
const TEXT_BODY: [number, number, number] = [55, 65, 81]; // #374151
const TEXT_MUTED: [number, number, number] = [107, 114, 128]; // #6B7280
const FOOTER_GRAY: [number, number, number] = [156, 163, 175]; // #9CA3AF
const CARD_BORDER: [number, number, number] = [229, 231, 235]; // #E5E7EB
const ROW_DIVIDER: [number, number, number] = [243, 244, 246]; // #F3F4F6

const PAGE_MARGIN = 12;
const TOP_BAR_HEIGHT = 3.2;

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
  return `#${stripped.slice(-8).toUpperCase()}`;
};

const formatStatusWord = (status: RestaurantReferral['status']): string => {
  if (status === 'active' || status === 'approved') return 'Active';
  if (status === 'pending') return 'Pending';
  if (status === 'deactivated') return 'Deactivated';
  if (status === 'rejected') return 'Rejected';
  return 'Inactive';
};

const getGeneratedTimestamp = (): string => {
  const now = new Date();
  const datePart = now.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return `${safePdfText(datePart)}, ${timePart}`;
};

interface ComputedTxDetails {
  dateLabel: string;
  billNo: string;
  itemsBreakdown: string;
  saleAmount: number;
  rateLabel: string;
  rewardAmount: number;
  sortTimestamp: number;
}

const computeTransactionRow = (
  tx: SalesTransaction,
  fallbackCommissionRate: number
): ComputedTxDetails => {
  const items = Array.isArray(tx.items) ? tx.items : [];
  const saleAmount =
    Number(tx.amount) || items.reduce((s, it) => s + (Number(it.totalAmount) || 0), 0);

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

  const sortTimestamp = Date.parse(tx.createdAt || tx.date || '') || 0;

  return {
    dateLabel: formatDisplayDate(tx.date, tx.createdAt),
    billNo: formatOrderBillNo(tx),
    itemsBreakdown,
    saleAmount,
    rateLabel,
    rewardAmount,
    sortTimestamp,
  };
};

interface KpiCardInput {
  label: string;
  value: string;
  highlightGreen?: boolean;
}

interface RenderLedgerPdfOptions {
  subtitle: string;
  leftMetaLine: string;
  reportTitle: string;
  reportLine1: string;
  reportLine2?: string;
  generatedStamp: string;
  continuationTitle: string;
  continuationRightText: string;
  kpiCards: KpiCardInput[];
  tableHead: string[];
  tableBody: string[][];
  columnStyles: Record<number, Partial<Styles>>;
  totalsLabel: string;
  totalSales: number;
  totalRewards: number;
  saleColRightOffsetX: number;
  footerLeftText: string;
  filename: string;
}

const drawTopBarAndContinuationHeader = (
  doc: jsPDF,
  pageWidth: number,
  continuationTitle: string,
  continuationRightText: string
) => {
  doc.setFillColor(PURIT_DARK_GREEN[0], PURIT_DARK_GREEN[1], PURIT_DARK_GREEN[2]);
  doc.rect(0, 0, pageWidth, TOP_BAR_HEIGHT, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(PURIT_DARK_GREEN[0], PURIT_DARK_GREEN[1], PURIT_DARK_GREEN[2]);
  doc.text(continuationTitle, PAGE_MARGIN, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(continuationRightText, pageWidth - PAGE_MARGIN, 11.5, { align: 'right' });

  doc.setDrawColor(CARD_BORDER[0], CARD_BORDER[1], CARD_BORDER[2]);
  doc.setLineWidth(0.3);
  doc.line(PAGE_MARGIN, 15, pageWidth - PAGE_MARGIN, 15);
};

const renderPuritLedgerPdf = (opts: RenderLedgerPdfOptions): void => {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - PAGE_MARGIN * 2; // 186mm

  // 1. Page 1 Top Dark Forest Green Bar
  doc.setFillColor(PURIT_DARK_GREEN[0], PURIT_DARK_GREEN[1], PURIT_DARK_GREEN[2]);
  doc.rect(0, 0, pageWidth, TOP_BAR_HEIGHT, 'F');

  // 2. Two-Column Header: Real Stacked Logo (left) + Sage Report Box (right)
  doc.addImage(PURIT_CIRCLE_LOGO_GREEN_DATA_URI, 'PNG', PAGE_MARGIN, 6.2, 19.5, 12.22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(safePdfText(opts.subtitle), PAGE_MARGIN, 22.8);

  doc.setFontSize(7.8);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  const wrappedMeta = doc.splitTextToSize(safePdfText(opts.leftMetaLine), contentWidth - 78);
  doc.text(wrappedMeta, PAGE_MARGIN, 27.3);

  const rightBoxW = 74;
  const rightBoxH = opts.reportLine2 ? 21 : 19.5;
  const rightBoxX = pageWidth - PAGE_MARGIN - rightBoxW;
  const rightBoxY = 7.2;

  doc.setFillColor(SAGE_TINT[0], SAGE_TINT[1], SAGE_TINT[2]);
  doc.setDrawColor(PURIT_FOREST_GREEN[0], PURIT_FOREST_GREEN[1], PURIT_FOREST_GREEN[2]);
  doc.setLineWidth(0.35);
  doc.roundedRect(rightBoxX, rightBoxY, rightBoxW, rightBoxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(PURIT_DARK_GREEN[0], PURIT_DARK_GREEN[1], PURIT_DARK_GREEN[2]);
  doc.text(safePdfText(opts.reportTitle), rightBoxX + rightBoxW / 2, rightBoxY + 5.6, {
    align: 'center',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
  doc.text(safePdfText(opts.reportLine1), rightBoxX + rightBoxW / 2, rightBoxY + 10.4, {
    align: 'center',
    maxWidth: rightBoxW - 6,
  });

  if (opts.reportLine2) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(CHARCOAL[0], CHARCOAL[1], CHARCOAL[2]);
    doc.text(safePdfText(opts.reportLine2), rightBoxX + rightBoxW / 2, rightBoxY + 14.4, {
      align: 'center',
      maxWidth: rightBoxW - 6,
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
  doc.text(
    `Generated: ${opts.generatedStamp}`,
    rightBoxX + rightBoxW / 2,
    rightBoxY + (opts.reportLine2 ? 18.4 : 15.8),
    { align: 'center' }
  );

  // 3. KPI Summary Cards Row (4 Equal-Width Bordered Cards)
  const kpiTop = 33.5;
  const kpiGap = 3;
  const kpiW = (contentWidth - kpiGap * 3) / 4;
  const kpiH = 14.5;

  opts.kpiCards.forEach((card, idx) => {
    const x = PAGE_MARGIN + idx * (kpiW + kpiGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(CARD_BORDER[0], CARD_BORDER[1], CARD_BORDER[2]);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, kpiTop, kpiW, kpiH, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(safePdfText(card.label), x + 3.2, kpiTop + 4.8);

    const valColor = card.highlightGreen ? PURIT_FOREST_GREEN : CHARCOAL;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(valColor[0], valColor[1], valColor[2]);
    doc.text(safePdfText(card.value), x + 3.2, kpiTop + 11.2, { maxWidth: kpiW - 6 });
  });

  // 4. Full-Width Dark Forest Green Table
  const tableStartY = kpiTop + kpiH + 4.5;
  let lastCursorY = tableStartY + 16;

  const autoTableOpts: UserOptions = {
    startY: tableStartY,
    margin: { top: 20, left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: 20 },
    head: [opts.tableHead],
    body: opts.tableBody,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: { top: 2.6, right: 2.2, bottom: 2.6, left: 2.2 },
      textColor: TEXT_BODY,
      lineColor: ROW_DIVIDER,
      lineWidth: { top: 0, right: 0, bottom: 0.35, left: 0 },
      valign: 'top',
    },
    headStyles: {
      fillColor: PURIT_DARK_GREEN,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
      valign: 'middle',
      cellPadding: { top: 2.8, right: 2.2, bottom: 2.8, left: 2.2 },
      lineWidth: 0,
    },
    columnStyles: opts.columnStyles,
    didDrawPage: data => {
      if (data.cursor?.y) {
        lastCursorY = data.cursor.y;
      }
      if (data.pageNumber > 1) {
        drawTopBarAndContinuationHeader(
          doc,
          pageWidth,
          opts.continuationTitle,
          opts.continuationRightText
        );
      }
    },
  };

  autoTable(doc, autoTableOpts);

  // 5. Highlighted Totals Summary Footer Bar
  const docWithTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
  let totalsY = (docWithTable.lastAutoTable?.finalY ?? lastCursorY) + 2;
  const totalsH = 9;

  if (totalsY + totalsH > pageHeight - 16) {
    doc.addPage();
    drawTopBarAndContinuationHeader(
      doc,
      pageWidth,
      opts.continuationTitle,
      opts.continuationRightText
    );
    totalsY = 20;
  }

  doc.setFillColor(SAGE_TINT[0], SAGE_TINT[1], SAGE_TINT[2]);
  doc.setDrawColor(PURIT_FOREST_GREEN[0], PURIT_FOREST_GREEN[1], PURIT_FOREST_GREEN[2]);
  doc.setLineWidth(0.35);
  doc.rect(PAGE_MARGIN, totalsY, contentWidth, totalsH, 'FD');

  const textBaselineY = totalsY + 5.8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(PURIT_DARK_GREEN[0], PURIT_DARK_GREEN[1], PURIT_DARK_GREEN[2]);
  doc.text(safePdfText(opts.totalsLabel), PAGE_MARGIN + 3, textBaselineY);

  const saleAmtRightX = opts.saleColRightOffsetX;
  const rewardRightX = pageWidth - PAGE_MARGIN - 2.2;

  doc.text(formatInrAscii(opts.totalSales), saleAmtRightX, textBaselineY, { align: 'right' });
  doc.text(formatInrAscii(opts.totalRewards), rewardRightX, textBaselineY, { align: 'right' });

  // 6. Page Footer on Every Page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(ROW_DIVIDER[0], ROW_DIVIDER[1], ROW_DIVIDER[2]);
    doc.setLineWidth(0.3);
    doc.line(PAGE_MARGIN, pageHeight - 13, pageWidth - PAGE_MARGIN, pageHeight - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(FOOTER_GRAY[0], FOOTER_GRAY[1], FOOTER_GRAY[2]);
    doc.text(safePdfText(opts.footerLeftText), PAGE_MARGIN, pageHeight - 8);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - PAGE_MARGIN, pageHeight - 8, {
      align: 'right',
    });
  }

  doc.save(opts.filename);
};

export interface ExportRestaurantLedgerPdfParams {
  restaurant: RestaurantReferral;
  manager: Pick<Manager, 'name' | 'referralCode'>;
  sales: SalesTransaction[];
  fallbackCommissionRate: number;
}

/**
 * Generates and downloads an A4 ledger report for a single restaurant.
 */
export const exportRestaurantLedgerPdf = ({
  restaurant,
  manager,
  sales,
  fallbackCommissionRate,
}: ExportRestaurantLedgerPdfParams): void => {
  const restaurantName = safePdfText(restaurant.restaurantName || 'Restaurant Outlet');
  const mgrName = safePdfText(restaurant.managerName || manager.name || 'Manager');
  const mgrCode = safePdfText(restaurant.managerReferralCode || manager.referralCode || '-');
  const statusLabel = formatStatusWord(restaurant.status);
  const locationOrId = safePdfText(
    restaurant.mappedPurityId ||
      [restaurant.city, restaurant.state].filter(Boolean).join(', ') ||
      'Kochi'
  );

  const computedRows = sales
    .map(tx => computeTransactionRow(tx, fallbackCommissionRate))
    .sort((a, b) => b.sortTimestamp - a.sortTimestamp);

  const totalSales =
    computedRows.length > 0
      ? computedRows.reduce((sum, r) => sum + r.saleAmount, 0)
      : restaurant.totalSales > 0
        ? restaurant.totalSales
        : restaurant.monthlySales;

  const totalRewards =
    computedRows.length > 0
      ? computedRows.reduce((sum, r) => sum + r.rewardAmount, 0)
      : restaurant.totalRewardsGenerated;

  const avgCommissionPct =
    totalSales > 0
      ? Math.round((totalRewards / totalSales) * 1000) / 10
      : fallbackCommissionRate;

  const colWidths = {
    date: 25,
    billNo: 27,
    items: 65,
    saleAmt: 25,
    rate: 16,
    reward: 28,
  }; // Sum = 186mm

  const slug =
    String(restaurant.restaurantName || 'restaurant')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'restaurant';

  renderPuritLedgerPdf({
    subtitle: 'Restaurant Sales & Reward Ledger',
    leftMetaLine: `Restaurant: ${restaurantName} | Manager: ${mgrName} (${mgrCode})`,
    reportTitle: 'PURIT LEDGER REPORT',
    reportLine1: `Status: ${statusLabel} | ${locationOrId}`,
    generatedStamp: getGeneratedTimestamp(),
    continuationTitle: 'PURIT CIRCLE - LEDGER REPORT (Cont.)',
    continuationRightText: `${restaurantName} | Status: ${statusLabel}`,
    kpiCards: [
      { label: 'TOTAL ORDERS', value: `${sales.length} ${sales.length === 1 ? 'Order' : 'Orders'}` },
      { label: 'TOTAL SALES', value: formatInrAscii(totalSales) },
      { label: 'EARNED REWARDS', value: formatInrAscii(totalRewards), highlightGreen: true },
      { label: 'AVG COMMISSION', value: `${avgCommissionPct}%`, highlightGreen: true },
    ],
    tableHead: ['DATE', 'ORDER / BILL NO', 'ITEMS & QTY', 'SALE AMOUNT', 'RATE %', 'REWARD EARNED'],
    tableBody:
      computedRows.length > 0
        ? computedRows.map(r => [
            r.dateLabel,
            r.billNo,
            r.itemsBreakdown,
            formatInrAscii(r.saleAmount),
            r.rateLabel,
            formatInrAscii(r.rewardAmount),
          ])
        : [['-', '-', 'No orders recorded yet for this restaurant.', 'Rs. 0', '-', 'Rs. 0']],
    columnStyles: {
      0: { cellWidth: colWidths.date },
      1: { cellWidth: colWidths.billNo, fontStyle: 'bold', textColor: CHARCOAL },
      2: { cellWidth: colWidths.items },
      3: { cellWidth: colWidths.saleAmt, halign: 'right', fontStyle: 'bold', textColor: CHARCOAL },
      4: { cellWidth: colWidths.rate, halign: 'right', textColor: TEXT_MUTED },
      5: {
        cellWidth: colWidths.reward,
        halign: 'right',
        fontStyle: 'bold',
        textColor: PURIT_DARK_GREEN,
      },
    },
    totalsLabel: `TOTALS (${sales.length} ${sales.length === 1 ? 'ORDER' : 'ORDERS'})`,
    totalSales,
    totalRewards,
    saleColRightOffsetX:
      PAGE_MARGIN + colWidths.date + colWidths.billNo + colWidths.items + colWidths.saleAmt - 2.2,
    footerLeftText: `Purit Circle Ledger - ${restaurantName}`,
    filename: `${slug}-ledger.pdf`,
  });
};

export interface ExportFullRestaurantsLedgerPdfParams {
  restaurants: RestaurantReferral[];
  manager: Pick<Manager, 'id' | 'name' | 'referralCode'>;
  salesTransactions: SalesTransaction[];
  fallbackCommissionRate: number;
  filterLabel?: string;
}

/**
 * Generates and downloads a consolidated A4 ledger PDF covering all selected restaurants.
 */
export const exportFullRestaurantsLedgerPdf = ({
  restaurants,
  manager,
  salesTransactions,
  fallbackCommissionRate,
  filterLabel,
}: ExportFullRestaurantsLedgerPdfParams): void => {
  const mgrName = safePdfText(manager.name || 'Manager');
  const mgrCode = safePdfText(manager.referralCode || '-');
  const activeCount = restaurants.filter(r => r.status === 'active' || r.status === 'approved').length;

  // Map every identifier (id, customerId, mappedPurityId) back to its canonical RestaurantReferral
  const restLookup = new Map<string, RestaurantReferral>();
  restaurants.forEach(rest => {
    if (rest.id) restLookup.set(rest.id, rest);
    if (rest.customerId) restLookup.set(rest.customerId, rest);
    if (rest.mappedPurityId) restLookup.set(rest.mappedPurityId, rest);
  });

  // Deduplicate transactions across matched restaurants and sort chronologically (newest first)
  const seenTxIds = new Set<string>();
  const matchedOrders: Array<{
    tx: SalesTransaction;
    restaurant: RestaurantReferral;
    computed: ComputedTxDetails;
  }> = [];

  salesTransactions.forEach(tx => {
    if (!tx?.id || seenTxIds.has(tx.id)) return;
    const matchedRest =
      restLookup.get(tx.restaurantId) ||
      restaurants.find(
        r =>
          r.id === tx.restaurantId ||
          (r.customerId && r.customerId === tx.restaurantId) ||
          (r.mappedPurityId && r.mappedPurityId === tx.restaurantId)
      );
    if (!matchedRest) return;
    seenTxIds.add(tx.id);
    matchedOrders.push({
      tx,
      restaurant: matchedRest,
      computed: computeTransactionRow(tx, fallbackCommissionRate),
    });
  });

  matchedOrders.sort((a, b) => b.computed.sortTimestamp - a.computed.sortTimestamp);

  const totalSales =
    matchedOrders.length > 0
      ? matchedOrders.reduce((sum, item) => sum + item.computed.saleAmount, 0)
      : restaurants.reduce(
          (sum, r) => sum + (r.totalSales > 0 ? r.totalSales : r.monthlySales || 0),
          0
        );

  const totalRewards =
    matchedOrders.length > 0
      ? matchedOrders.reduce((sum, item) => sum + item.computed.rewardAmount, 0)
      : restaurants.reduce((sum, r) => sum + (Number(r.totalRewardsGenerated) || 0), 0);

  const colWidths = {
    date: 21,
    billNo: 23,
    restaurant: 34,
    items: 48,
    saleAmt: 22,
    rate: 15,
    reward: 23,
  }; // Sum = 186mm

  const scopeSuffix = filterLabel ? ` | Filter: ${safePdfText(filterLabel)}` : '';

  renderPuritLedgerPdf({
    subtitle: 'Consolidated Restaurant Sales & Reward Ledger',
    leftMetaLine: `Manager: ${mgrName} (${mgrCode}) | Coverage: ${restaurants.length} ${restaurants.length === 1 ? 'Restaurant' : 'Restaurants'}${scopeSuffix}`,
    reportTitle: 'PURIT FULL LEDGER REPORT',
    reportLine1: `Total Restaurants: ${restaurants.length} (${activeCount} Active)`,
    reportLine2: `Manager: ${mgrName} (${mgrCode})`,
    generatedStamp: getGeneratedTimestamp(),
    continuationTitle: 'PURIT CIRCLE - FULL LEDGER REPORT (Cont.)',
    continuationRightText: `Manager: ${mgrName} (${mgrCode})`,
    kpiCards: [
      {
        label: 'TOTAL RESTAURANTS',
        value: `${activeCount}/${restaurants.length} Active`,
      },
      {
        label: 'TOTAL ORDERS',
        value: `${matchedOrders.length} ${matchedOrders.length === 1 ? 'Order' : 'Orders'}`,
      },
      {
        label: 'TOTAL SALES',
        value: formatInrAscii(totalSales),
      },
      {
        label: 'EARNED REWARDS',
        value: formatInrAscii(totalRewards),
        highlightGreen: true,
      },
    ],
    tableHead: [
      'DATE',
      'ORDER / BILL NO',
      'RESTAURANT',
      'ITEMS & QTY',
      'SALE AMOUNT',
      'RATE %',
      'REWARD EARNED',
    ],
    tableBody:
      matchedOrders.length > 0
        ? matchedOrders.map(({ restaurant, computed }) => {
            const subLabel = safePdfText(restaurant.city || restaurant.mappedPurityId || '');
            const restCell = subLabel
              ? `${safePdfText(restaurant.restaurantName)}\n${subLabel}`
              : safePdfText(restaurant.restaurantName);
            return [
              computed.dateLabel,
              computed.billNo,
              restCell,
              computed.itemsBreakdown,
              formatInrAscii(computed.saleAmount),
              computed.rateLabel,
              formatInrAscii(computed.rewardAmount),
            ];
          })
        : [
            [
              '-',
              '-',
              `${restaurants.length} ${restaurants.length === 1 ? 'Restaurant' : 'Restaurants'}`,
              'No sales orders recorded yet across selected restaurants.',
              'Rs. 0',
              '-',
              'Rs. 0',
            ],
          ],
    columnStyles: {
      0: { cellWidth: colWidths.date },
      1: { cellWidth: colWidths.billNo, fontStyle: 'bold', textColor: CHARCOAL },
      2: { cellWidth: colWidths.restaurant, fontStyle: 'bold', textColor: PURIT_DARK_GREEN },
      3: { cellWidth: colWidths.items },
      4: { cellWidth: colWidths.saleAmt, halign: 'right', fontStyle: 'bold', textColor: CHARCOAL },
      5: { cellWidth: colWidths.rate, halign: 'right', textColor: TEXT_MUTED },
      6: {
        cellWidth: colWidths.reward,
        halign: 'right',
        fontStyle: 'bold',
        textColor: PURIT_DARK_GREEN,
      },
    },
    totalsLabel: `TOTALS (${matchedOrders.length} ${matchedOrders.length === 1 ? 'ORDER' : 'ORDERS'} ACROSS ${restaurants.length} ${restaurants.length === 1 ? 'RESTAURANT' : 'RESTAURANTS'})`,
    totalSales,
    totalRewards,
    saleColRightOffsetX:
      PAGE_MARGIN +
      colWidths.date +
      colWidths.billNo +
      colWidths.restaurant +
      colWidths.items +
      colWidths.saleAmt -
      2.2,
    footerLeftText: `Purit Circle Full Ledger - ${mgrName} (${mgrCode})`,
    filename: 'purit-circle-full-restaurants-ledger.pdf',
  });
};
