# UniCORE backend

## University reports and analytics center

The admin reporting center is mounted under `/api/v1/admin/reports/center` and
requires an authenticated `admin` role. Librarian access to the legacy library
report endpoints does not grant access to this university-wide report.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/reports/center` | Summary metrics and section data |
| `GET /api/v1/admin/reports/center/records` | Paginated, allowlisted record drill-down |
| `GET /api/v1/admin/reports/center/export/csv` | CSV export |
| `GET /api/v1/admin/reports/center/export/excel` | Excel workbook export |
| `GET /api/v1/admin/reports/center/export/pdf` | PDF export |

Supported date periods are `today`, `yesterday`, `last7d`, `last30d`,
`last90d`, `thisMonth`, `previousMonth`, and `custom`. Custom periods require
`startDate` and `endDate` in `YYYY-MM-DD` format and are limited to 367 days.
Report boundaries and date grouping use `Africa/Mogadishu`. Optional academic
filters are `department`, `course` (course ObjectId), `semester`, and
`academicYear` (`YYYY-YYYY`).
Summary responses are cached in-process for 30 seconds; paginated detail results
are queried directly.

Metrics are calculated from the existing user, registry, academic, exam,
library, reservation, meeting, group, community, audit, and reading records.
Aggregations expose exam results only when published and never return exam
answers, launch credentials, or private chat contents. Drill-down categories
are explicitly allowlisted and paginated.

Metrics requiring data that is not currently stored are identified as
unavailable in the response: there is no authoritative academic calendar or
program catalog, configured exam pass threshold, persisted SEB failure or
system performance history, or reservation-expiration status. Do not interpret
the current database connectivity check as historical uptime monitoring.

## Development librarian accounts

The test librarian seed is never run by the application or production startup.
To create three local librarian identities, set `NODE_ENV=development`,
`ALLOW_TEST_LIBRARIAN_SEED=true`, and `DATABASEURL` for a development database,
then run `npm run seed:librarians` from `backendunic`. The script refuses to run
unless both development flags are set and `DATABASEURL` is provided. It creates standalone `Librarian`
profiles linked to normal local authentication accounts (not student accounts),
and stores profile details in the existing `Librarian` collection. It adds
matching `role: "librarian"` rows to the existing Registry using the same
University Librarian IDs. ID verification and login accept both `L 1` and the
legacy compact format `L1`. Verification directs the user to sign in; it never
reveals a password. Registry rows are already linked to the librarian login
and cannot be claimed through student/teacher registration. Registry IDs that
already belong to a student or teacher cause the seed to stop instead of
overwriting them. The seed generates temporary passwords and writes them to
the ignored
`.librarian-test-credentials.json` file in `backendunic` (and prints them only
when each account is first created).

The University Librarian IDs are `L 1`, `L 2`, and `L 3`. Their usernames
are `devlibrarian1`, `devlibrarian2`, and
`devlibrarian3`; their emails are `dev.librarian1@unicore.test`,
`dev.librarian2@unicore.test`, and `dev.librarian3@unicore.test`. Existing
development librarian accounts with those email addresses are linked to the
new IDs without resetting their passwords. Unrelated accounts with those email
addresses are skipped. Keep the generated
credential file private and delete it when the local test accounts are no
longer needed.

On Windows PowerShell, from the `backendunic` directory:

```powershell
$env:NODE_ENV = "development"
$env:ALLOW_TEST_LIBRARIAN_SEED = "true"
$env:DATABASEURL = "mongodb://127.0.0.1:27017/unicore_dev"
npm.cmd run seed:librarians
```

Use only a disposable local development database URL. Do not copy production
database credentials into a terminal command or run the seed against production.
