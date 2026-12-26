import { Global, Module } from "@nestjs/common";

import { MailService } from "../mail/mail.service.js";
import { AlertsService } from "./alerts.service.js";

/** Email and failure alerts. Global: the exception filter needs both. */
@Global()
@Module({ providers: [MailService, AlertsService], exports: [MailService, AlertsService] })
export class AlertsModule {}
