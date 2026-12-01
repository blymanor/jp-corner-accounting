# JP Corner Group accounting portal

Vercel serves the existing 14-unit dashboard and its API. The two original Google Sheets are the source of truth. The repository contains no exported accounting rows or slips. The Vercel server uses a Google service account; no Apps Script runs this app.

## Deployment requirements

1. Create a Google Cloud service account with Google Sheets API and Drive API enabled. Share **both original Sheets** and a dedicated slip folder with its email as Editor. Keep its private key only in Vercel environment variables.
2. Set all values in `.env.example` in Vercel settings. Generate `JP_EDITOR_KEY` as a long random value. A shared edit URL carries it in the URL fragment (`#edit=<key>`); plain URLs are view-only. Anyone possessing the edit link can change accounting data.
3. Import this clean directory as a **new private GitHub repository** and connect it to Vercel. Do not push the old `jp-site` repository or its history: it tracks source snapshots and real slip images.
4. Before granting editors access, review the original tab mappings and tax rate master against current source structure. Verify a sample of totals and row links with the accountant.

The app reads data live from both Sheets. It stores app-created billing, payments, tax records, audit events, and uploaded slip metadata in clearly named `JP_*` tabs in the detail workbook. Source row edits and statuses update original cells. Files themselves go to the dedicated Drive folder. App-created rows are separate from historic source rows so existing formulas and layout are not overwritten.

The existing ChatGPT Site and Apps Script sync should remain running until a Vercel deployment has passed real-data and writeback checks. Then disable the old trigger in Apps Script. Do not delete either original spreadsheet.

See [MIGRATION_STATUS.md](MIGRATION_STATUS.md) for the production cutover checks and features that are still incomplete.
