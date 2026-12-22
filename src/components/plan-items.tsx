import type { PlanItem } from "@/db/schema";
import { formatMoney } from "@/knowledge/pricing";
import { planBreakdown } from "@/server/money";

/** A monthly plan's services with their prices: the client's cart. Free services say so; a discount shows the full price first. */
export function PlanItems({ items, currency, total }: { items: PlanItem[]; currency: string; total: number }) {
  if (items.length === 0) return null;
  const { services, discounts, fullPrice, saved, savedPercent } = planBreakdown(items);
  return (
    <table className="mt-3 w-full text-sm">
      <tbody className="[&_td]:py-2 [&_td]:align-top">
        {services.map((item, n) => (
          <tr key={n} className="border-b border-line">
            <td className="w-full pr-3">
              <p className="font-medium">{item.name}</p>
              {item.detail && <p className="text-muted">{item.detail}</p>}
            </td>
            <td className="text-right whitespace-nowrap">
              {item.amount === 0 ? <span className="font-medium text-success">Free</span> : formatMoney(item.amount, currency)}
            </td>
          </tr>
        ))}
        {discounts.length > 0 && (
          <tr className="border-b border-line font-medium">
            <td>Full price a month</td>
            <td className="text-right whitespace-nowrap">{formatMoney(fullPrice, currency)}</td>
          </tr>
        )}
        {discounts.map((item, n) => (
          <tr key={n} className="border-b border-line">
            <td className="w-full pr-3">
              <p className="font-medium text-success">{item.name}</p>
              {item.detail && <p className="text-muted">{item.detail}</p>}
            </td>
            <td className="text-right font-medium whitespace-nowrap text-success">−{formatMoney(-item.amount, currency)}</td>
          </tr>
        ))}
        <tr className="font-semibold">
          <td>
            Total a month
            {saved > 0 && (
              <p className="font-medium text-success">
                Saves {formatMoney(saved, currency)} every month ({savedPercent}% off)
              </p>
            )}
          </td>
          <td className="text-right whitespace-nowrap">
            {formatMoney(total, currency)}
          </td>
        </tr>
      </tbody>
    </table>
  );
}
