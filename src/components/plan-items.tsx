import type { PlanItem } from "@/db/schema";
import { formatMoney } from "@/knowledge/pricing";

/** A monthly plan's services with their prices: the client's cart. Free services say so. */
export function PlanItems({ items, currency, total }: { items: PlanItem[]; currency: string; total: number }) {
  if (items.length === 0) return null;
  return (
    <table className="mt-3 w-full text-sm">
      <tbody className="[&_td]:py-2 [&_td]:align-top">
        {items.map((item, n) => (
          <tr key={n} className="border-b border-line">
            <td className="pr-3">
              <p className="font-medium">{item.name}</p>
              {item.detail && <p className="text-muted">{item.detail}</p>}
            </td>
            <td className="text-right whitespace-nowrap">
              {item.amount === 0 ? <span className="font-medium text-success">Free</span> : formatMoney(item.amount, currency)}
            </td>
          </tr>
        ))}
        <tr className="font-semibold">
          <td>Total a month</td>
          <td className="text-right whitespace-nowrap">{formatMoney(total, currency)}</td>
        </tr>
      </tbody>
    </table>
  );
}
