// Monthly plans broken into services: the client's cart, and the invoices drafted from it.

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { openPglite, type DB } from "@/db";
import { invoices, organizations, subscriptions, users } from "@/db/schema";
import { loadActor, type Actor } from "@/server/access";
import { bootstrap, DEFAULT_OWNER_EMAIL } from "@/server/bootstrap";
import { MoneyError, createSubscription, draftDueRetainerInvoices, parsePlanItems, planBreakdown, planItemsText, setSubscriptionItems } from "@/server/money";

let db: DB;
let owner: Actor;
let orgId: string;

const SERVICES = `Performance marketing | Google + Meta ads | 8000
Video editing | 6-8 reels | 5,000
Social media | 8 posts | ₹5000
Design | No limit, fair use | 5000
Tech support for marketing | Landing pages | free`;

before(async () => {
  db = await openPglite();
  await bootstrap(db);
  const [u] = await db.select().from(users).where(eq(users.email, DEFAULT_OWNER_EMAIL));
  owner = await loadActor(db, u);
  const [org] = await db.insert(organizations).values({ name: "Test School Co", kind: "client" }).returning();
  orgId = org.id;
});

describe("plan services", () => {
  test("reads one service per line, with free ones at zero", () => {
    const items = parsePlanItems(SERVICES);
    assert.equal(items.length, 5);
    assert.deepEqual(items[0], { name: "Performance marketing", detail: "Google + Meta ads", amount: 8000_00 });
    assert.equal(items[1].amount, 5000_00);
    assert.equal(items[2].amount, 5000_00);
    assert.equal(items[4].amount, 0);
    assert.deepEqual(parsePlanItems(planItemsText(items)), items.map((i) => ({ ...i, amount: i.amount })));
    assert.deepEqual(parsePlanItems("Design | 5000"), [{ name: "Design", detail: undefined, amount: 5000_00 }]);
  });

  test("rejects lines it can't read", () => {
    assert.throws(() => parsePlanItems("Just a name"), MoneyError);
    assert.throws(() => parsePlanItems("Design | lots"), MoneyError);
  });

  test("a plan costs what its services add up to, and its invoice lists them", async () => {
    const sub = await createSubscription(db, owner, {
      orgId,
      title: "Growth plan",
      currency: "INR",
      items: SERVICES,
      startsAt: new Date(Date.now() - 60_000),
    });
    assert.equal(sub.amount, 23_000_00);
    assert.equal(sub.items.length, 5);

    await assert.rejects(
      createSubscription(db, owner, { orgId, title: "Wrong total", amount: 20000, currency: "INR", items: SERVICES }),
      MoneyError,
    );

    await draftDueRetainerInvoices(db);
    const [inv] = await db.select().from(invoices).where(eq(invoices.subscriptionId, sub.id));
    assert.equal(inv.subtotal, 23_000_00);
    assert.equal(inv.items.length, 5);

    const changed = await setSubscriptionItems(db, owner, sub.id, "Performance marketing | 10000\nDesign | 5000");
    assert.equal(changed.amount, 15_000_00);
    const [stored] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id));
    assert.equal(stored.items.length, 2);
  });

  test("a special offer comes off the full price, on the plan and its invoice", async () => {
    const lines = `Social media | 8 posts | 10000
Video editing | 6-8 reels | 15000
Design | 10000
Performance marketing | Google + Meta ads | 15000
Tech support | free
Founding partner offer | −₹27,000`;
    const items = parsePlanItems(lines);
    assert.equal(items[5].amount, -27_000_00);
    assert.deepEqual(parsePlanItems(planItemsText(items)), items);
    const b = planBreakdown(items);
    assert.deepEqual([b.services.length, b.fullPrice, b.saved, b.savedPercent], [5, 50_000_00, 27_000_00, 54]);

    const sub = await createSubscription(db, owner, { orgId, title: "Offer plan", currency: "INR", items: lines, startsAt: new Date(Date.now() - 60_000) });
    assert.equal(sub.amount, 23_000_00);
    await draftDueRetainerInvoices(db);
    const [inv] = await db.select().from(invoices).where(eq(invoices.subscriptionId, sub.id));
    assert.equal(inv.subtotal, 23_000_00);
    assert.equal(inv.items.length, 6);

    await assert.rejects(setSubscriptionItems(db, owner, sub.id, "Design | 5000\nOffer | -5000"), MoneyError);
    assert.throws(() => parsePlanItems("Design | "), MoneyError);
  });

  test("changing a plan updates its draft invoice but not one already sent", async () => {
    const day = 24 * 60 * 60 * 1000;
    const sub = await createSubscription(db, owner, { orgId, title: "Changing plan", currency: "INR", items: "Design | 5000", startsAt: new Date(Date.now() - 40 * day) });
    await draftDueRetainerInvoices(db);
    const [first] = await db.select().from(invoices).where(eq(invoices.subscriptionId, sub.id));
    await db.update(invoices).set({ status: "sent" }).where(eq(invoices.id, first.id));
    await draftDueRetainerInvoices(db);

    await setSubscriptionItems(db, owner, sub.id, "Design | 10000\nOffer | -4000");
    const after = await db.select().from(invoices).where(eq(invoices.subscriptionId, sub.id));
    assert.equal(after.length, 2);
    const sent = after.find((i) => i.id === first.id)!;
    const draft = after.find((i) => i.id !== first.id)!;
    assert.deepEqual([sent.subtotal, sent.items.length], [5000_00, 1]);
    assert.deepEqual([draft.subtotal, draft.items.length, draft.total], [6000_00, 2, 6000_00 + draft.tax]);
  });

  test("a plain plan still needs an amount", async () => {
    await assert.rejects(createSubscription(db, owner, { orgId, title: "No amount", currency: "INR" }), MoneyError);
    const plain = await createSubscription(db, owner, { orgId, title: "Plain plan", amount: 10000, currency: "INR" });
    assert.equal(plain.amount, 10_000_00);
    assert.deepEqual(plain.items, []);
  });
});
