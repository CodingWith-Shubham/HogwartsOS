import { formatDate, formatINR } from '@/lib/formatter';

interface PrintableInvoice {
  number: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  description: string;
  service: string;
  amount: number;
  paid: number;
  due: number;
  issueDate: string;
  dueDate: string;
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Opens a plain one-page invoice and the print dialog, where it can be saved as a PDF. */
export function printInvoice(invoice: PrintableInvoice) {
  const page = window.open('', '_blank');
  if (!page) return;
  const row = (label: string, value: string, bold = false) =>
    `<tr><td>${label}</td><td>${bold ? `<b>${value}</b>` : value}</td></tr>`;
  page.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(invoice.number)}</title>
<style>
  body{font:15px/1.5 system-ui,sans-serif;color:#111;max-width:680px;margin:48px auto;padding:0 24px}
  header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111;padding-bottom:16px}
  h1{font-size:22px;margin:0} p{margin:0} .muted{color:#555}
  section{margin-top:28px} table{width:100%;border-collapse:collapse;margin-top:28px}
  td{padding:10px 0;border-bottom:1px solid #ddd;vertical-align:top} td:last-child{text-align:right;white-space:nowrap}
</style></head><body>
<header><div><h1>Hogwarts Studio</h1><p class="muted">Invoice</p></div>
<div><p><b>${escape(invoice.number)}</b></p><p>Date: ${formatDate(invoice.issueDate)}</p><p>Due: ${formatDate(invoice.dueDate)}</p></div></header>
<section><p class="muted">Billed to</p><p><b>${escape(invoice.clientName)}</b></p><p>${escape(invoice.clientEmail)}</p><p>${escape(invoice.clientPhone)}</p></section>
<table>${row(escape(invoice.description || invoice.service || 'Services').replace(/\n/g, '<br>'), formatINR(invoice.amount))}
${invoice.paid > 0 ? row('Paid', formatINR(invoice.paid)) : ''}${row('Amount due', formatINR(invoice.due), true)}</table>
</body></html>`);
  page.document.close();
  page.focus();
  page.print();
}
