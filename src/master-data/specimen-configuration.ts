import { ConflictException } from "@nestjs/common";

import { ApiErrorCode } from "../common/http/api-error-code.js";

/**
 * Whether a test's specimen configuration is complete enough to order.
 *
 * ## One definition, because three callers ask
 *
 * `OrdersService.resolveLines` refuses an order containing an unconfigured
 * test, `SamplesService.planForOrder` refuses to plan one, and
 * `ResultLifecycleService.blockedReason` refuses to open an entry sheet for
 * one. Those three refusals have to agree about what "unconfigured" means,
 * and the way the schema used to express it — a null `sample_type_id` —
 * meant two different things at once (see the `requires_specimen`
 * migration). So the predicate lives here and nowhere else.
 *
 * Anything new that needs to know whether a test can be ordered asks this
 * rather than reading the two columns itself.
 */

/** The shape the predicate needs — so a projection can be passed, not only an entity. */
export interface SpecimenConfigurable {
  name: string;
  requiresSpecimen: boolean;
  sampleTypeId: string | null;
}

/**
 * True when this test needs a specimen and nobody has said which.
 *
 * Deliberately **not** `sampleTypeId === null`: a test with
 * `requiresSpecimen = false` has no specimen by design, and that is a
 * configured state rather than a missing one.
 */
export function needsSpecimenConfiguration(test: SpecimenConfigurable): boolean {
  return test.requiresSpecimen && test.sampleTypeId === null;
}

/**
 * Refuse, naming every test that has to be configured first.
 *
 * 409 rather than 400: the request is well formed and the caller has done
 * nothing wrong — the catalogue is in a state that cannot be ordered
 * against, which is a conflict with stored data (docs/API.md). The message
 * names the tests because the person reading it is at a counter with a
 * patient and needs to know what to tell them, and the fix — configure a
 * specimen type — is somebody else's job on another screen.
 *
 * Duplicates are collapsed: a test can arrive both on its own and inside a
 * package, and naming it twice would read as two different problems.
 */
export function assertSpecimenConfigured(unconfigured: readonly SpecimenConfigurable[]): void {
  if (unconfigured.length === 0) return;

  const names = [...new Set(unconfigured.map((test) => test.name))].sort((a, b) =>
    a.localeCompare(b),
  );

  throw new ConflictException({
    code: ApiErrorCode.CONFLICT,
    message:
      `${names.length === 1 ? "This test needs" : "These tests need"} a specimen type before ` +
      `${names.length === 1 ? "it" : "they"} can be ordered: ${names.join(", ")}. ` +
      "Set one on each test under Master data → Tests, or mark the test as needing no specimen. " +
      "Ordering was refused rather than planning no specimen for it.",
  });
}
