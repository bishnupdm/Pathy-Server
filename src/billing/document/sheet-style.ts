/**
 * What a bill and a receipt set alike: the number and its barcode, and who it
 * is for. The browser's copy is the `.bill-identity` to `.bill-facts` rules in
 * `globals.css`.
 */
export const SHEET_STYLE = `
  .identity {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: 6mm; margin-top: 3mm; padding-top: 2.5mm;
    border-top: 0.2mm solid var(--doc-rule, #111111);
  }
  /* Out by its own white edge, so the bars start where the text does. */
  .barcode { display: block; width: 46mm; height: 10mm; margin-left: -2.1mm; }
  .stamp, .facts dl, .details {
    display: grid; align-items: baseline; margin: 0; gap: 0.3mm 4mm;
    line-height: 1.3;
  }
  .stamp { grid-template-columns: auto auto; margin-left: auto; }
  .facts { margin-top: 2.5mm; }
  .facts dl { grid-template-columns: auto 1fr auto 1fr; }
  .stamp div, .facts dl div, .details div { display: contents; }
  .stamp dt, .facts dt, .details dt {
    margin: 0; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.05em;
    color: var(--doc-secondary, #666666);
  }
  .stamp dd, .facts dd, .details dd { margin: 0; font-weight: 600; }
  .stamp dd { white-space: nowrap; font-variant-numeric: tabular-nums; }
`;
