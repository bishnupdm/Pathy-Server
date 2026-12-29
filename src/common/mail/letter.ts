import { escapeHtml } from "../escape-html.js";

/** The product's name, as `labman-web/src/config/app.ts` has it. */
const BRAND = "Pramalis";

/** The web app's colours (`globals.css`). An email can read no stylesheet. */
const PRIMARY = "#1d4e89";
const INK = "#2f3742";
const INK_SECONDARY = "#525b68";
const BORDER = "#dde4ed";
const CANVAS = "#f4f6fb";
const FONT = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export interface Letter {
  readonly heading: string;
  /** Whose email it is. A patient hears from their laboratory, not from us. */
  readonly brand?: string;
  /** Who it is to. Left out when it goes to several people. */
  readonly name?: string | null;
  readonly lines: readonly string[];
  /** The one thing to press. */
  readonly action?: { readonly label: string; readonly url: string } | undefined;
  /** Things to look up or copy, each with its name. */
  readonly facts?: readonly { readonly label: string; readonly value: string }[];
  /** Said quietly, below the button. */
  readonly after?: readonly string[];
}

/**
 * One email, as the two halves of the same message: a page with a button, and
 * the plain text for whoever cannot or will not show one.
 *
 * Tables and inline styles, because Outlook and Gmail honour little else, and no
 * picture, because most mailboxes hide those until asked. Everything is escaped:
 * a laboratory's name is whatever a stranger typed into the signup form.
 */
export function writeLetter(letter: Letter): { text: string; html: string } {
  return { text: textOf(letter), html: htmlOf(letter) };
}

/**
 * A letter again, from a subject and the text `writeLetter` made of it.
 *
 * An email that waits in a table is kept as its text alone, and gets its page as
 * it is sent. A name and a button are found where `textOf` puts them; anything
 * else, such as what an operator typed, is simply its lines.
 */
export function readLetter(heading: string, text: string): Letter {
  const parts = text.split(/\n\s*\n/).filter((part) => part.trim() !== "");
  const name = /^Hello (.+),$/.exec(parts[0]?.trim() ?? "")?.[1];
  if (name !== undefined) parts.shift();

  const at = parts.findIndex((part) => LINK.test(part));
  const [, label = "", url = ""] = LINK.exec(parts[at] ?? "") ?? [];
  const linesOf = (some: string[]) => some.flatMap((part) => part.split("\n"));
  return {
    heading,
    ...(name === undefined ? {} : { name }),
    lines: linesOf(at < 0 ? parts : parts.slice(0, at)),
    ...(at < 0 ? {} : { action: { label, url }, after: linesOf(parts.slice(at + 1)) }),
  };
}

/** A button as text: what it says, and its address on the next line. */
const LINK = /^([^\n]{1,60}):\n(https?:\/\/\S+)$/;

const helloTo = ({ name }: Letter): string | null => (name ? `Hello ${name},` : null);

function textOf(letter: Letter): string {
  const hello = helloTo(letter);
  const { action, facts = [], after = [] } = letter;
  return [
    hello === null ? [] : [hello],
    letter.lines,
    facts.map(({ label, value }) => `${label}: ${value}`),
    // The address has its line to itself, so nothing after it joins the link.
    action ? [`${action.label}:`, action.url] : [],
    after,
  ]
    .filter((part) => part.length > 0)
    .map((part) => part.join("\n"))
    .join("\n\n");
}

function htmlOf(letter: Letter): string {
  const hello = helloTo(letter);
  const { action, facts = [], after = [] } = letter;
  const say = (words: string, style: string) =>
    `<p style="margin:0 0 12px;${style}">${escapeHtml(words)}</p>`;
  const body = `font-size:16px;line-height:25px;color:${INK}`;
  const quiet = `font-size:13px;line-height:20px;color:${INK_SECONDARY}`;

  const factRows = facts
    .map(
      ({ label, value }, index) =>
        `<tr><td style="padding:12px 16px;${index === 0 ? "" : `border-top:1px solid ${BORDER};`}` +
        `font-size:15px;line-height:22px;color:${INK}">` +
        `<span style="display:block;font-size:13px;color:${INK_SECONDARY}">${escapeHtml(label)}</span>` +
        `<strong>${escapeHtml(value)}</strong></td></tr>`,
    )
    .join("");
  const factTable =
    factRows === ""
      ? ""
      : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 0;border:1px solid ${BORDER};border-radius:12px;border-collapse:separate">${factRows}</table>`;

  const url = action ? escapeHtml(action.url) : "";
  const button = action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 0"><tr>` +
      `<td bgcolor="${PRIMARY}" style="border-radius:12px">` +
      `<a href="${url}" style="display:inline-block;padding:15px 28px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(action.label)}</a>` +
      `</td></tr></table>`
    : "";
  const spare = action
    ? `<p style="margin:0;${quiet}">If the button does not work, copy this into your browser:<br>` +
      `<a href="${url}" style="color:${PRIMARY};word-break:break-all">${url}</a></p>`
    : "";
  const foot =
    after.length > 0 || spare !== ""
      ? `<tr><td style="padding:24px 32px 28px;border-top:1px solid ${BORDER}">${after.map((line) => say(line, quiet)).join("")}${spare}</td></tr>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light">
<title>${escapeHtml(letter.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${CANVAS}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(letter.lines[0] ?? "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${CANVAS}">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border:1px solid ${BORDER};border-radius:16px;border-collapse:separate;overflow:hidden;text-align:left;${FONT}">
<tr><td bgcolor="${PRIMARY}" style="padding:20px 32px;font-size:18px;line-height:24px;font-weight:700;color:#ffffff">${escapeHtml(letter.brand ?? BRAND)}</td></tr>
<tr><td style="padding:32px 32px 32px">
<h1 style="margin:0 0 20px;font-size:26px;line-height:33px;font-weight:700;color:${INK}">${escapeHtml(letter.heading)}</h1>
${hello === null ? "" : say(hello, body)}
${letter.lines.map((line) => say(line, body)).join("\n")}
${factTable}${button}
</td></tr>
${foot}
</table>
</td></tr>
</table>
</body>
</html>`;
}
