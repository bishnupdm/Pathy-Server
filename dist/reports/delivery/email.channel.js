var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { writeLetter } from "../../common/mail/letter.js";
import { MailService } from "../../common/mail/mail.service.js";
let EmailChannel = class EmailChannel {
    mail;
    channel = "EMAIL";
    constructor(mail) {
        this.mail = mail;
    }
    available() {
        return this.mail.available();
    }
    unavailableReason() {
        if (this.available())
            return "";
        return "Email delivery is not configured for this deployment. Set SMTP_HOST and SMTP_FROM.";
    }
    async send(deliverable) {
        await this.mail.send({
            to: deliverable.destination,
            subject: `${deliverable.laboratoryName} — report ${deliverable.reportNumber}`,
            ...writeLetter({
                brand: deliverable.laboratoryName,
                heading: "Your laboratory report",
                name: deliverable.patientName,
                lines: [`Your report ${deliverable.reportNumber} is attached to this email.`],
                after: [
                    "If you have questions about these results, please discuss them with the doctor who requested them.",
                    deliverable.laboratoryName,
                ],
            }),
            attachments: [
                {
                    filename: deliverable.filename,
                    content: await deliverable.pdf(),
                    contentType: "application/pdf",
                },
            ],
        });
    }
};
EmailChannel = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [MailService])
], EmailChannel);
export { EmailChannel };
//# sourceMappingURL=email.channel.js.map