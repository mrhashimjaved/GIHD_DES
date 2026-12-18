# GIHD Data Entry System

Static browser-based Data Entry System for GIHD questionnaire data collection.

The system is designed for Data Entry Operators (DEOs) entering questionnaire records into two parallel data streams. Operators start at a landing page, sign in with their name, choose their assigned stream, and then complete a structured data entry form covering demographics, Measure A, Measure B, and assessor notes. In the current form configuration, the measure sections are labelled as MMAPP and RCADS. Submitted records are posted to a Google Apps Script endpoint for storage in Google Sheets.

## Project Structure

```text
.
|-- index.html        # Landing page
|-- login.html        # DEO/QC sign-in, DEO registration, and stream selection
|-- select.html       # Post-login category selection page
|-- nsmhp-form.html   # NSMHP pre/post entry for three routes
|-- nsmhp-qc.html     # NSMHP Stream A/B comparison and export
|-- supabase_nsmhp.sql # Separate NSMHP tables and development RLS
|-- form.html         # Main data entry form and submit logic
|-- placeholder.html  # Temporary page for planned modules not yet implemented
|-- qc.html           # QC dashboard for Stream A/B comparison and export
|-- js/               # Supabase, auth, DES storage, login, and QC modules
|-- supabase_schema.sql # Supabase tables, seed users, and RLS policy template
|-- _form.html        # Older/alternate form copy
|-- *.bak             # Backup copies of edited HTML files
|-- files*.zip        # Archived project/file bundles
```

There is no build system or package manager in this repository. The application runs as static HTML/JS in the browser and uses Supabase as the primary database.

The repository includes `.nojekyll` so GitHub Pages serves the static files directly from the published branch root.

## User Flow

1. Open `index.html`.
2. Click the login/start button to go to `login.html`.
3. Select the Data Entry Operator name and enter the password.
4. Select Stream A or Stream B.
5. Continue to `select.html`.
6. Choose a data category.
7. Continue to the mapped data entry form.
8. Enter one questionnaire record.
9. Submit the record to Supabase.
10. QC users validate Stream A/B differences in `qc.html`.
11. Validated records can be exported to CSV or pushed to Google Sheets.

The login page stores the selected user and stream in `sessionStorage`. Category selection is stored by `select.html`. If `form.html` is opened without a DEO session or selected category, it redirects back to `login.html` or `select.html`. If `qc.html` is opened without a QC session, it redirects back to `login.html`.

## Category Selection

After login, users land on `select.html`.

The page shows four category options:

- Usual Implementation MM&F: current MMAPP + RCADS25 workflow.
- Usual Implementation EASE: PSC35 + RCADS25 category.
- Attendance Data.
- Academic Record Data.

The category handling logic lives in `js/select.js`. Selecting a category stores:

- `category`
- `category_label`
- `category_form`

These values are saved in `sessionStorage` and included in submitted records as `category` and `category_label`.

Current routing:

- Usual Implementation MM&F routes to `form.html`.
- Usual Implementation EASE routes to `placeholder.html`.
- Attendance Data routes to `placeholder.html`.
- Academic Record Data routes to `placeholder.html`.

When specialized EASE, attendance, or academic forms are added, update the relevant target in `js/select.js`.

The selection page also shows live tool counts from Supabase:

- MMAPP
- RCADS25
- PSC35
- Attendance Record
- Academic Record

Counts are calculated from `records.record_data.category` in the browser using Supabase client queries. Older records without a category are counted as MM&F records because the original DES form collected MMAPP and RCADS25.

QC users also see a Quality Control Dashboard option on `select.html`.

## NSMHP Project

After login, `select.html` offers GIHD and NSMHP project choices. NSMHP has three routes:

- MM&F Class 6-7 Boys: full SEAL assessment.
- MM&F Class 6-7 Girls: SEAL without Domain 6.
- EASE Class 8: APQ parental involvement subscale and PSYCHLOPS Teen.

Each route uses `nsmhp-form.html` for pre (`t0`) and post (`t1`) assessments. Field names and response codes are based on `Source Files/NSMHP_Batch_1_Assessment_Tools.md`. The form stores raw values and numeric responses; it does not calculate psychometric scores. Blank answers remain blank. Special codes are available where documented. These fields should be checked against the original paper forms and SPSS dictionaries before live collection, especially APQ parent applicability and exact item wording.

Run `supabase_nsmhp.sql` in the Supabase SQL Editor before submitting NSMHP records. NSMHP uses separate `nsmhp_records` and `nsmhp_corrections` tables, so the existing GIHD `records` uniqueness rule and QC data are unchanged. NSMHP records are unique by participant serial number, route, wave, and stream. Duplicate submissions are rejected; they do not overwrite a previous assessment.

QC users can open `nsmhp-qc.html` from the NSMHP selection. It compares Stream A/B numeric fields within the same route and wave, accepts A/B/manual corrections, tracks confirmed wrong DEO values in `nsmhp_deo_errors`, and exports the DEO error report and validated pairs as CSV. Validated pairs can also be sent to the configured Google Apps Script endpoint. Google Sheets delivery uses `no-cors`, so verify receipt in the target sheet. The current Apps Script may need a separate NSMHP tab/routing rule before using the Sheets button.

The SQL migration follows the existing static anon-key access model. It is intended for testing only; move authentication and RLS to Supabase Auth or a server-side service before entering real participant data.

## Landing Dashboard

`index.html` shows a live Supabase dashboard when the page loads.

The landing page browser title, top-left brand, dashboard card title, and footer now use GIHD DES naming. The top-left brand displays `GIHD - Data Entry System (DES)`.

The dashboard displays:

- Today's date.
- Total submitted Stream A records.
- Total submitted Stream B records.
- Number of matched `Serial_No` pairs with no numeric/select differences.
- Number of matched `Serial_No` pairs with at least one numeric/select difference.
- A Tools Overview panel with live counts for MMAPP, RCADS25, PSC35, Attendance Record, and Academic Record.

The older static checklist under the dashboard card has been removed, so the only tool summary shown below the stream stats is the live Tools Overview panel.

The query and comparison logic lives in `js/index.js`. It fetches `serial_no`, `stream`, `numeric_data`, and `record_data` from Supabase `records`, then compares matched Stream A/B pairs in the browser using Supabase client queries only.

Tool counts are calculated from `records.record_data.category`. Existing records without a category are counted as the original MM&F workflow, so they increase both MMAPP and RCADS25 counts. PSC35, Attendance Record, and Academic Record show `0 (To be implemented)` until records exist for those categories.

## Registration And Login

DEOs log in with their name, Stream A/B selection, and the default DEO password:

```text
gihd
```

The login name field is typeable and also suggests known users from the local legacy list, Supabase users, and fixed QC users. If a DEO name is not found in Supabase during login, the user is prompted to register first.

Registration is name-only for DEOs. New DEO rows are saved in Supabase with:

- `name`: entered DEO name
- `role`: `DEO`
- `password_hash`: SHA-256 hash of the default password `gihd`

On login page load, the configured legacy DEO list in `js/supabase-config.js` is synced into Supabase as real `DEO` users. This keeps names such as `Amama` usable from the suggestion list without requiring separate manual registration. Existing Supabase users with role `DEO` are also synced to the default `gihd` password policy. QC credentials are not changed by this sync.

QC users log in from the same page by selecting role `QC`:

- `Arsalan` / `qc@gihd`
- `Fatima` / `qc@gihd`

Only these two fixed QC names can reach `qc.html`.

The login role dropdown controls the user suggestions:

- `DEO` shows DEO users only.
- `QC` shows only `Arsalan` and `Fatima`.

The login page also includes an admin removal panel for deleting registered DEOs. Removal requires the admin password:

```text
admin@gihd
```

The user must also confirm the deletion prompt before the DEO row is removed. QC users cannot be removed through this path.

## Supabase Setup

1. Create a Supabase project.
2. Open the Supabase SQL editor.
3. Run `supabase_schema.sql`.
4. Open `js/supabase-config.js`.
5. Replace:

```js
export const SUPABASE_URL = "https://YOUR_PROJECT.supabase.co";
export const SUPABASE_ANON_KEY = "YOUR_ANON_KEY";
```

The schema seeds two QC users:

- `Arsalan` / `qc@gihd`
- `Fatima` / `qc@gihd`

Registered DEOs are saved in the `users` table with role `DEO`.

Current project configuration:

- Supabase URL is configured in `js/supabase-config.js`.
- Supabase anon key is configured in `js/supabase-config.js`.
- The live Supabase schema has been verified through the REST API.
- Required `records` columns, including `record_data`, `numeric_data`, and `var1` through `var104`, are present.

If DEO registration fails with a row-level security error on the `users` table, run:

```text
supabase_fix_users_rls.sql
```

This adds anon policies for login lookup, DEO-only registration, and DEO default password sync. QC user creation remains excluded from frontend anon writes.

If admin DEO removal fails with a row-level security error, run:

```text
supabase_fix_admin_remove_deo.sql
```

This allows deleting rows where `role = 'DEO'`; the frontend still requires the admin password and confirmation before making the delete request.

## Form Contents

The main form is configured in `form.html` through the `FORM_SECTIONS` array.

Current configured sections include:

- Record Identifiers
- Child Demographics
- Father Information
- Mother Information
- Contact & Address
- Measure A / MMAPP symptom items
- MMAPP functional impact items
- MMAPP help-seeking and self-harm items
- MMAPP item 31 follow-up fields
- Measure B / RCADS items
- Assessor Notes

The form also includes a commented placeholder section for adding another questionnaire/tool later.

## Key Features

- DEO identity is attached to every submitted record.
- Stream selection is attached to every submitted record.
- Timestamp is generated automatically at submission.
- School name is auto-filled from selected School ID.
- Required field validation runs before submission.
- Numeric fields enforce configured minimum and maximum values.
- Missing value quick-fill buttons are available where configured.
- Duplicate checks run within the current browser session using identifier fields.
- Submitted records are sent to Google Sheets using `fetch()`.

## Missing Value Codes

Missing codes are configured in `form.html`:

```js
const MISSING_CODES = {
  999: "Missing",
  888: "Don't Know",
  777: "N/A",
  222: "Not Clear",
};
```

Each field controls whether missing codes are allowed through `allowMissing` and `missingCodes`.

## Duplicate Check

The browser checks for duplicate records within the current session using:

```js
const IDENTIFIER_FIELDS = [
  "School_ID",
  "Child_Name",
  "Father_Name",
  "Child_Roll_num",
  "Class_Section"
];
```

This prevents accidental repeated submissions during one login session. It does not currently query Google Sheets for duplicates already submitted from another browser, another DEO, or a previous session.

## Configuration

### Add or Remove Legacy DEOs

Edit `LEGACY_DEO_LIST` in `js/supabase-config.js`:

```js
export const LEGACY_DEO_LIST = [
  "Name 1",
  "Name 2",
];
```

New DEOs should normally use the Register tab on `login.html`; the legacy suggestion list no longer includes a generic `Other` option.

Legacy DEO names are treated as configured users. If one of these names must be removed permanently, delete it from `LEGACY_DEO_LIST`; otherwise the login page will recreate it in Supabase on the next load.

### Change the Form Page Name

If `form.html` is renamed, update this value in `js/supabase-config.js`:

```js
export const FORM_PAGE = "form.html";
```

### Change the Google Sheets Endpoint

Edit this value in `js/supabase-config.js`:

```js
export const GOOGLE_SHEETS_URL = "PASTE_DEPLOYED_APPS_SCRIPT_WEB_APP_URL_HERE";
```

### Edit Questionnaire Fields

Edit `FORM_SECTIONS` in `form.html`.

Supported field types:

- `text`
- `number`
- `select`

Common field options:

```js
{
  id: "Variable_Name",
  label: "Question label",
  type: "number",
  min: 0,
  max: 3,
  required: true,
  allowMissing: true,
  missingCodes: [222, 777, 999]
}
```

For select fields:

```js
{
  id: "Example_Select",
  label: "Example Select",
  type: "select",
  required: true,
  allowMissing: false,
  options: [
    { v: 0, l: "No" },
    { v: 1, l: "Yes" }
  ]
}
```

## Running Locally

Because this is a static HTML application, it can be opened directly:

1. Open `index.html` in a browser.
2. Navigate through login and data entry.

If browser restrictions affect local testing, run a simple local web server from this folder:

```powershell
python -m http.server 8000
```

Then open:

```text
http://localhost:8000/index.html
```

## Before Pushing

Before publishing the current work to GitHub:

- Run `supabase_fix_admin_remove_deo.sql` in Supabase if the admin remove-DEO function should work immediately after deployment.
- Confirm that committing the Supabase anon key in `js/supabase-config.js` is acceptable for this project. Supabase anon keys are intended for browser use, but the database policies must remain restrictive.
- Decide whether to push directly to `main` or push a feature branch first.

Current publish status:

- The Supabase-backed DES/QC/admin workflow has been locally tested by registering and removing a DEO.
- The supporting SQL migrations have been run in Supabase.
- The project is acceptable to push to `main` while it is still pre-live and contains no production data.

## QC Workflow

QC users log in through `login.html` by selecting role `QC` and using the fixed QC credentials. They are redirected to `qc.html`.

The QC dashboard:

- Counts Stream A and Stream B records.
- Matches records by `Serial_No`.
- Compares numeric/select values stored in Supabase.
- Shows differences with Stream A and Stream B values highlighted.
- Allows QC to choose Stream A, choose Stream B, or enter a manual correction.
- Saves corrections to `qc_corrections`.
- Saves DEO error records to `deo_errors`.
- Displays a DEO error report and exports that report as CSV.
- Downloads the validated dataset as CSV.
- Pushes validated records to Google Sheets.

## Google Sheets Setup

1. Create or open the target Google Sheet.
2. Go to `Extensions > Apps Script`.
3. Paste the script below.
4. Save the Apps Script project.
5. Deploy as a Web App.
6. Set access to allow the data entry app to post records.
7. Copy the Web App URL into `GOOGLE_SHEETS_URL` in `form.html`.

Suggested sheet tabs:

- `Stream_A`
- `Stream_B`

The script below maps frontend `stream: 1` to `Stream_A` and `stream: 2` to `Stream_B`.

```js
function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents || "{}");
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheetName = getSheetName_(payload.stream);
    const sheet = getOrCreateSheet_(spreadsheet, sheetName);

    const headers = getHeaders_(sheet, payload);
    appendMissingHeaders_(sheet, headers, payload);

    const finalHeaders = sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0];

    const row = finalHeaders.map(function(header) {
      return payload[header] !== undefined ? payload[header] : "";
    });

    sheet.appendRow(row);

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(error) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function getSheetName_(stream) {
  const value = String(stream || "").trim().toUpperCase();
  if (value === "1" || value === "A") return "Stream_A";
  if (value === "2" || value === "B") return "Stream_B";
  return "Stream_Unknown";
}

function getOrCreateSheet_(spreadsheet, sheetName) {
  return spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);
}

function getHeaders_(sheet, payload) {
  if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    const headers = Object.keys(payload);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return headers;
  }

  return sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0];
}

function appendMissingHeaders_(sheet, headers, payload) {
  const existing = {};
  headers.forEach(function(header) {
    existing[header] = true;
  });

  const missing = Object.keys(payload).filter(function(key) {
    return !existing[key];
  });

  if (missing.length === 0) return;

  sheet
    .getRange(1, headers.length + 1, 1, missing.length)
    .setValues([missing]);
}
```

## Submission Payload

Each submission includes:

- `stream`
- `deo`
- `deo_id`
- `category`
- `category_label`
- `timestamp`
- `overwrite`
- One key for each field ID in `FORM_SECTIONS`

Example:

```json
{
  "stream": 1,
  "deo": "Operator Name",
  "timestamp": "2026-05-26T05:30:00.000Z",
  "overwrite": false,
  "Serial_No": "1",
  "School_ID": "B01",
  "School_Name": "B01. GES JHAND MEHLO"
}
```

## Notes for Maintainers

- Keep field `id` values stable once data collection starts. These IDs become Google Sheets column headers.
- Do not reuse a field ID for a different question.
- Update both form labels and Google Sheets documentation when questionnaire wording changes.
- Keep `School_ID` option values aligned with the field manual/codebook.
- Test both streams after changing the form or Apps Script.
- Since the frontend uses `mode: "no-cors"`, the browser cannot inspect the detailed Apps Script response. A success message means the request was sent, not necessarily that Google Sheets accepted the record.

## Known Limitations

- Password hashing is currently done in the browser with SHA-256. For production, move authentication to Supabase Auth, an Edge Function, or a server-side RPC so password hashes are never readable by the browser.
- Strict per-user RLS is limited by the static custom-login approach. `supabase_schema.sql` includes development policies plus a production RLS direction using JWT claims.
- Duplicate detection in the form UI is session-only. Supabase enforces one record per `serial_no + stream`.
- Records are not saved offline if the browser closes before submission.
- The project does not include automated tests.
- Google Sheets availability depends on the deployed Apps Script endpoint and network connectivity.
