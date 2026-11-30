"use client";

import { useEffect } from "react";

// Opens the print dialog once the sheet is on screen (the order page's "Хэвлэх" button opens this page with ?auto=1 in a new tab).
export function AutoPrint() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 500);
    return () => clearTimeout(t);
  }, []);
  return null;
}
