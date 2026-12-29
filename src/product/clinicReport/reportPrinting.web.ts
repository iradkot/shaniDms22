import {useEffect} from 'react';

const PRINT_ROOT_ID = 'clinic-report-print-root';

/**
 * The app shell clips its scroll area to the viewport, so printing it directly
 * yields one cropped page. Print a flat copy of the report instead.
 */
const PRINT_CSS = `
#${PRINT_ROOT_ID} { display: none; }
@media print {
  @page { size: A4; margin: 10mm; }
  html, body { height: auto !important; min-width: 0 !important; overflow: visible !important; background: #fff !important; }
  body > *:not(#${PRINT_ROOT_ID}) { display: none !important; }
  #${PRINT_ROOT_ID} { display: block; zoom: 0.78; }
  #${PRINT_ROOT_ID} * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #${PRINT_ROOT_ID} svg { max-width: 100%; height: auto; }
  #${PRINT_ROOT_ID} [data-testid^="clinic-report-card"], #${PRINT_ROOT_ID} [data-testid="agp-profile-chart"] { break-inside: avoid; }
  #${PRINT_ROOT_ID} [role="heading"] { break-after: avoid; }
}`;

export const printReport: (() => void) | undefined = () => window.print();

/** Covers both the button and the browser's own print command. */
export const useReportPrinting = (reportNodeId: string): void => {
  useEffect(() => {
    let root: HTMLElement | undefined;
    let style: HTMLStyleElement | undefined;
    const cleanUp = () => {
      root?.remove();
      style?.remove();
      root = undefined;
      style = undefined;
    };
    const prepare = () => {
      cleanUp();
      const report = document.getElementById(reportNodeId);
      if (!report) {
        return;
      }
      const copy = report.cloneNode(true) as HTMLElement;
      copy.removeAttribute('id');
      root = document.createElement('div');
      root.id = PRINT_ROOT_ID;
      root.appendChild(copy);
      style = document.createElement('style');
      style.textContent = PRINT_CSS;
      document.head.appendChild(style);
      document.body.appendChild(root);
    };
    window.addEventListener('beforeprint', prepare);
    window.addEventListener('afterprint', cleanUp);
    return () => {
      window.removeEventListener('beforeprint', prepare);
      window.removeEventListener('afterprint', cleanUp);
      cleanUp();
    };
  }, [reportNodeId]);
};
