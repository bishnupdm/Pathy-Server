var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var EmailChannel_1;
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
let EmailChannel = EmailChannel_1 = class EmailChannel {
    channel = "EMAIL";
    logger = new Logger(EmailChannel_1.name);
    config;
    transporter = null;
    constructor(config) {
        this.config = config.getOrThrow(APP_CONFIG_KEY).delivery.smtp;
    }
    available() {
        return this.config.host !== "" && this.config.from !== "";
    }
    unavailableReason() {
        if (this.available())
            return "";
        return "Email delivery is not configured for this deployment. Set SMTP_HOST and SMTP_FROM.";
    }
    async send(deliverable) {
        const transporter = await this.transport();
        await transporter.sendMail({
            from: this.config.from,
            to: deliverable.destination,
            subject: `${deliverable.laboratoryName} — report ${deliverable.reportNumber}`,
            text: [
                `Dear ${deliverable.patientName},`,
                "",
                `Your laboratory report ${deliverable.reportNumber} is attached.`,
                "",
                "If you have questions about these results, please discuss them with",
                "the doctor who requested them.",
                "",
                deliverable.laboratoryName,
            ].join("\n"),
            attachments: [
                {
                    filename: deliverable.filename,
                    content: deliverable.pdf,
                    contentType: "application/pdf",
                },
            ],
        });
    }
    async transport() {
        if (this.transporter !== null)
            return this.transporter;
        const nodemailer = await import("nodemailer");
        this.transporter = nodemailer.createTransport({
            host: this.config.host,
            port: this.config.port,
            secure: this.config.secure,
            ...(this.config.username === ""
                ? {}
                : { auth: { user: this.config.username, pass: this.config.password } }),
        });
        this.logger.log(`SMTP transport ready for ${this.config.host}:${String(this.config.port)}`);
        return this.transporter;
    }
};
EmailChannel = EmailChannel_1 = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [ConfigService])
], EmailChannel);
export { EmailChannel };
//# sourceMappingURL=email.channel.js.map