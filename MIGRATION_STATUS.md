# Migration status

## Prepared

- Clean GitHub history; no exported rows, embedded slips, service-account key, or old Site metadata.
- Existing summary and 14-unit UI retained. The Vercel API reads the two live source workbooks and maps company records, sales markers, payment rounds, and transfer summary.
- App-created bills, payments, tax records, status changes, attachments, and audit events have Google Sheets/Drive adapters. Existing source rows are edited in place; newly added rows use `JP_Source_Row` in the source workbook.
- Public link is view-only. An edit link uses a separate capability key kept in Vercel environment variables.
- Static JavaScript and Node syntax checks pass. A synthetic API read using the previous source snapshots reproduced 14 units, 3 rounds, and the ฿918,834.85 reference total.

## Before production cutover

1. Connect this repository to Vercel, configure server environment variables, and verify the first deployment.
2. Create and share a Google service account with both workbooks and a slip folder. Enter its private key directly in Vercel, not GitHub or chat.
3. Read current live data and compare totals and row counts against the source workbooks. Verify sales and transfer figures for at least two units and two rounds.
4. Test an app-created bill, part payment, source-row edit, status, slip upload/view, and tax calculation against controlled test rows. Check the audit trail and recovery route.
5. Migrate existing app-only records and slips from the old Site. The old D1/R2 data is not in this repository.
6. Review tax rates with accounting. The displayed rates are suggestions and are not approved tax master data.
7. Add year/month generalization, cycle management, loan repayment workflow, deletion/void workflow, and reliable rendering of images already embedded in source Sheets. These were requested but are not complete in this migration build.
8. After all checks pass, disable the old Apps Script trigger and retire the old Site. Keep the original Sheets and a backup.

Do not advertise this Vercel build as a finished accounting system before these steps are complete.
