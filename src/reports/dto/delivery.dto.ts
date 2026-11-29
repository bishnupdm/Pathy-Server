import { IsBoolean, IsIn, IsOptional, IsUUID } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { DELIVERY_CHANNELS, DELIVERY_STATUSES } from "../../database/entities/status.js";
import type { DeliveryChannel, DeliveryStatus } from "../../database/entities/status.js";

/**
 * Sending a released report (docs/PHASES.md Phase 12.3).
 *
 * The channel is the whole payload. **The destination is not accepted** — it
 * is read from the patient's record and snapshotted onto the delivery, for
 * the same reason a report inherits its branch from the order rather than
 * being told one: a request that could name where a medical record goes is a
 * request that could send it anywhere.
 */
export class CreateDeliveryDto {
  @IsIn([...DELIVERY_CHANNELS]) channel!: DeliveryChannel;
}

/**
 * Recording whether a patient has agreed to a channel.
 *
 * `granted: false` is a real answer and is stored as one — it is not the
 * same as never having asked, which is the absence of a row.
 */
export class SetConsentDto {
  @IsIn([...DELIVERY_CHANNELS]) channel!: DeliveryChannel;

  @IsBoolean() granted!: boolean;
}

/**
 * The delivery list — what the screen watching for failures reads.
 *
 * `status` is the API's filter, not the screen's: narrowing a page in the
 * browser would leave the row count describing a different set from the rows.
 */
export class DeliveryQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional() @IsIn([...DELIVERY_STATUSES, "ALL"]) status?: DeliveryStatus | "ALL";

  @IsOptional() @IsIn([...DELIVERY_CHANNELS]) channel?: DeliveryChannel;
}
