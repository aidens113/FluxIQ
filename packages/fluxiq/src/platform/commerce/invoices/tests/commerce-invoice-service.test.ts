// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { SQLiteCommerceLedger } from "../../storage/index.ts";
import { event } from "../../tests/fixtures.ts";
import { CommerceInvoiceService, CommerceInvoicesUnavailableError } from "../index.ts";
import type { CommerceInvoice, CommerceInvoiceSource } from "../index.ts";

const closers: Array<() => Promise<void>> = [];
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function invoice(invoiceId: string, overrides: Partial<CommerceInvoice> = {}): CommerceInvoice {
  return { invoiceId, customerId: "customer-a", subscriptionId: "subscription-a", status: "paid", currency: "usd", amountDueMinor: 100, amountPaidMinor: 100, periodStartMs: 0, periodEndMs: 10, finalizedAtMs: 0, hostedUrl: null, pdfUrl: null, ...overrides };
}

async function setup(source: CommerceInvoiceSource) {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-invoices-"));
  roots.push(root);
  const ledger = new SQLiteCommerceLedger({ rootDir: root });
  closers.push(() => ledger.close());
  await ledger.applyVerifiedEvent(event("e1"));
  const service = new CommerceInvoiceService({ ledger, sources: { "fixture-provider": source }, rootDir: root });
  closers.push(() => service.close());
  return service;
}

it("lists the invoices of the account's own provider customers only, newest period first", async () => {
  const asked: string[] = [];
  const service = await setup({ async listInvoices(customerId) {
    asked.push(customerId);
    return [invoice("in_old"), invoice("in_new", { periodEndMs: 20 }), invoice("in_foreign", { customerId: "customer-z" })];
  } });
  expect((await service.listInvoices("account-a")).map((i) => i.invoiceId)).toEqual(["in_new", "in_old"]);
  expect(asked).toEqual(["customer-a"]);
  expect(await service.listInvoices("account-b")).toEqual([]);
});

it("keeps a settled invoice as first read and re-reads an open one every time", async () => {
  let call = 0;
  const service = await setup({ async listInvoices() {
    call += 1;
    return [invoice("in_paid", { amountPaidMinor: 100 * call }), invoice("in_open", { status: "open", amountPaidMinor: 0, periodEndMs: 30 })];
  } });
  await service.listInvoices("account-a");
  const second = await service.listInvoices("account-a");
  expect(second.find((i) => i.invoiceId === "in_paid")?.amountPaidMinor).toBe(100);
  expect(second.find((i) => i.invoiceId === "in_open")?.status).toBe("open");
});

it("serves kept invoices when the provider is unavailable, and surfaces the outage when none are kept", async () => {
  let down = false;
  const service = await setup({ async listInvoices() {
    if (down) throw new CommerceInvoicesUnavailableError();
    return [invoice("in_paid")];
  } });
  down = true;
  await expect(service.listInvoices("account-a")).rejects.toBeInstanceOf(CommerceInvoicesUnavailableError);
  down = false;
  await service.listInvoices("account-a");
  down = true;
  expect((await service.listInvoices("account-a")).map((i) => i.invoiceId)).toEqual(["in_paid"]);
});
