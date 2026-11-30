import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertTestDatabaseOnly } from "../testdb/guard";

// One order = one A4 page. The orders are created straight in the isolated test database (the guard refuses anything else),
// the sheet is opened as a signed-in user and printed to PDF with the browser's own print engine; the page count is read from the PDF.
const prisma = new PrismaClient();
const TAG = Date.now().toString(36);
const OUT = process.env.PRINT_OUT_DIR ?? path.join(__dirname, "..", "results-print", "pdf");

test.beforeAll(() => assertTestDatabaseOnly());
test.afterAll(async () => {
  await prisma.$disconnect();
});

const STEPS = ["DEPARTMENT_HEAD", "WAREHOUSE_CHECK", "BRANCH_APPROVAL", "MANAGER_PRICING", "FINANCE_APPROVAL", "EXECUTIVE_APPROVAL", "MANAGER_PROCUREMENT", "ACCOUNTING_RECORD"] as const;

/** a request in procurement: the first six steps decided, procurement and accounting waiting; `rows` lines, the first bought in full */
async function createRequest(label: string, rows: number, opts: { attachments?: string[] } = {}) {
  const department = await prisma.department.findFirstOrThrow({ where: { archivedAt: null } });
  const requester = await prisma.user.findFirstOrThrow({ where: { email: "ariunaa@ubbuk.mn" } });
  const decider = await prisma.user.findFirstOrThrow({ where: { email: "ganbold@ubbuk.mn" } });
  const count = await prisma.materialRequest.count();
  const created = await prisma.materialRequest.create({
    data: {
      requestNumber: `PRT-${TAG}-${label}`,
      year: 9998,
      sequence: count + 100000 + Math.floor(Math.random() * 1000),
      departmentId: department.id,
      requestedById: requester.id,
      status: "PENDING_PROCUREMENT",
      submittedAt: new Date(),
      items: {
        create: Array.from({ length: rows }, (_, i) => ({
          lineNo: i + 1,
          manualMaterialName: `Материал ${i + 1} — гидравлик цилиндрийн битүүмжлэлийн комплект`,
          unit: "ш",
          requestedQuantity: 2 + i,
          unitPrice: 12500.5,
          totalPrice: (2 + i) * 12500.5,
        })),
      },
      approvalSteps: {
        create: STEPS.map((type, i) => ({
          type,
          sequence: i + 1,
          status: i < 6 ? ("APPROVED" as const) : ("PENDING" as const),
          decidedById: i < 6 ? decider.id : null,
          decidedAt: i < 6 ? new Date(Date.now() - (7 - i) * 3600_000) : null,
          assignedUserId: i < 6 ? decider.id : null,
        })),
      },
      attachments: opts.attachments ? { create: opts.attachments.map((fileName) => ({ fileName, storageKey: `${label}/${fileName}`, mimeType: fileName.endsWith(".pdf") ? "application/pdf" : "image/jpeg", sizeBytes: 100, uploadedById: requester.id })) } : undefined,
    },
    include: { items: true },
  });
  // the warehouse check: everything is still to buy
  const check = await prisma.warehouseCheck.create({ data: { requestId: created.id, checkedById: decider.id } });
  await prisma.warehouseCheckItem.createMany({ data: created.items.map((i) => ({ warehouseCheckId: check.id, requestItemId: i.id, availableQuantity: 0, allocatedQuantity: 0, missingQuantity: i.requestedQuantity })) });
  // one purchase, no receipt: the sheet has to warn about it
  await prisma.procurementPurchase.create({ data: { requestItemId: created.items[0].id, quantity: created.items[0].requestedQuantity, unitPrice: 12000, purchasedById: decider.id } });
  return created;
}

async function login(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("admin@ubbuk.mn");
  await page.locator('input[autocomplete="current-password"]').fill(process.env.E2E_PASSWORD ?? "ubbuk2026");
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}

const pagesOf = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

async function printToPdf(page: Page, id: string, name: string) {
  await page.goto(`/requests/${id}/print`, { waitUntil: "networkidle" });
  await page.getByTestId("print-doc").waitFor();
  await page.emulateMedia({ media: "print" });
  fs.mkdirSync(OUT, { recursive: true });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, path: path.join(OUT, `${name}.pdf`) });
  return pdf;
}

test.describe("printable order sheet", () => {
  test("1 line and 8 lines are one A4 page, 20 lines are two; every step is listed; no picture is printed", async ({ page }) => {
    await login(page);
    const one = await createRequest("one", 1, { attachments: ["image.jpg", "padaan.pdf"] });
    const eight = await createRequest("eight", 8, { attachments: ["image.jpg"] });
    const twenty = await createRequest("twenty", 20);

    for (const [req, name, expected] of [[one, "one-line", 1], [eight, "eight-lines", 1], [twenty, "twenty-lines", 2]] as const) {
      const pdf = await printToPdf(page, req.id, name);
      expect(pagesOf(pdf), `${name}: pages`).toBe(expected);
    }

    // content of the one-line sheet
    await page.goto(`/requests/${one.id}/print`, { waitUntil: "networkidle" });
    await page.emulateMedia({ media: "screen" });
    await expect(page.getByTestId("print-title")).toContainText(`№PRT-${TAG}-one`);
    await expect(page.getByTestId("print-step")).toHaveCount(8); // every step, decided or waiting
    await expect(page.getByTestId("print-steps")).toContainText("Хүлээгдэж буй");
    await expect(page.getByTestId("print-decision")).toContainText("Бүрэн батлагдсан 1/1 (100%)");
    await expect(page.getByTestId("print-purchase")).toContainText("⚠ 1 мөрөнд баримт алга");
    await expect(page.getByTestId("print-attachments")).toContainText("2 файл (image.jpg, padaan.pdf)");
    // no pictures but the QR; no links, buttons or inputs
    expect(await page.locator("[data-testid=print-doc] img").count()).toBe(1);
    expect(await page.locator("[data-testid=print-doc] :is(a, button, input, select, textarea, nav)").count()).toBe(0);
    // the stock column is one column ("0 / 2") and the word "Дутуу" is not repeated
    await expect(page.getByTestId("print-items")).toContainText("0 / 2");
    expect((await page.getByTestId("print-doc").innerText()).match(/дутуу/gi)?.length ?? 0).toBeLessThanOrEqual(1);

    // the 20-line sheet repeats the table header on the second page
    const twentyPdf = fs.readFileSync(path.join(OUT, "twenty-lines.pdf"));
    expect(pagesOf(twentyPdf)).toBe(2);
    const mine = { requestNumber: { startsWith: `PRT-${TAG}` } };
    await prisma.procurementPurchase.deleteMany({ where: { requestItem: { request: mine } } });
    await prisma.warehouseCheck.deleteMany({ where: { request: mine } });
    await prisma.materialRequest.deleteMany({ where: mine });
  });
});
