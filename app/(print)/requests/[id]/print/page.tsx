import { getServerSession } from "next-auth";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isRequestHiddenFrom, visibilitySelect } from "@/lib/request-visibility";
import { loadRequestPrint, type PrintStep } from "@/lib/request-print";
import { AutoPrint } from "./AutoPrint";

export const dynamic = "force-dynamic";

const n = (v: number | null, digits = 2) => (v === null ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(v).replace(/,/g, " "));
const MAX_THUMBS = 3;

// The pill of a decision: a colour AND a symbol, so it still reads in black and white.
const PILL: Record<PrintStep["kind"], { cls: string; mark: string; text: string }> = {
  approved: { cls: "ok", mark: "✓", text: "Баталсан" },
  rejected: { cls: "bad", mark: "✕", text: "Татгалзсан" },
  waiting: { cls: "wait", mark: "◷", text: "Хүлээгдэж буй" },
  skipped: { cls: "wait", mark: "–", text: "Алгассан" },
};
const STATUS_CLS: Record<string, string> = { neutral: "t-neutral", accent: "t-accent", success: "t-success", warning: "t-warning", danger: "t-danger" };

function Shield() {
  return (
    <svg className="shield" viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
      <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3z" fill="currentColor" />
    </svg>
  );
}

// One order = one A4 page: no navigation, no buttons. As visible as the request itself (the same rule as the order page).
export default async function PrintRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ auto?: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const { id } = await params;
  const visible = await prisma.materialRequest.findUnique({ where: { id }, select: visibilitySelect });
  if (!visible || isRequestHiddenFrom(visible, session.user.id, session.user.role)) notFound();
  const sheet = await loadRequestPrint(id, { id: session.user.id, role: session.user.role });
  if (!sheet) notFound();
  const auto = (await searchParams).auto === "1";

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const qr = await QRCode.toDataURL(`${proto}://${host}/requests/${id}`, { margin: 0, width: 180, errorCorrectionLevel: "M" });

  const pictures = sheet.attachments.filter((a) => a.image);
  const shown = pictures.slice(0, MAX_THUMBS);
  const extra = pictures.length - shown.length;
  const pageMark = JSON.stringify(`№${sheet.requestNumber} · Хуудас `);

  return (
    <main className="doc" data-testid="print-doc">
      <style>{css(pageMark)}</style>
      {auto && <AutoPrint />}
      <header className="head">
        <div className="head-main">
          <h1 data-testid="print-title">УБ БҮК ХК · Материалын захиалга №{sheet.requestNumber}</h1>
          <p className="sub">
            {sheet.department} · {sheet.requestedBy} · үүсгэсэн {sheet.createdAt}
          </p>
          <p className="meta-row">
            <span className={`pill ${STATUS_CLS[sheet.statusTone] ?? "t-neutral"}`} data-testid="print-status">
              ● {sheet.statusLabel}
            </span>
            <span className="printed">Хэвлэсэн: {sheet.printedAt}</span>
          </p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="qr" src={qr} alt="" width={64} height={64} />
      </header>

      <section className="card">
        <h2>Захиалсан материал</h2>
        <table className="items" data-testid="print-items">
          <thead>
            <tr>
              <th className="c">№</th>
              <th>Материал</th>
              <th className="r">Хүссэн</th>
              <th className="c">Нэгж</th>
              <th className="r">Нэгж үнэ</th>
              <th className="r">Дүн</th>
              <th className="c">Олгох / дутуу</th>
              <th className="r">Худалдан авсан</th>
            </tr>
          </thead>
          <tbody>
            {sheet.lines.map((l) => (
              <tr key={l.no}>
                <td className="c">{l.no}</td>
                <td>{l.name}</td>
                <td className="r">{n(l.quantity, 3)}</td>
                <td className="c">{l.unit}</td>
                <td className="r">{n(l.unitPrice)}</td>
                <td className="r">{n(l.amount)}</td>
                <td className="c">{l.stock ?? "—"}</td>
                <td className="r">{l.purchased === null ? "—" : n(l.purchased, 3)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5} className="r">
                <b>Нийт дүн</b>
              </td>
              <td className="r">
                <b data-testid="print-total">{n(sheet.total)}₮</b>
              </td>
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        </table>
      </section>

      <section className="card">
        <h2>Гүйцэтгэх захирлын шийдвэр</h2>
        <p className="line" data-testid="print-decision">
          {sheet.decision}
        </p>
      </section>

      <section className="card keep">
        <h2>Баталгаажуулалтын явц</h2>
        <p className="note">
          <Shield /> <b>Цахим баталгаажуулалт:</b> хэш нь шийдвэр гаргах үеийн баримтын агуулгаас тооцсон кодын эхний 8 тэмдэгт; баримт өөрчлөгдвөл хэш өөрчлөгдөнө.
        </p>
        <table className="steps" data-testid="print-steps">
          <thead>
            <tr>
              <th>Шат</th>
              <th>Хэн</th>
              <th>Огноо, цаг</th>
              <th>Шийдвэр</th>
              <th>Хэш</th>
            </tr>
          </thead>
          <tbody>
            {sheet.steps.map((s) => {
              const pill = PILL[s.kind];
              const why = s.decision.replace(/^(Баталсан|Татгалзсан|Алгассан|Хүлээгдэж буй)[ :—-]*/, "");
              return (
                <tr key={s.stage} className={s.waiting ? "waiting" : undefined} data-testid="print-step">
                  <td>{s.stage}</td>
                  <td>
                    {s.who ?? "—"}
                    {s.position && <span className="pos">{s.position}</span>}
                  </td>
                  <td className="nowrap">{s.at ?? "—"}</td>
                  <td>
                    <span className={`pill ${pill.cls}`}>
                      {pill.mark} {pill.text}
                    </span>
                    {why && <span className="why">{why}</span>}
                  </td>
                  <td className="mono">
                    {s.hash ? (
                      <>
                        <Shield /> {s.hash}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card" data-testid="print-purchase">
        <h2>Худалдан авалт</h2>
        {!sheet.purchase.started ? (
          <p className="line">Эхлээгүй</p>
        ) : (
          <div className="buy">
            <div>
              <span>Худалдан авсан нийт</span>
              <b>{n(sheet.purchase.bought)}₮</b>
            </div>
            <div>
              <span>Баримтын нийт</span>
              <b>{sheet.purchase.receipts === null ? "—" : `${n(sheet.purchase.receipts)}₮`}</b>
            </div>
            <div>
              <span>Зөрүү</span>
              <b>{sheet.purchase.difference === null ? "—" : `${n(sheet.purchase.difference)}₮`}</b>
            </div>
            {sheet.purchase.warning && <span className="pill bad warn-pill">{sheet.purchase.warning}</span>}
          </div>
        )}
      </section>

      <section className="card" data-testid="print-attachments">
        <h2>Хавсралт</h2>
        {sheet.attachments.length === 0 ? (
          <p className="line">байхгүй</p>
        ) : (
          <>
            {shown.length > 0 && (
              <div className="thumbs">
                {shown.map((a) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={a.id} className="thumb" src={`/api/requests/${id}/attachments/${a.id}${a.hasThumb ? "?thumb=1" : ""}`} alt={a.name} />
                ))}
                {extra > 0 && <span className="more">+{extra}</span>}
              </div>
            )}
            <p className="files">
              {sheet.attachments.length} файл ({sheet.attachments.map((a) => a.name).join(", ")})
            </p>
          </>
        )}
      </section>
    </main>
  );
}

const css = (pageMark: string) => `
@page { size: A4; margin: 12mm; @bottom-right { content: ${pageMark} counter(page) "/" counter(pages); font-size: 8pt; color: #444; } }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, html.dark, body { background: #fff !important; color: #111 !important; }
body { margin: 0; font-family: Inter, Arial, sans-serif; }
.doc { background: #fff; color: #111; max-width: 186mm; margin: 0 auto; padding: 0; font-size: 9.5pt; line-height: 1.25; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px; }
.head-main { flex: 1; min-width: 0; }
h1 { font-size: 13pt; margin: 0; }
.sub { margin: 2px 0 4px; font-size: 9pt; color: #333; }
.meta-row { margin: 0; display: flex; align-items: center; gap: 10px; }
.printed { font-size: 8.5pt; color: #444; }
.qr { width: 16mm; height: 16mm; image-rendering: pixelated; flex: none; }
.card { border: 1px solid #cfd4dc; border-radius: 3mm; padding: 1.6mm 2.6mm 2mm; margin: 1.8mm 0; background: #fbfbfc; }
.card h2 { font-size: 9.5pt; font-weight: 700; margin: 0 0 1.2mm; }
.note { margin: 0 0 1.2mm; font-size: 7.5pt; color: #333; }
.shield { display: inline-block; vertical-align: -1px; color: #1d4ed8; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #aeb4bf; padding: 0.8px 3px; vertical-align: top; font-size: 8.5pt; }
th { background: #eceef2; text-align: left; font-weight: 600; }
thead { display: table-header-group; } tfoot { display: table-footer-group; }
tr { break-inside: avoid; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .nowrap { white-space: nowrap; }
.mono { font-family: ui-monospace, Consolas, monospace; font-size: 8.5pt; white-space: nowrap; }
.line { margin: 0; font-weight: 600; }
.keep { break-inside: avoid; page-break-inside: avoid; }
.steps tr.waiting td { color: #5b6270; }
.pos { display: block; font-size: 7.5pt; color: #333; }
.why { display: block; font-size: 8pt; color: #333; }
.pill { display: inline-block; border-radius: 99px; padding: 0 2.2mm; font-size: 8pt; font-weight: 600; border: 1px solid transparent; white-space: nowrap; line-height: 1.5; }
.pill.ok { background: #dcfce7; color: #14532d; border-color: #86efac; }
.pill.bad { background: #fee2e2; color: #7f1d1d; border-color: #fca5a5; }
.pill.wait { background: #eceef2; color: #4b5563; border-color: #cfd4dc; }
.pill.t-neutral { background: #eceef2; color: #374151; border-color: #cfd4dc; }
.pill.t-accent { background: #dbeafe; color: #1e3a8a; border-color: #93c5fd; }
.pill.t-success { background: #dcfce7; color: #14532d; border-color: #86efac; }
.pill.t-warning { background: #ffedd5; color: #7c2d12; border-color: #fdba74; }
.pill.t-danger { background: #fee2e2; color: #7f1d1d; border-color: #fca5a5; }
.buy { display: flex; align-items: center; gap: 6mm; flex-wrap: wrap; }
.buy div { display: flex; flex-direction: column; font-size: 8.5pt; color: #444; border-right: 1px solid #cfd4dc; padding-right: 6mm; }
.buy div b { font-size: 10pt; color: #111; }
.warn-pill { margin-left: auto; }
.thumbs { display: flex; gap: 3mm; align-items: center; margin-bottom: 1mm; }
.thumb { height: 28mm; max-width: 56mm; width: auto; object-fit: cover; border: 1px solid #cfd4dc; border-radius: 2mm; background: #fff; }
.more { font-weight: 700; font-size: 11pt; color: #374151; border: 1px dashed #9ca3af; border-radius: 2mm; padding: 2mm 3mm; }
.files { margin: 0; font-size: 9pt; color: #333; }
@media screen { .doc { padding: 12mm; box-shadow: 0 0 0 1px #ddd; margin-top: 8px; } html, body { background: #f3f4f6 !important; } }
`;
