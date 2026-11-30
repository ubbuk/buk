import { prisma } from "./prisma";
import { getApprovalSummary } from "./executive-approval";
import { getReceiptsOverview } from "./purchase-receipts";
import { STEP_ORDER } from "./serialize";
import { APPROVAL_STEP_LABEL, REQUEST_STATUS_LABEL, REQUEST_STATUS_TONE, type ApprovalStepType, type RequestStatus } from "./types";

// The printed sheet names roles in Mongolian (the app elsewhere keeps the English role names).
export const PRINT_ROLE_LABEL: Record<string, string> = {
  ADMIN: "Админ",
  DIRECTOR: "Захирал",
  ENGINEERING: "Инженер",
  BOSS: "Цехийн дарга",
  MANAGER: "Менежер",
  STOREKEEPER: "Нярав",
  CHIEF_ACCOUNTANT: "Ерөнхий нягтлан",
  EMPLOYEE: "Ажилтан",
};

// Everything the printable order sheet (/requests/[id]/print, one A4 page) shows, as plain data: material table, the executive
// decision in one line, one row per approval step, the purchase as a small table, the attachments (small pictures, at most 3, and names).

export interface PrintLine {
  no: number;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number | null;
  amount: number | null;
  /** "0 / 1" = issued from the warehouse / still to buy; null = the warehouse has not checked yet */
  stock: string | null;
  /** purchased quantity; null = not at the purchase yet */
  purchased: number | null;
}

export interface PrintAttachment {
  id: string;
  name: string;
  /** a picture: printed as a small thumbnail; anything else by name only */
  image: boolean;
  hasThumb: boolean;
}

export interface PrintStep {
  stage: string;
  /** name and role (in Mongolian) of whoever decided (or is assigned); null = nobody yet */
  who: string | null;
  /** shown under the name: the person's position (title), else the name of the step */
  position: string | null;
  /** YYYY-MM-DD HH:mm (Улаанбаатар) or null */
  at: string | null;
  decision: string;
  /** what the decision cell shows: a green / red / grey pill, always with a symbol (colour alone carries no meaning) */
  kind: "approved" | "rejected" | "waiting" | "skipped";
  waiting: boolean;
  /** first 8 characters of the document hash the decision was made over */
  hash: string | null;
}

export interface RequestPrint {
  requestId: string;
  requestNumber: string;
  status: string;
  statusLabel: string;
  /** the colour of the status pill, as on screen */
  statusTone: "neutral" | "accent" | "success" | "warning" | "danger";
  printedAt: string;
  department: string;
  requestedBy: string;
  createdAt: string;
  lines: PrintLine[];
  total: number | null;
  /** the executive director's decision, one line */
  decision: string;
  purchase: { started: boolean; bought: number; receipts: number | null; difference: number | null; warning: string | null };
  attachments: PrintAttachment[];
  steps: PrintStep[];
}

const TZ = "Asia/Ulaanbaatar";
const stamp = (d: Date) => d.toLocaleString("sv-SE", { timeZone: TZ }).slice(0, 16);
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const fmt = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(n).replace(/,/g, " ");
const money = (n: number) => `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n).replace(/,/g, " ")}₮`;

export async function loadRequestPrint(requestId: string, viewer: { id: string; role: string }, now: Date = new Date()): Promise<RequestPrint | null> {
  const request = await prisma.materialRequest.findUnique({
    where: { id: requestId },
    include: {
      department: { select: { name: true } },
      requestedBy: { select: { name: true } },
      items: { orderBy: { lineNo: "asc" }, include: { material: { select: { name: true } }, warehouseCheckItems: { select: { id: true } } } },
      attachments: { orderBy: { uploadedAt: "asc" }, select: { id: true, fileName: true, mimeType: true, thumbKey: true } },
      approvalSteps: {
        include: {
          assignedUser: { select: { name: true, role: true, title: true } },
          decidedBy: { select: { name: true, role: true, title: true } },
          actions: { orderBy: { createdAt: "desc" }, take: 1, select: { documentHash: true } },
        },
      },
    },
  });
  if (!request) return null;
  const [summary, receipts] = await Promise.all([getApprovalSummary(requestId, viewer.id, viewer.role), getReceiptsOverview(requestId, viewer)]);
  const byItem = new Map((summary?.items ?? []).map((i) => [i.itemId, i]));
  const atPurchase = request.approvalSteps.some((s) => s.type === "EXECUTIVE_APPROVAL" && s.status === "APPROVED") || (summary?.items.some((i) => i.purchasedQuantity > 0) ?? false);

  const lines: PrintLine[] = request.items.map((i) => {
    const info = byItem.get(i.id);
    const checked = i.warehouseCheckItems.length > 0;
    return {
      no: i.lineNo,
      name: i.manualMaterialName ?? i.material?.name ?? "—",
      quantity: num(i.requestedQuantity),
      unit: i.unit,
      unitPrice: i.unitPrice === null ? null : num(i.unitPrice),
      amount: i.totalPrice === null ? null : num(i.totalPrice),
      stock: checked && info ? `${fmt(info.issuedQuantity)} / ${fmt(info.requiredQuantity)}` : null,
      purchased: atPurchase && info && info.requiredQuantity > 0 ? info.purchasedQuantity : null,
    };
  });
  const total = lines.some((l) => l.amount === null) ? null : lines.reduce((s, l) => s + (l.amount ?? 0), 0);

  // the executive director's decision
  let decision = "Хүлээгдэж буй";
  const executive = request.approvalSteps.find((s) => s.type === "EXECUTIVE_APPROVAL");
  if (summary && executive?.status === "APPROVED") {
    const needed = summary.items.filter((i) => i.requiredQuantity > 0);
    if (needed.length === 0) decision = "Худалдан авалт шаардлагагүй (агуулахаас бүрэн олгосон)";
    else {
      const full = needed.filter((i) => i.authorizedQuantity >= i.requiredQuantity).length;
      const cut = needed.filter((i) => i.authorizedQuantity < i.requiredQuantity);
      decision =
        cut.length === 0
          ? `Бүрэн батлагдсан ${full}/${needed.length} (${summary.approvalPercentage}%)`
          : `Хэсэгчлэн батлагдсан ${full}/${needed.length} (${summary.approvalPercentage}%) — хассан: ${cut.map((i) => `№${i.lineNo} ${i.materialName} (${fmt(i.authorizedQuantity)}/${fmt(i.requiredQuantity)} ${i.unit})`).join(", ")}`;
    }
  } else if (executive?.status === "REJECTED") decision = "Буцаасан";
  else if (executive?.status === "SKIPPED") decision = "Алгассан";

  // the purchase
  let purchase: RequestPrint["purchase"] = { started: false, bought: 0, receipts: null, difference: null, warning: null };
  if (receipts && receipts.comparison.purchased > 0) {
    const c = receipts.comparison;
    const bought = c.purchased;
    const missing = receipts.items.filter((i) => i.missing && i.purchasedTotal > 0).length;
    const noAmounts = c.receiptsWithoutAmount > 0 && c.receipts === 0;
    purchase = {
      started: true,
      bought,
      receipts: noAmounts ? null : c.receipts,
      difference: noAmounts ? null : c.difference,
      // only rows that were actually bought need a receipt
      warning: missing > 0 ? `⚠ ${missing} мөрөнд баримт алга` : null,
    };
  }

  const order = [...request.approvalSteps].sort((a, b) => STEP_ORDER.indexOf(a.type) - STEP_ORDER.indexOf(b.type));
  const steps: PrintStep[] = order.map((s) => {
    const person = s.decidedBy ?? s.assignedUser;
    const stage = APPROVAL_STEP_LABEL[s.type as ApprovalStepType] ?? s.type;
    const who = person ? `${person.name} (${PRINT_ROLE_LABEL[person.role] ?? person.role})` : s.status === "PENDING" && s.assignedUserId === null ? "Менежер" : null;
    const decision =
      s.status === "APPROVED" ? `Баталсан${s.comment ? ` — ${s.comment}` : ""}` : s.status === "REJECTED" ? `Татгалзсан${s.comment ? `: ${s.comment}` : ""}` : s.status === "SKIPPED" ? "Алгассан" : "Хүлээгдэж буй";
    const kind = s.status === "APPROVED" ? "approved" : s.status === "REJECTED" ? "rejected" : s.status === "SKIPPED" ? "skipped" : "waiting";
    return {
      stage,
      who,
      position: person ? person.title?.trim() || stage : null,
      at: s.decidedAt ? stamp(s.decidedAt) : null,
      decision,
      kind,
      waiting: s.status === "PENDING" || s.status === "SKIPPED",
      hash: s.actions[0]?.documentHash?.slice(0, 8) ?? null,
    };
  });

  return {
    requestId,
    requestNumber: request.requestNumber,
    status: request.status,
    statusLabel: REQUEST_STATUS_LABEL[request.status as RequestStatus] ?? request.status,
    statusTone: REQUEST_STATUS_TONE[request.status as RequestStatus] ?? "neutral",
    printedAt: stamp(now),
    department: request.department.name,
    requestedBy: request.requestedBy.name,
    createdAt: stamp(request.createdAt),
    lines,
    total,
    decision,
    purchase,
    attachments: request.attachments.map((a) => ({ id: a.id, name: a.fileName, image: a.mimeType.startsWith("image/"), hasThumb: a.thumbKey !== null })),
    steps,
  };
}
