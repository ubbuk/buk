import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { AUTH_DIR } from "./global-setup";

// Light горимд хуудас бүр цайвар байх ёстой: ≥ 200×100px харагдах элементийн дэвсгэр luminance < 0.4 бол унана.
// Dark горимд зөвхөн «бараан хэвээр» гэдгийг (body-ийн дэвсгэр бараан) шалгана. Зөвхөн унших.
test.use({ storageState: path.join(AUTH_DIR, "admin.json") });

const PAGES: [string, string][] = [
  ["dashboard", "/dashboard"],
  ["requests", "/requests"],
  ["requests-new", "/requests/new"],
  ["approvals", "/approvals"],
  ["procurement", "/procurement"],
  ["warehouse", "/warehouse"],
  ["warehouses", "/warehouses"],
  ["reports", "/reports"],
  ["archive", "/archive"],
  ["accounting", "/accounting"],
  ["foreign-trade", "/foreign-trade"],
  ["finance-products", "/finance/products"],
  ["finance-stock", "/finance/stock"],
  ["finance-sales", "/finance/sales"],
  ["finance-usage", "/finance/usage"],
  ["finance-receivables", "/finance/receivables"],
  ["finance-expenses", "/finance/expenses"],
  ["finance-cash", "/finance/cash"],
  ["finance-production", "/finance/production"],
  ["finance-payroll", "/finance/payroll"],
  ["onec", "/onec"],
  ["admin", "/admin"],
  ["admin-audit", "/admin/audit"],
  ["admin-cash-accounts", "/admin/cash-accounts"],
  ["admin-cash-rules", "/admin/cash-rules"],
  ["admin-expense-rules", "/admin/expense-rules"],
  ["admin-monitoring", "/admin/monitoring"],
  ["admin-time-machine", "/admin/monitoring/time-machine"],
  ["settings", "/settings"],
  ["profile", "/profile"],
];

type Theme = "light" | "dark";

/** Апп үргэлж dark-аар эхэлдэг (layout-ийн скрипт); light-д шилжихдээ жинхэнэ товчийг дарна, товч байхгүй хуудсанд (login) классыг авна. */
async function setTheme(page: Page, theme: Theme) {
  if (theme === "dark") return;
  const toggle = page.getByRole("button", { name: "Өдрийн горимд шилжих" }).first();
  if (await toggle.isVisible().catch(() => false)) await toggle.click();
  else await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.waitForTimeout(700);
}

/** Үр дүнтэй дэвсгэр (gradient/зураг бол хамгийн бараан өнгөний ойролцоо) luminance-ийг тооцоолж бараан том элементүүдийг буцаана. */
export async function darkSurfaces(page: Page) {
  return page.evaluate(() => {
    const lum = (r: number, g: number, b: number) => {
      const f = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const parse = (s: string): [number, number, number, number] | null => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
      if (el.closest("canvas")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 100) continue;
      // харагдах хэсэг (viewport-той огтлолцол) хангалттай биш бол алгасна
      const visW = Math.min(r.right, vw) - Math.max(r.left, 0);
      const visH = Math.min(r.bottom, vh * 4) - Math.max(r.top, 0);
      if (visW < 200 || visH < 100) continue;
      // өнгө бүрийг цагаан дээр alpha-аар найруулж luminance-ийг тооцно (зөөлөн тод өнгөт давхарга бараан биш)
      const over = (c: [number, number, number, number]) => lum(c[0] * c[3] + 255 * (1 - c[3]), c[1] * c[3] + 255 * (1 - c[3]), c[2] * c[3] + 255 * (1 - c[3]));
      const layers: number[] = [];
      const bg = parse(cs.backgroundColor);
      if (bg && bg[3] > 0.5) layers.push(over(bg));
      if (cs.backgroundImage !== "none") {
        // зураг (url) нь шөнийн зураг зэрэг зориудын агуулга тул алгасна
        if (cs.backgroundImage.includes("url(")) continue;
        for (const layer of cs.backgroundImage.split(/,\s(?=(?:repeating-)?(?:linear|radial|conic)-gradient)/)) {
          const stops = Array.from(layer.matchAll(/rgba?\([^)]+\)/g)).map((m) => parse(m[0])).filter(Boolean) as [number, number, number, number][];
          if (!stops.length || stops.every((c) => c[3] < 0.5)) continue;
          layers.push(stops.reduce((sum, c) => sum + over(c), 0) / stops.length);
        }
      }
      // canvas/img/video бол агуулга, дэвсгэр биш
      if (["IMG", "VIDEO", "CANVAS", "SVG"].includes(el.tagName.toUpperCase())) continue;
      const bad = layers.some((l) => l < 0.4);
      if (bad) {
        const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 5).join(".") : "";
        out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${cls} ${Math.round(r.width)}x${Math.round(r.height)} bg=${cs.backgroundColor} img=${cs.backgroundImage.slice(0, 80)}`);
      }
    }
    return out.slice(0, 25);
  });
}

for (const mobile of [false, true]) {
  for (const [name, url] of PAGES) {
    test(`light ${name} ${mobile ? "@390" : "@desktop"}`, async ({ page }) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await setTheme(page, "light");
      expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false);
      const dark = await darkSurfaces(page);
      expect(dark, dark.join("\n")).toEqual([]);
    });
  }
}

// login хуудас нэвтрээгүй, light горимд
test.describe("login", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const mobile of [false, true]) {
    test(`light login ${mobile ? "@390" : "@desktop"}`, async ({ page }) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1500);
      await setTheme(page, "light");
      const dark = await darkSurfaces(page);
      expect(dark, dark.join("\n")).toEqual([]);
    });
  }
});

// dark горим: одоогийн харагдах байдал хэвээр (body-ийн дэвсгэр бараан)
for (const [name, url] of [PAGES[0], PAGES[10], PAGES[18]]) {
  test(`dark ${name} stays dark`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const l = await page.evaluate(() => {
      const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
      return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
    });
    expect(l).toBeLessThan(0.2);
  });
}
