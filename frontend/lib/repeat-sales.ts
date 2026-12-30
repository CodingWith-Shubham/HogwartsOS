import { extrasDueFor, saleBalance } from './payments';
import { repeatSaleStage, type RepeatSaleLike } from './stages';

type Sale = RepeatSaleLike & { _id: string; cost: number };

/** A sale counts as sold once the client has said yes, the same rule the Dashboard uses. */
export const isAccepted = (sale: RepeatSaleLike) => !['lead', 'proposal'].includes(repeatSaleStage(sale));

export interface SaleFigures {
  count: number;
  accepted: number;
  /** Price of accepted sales. */
  sold: number;
  /** Verified money, extras included. */
  collected: number;
  /** Owed on accepted sales, unpaid extras included. */
  due: number;
  waiting: number;
  /** Price of sales the client has not accepted yet. */
  waitingValue: number;
}

export function saleFigures(sales: Sale[], paymentsBySale: Record<string, any[]>, openExtras: any[] = []): SaleFigures {
  const figures: SaleFigures = { count: sales.length, accepted: 0, sold: 0, collected: 0, due: 0, waiting: 0, waitingValue: 0 };
  sales.forEach((sale) => {
    const cost = Number(sale.cost) || 0;
    const { collected, extras, remaining } = saleBalance({ payments: paymentsBySale[sale._id] ?? [], cost, saleId: sale._id });
    figures.collected += collected + extras;
    figures.due += extrasDueFor(openExtras, sale._id);
    if (isAccepted(sale)) {
      figures.accepted += 1;
      figures.sold += cost;
      figures.due += remaining;
    } else {
      figures.waiting += 1;
      figures.waitingValue += cost;
    }
  });
  return figures;
}
