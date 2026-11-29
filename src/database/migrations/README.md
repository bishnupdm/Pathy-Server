# Migrations

Every schema change is a migration. `synchronize` is permanently false and
`migrationsRun` is false, so no deployment alters the schema on boot
(`docs/DATABASE.md` §2, §45).

```bash
npm run migration:show      # what is applied, what is pending
npm run migration:run       # apply pending migrations
npm run migration:revert    # roll back the most recent one
```

## Migrations are written by hand

`migration:generate` compares entity metadata to the live schema. Two things
in this schema are invisible to that comparison, so generated output must be
**reviewed and corrected**, never applied blindly:

**1. Composite foreign keys.** `docs/DATABASE.md` §40 requires the database
itself to prevent cross-tenant references. Every tenant-owned parent carries
`UNIQUE (id, tenant_id)`, and every tenant-owned child keys on
`(parent_id, tenant_id)`:

```sql
CONSTRAINT "fk_tests_department" FOREIGN KEY ("department_id", "tenant_id")
  REFERENCES "departments" ("id", "tenant_id") ON DELETE RESTRICT
```

PostgreSQL then rejects a test that points at another tenant's department.
Entity decorators cannot express this, so `migration:generate` will propose
replacing these with single-column keys. It is wrong — keep the composite form.

**2. CHECK constraints** for status sets and value sanity. Status columns are
`varchar` + CHECK rather than native `ENUM` types, because a CHECK is
replaced in one reversible migration while enum values cannot be dropped or
renamed without rebuilding the type (see `../entities/status.ts`).

## Deviations from docs/DATABASE.md

Both are recorded here because they are departures from the written column
lists, made to satisfy other requirements in the same documents:

- **`package_tests.tenant_id`** — §16 lists only `id`, `package_id`,
  `test_id`. Both parents are tenant-owned, so without `tenant_id` nothing
  stops one tenant's package being linked to another tenant's test. §7 allows
  omitting `tenant_id` only where scope is "inherited safely through another
  parent", and two independent single-column keys are not safe inheritance.
  The same reasoning applies to `membership_roles` and `branch_memberships`.

- **`test_parameter_options` columns are inferred.** The table is required by
  §7 and `docs/PHASES.md` §8, but no document defines its columns. The shape
  used — `value`, `label`, `display_order` — follows from its only stated
  purpose: constraining a parameter whose `data_type` is `OPTION`. **Confirm
  this before Phase 6 builds master-data CRUD on it.**

Phase 7 adds three more:

- **`number_counters` is not in the document at all.** §37 requires business
  identifiers to be server-assigned but does not say where the next one is
  kept. A counter row per `(tenant, scope, scope_key, period)` is the
  smallest thing that satisfies it: a PostgreSQL sequence is global to the
  database, while these counters are per tenant and, for visits, per branch —
  which would mean creating sequences at runtime. It is the one table with a
  composite primary key and no `id`, because the natural key _is_ the
  identity and a surrogate one would only invite two rows for one counter.

- **`patients.last_name` is nullable.** §17 lists it without qualification.
  A great many people are recorded under a single name, and requiring a
  surname would have staff type a placeholder into a field that duplicate
  detection then compares against.

- **`visits.notes`** is not in the §18 column list. Visit creation is meant
  to capture what reception is told — "fasting since 8pm" — and the
  alternative is that it goes somewhere worse.

Phase 8 adds two more, both in `order_items`:

- **`order_items.net_amount` is a generated column** —
  `GENERATED ALWAYS AS (price - discount) STORED`. §20 lists it as an
  ordinary column. Making the database compute it is what stops the three
  figures drifting apart: the application cannot write it, so no partial
  update and no stale client total can put them out of step. `migration:generate`
  will propose demoting it to a plain column; that is wrong.

- **`order_items.tenant_id`** is not in the §20 column list, for the same
  reason `package_tests` carries one: the order, the test and the package are
  all tenant-owned, and without it the table cannot declare composite foreign
  keys to any of them.

Phase 9 adds four more, in `invoices` and `payments`:

- **`invoices.total` and `invoices.balance_amount` are generated columns** —
  `GENERATED ALWAYS AS (subtotal - discount + tax) STORED` and the same
  expression minus `paid_amount`. §21 lists both as ordinary columns. Making
  the database compute them is what stops an invoice disagreeing with the
  figures it is made of, and Phase 9 is a hard gate on exactly that
  (`docs/PHASES.md` §15, §33). `balance_amount` repeats the total's
  expression rather than referring to `total`, because PostgreSQL forbids a
  generated column referencing another one. `migration:generate` will propose
  demoting both to plain columns; that is wrong.

- **`ck_invoices_status_matches_paid`** constrains `status` to be a _function_
  of the money: `PAID` when `paid_amount` reaches the total, `PARTIALLY_PAID`
  when something has been received, `ISSUED` otherwise. `CANCELLED` is exempt
  because withdrawal is not derivable from an amount. Nothing in the
  documents asks for this; it is what makes a row whose status contradicts
  its balance unstorable rather than merely unlikely.

- **Invoice and payment status values are inferred.** §21 and §22 name a
  `status` column on each without saying what may go in it.
  `ISSUED / PARTIALLY_PAID / PAID / CANCELLED` and `COMPLETED / VOIDED` are
  the smallest sets that express what the phase requires — an outstanding
  balance, a settled invoice, a withdrawn one, and a receipt recorded in
  error. (The payment _methods_ are not inferred: `docs/DESIGN.md` §38 lists
  them.) **Confirm these before Phase 15 builds financial dashboards on
  them.**

- **`payments` has no `version` column**, unlike every other synchronisable
  entity. That is deliberate rather than an omission: §22 does not list one,
  and optimistic concurrency exists so a client cannot overwrite an edit it
  never saw (§38) — a payment is never edited. It is recorded once and
  thereafter only reversed.

One thing §21 does _not_ list that arguably should exist: `invoices` has no
`created_by`, where `orders` and `payments` both do. The column list is
followed as written, so who raised an invoice is currently not recorded.
**Raise this when Phase 17 designs audit logging.**

Phase 10 adds four more — three in the samples migration and one in
`patients`:

- **`sample_items` is not in the document at all.** §23 ties a sample to an
  `order_id` and §25 ties a result to an `order_item_id`, which leaves "the
  sample this test ran on" to be inferred by joining `tests.sample_type_id`.
  That inference is ambiguous the moment an order holds two samples of one
  type — which is exactly what a rejection and recollection produces. The
  other candidate shape, a `sample_id` column on `order_items`, loses
  history: repointing it at the replacement erases which tests the rejected
  sample was carrying. A join table lets the rejected sample keep its rows
  while the replacement gets new ones.

  "At most one live sample per ordered test" is deliberately **not** a
  partial unique index: the predicate would have to read `samples.status`
  from another table, which a partial index cannot do. `SamplesService`
  enforces it inside the transaction that plans a sample, under the order's
  row lock.

- **`samples.replaces_sample_id`** is not in §23's column list. Without it a
  recollection is two unrelated samples that happen to share an order, and
  the phase's completion criterion is that the lifecycle is _traceable_.

- **Sample status and event-type values are inferred.** §23 names a `status`
  column and §24 an `event_type` without saying what may go in either.
  `PENDING / COLLECTED / RECEIVED / REJECTED` and `CREATED / COLLECTED /
RECEIVED / REJECTED` are the smallest sets the phase's task list implies.
  Note there is no status between `RECEIVED` and a result: "Processing" in
  §16's workflow diagram is what Phase 11 does to a received sample, and a
  status for it now would mean two things claiming to say whether work has
  started. **Confirm these before Phase 11 builds result entry on them.**

  `sample_events` also has **no `updated_at`**, which §24's "append-only
  wherever practical" asks for in the only way a schema can state it: there
  is no shape for an edit to be written into.

- **`patients.dob_is_estimated`** is not in §17's column list. §13 selects a
  reference range by `age_min` / `age_max` / `age_unit`, and
  `patients.date_of_birth` is nullable with no alternative — so a walk-in
  who states an age rather than a birth date is currently registered with no
  age at all, and that is not recoverable afterwards. The server converts a
  stated age to a birth date and records that it did so, which keeps exactly
  one column to compute an age from. The obvious alternative — storing
  `age_value` and `age_unit` alongside the date — was rejected because every
  reader would then have to branch on which representation a row carries,
  and a stored age silently goes wrong as the year turns.

  There is deliberately **no CHECK requiring one of the two**: rows
  registered before this migration may have neither, and the constraint
  would refuse to apply over them. "One of the two" lives in
  `CreatePatientDto`, where it is also reversible.

Phase 11.1 adds four tables and four columns, all of them ahead of the
results they configure:

- **`tests.result_type` and `tests.method`**, and **`test_parameters.
is_calculated` / `formula`**, are now in `docs/DATABASE.md` §11 and §12 —
  documented rather than deviating. Two CHECK constraints go beyond the
  column lists: `ck_test_parameters_formula` makes the flag and the
  expression agree in both directions, and
  `ck_test_parameters_calculated_is_numeric` refuses a calculated parameter
  that is not `NUMERIC`. Neither is asked for by any document; they are what
  makes a parameter that is calculated-but-uncomputable unstorable rather
  than merely unlikely.

- **`test_templates`, `organisms`, `antibiotics` and `narrative_templates`**
  are required by `docs/PHASES.md` Phase 11.1, which names them without
  defining their columns. The shapes used are now written down in
  `docs/DATABASE.md` §16.1 — numbered `16.1` so that inserting them did not
  renumber §17 onwards and invalidate every `§N` reference in the code.

  Three of those shapes are inferred and worth confirming before Phase 11.3
  and 11.4 build on them:

  - **`test_templates` has one table with a `kind`**, rather than separate
    interpretation and comment tables. They differ only in where a report
    prints them; everything else about them is identical.
  - **`test_templates` has no `status`.** Retirement exists to keep
    historical references resolvable (`docs/DATABASE.md` §43) and a template
    is _copied_ into a result, never referenced — so there is nothing to
    keep resolvable and retirement would be ceremony.
  - **`narrative_templates` carries the four prose sections as columns**
    (`gross_description`, `microscopy`, `impression`, `note`) rather than a
    single body, so a template maps onto a narrative result with no
    translation step. **Confirm this before Phase 11.4 builds narrative
    entry on it.**

  **`organisms.gram_stain` and `antibiotics.antibiotic_class` are also
  inferred.** A susceptibility report groups its rows by both, and neither
  is derivable from a name. The Gram reaction is a CHECK-constrained value
  set because it is closed; the antibiotic class is free text because the
  real list is not.

## Ordering

Tables are created parents-first and dropped children-first. `down()` drops in
exact reverse order, which is what makes `migration:revert` leave a clean
database rather than a partial one.
