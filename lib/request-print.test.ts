import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "./prisma";
import { loadRequestPrint, PRINT_ROLE_LABEL } from "./request-print";

// The data of the printable order sheet (/requests/[id]/print). The one-page layout itself is checked in the browser
// (e2e/print/print.print.ts, page count of the real PDF).
const TAG = Date.now().toString(36);
const P = "rp-";
const ids = { dept: `${P}dept-${TAG}`, emp: `${P}emp`, head: `${P}head`, exec: `${P}exec` };
const ADMIN = { id: ids.exec, role: "ADMIN" };
const STEPS = ["DEPARTMENT_HEAD", "WAREHOUSE_CHECK", "BRANCH_APPROVAL", "MANAGER_PRICING", "FINANCE_APPROVAL", "EXECUTIVE_APPROVAL", "MANAGER_PROCUREMENT", "ACCOUNTING_RECORD"] as const;
let n = 0;

async function cleanup() {
  await prisma.approvalAction.deleteMany({ where: { approvalStep: { request: { requestNumber: { startsWith: "RPT-" } } } } });
  await prisma.procurementPurchase.deleteMany({ where: { requestItem: { request: { requestNumber: { startsWith: "RPT-" } } } } });
  await prisma.warehouseCheck.deleteMany({ where: { request: { requestNumber: { startsWith: "RPT-" } } } });
  await prisma.materialRequest.deleteMany({ where: { requestNumber: { startsWith: "RPT-" } } });
  await prisma.user.updateMany({ where: { id: { startsWith: P } }, data: { departmentId: null } });
  await prisma.department.deleteMany({ where: { id: { startsWith: P } } });
}
afterAll(cleanup);

beforeAll(async () => {
  await cleanup();
  await prisma.department.create({ data: { id: ids.dept, name: `Цех ${TAG}`, type: "FACTORY" } });
  for (const [id, role] of [[ids.emp, "EMPLOYEE"], [ids.head, "BOSS"], [ids.exec, "ADMIN"]] as const) {
    await prisma.user.upsert({ where: { id }, update: { role }, create: { id, email: `${id}@test.local`, name: id, role, passwordHash: "x" } });
  }
});

/** `decided` = how many of the eight steps are approved; every approved one carries a document hash */
async function build(rows: number, decided: number, opts: { attachments?: string[]; unitPrice?: number | null } = {}) {
  n += 1;
  const price = opts.unitPrice === undefined ? 1000 : opts.unitPrice;
  const created = await prisma.materialRequest.create({
    data: {
      requestNumber: `RPT-${TAG}-${n}`,
      year: 9997,
      sequence: 900000 + n,
      departmentId: ids.dept,
      requestedById: ids.emp,
      status: "PENDING_PROCUREMENT",
      submittedAt: new Date(),
      items: { create: Array.from({ length: rows }, (_, i) => ({ lineNo: i + 1, manualMaterialName: `Мат ${i + 1}`, unit: "ш", requestedQuantity: 10, unitPrice: price, totalPrice: price === null ? null : 10 * price })) },
      approvalSteps: { create: STEPS.map((type, i) => ({ type, sequence: i + 1, status: i < decided ? ("APPROVED" as const) : ("PENDING" as const), decidedById: i < decided ? ids.head : null, decidedAt: i < decided ? new Date() : null, assignedUserId: i < decided ? ids.head : null })) },
      attachments: opts.attachments ? { create: opts.attachments.map((fileName) => ({ fileName, storageKey: `${n}/${fileName}`, mimeType: fileName.endsWith(".pdf") ? "application/pdf" : "image/jpeg", sizeBytes: 1, uploadedById: ids.emp })) } : undefined,
    },
    include: { items: true, approvalSteps: true },
  });
  for (const step of created.approvalSteps.filter((s) => s.status === "APPROVED")) {
    await prisma.approvalAction.create({ data: { approvalStepId: step.id, actorId: ids.head, action: "APPROVE", documentHash: `abcdef0123456789${step.sequence}` } });
  }
  return created;
}

describe("the data of the printed sheet", () => {
  it("lists every step, decided or waiting, with who, when, decision and the first 8 characters of the hash", async () => {
    const r = await build(1, 6);
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.steps).toHaveLength(8);
    expect(sheet.steps.filter((s) => s.kind === "approved")).toHaveLength(6);
    expect(sheet.steps.filter((s) => s.kind === "waiting")).toHaveLength(2);
    expect(sheet.statusTone).toBe("accent"); // the status pill colour comes from the same tone as on screen
    const decidedSteps = sheet.steps.filter((s) => !s.waiting);
    expect(decidedSteps).toHaveLength(6);
    for (const s of decidedSteps) expect(s).toMatchObject({ decision: "Баталсан", hash: "abcdef01", who: `${ids.head} (Цехийн дарга)`, position: expect.any(String), at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/) });
    const waiting = sheet.steps.filter((s) => s.waiting);
    expect(waiting.map((s) => s.decision)).toEqual(["Хүлээгдэж буй", "Хүлээгдэж буй"]);
    expect(waiting.every((s) => s.hash === null && s.at === null)).toBe(true);
    // new steps of the later flows appear as well (nothing is dropped)
    expect(sheet.steps.map((s) => s.stage)).toContain("Менежер (худалдан авалт)");
  });

  it("roles are named in Mongolian and the position goes under the name", async () => {
    const r = await build(1, 6);
    await prisma.user.update({ where: { id: ids.head }, data: { title: "Цехийн дарга Бат" } });
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.steps[0]).toMatchObject({ who: `${ids.head} (Цехийн дарга)`, position: "Цехийн дарга Бат" });
    await prisma.user.update({ where: { id: ids.head }, data: { title: null } });
    // no title: the name of the step stands in as the position
    expect((await loadRequestPrint(r.id, ADMIN))!.steps[1]).toMatchObject({ position: "Нярав" });
    expect(Object.entries(PRINT_ROLE_LABEL)).toEqual(expect.arrayContaining([["ADMIN", "Админ"], ["DIRECTOR", "Захирал"], ["ENGINEERING", "Инженер"], ["BOSS", "Цехийн дарга"], ["MANAGER", "Менежер"], ["STOREKEEPER", "Нярав"], ["CHIEF_ACCOUNTANT", "Ерөнхий нягтлан"], ["EMPLOYEE", "Ажилтан"]]));
  });

  it("one line each for the executive decision and the totals; the stock column is a single 'issued / to buy'", async () => {
    const r = await build(3, 6);
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.decision).toBe("Бүрэн батлагдсан 3/3 (100%)");
    expect(sheet.total).toBe(30000);
    expect(sheet.lines).toHaveLength(3);
    // no warehouse check yet: no figure is made up
    expect(sheet.lines.every((l) => l.stock === null)).toBe(true);
  });

  it("an executive decision that is still to come reads 'Хүлээгдэж буй'", async () => {
    const r = await build(2, 3);
    expect((await loadRequestPrint(r.id, ADMIN))!.decision).toBe("Хүлээгдэж буй");
  });

  it("a partial approval lists the struck-out lines", async () => {
    const r = await build(2, 6);
    const [a, b] = r.items;
    const check = await prisma.warehouseCheck.create({ data: { requestId: r.id, checkedById: ids.head } });
    await prisma.warehouseCheckItem.createMany({ data: [a, b].map((i) => ({ warehouseCheckId: check.id, requestItemId: i.id, availableQuantity: 0, allocatedQuantity: 0, missingQuantity: 10 })) });
    const decision = await prisma.executiveApprovalDecision.create({ data: { requestId: r.id, sequence: 1, kind: "INITIAL_PARTIAL", decidedById: ids.exec, requiredTotal: 20, approvedTotalAfter: 10 } });
    await prisma.executiveApprovalAllocation.create({ data: { decisionId: decision.id, requestItemId: a.id, quantity: 10, requiredQuantity: 10, cumulativeAfter: 10 } });
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.decision).toMatch(/^Хэсэгчлэн батлагдсан 1\/2 \(50%\) — хассан: №2 Мат 2 \(0\/10 ш\)$/);
    expect(sheet.lines.map((l) => l.stock)).toEqual(["0 / 10", "0 / 10"]);
  });

  it("attachments are names only; the purchase line warns about a bought row without a receipt", async () => {
    const r = await build(2, 6, { attachments: ["image.jpg", "padaan.pdf"] });
    await prisma.procurementPurchase.create({ data: { requestItemId: r.items[0].id, quantity: 10, unitPrice: 900, purchasedById: ids.head } });
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.attachments.map((a) => a.name)).toEqual(["image.jpg", "padaan.pdf"]);
    expect(sheet.attachments.map((a) => a.image)).toEqual([true, false]); // a picture gets a thumbnail, a document only its name
    expect(JSON.stringify(sheet)).not.toMatch(/storageKey|data:image/);
    expect(sheet.purchase.warning).toBe("⚠ 1 мөрөнд баримт алга"); // only the bought row, not both
    expect(sheet.purchase).toMatchObject({ started: true, bought: 9000 });
    expect(sheet.lines[0].purchased).toBe(10);
    expect(sheet.lines[1].purchased).toBe(0);
  });

  it("no purchase yet reads 'эхлээгүй', no attachment is an empty list, an unpriced line leaves the total open", async () => {
    const r = await build(1, 2, { unitPrice: null });
    const sheet = (await loadRequestPrint(r.id, ADMIN))!;
    expect(sheet.purchase).toEqual({ started: false, bought: 0, receipts: null, difference: null, warning: null });
    expect(sheet.attachments).toEqual([]);
    expect(sheet.total).toBeNull();
  });

  it("an unknown request is null", async () => {
    expect(await loadRequestPrint("nope", ADMIN)).toBeNull();
  });
});
