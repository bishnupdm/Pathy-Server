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
import { ConfigService } from "@nestjs/config";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
const REQUEST_TIMEOUT_MS = 15_000;
let WhatsAppChannel = class WhatsAppChannel {
    channel = "WHATSAPP";
    config;
    constructor(config) {
        this.config = config.getOrThrow(APP_CONFIG_KEY).delivery.whatsapp;
    }
    available() {
        return (this.config.phoneNumberId !== "" &&
            this.config.accessToken !== "" &&
            this.config.templateName !== "");
    }
    unavailableReason() {
        if (this.available())
            return "";
        return ("WhatsApp delivery is not configured for this deployment. Set " +
            "WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN and WHATSAPP_TEMPLATE_NAME.");
    }
    async send(deliverable) {
        if (deliverable.link === null) {
            throw new Error("A WhatsApp delivery needs a link, and none was minted for it.");
        }
        const response = await fetch(`${this.config.apiBaseUrl}/${this.config.phoneNumberId}/messages`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${this.config.accessToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                messaging_product: "whatsapp",
                to: deliverable.destination,
                type: "template",
                template: {
                    name: this.config.templateName,
                    language: { code: this.config.templateLanguage },
                    components: [
                        {
                            type: "body",
                            parameters: [
                                { type: "text", text: deliverable.patientName },
                                { type: "text", text: deliverable.reportNumber },
                                { type: "text", text: deliverable.link },
                            ],
                        },
                    ],
                },
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.ok)
            return;
        const detail = (await response.text().catch(() => "")).slice(0, 500);
        throw new Error(`WhatsApp refused the message (${String(response.status)})${detail === "" ? "" : `: ${detail}`}`);
    }
};
WhatsAppChannel = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [ConfigService])
], WhatsAppChannel);
export { WhatsAppChannel };
//# sourceMappingURL=whatsapp.channel.js.map