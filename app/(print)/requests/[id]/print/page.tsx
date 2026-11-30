import { getServerSession } from "next-auth";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isRequestHiddenFrom, visibilitySelect } from "@/lib/request-visibility";
import { loadRequestPrint } from "@/lib/request-print";
import { AutoPrint } from "./AutoPrint";

export const dynamic = "force-dynamic";

const n = (v: number | null, digits = 2) => (v === null ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(v).replace(/,/g, " "));

// One order = one A4 page: no navigation, no buttons, no pictures. As visible as the request itself (the same rule as the order page).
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

  return (
    <main className="doc" data-testid="print-doc">
      <style>{CSS}</style>
      {auto && <AutoPrint />}
      <header className="head">
        <div className="head-main">
          <div className="title-row">
            <h1 data-testid="print-title">УБ БҮК ХК · Материалын захиалга №{sheet.requestNumber}</h1>
            <span className="status">{sheet.statusLabel}</span>
            <span className="printed">Хэвлэсэн: {sheet.printedAt}</span>
          </div>
          <p className="sub">
            {sheet.department} · {sheet.requestedBy} · үүсгэсэн {sheet.createdAt}
          </p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="qr" src={qr} alt="" width={64} height={64} />
      </header>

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

      <p className="line" data-testid="print-decision">
        <b>Гүйцэтгэх захирлын шийдвэр:</b> {sheet.decision}
      </p>

      <section className="keep">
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
            {sheet.steps.map((s) => (
              <tr key={s.stage} className={s.waiting ? "waiting" : undefined} data-testid="print-step">
                <td>{s.stage}</td>
                <td>
                  {s.who ?? "—"}
                  {s.position && <span className="pos">{s.position}</span>}
                </td>
                <td className="nowrap">{s.at ?? "—"}</td>
                <td>{s.decision}</td>
                <td className="mono">{s.hash ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="line" data-testid="print-purchase">
        {sheet.purchase.text}
        {sheet.purchase.warning && <b className="warn"> · {sheet.purchase.warning}</b>}
      </p>
      <p className="line" data-testid="print-attachments">
        <b>Хавсралт:</b> {sheet.attachments.length === 0 ? "байхгүй" : `${sheet.attachments.length} файл (${sheet.attachments.join(", ")})`}
      </p>
      <footer className="foot">Систем дэх дугаар: {sheet.requestId}</footer>
    </main>
  );
}

const CSS = `
@page { size: A4; margin: 12mm; @bottom-right { content: "Хуудас " counter(page) " / " counter(pages); font-size: 8pt; color: #444; } }
html, html.dark, body { background: #fff !important; color: #000 !important; }
body { margin: 0; font-family: Inter, Arial, sans-serif; }
.doc { background: #fff; color: #000; max-width: 186mm; margin: 0 auto; padding: 6mm 0; font-size: 9.5pt; line-height: 1.3; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 6px; }
.head-main { flex: 1; min-width: 0; }
.title-row { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
h1 { font-size: 12pt; margin: 0; }
.status { font-weight: 600; } .printed { margin-left: auto; margin-right: 10px; font-size: 8.5pt; color: #333; white-space: nowrap; }
.sub { margin: 2px 0 0; font-size: 9pt; color: #222; }
.qr { width: 16mm; height: 16mm; image-rendering: pixelated; flex: none; }
table { width: 100%; border-collapse: collapse; margin: 4px 0; }
th, td { border: 1px solid #000; padding: 2px 4px; vertical-align: top; font-size: 9pt; }
th { background: #eee; text-align: left; font-weight: 600; }
thead { display: table-header-group; } tfoot { display: table-footer-group; }
tr { break-inside: avoid; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .nowrap { white-space: nowrap; } .mono { font-family: ui-monospace, Consolas, monospace; font-size: 8.5pt; }
.line { margin: 5px 0; font-size: 9.5pt; }
.warn { color: #000; text-decoration: underline; }
.keep { break-inside: avoid; page-break-inside: avoid; }
.steps tr.waiting td { color: #666; }
.pos { display: block; font-size: 8pt; color: #333; }
.foot { margin-top: 6px; font-size: 8pt; color: #444; }
@media screen { .doc { box-shadow: 0 0 0 1px #ddd; margin-top: 8px; padding: 12mm; } html, body { background: #f3f4f6 !important; } .doc { background: #fff; } }
`;
