import { BadRequestException, ConflictException } from "@nestjs/common";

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
 * The tests somebody has to put right before they can go on a bill: one that
 * `needsSpecimenConfiguration`, and one with no price, which would be billed at
 * nothing. The list's filter and the Getting started guide both ask it here.
 *
 * The first half is `needsSpecimenConfiguration` again, for a query to use.
 * They stay side by side, and `test/master-data.spec.ts` holds this one.
 */
export function needsAttention(alias: string): string {
  return `(${alias}.price = 0 OR (${alias}.requiresSpecimen AND ${alias}.sampleTypeId IS NULL))`;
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

// --------------------------------------------------------------- stating it

/**
 * Refuse a write that states a test's specimen configuration incompletely.
 *
 * ## Why this is not simply "sample type is mandatory"
 *
 * The misconfigured state — `requires_specimen = true` with no
 * `sample_type_id` — has to stay *representable*. It is what the
 * `requires_specimen` migration deliberately left every existing row in,
 * because a migration cannot know which tests genuinely need no tube; and a
 * blanket write-time refusal would make a broken test uneditable, so
 * correcting its price or its name would be impossible until somebody had
 * already fixed the very thing they opened the drawer to fix.
 *
 * So the rule is narrower and about the *request*: a caller who says
 * anything at all about the specimen — `requiresSpecimen`, `sampleTypeId`
 * or `containerId` — has to say something orderable. A request that mentions
 * none of the three is about other fields and is left alone.
 *
 * That is exactly the gate the test-master drawer needs. It posts all three
 * fields on every save, so configuring a test through the UI cannot store a
 * combination the order screen will refuse — while `POST /tests {name,
 * code}`, which states nothing about specimens, still creates a test the way
 * it always has.
 *
 * `TestImportService` applies the same rule to a file, in its own validation
 * pass, because it reports every bad line at once rather than throwing on
 * the first.
 *
 * 400 rather than the 409 `assertSpecimenConfigured` raises: there the
 * stored catalogue is at fault and the caller did nothing wrong, whereas
 * here the caller is submitting the incomplete pair.
 */
export function assertSpecimenStated(resulting: {
  name: string;
  requiresSpecimen: boolean;
  sampleTypeId: string | null;
}): void {
  if (!needsSpecimenConfiguration(resulting)) return;

  throw new BadRequestException({
    code: ApiErrorCode.VALIDATION_FAILED,
    message:
      `"${resulting.name}" is set to need a specimen, so it has to name which specimen type ` +
      "is collected. Choose a specimen type, or set “needs a specimen” to no if this test " +
      "needs none. Stored as it is, the test could not be ordered.",
  });
}

// -------------------------------------------------------- grouping into tubes

/** The two columns that decide which tube a test is drawn into. */
export interface SpecimenCollectable {
  sampleTypeId: string | null;
  containerId: string | null;
}

/** One specimen, and the tests it will carry. */
export interface CollectionGroup<T> {
  sampleTypeId: string;
  /** The container every member is drawn into; null when none of them names one. */
  containerId: string | null;
  /** The members, in the order they were given. */
  members: T[];
}

/**
 * Which specimens a set of tests needs — **the one grouping rule**.
 *
 * `SamplesService.planForOrder` calls this, and the browser's
 * `specimen-plan.tsx` mirrors it so a receptionist is shown the tubes the
 * server will actually plan. Both quote this comment rather than paraphrase
 * it, because a preview that disagreed with the planner would have somebody
 * tell a patient about a draw that never happens.
 *
 * ## Sample type alone is not the key
 *
 * It used to be, and that was wrong in one direction that matters: two
 * tests naming the same specimen type but **different containers** were
 * merged into a single tube carrying whichever container the first of them
 * happened to name. A citrate coagulation tube and an EDTA haematology tube
 * are both "whole blood"; drawn into one tube, one of the two tests cannot
 * be run, and nothing downstream says so — the sample looks planned, gets a
 * barcode, gets collected and gets received.
 *
 * So the key is the pair: **one specimen per distinct
 * `(sample_type_id, container_id)`**.
 *
 * ## A null container is "unspecified", not "a different tube"
 *
 * Keying strictly on the pair would over-draw in the ordinary case, where
 * only some of a laboratory's tests have had a container configured: one
 * serum test naming a gold-top and another naming nothing would produce two
 * serum tubes, which is not what anybody means.
 *
 * A null container therefore **joins the named container of its sample
 * type, when that type asks for exactly one**. Where the type asks for two
 * or more different containers there is no longer an obvious tube to put an
 * unspecified test in, so it gets its own group and the laboratory can see
 * that it needs configuring. That is the same choice the old `??=` was
 * reaching for — a null does not win over a real value — without the merge
 * of two real values that `??=` also performed silently.
 *
 * Tests whose sample type is null are not grouped at all. Whether that is a
 * configured "needs no specimen" or a misconfiguration is
 * `needsSpecimenConfiguration`'s question, asked before this is ever
 * reached.
 *
 * Groups come back in first-appearance order, and so do the members within
 * each, so a screen lists tubes and tests in the order somebody built the
 * order.
 */
export function groupForCollection<T extends SpecimenCollectable>(
  tests: readonly T[],
): CollectionGroup<T>[] {
  interface Member {
    test: T;
    at: number;
  }

  /** Per sample type: the distinct named containers, and the unspecified ones. */
  const byType = new Map<string, { named: Map<string, Member[]>; unspecified: Member[] }>();

  tests.forEach((test, at) => {
    if (test.sampleTypeId === null) return;

    let bucket = byType.get(test.sampleTypeId);
    if (bucket === undefined) {
      bucket = { named: new Map(), unspecified: [] };
      byType.set(test.sampleTypeId, bucket);
    }

    if (test.containerId === null) {
      bucket.unspecified.push({ test, at });
      return;
    }

    const named = bucket.named.get(test.containerId);
    if (named === undefined) bucket.named.set(test.containerId, [{ test, at }]);
    else named.push({ test, at });
  });

  const groups: { sampleTypeId: string; containerId: string | null; members: Member[] }[] = [];

  for (const [sampleTypeId, bucket] of byType) {
    const named = [...bucket.named];

    // Exactly one container named for this type: the unspecified tests join
    // it rather than demanding a second draw.
    if (named.length === 1 && bucket.unspecified.length > 0) {
      const [containerId, members] = named[0] as [string, Member[]];
      groups.push({ sampleTypeId, containerId, members: [...members, ...bucket.unspecified] });
      continue;
    }

    for (const [containerId, members] of named) {
      groups.push({ sampleTypeId, containerId, members });
    }

    // Two or more named containers, or none: the unspecified tests are their
    // own tube, because there is no single one to absorb them into.
    if (bucket.unspecified.length > 0) {
      groups.push({ sampleTypeId, containerId: null, members: bucket.unspecified });
    }
  }

  const first = (members: readonly Member[]) => Math.min(...members.map((member) => member.at));

  return groups
    .sort((a, b) => first(a.members) - first(b.members))
    .map((group) => ({
      sampleTypeId: group.sampleTypeId,
      containerId: group.containerId,
      members: [...group.members].sort((a, b) => a.at - b.at).map((member) => member.test),
    }));
}
