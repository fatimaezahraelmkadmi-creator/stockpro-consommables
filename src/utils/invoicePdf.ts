import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CurrencyCode, TechnicianInvoice } from '../types';
import { translateUnit as translateUnitByLang, type LanguageCode } from '../i18n/translations';
import { formatDateFr, formatMoney, formatQty } from './format';

/**
 * Clean Unicode whitespace and typographic punctuation so jsPDF's built-in
 * Helvetica (WinAnsi / Latin-1) renders numbers, French accents, and symbols
 * cleanly with zero garbled glyphs.
 */
function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[\u00A0\u202F\u2007]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, '-')
    .replace(/·/g, '-')
    .replace(/…/g, '...');
}

export interface TechnicianInvoicePdfOptions {
  invoice: TechnicianInvoice;
  companyName: string;
  currency: CurrencyCode;
  lang: LanguageCode;
  translateUnit: (unit: string) => string;
}

export function downloadTechnicianInvoicePdf({
  invoice,
  companyName,
  currency,
  lang,
  translateUnit,
}: TechnicianInvoicePdfOptions): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  // Use French or English labels in standard Helvetica so PDF text is always crisp
  const isEn = lang === 'en';
  const labels = isEn
    ? {
        docTitle: 'TECHNICIAN CONSUMABLES INVOICE',
        subtitle: 'Stock Exit Slip & Internal Billing',
        invoiceNo: 'Invoice No.',
        srCode: 'SR Code',
        date: 'Date',
        billedTo: 'TECHNICIAN',
        techCode: 'Code',
        siteHeader: 'WORKSHOP / SITE / PROJECT',
        notSpecified: 'Not specified',
        statusLabel: 'Status',
        statusConfirmed: 'Confirmed',
        statusBilled: 'Billed',
        colSku: 'SKU',
        colDesignation: 'Description',
        colQty: 'Qty',
        colUnitPrice: 'Unit Price',
        colTotal: 'Total',
        notesTitle: 'Observations',
        defaultNote: 'Consumables issued from store — handed over to technician.',
        linesSummary: `${invoice.itemsCount} line(s) - ${formatQty(invoice.totalQuantity, 'en')} unit(s)`,
        totalNet: 'NET TOTAL',
        sigStorekeeper: 'Storekeeper / Stock Manager',
        sigTechnician: `Technician (${invoice.technicianName})`,
        sigHint: 'Date & Signature',
        pageOf: (p: number, total: number) => `Page ${p} / ${total}`,
      }
    : {
        docTitle: 'FACTURE CONSOMMABLES TECHNICIEN',
        subtitle: 'Bon de sortie stock & facturation interne',
        invoiceNo: 'Facture N°',
        srCode: 'Code SR',
        date: 'Date',
        billedTo: 'TECHNICIEN',
        techCode: 'Code',
        siteHeader: 'ATELIER / CHANTIER / PROJET',
        notSpecified: 'Non précisé',
        statusLabel: 'Statut',
        statusConfirmed: 'Confirmé',
        statusBilled: 'Facturée',
        colSku: 'Réf. (SKU)',
        colDesignation: 'Désignation',
        colQty: 'Qté',
        colUnitPrice: 'P.U.',
        colTotal: 'Total',
        notesTitle: 'Observations',
        defaultNote: 'Consommables sortis du magasin - remis au technicien.',
        linesSummary: `${invoice.itemsCount} ligne(s) - ${formatQty(invoice.totalQuantity, 'fr')} unité(s)`,
        totalNet: 'TOTAL NET',
        sigStorekeeper: 'Magasinier / Responsable Stock',
        sigTechnician: `Technicien (${invoice.technicianName})`,
        sigHint: 'Date & Signature',
        pageOf: (p: number, total: number) => `Page ${p} / ${total}`,
      };

  const fmtLang: LanguageCode = isEn ? 'en' : 'fr';
  const company = sanitizePdfText(companyName || 'TOYOTA DU MAROC AGADIR');
  const statusText = invoice.status === 'PAID' ? labels.statusConfirmed : labels.statusBilled;

  // 1. Top Corporate Header Banner
  doc.setFillColor(14, 52, 130); // Royal Navy Blue
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(225, 29, 46); // Toyota Crimson Red accent strip
  doc.rect(0, 34, pageWidth, 1.8, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(company, marginX, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(199, 220, 248);
  doc.text(sanitizePdfText(labels.docTitle), marginX, 21);
  doc.setFontSize(8.5);
  doc.setTextColor(166, 198, 240);
  doc.text(sanitizePdfText(labels.subtitle), marginX, 27);

  // Invoice number, SR Code & Date (Right side of banner)
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(
    sanitizePdfText(`${labels.invoiceNo} : ${invoice.invoiceNumber}`),
    pageWidth - marginX,
    13.5,
    { align: 'right' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  if (invoice.srCode) {
    doc.setTextColor(147, 197, 253);
    doc.setFont('helvetica', 'bold');
    doc.text(
      sanitizePdfText(`${labels.srCode} : ${invoice.srCode}`),
      pageWidth - marginX,
      20.5,
      { align: 'right' }
    );
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(226, 238, 252);
    doc.text(
      sanitizePdfText(`${labels.date} : ${formatDateFr(invoice.invoiceDate, fmtLang)}`),
      pageWidth - marginX,
      27,
      { align: 'right' }
    );
  } else {
    doc.setTextColor(226, 238, 252);
    doc.text(
      sanitizePdfText(`${labels.date} : ${formatDateFr(invoice.invoiceDate, fmtLang)}`),
      pageWidth - marginX,
      21,
      { align: 'right' }
    );
  }

  // 2. Technician & Project Information Card
  const infoY = 43;
  const infoHeight = 25;
  doc.setFillColor(244, 247, 252); // #F4F7FC frost tint
  doc.setDrawColor(214, 226, 240); // #D6E2F0 cool border
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, infoY, contentWidth, infoHeight, 2, 2, 'FD');

  const midX = marginX + contentWidth / 2;
  doc.setDrawColor(214, 226, 240);
  doc.line(midX, infoY + 4, midX, infoY + infoHeight - 4);

  // Left block: Technician
  const halfColMaxW = contentWidth / 2 - 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(90, 110, 140);
  doc.text(sanitizePdfText(labels.billedTo), marginX + 5, infoY + 7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(11, 37, 89); // Deep Navy Ink
  const techNameClipped = doc.splitTextToSize(sanitizePdfText(invoice.technicianName), halfColMaxW)[0] || '';
  doc.text(techNameClipped, marginX + 5, infoY + 14);

  if (invoice.technicianCode) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 91, 122);
    const techCodeClipped =
      doc.splitTextToSize(sanitizePdfText(`${labels.techCode} : ${invoice.technicianCode}`), halfColMaxW)[0] || '';
    doc.text(techCodeClipped, marginX + 5, infoY + 20);
  }

  // Right block: Workshop / Site & Status
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(90, 110, 140);
  doc.text(sanitizePdfText(labels.siteHeader), midX + 5, infoY + 7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(11, 37, 89);
  const siteClipped =
    doc.splitTextToSize(sanitizePdfText(invoice.siteOrProject || labels.notSpecified), halfColMaxW)[0] || '';
  doc.text(siteClipped, midX + 5, infoY + 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(invoice.status === 'PAID' ? 4 : 180, invoice.status === 'PAID' ? 120 : 83, invoice.status === 'PAID' ? 87 : 9);
  doc.text(
    sanitizePdfText(`${labels.statusLabel} : ${statusText}`),
    midX + 5,
    infoY + 20
  );

  // 3. Items Table (always use Latin-safe unit label matching fmtLang so jsPDF Helvetica never prints garbled glyphs)
  const pdfUnit = (unit: string) =>
    lang === 'fr' || lang === 'en' ? translateUnit(unit) : translateUnitByLang(unit, fmtLang);

  const tableRows = invoice.items.map((item) => [
    sanitizePdfText(item.sku),
    sanitizePdfText(item.productName),
    sanitizePdfText(`${formatQty(item.quantity, fmtLang)} ${pdfUnit(item.unit)}`),
    sanitizePdfText(formatMoney(item.unitPrice, currency, fmtLang)),
    sanitizePdfText(formatMoney(item.lineTotal, currency, fmtLang)),
  ]);

  autoTable(doc, {
    startY: infoY + infoHeight + 7,
    margin: { left: marginX, right: marginX },
    head: [
      [
        sanitizePdfText(labels.colSku),
        sanitizePdfText(labels.colDesignation),
        sanitizePdfText(labels.colQty),
        sanitizePdfText(labels.colUnitPrice),
        sanitizePdfText(labels.colTotal),
      ],
    ],
    body: tableRows,
    theme: 'striped',
    headStyles: {
      fillColor: [14, 52, 130],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 3,
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [11, 37, 89],
      cellPadding: 2.8,
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: 'normal', textColor: [71, 91, 122] },
      1: { cellWidth: 'auto', fontStyle: 'bold' },
      2: { cellWidth: 26, halign: 'right' },
      3: { cellWidth: 30, halign: 'right' },
      4: { cellWidth: 32, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.section === 'head' && data.column.index >= 2) {
        data.cell.styles.halign = 'right';
      }
    },
  });

  const lastTableY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
    infoY + infoHeight + 40;

  let cursorY = lastTableY + 8;

  // Ensure totals + signatures fit cleanly on page
  if (cursorY + 62 > pageHeight - 16) {
    doc.addPage();
    cursorY = 20;
  }

  // 4. Notes & Total Net Box
  const totalBoxW = 72;
  const notesBoxW = contentWidth - totalBoxW - 6;

  // Notes block (left)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(sanitizePdfText(labels.notesTitle), marginX, cursorY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const noteLines = doc.splitTextToSize(
    sanitizePdfText(invoice.notes || labels.defaultNote),
    notesBoxW
  );
  doc.text(noteLines, marginX, cursorY + 9.5);

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    sanitizePdfText(labels.linesSummary),
    marginX,
    cursorY + 11 + noteLines.length * 4.2
  );

  // Total box (right)
  const totalBoxX = pageWidth - marginX - totalBoxW;
  doc.setFillColor(241, 245, 251); // #F1F5FB ice-blue tint
  doc.setDrawColor(203, 216, 234); // #CBD8EA cool border
  doc.roundedRect(totalBoxX, cursorY, totalBoxW, 20, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(53, 80, 125);
  doc.text(sanitizePdfText(labels.totalNet), totalBoxX + totalBoxW - 5, cursorY + 6.5, {
    align: 'right',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(11, 37, 89);
  doc.text(
    sanitizePdfText(formatMoney(invoice.totalAmount, currency, fmtLang)),
    totalBoxX + totalBoxW - 5,
    cursorY + 15.5,
    { align: 'right' }
  );

  // 5. Signatures Section
  const sigY = cursorY + Math.max(28, noteLines.length * 4.2 + 20);
  const sigBoxW = (contentWidth - 12) / 2;

  doc.setDrawColor(203, 216, 234);
  doc.setLineDashPattern([1.5, 1.5], 0);
  doc.line(marginX, sigY - 3, pageWidth - marginX, sigY - 3);
  doc.setLineDashPattern([], 0);

  // Left signature box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 58, 110);
  doc.text(sanitizePdfText(labels.sigStorekeeper), marginX, sigY + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(122, 142, 168);
  doc.text(sanitizePdfText(labels.sigHint), marginX, sigY + 9);
  doc.setDrawColor(166, 186, 214);
  doc.line(marginX, sigY + 25, marginX + sigBoxW, sigY + 25);

  // Right signature box
  const rightSigX = marginX + sigBoxW + 12;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 58, 110);
  doc.text(sanitizePdfText(labels.sigTechnician), rightSigX, sigY + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(122, 142, 168);
  doc.text(sanitizePdfText(labels.sigHint), rightSigX, sigY + 9);
  doc.setDrawColor(166, 186, 214);
  doc.line(rightSigX, sigY + 25, rightSigX + sigBoxW, sigY + 25);

  // 6. Page Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      sanitizePdfText(`${company} - StockPro Consommables`),
      marginX,
      pageHeight - 8
    );
    doc.text(
      sanitizePdfText(labels.pageOf(p, totalPages)),
      pageWidth - marginX,
      pageHeight - 8,
      { align: 'right' }
    );
  }

  const safeNo = invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_') || 'facture';
  const fileName = `Facture_Technicien_${safeNo}.pdf`;
  doc.save(fileName);
}
