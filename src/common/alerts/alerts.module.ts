import { Global, Module } from "@nestjs/common";

import { MailService } from "../mail/mail.service.js";
import { AlertsService } from "./alerts.service.js";
import { ErrorListService } from "./error-list.service.js";

/** Email, failure alerts and the list of failures. The exception filter needs all three. */
@Global()
@Module({
  providers: [MailService, AlertsService, ErrorListService],
  exports: [MailService, AlertsService, ErrorListService],
})
export class AlertsModule {}
