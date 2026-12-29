import { describe, expect, it } from "vitest";

import { readLetter, writeLetter } from "../src/common/mail/letter.js";
import type { MailService } from "../src/common/mail/mail.service.js";
import { EmailChannel } from "../src/reports/delivery/email.channel.js";

const URL = "https://lab.example/signup/finish#a-token";

describe("an email", () => {
  it("says the same in both halves, with the link alone on its line", () => {
    const { text, html } = writeLetter({
      heading: "Finish setting up Sunrise",
      name: "Asha",
      lines: ["Choose a password."],
      facts: [{ label: "Lab ID", value: "LAB12345X" }],
      action: { label: "Finish setting up", url: URL },
      after: ["The link works once."],
    });
    expect(text.split("\n")).toContain(URL);
    expect(html).toContain(`href="${URL}"`);
    for (const words of [
      "Hello Asha,",
      "Choose a password.",
      "LAB12345X",
      "The link works once.",
    ]) {
      expect(text).toContain(words);
      expect(html).toContain(words);
    }
  });

  it("shows what a stranger typed as words, never as markup", () => {
    const { html } = writeLetter({
      heading: '<img src="x">',
      name: "<b>Asha</b>",
      lines: ["<script>"],
      facts: [{ label: "Owner", value: "<a href=x>" }],
    });
    expect(html).not.toMatch(/<img|<b>|<script|<a /);
  });

  it("gets its button back after waiting as text", () => {
    const letter = {
      heading: "The plan renews",
      name: "Asha",
      lines: ["The plan runs to 1 January.", "Thank you."],
      action: { label: "Pay ₹1,180.00", url: URL },
      after: ["Ignore this if you have paid."],
    };
    expect(readLetter(letter.heading, writeLetter(letter).text)).toEqual(letter);
  });

  it("leaves what somebody typed as they typed it", () => {
    const text = "Hello Asha,\n\nNew designs.\nSee https://lab.example now.\n\nThanks";
    expect(readLetter("News", text)).toEqual({
      heading: "News",
      name: "Asha",
      lines: ["New designs.", "See https://lab.example now.", "Thanks"],
    });
  });

  it("brings a patient their report in the laboratory's name, not ours", async () => {
    const sent: { text: string; html: string; attachments: { filename: string }[] }[] = [];
    const mail = { send: (message: (typeof sent)[number]) => Promise.resolve(sent.push(message)) };
    await new EmailChannel(mail as unknown as MailService).send({
      destination: "ravi@home.test",
      patientName: "Ravi",
      reportNumber: "R2600006",
      laboratoryName: "Sunrise Diagnostics",
      pdf: () => Promise.resolve(Buffer.from("%PDF")),
      filename: "R2600006.pdf",
      link: null,
    });
    expect(sent[0]?.attachments[0]?.filename).toBe("R2600006.pdf");
    for (const half of [sent[0]?.text, sent[0]?.html]) {
      expect(half).toContain("R2600006");
      expect(half).toContain("Sunrise Diagnostics");
      expect(half).not.toContain("Pramalis");
    }
  });
});
