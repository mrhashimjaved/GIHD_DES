# GIHD Data Entry System

Static browser-based Data Entry System for GIHD questionnaire data collection.

Data Entry Operators (DEOs) sign in, choose an assigned project and stream, and complete the relevant questionnaire in Supabase. QC users compare Stream A and B submissions and can export validated records to Google Sheets.

## Project Structure

```text
.
|-- index.html        # Name and password sign-in
|-- login.html        # Redirect for existing sign-in links
|-- admin.html        # User roles, project assignments, and account status
|-- select.html       # Post-login category selection page
|-- nsmhp-form.html   # NSMHP pre/post entry for three routes
|-- nsmhp-qc.html     # NSMHP Stream A/B comparison and export
|-- supabase_nsmhp.sql # NSMHP tables
|-- form.html         # Main data entry form and submit logic
|-- placeholder.html  # Temporary page for planned modules not yet implemented
|-- qc.html           # QC dashboard for Stream A/B comparison and export
|-- js/               # Supabase, auth, DES storage, login, and QC modules
|-- supabase_schema.sql # Base GIHD tables and initial QC accounts
|-- supabase_portal_access.sql # Portal sessions, Admin controls, and project access
|-- _form.html        # Older/alternate form copy
|-- *.bak             # Backup copies of edited HTML files
|-- files*.zip        # Archived project/file bundles
```

There is no build system or package manager in this repository. The application runs as static HTML/JS in the browser and uses Supabase as the primary database.

New portal pages should follow the shared dashboard design in `qc-dashboard.css`, adding `workspace-theme.css` where project or entry context applies. Keep the sign-in page simple. The project-level [AGENTS.md](AGENTS.md) records this convention for future changes. The Admin user-management page uses the same theme with a small `admin.css` for its controls and responsive table.

The repository includes `.nojekyll` so GitHub Pages serves the static files directly from the published branch root.

## User Flow

1. Open the portal and sign in with your existing name and password.
2. Select an assigned project. DEOs select Stream A or B before opening a form.
3. QC users open the dashboard for their assigned project and select a school to populate the case cards in the review panel.
4. Arsalan can open **Manage users** or either existing QC dashboard.

Text fields on both entry forms grow to fit wrapped text. Class and Section are entered separately.

The shared header shows the signed-in name and role. Use **Logout** to end your session and return to sign-in. Update `js/portal-header.js` for header changes across all signed-in pages.

Use **Back to projects** from an entry form, QC dashboard, progress page, or admin panel. The entry forms confirm before discarding responses. The NSMHP header has a **Clear form** button outside the entry Tab order. It resets the serial and responses for the current wave and stream.

For NSMHP serial typos, a blocked Stream B operator can flag the correct serial without losing responses. Admins open **Serial correction requests** from **Case-file assignments** to compare participant, father, school, class and section, then correct one case or resolve a two-case conflict atomically. Linked Stream B records, QC decisions, error records and QC batch links move with their case. Apply [supabase_nsmhp_serial_correction.sql](supabase_nsmhp_serial_correction.sql) before publishing the workflow.

Stream B submissions require an existing Stream A entry. GIHD matches by serial, and NSMHP matches by serial, route and assessment wave. A blocked submission keeps the current form values on screen for retry. Apply [supabase_stream_b_requires_stream_a.sql](supabase_stream_b_requires_stream_a.sql) after the portal access migration to enforce the check in Supabase too.

Deploy [supabase_deo_stream_a_lookup.sql](supabase_deo_stream_a_lookup.sql) before publishing the forms that use it. The lookup returns only whether Stream A exists for the submitted case key and requires DEO access to the project. Once those forms are live, [supabase_deo_own_submissions.sql](supabase_deo_own_submissions.sql) restricts DEOs to reading their own submissions and saving under their own account. QC, Admin and Super User project access continues to use the existing project checks. Reload old entry tabs before the policy cutover.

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

Select NSMHP first, choose the Pre or Post button, then choose a Stream A or Stream B button. The form uses a light blue tint for Pre and a light teal tint for Post. The questionnaire shows the assessment wave and a prominent stream heading. Stream A uses a blue accent and Stream B uses violet on both entry forms. To change the wave, return to project selection.

The NSMHP form lists each question beside its response control in a single table. The operator name comes from the signed-in account, and selecting a School ID fills the school name. Observations appears last, and the serial-number instructions identify 999 as Missing. Class 8 APQ and PSYCHLOPS labels show item numbers. In a focused response dropdown, a digit selects the matching one-digit code. Enter all three digits quickly for a three-digit code such as `222`.

After login, `select.html` offers GIHD and NSMHP project choices. NSMHP has three routes:

- MM&F Class 6-7 Boys: full SEAL assessment.
- MM&F Class 6-7 Girls: SEAL without Domain 6.
- EASE Class 8: APQ parental involvement subscale and PSYCHLOPS Teen.

MM&F offers Classes 6 and 7. EASE automatically sets Class 8. NSMHP verification compares School ID, class, section, gender, age, roll number, and number of siblings where collected. Apply [supabase_nsmhp_demographic_qc.sql](supabase_nsmhp_demographic_qc.sql) before publishing the expanded verification screen so export, scheduled QC, and Overview use the same comparisons.

Each route uses `nsmhp-form.html` for pre (`t0`) and post (`t1`) assessments. Field names and response codes are based on `Source Files/NSMHP_Batch_1_Assessment_Tools.md`. The form stores raw values and numeric responses; it does not calculate psychometric scores. Blank answers remain blank. Special codes are available where documented. These fields should be checked against the original paper forms and SPSS dictionaries before live collection, especially APQ parent applicability and exact item wording.

The Child Name and Father Name fields in both entry forms use Proper Case when you leave the field and before the record is saved. For example, `MUHAMMAD ALI` becomes `Muhammad Ali`.

The NSMHP entry form shows clickable section suggestions below Class for the DEO’s assigned school, class, wave and stream. It prefers matching Assessment Log sections and uses the DEO’s assigned sections when the log has no matching result or is unavailable. Clicking a suggestion fills the editable Section field.

Run `supabase_nsmhp.sql` in the Supabase SQL Editor before submitting NSMHP records. NSMHP uses separate `nsmhp_records` and `nsmhp_corrections` tables, so the existing GIHD `records` uniqueness rule and QC data are unchanged. NSMHP records are unique by participant serial number, route, wave, and stream. Duplicate submissions are rejected; they do not overwrite a previous assessment.

QC users can open `nsmhp-qc.html` from the NSMHP selection. It compares Stream A/B numeric fields within the same route and wave, accepts A/B/manual corrections, tracks confirmed wrong DEO values in `nsmhp_deo_errors`, and exports the DEO error report and validated pairs as CSV. Verified exports show their scope, eligible cases, and data rows per file. QC sends to the configured Google Apps Script through `des-export-sheet-row`. The portal shows **Delivered** only when the script confirms every row. It stops at a rejected or unconfirmed row so the operator can check the destination before retrying.

On both QC pages, School, Class and Section filters narrow the right-side case selector. No case is open initially. Select a discrepant case to review all its differing numeric items; Stream A is preselected for each unresolved item. In a focused choice control, press `1` for A, `2` for B, or `0` for a manual value. **Save case** submits the case's unresolved choices together from the UI. The browser writes each correction in sequence using the existing Supabase tables; if a write fails, earlier items may already be saved and the page reloads their status.

The **Discrepancy report** tab includes item details only for cases whose differing items all have saved corrections. Item-type and corrected-item tables stay collapsed until opened. Each DEO has two bars: assigned cases entered versus pending, and a stacked accuracy/error percentage bar for resolved discrepant items. Pending is the expected file total minus distinct saved serials entered by that DEO at the assigned school/class/section and assessment wave, floored at zero. Expected total comes from the Admin's manual file total when present; otherwise NSMHP requires an exact private Google Form sheet match on file date, Pre/Post, school, class and section. Combined-class or unnamed-section responses do not match individual rows and need a manual total. When a filter selects only part of a file with a manual total, pending is unavailable because that total cannot be split safely. Multiple streams for one serial count as one case. The bar shows pending as unavailable if the sheet connection or exact match fails; it does not invent a target. Where no file is assigned, the first bar shows saved stream entries and marks pending as unassigned. A DEO with no reviewed discrepancies remains visible with accuracy marked **Not assessed**. The second bar uses correct entries divided by reviewed entries **among resolved discrepant items only**. It does not estimate accuracy on matching fields or cases still awaiting review. The report uses current raw records plus saved corrections, so raw-record overwrites could change its historical context; snapshotting decisions will be needed before treating it as a permanent audit report. Apply [supabase_qc_deo_roster.sql](supabase_qc_deo_roster.sql) to show every active DEO assigned to the project, including those with no saved entries.

The Admin panel has a **Case-file assignments** tab for GIHD and NSMHP. Select a project, choose **Assign a file**, enter the file date and active DEO, and set the number of class/section rows. NSMHP files also need Pre or Post. Each row needs a school from the supplied fixed list, class 6, 7 or 8, and a manually entered section. An optional **Manual total cases** applies to the whole file and overrides the sheet lookup; it is required for ambiguous combined-class/unnamed-section Form responses and for GIHD, which has no linked sheet. Admins can edit or archive an active file; archived files stay visible in assignment history and no longer count toward pending. The same DEO cannot have overlapping active school/class/section assignments within a project. Apply [supabase_case_file_assignments.sql](supabase_case_file_assignments.sql) after the portal access and Super User migrations. Without it, the Admin tab and QC pending counts show a setup message.

The private NSMHP Google Form sheet is read only through [supabase/functions/des-assignment-counts/index.ts](supabase/functions/des-assignment-counts/index.ts). The function authenticates a QC/Admin portal session, reads only the `MM&F` and `EASE` tabs using a Google service account with Sheets read permission, and returns aggregated date/Pre-Post/school/class/section counts using **Total No. of assessments conducted**, not the number of Form response rows. It never returns response rows. Set `GOOGLE_SERVICE_ACCOUNT_JSON` and `ASSIGNMENT_SHEET_ID` as Supabase Edge Function secrets, share the source Sheet with the service account email as **Viewer**, then deploy the function as `des-assignment-counts` with JWT verification disabled because it checks the portal session itself. The source sheet remains private. The sample MM&F response says `Class 6, 7` and `One Section Only` without a section name, so use the manual total for those assigned files. GIHD has no linked source sheet and requires a manual total.

The SQL migration follows the existing static anon-key access model. It is intended for testing only; move authentication and RLS to Supabase Auth or a server-side service before entering real participant data.

## User Management

The portal favicon uses a transparent-background version of the GIHD icon; the downloaded original remains in the repository as `gihd-favicon.ico` for reference.

Supabase keeps the existing user rows, passwords, and roles. The migration promotes Arsalan to Admin and gives existing accounts both projects by default to preserve their current access. Arsalan gets a separate password during setup.

Apply [supabase_super_user.sql](supabase_super_user.sql) after the account and export migrations to add or promote the single Hashim account to the application **Super User** role. This preserves an existing Hashim account ID and entries. It disables Hashim's old password until a unique one is set privately in the Supabase SQL Editor:

```sql
select des_private.set_super_user_password('REPLACE_WITH_A_UNIQUE_PASSWORD');
```

Only Super User can promote a DEO or QC to Admin, change an Admin's project access, or demote an Admin. New accounts start as DEO or QC and must first set a personal password before promotion. Super User cannot create another Super User or edit its own role in the panel. Arsalan retains Admin access to regular user management and cannot assign Admin roles.

DEOs can use **Forgot password?** on the sign-in page. **Password reset requests** in User Management shows pending requests to Admins and Super Users. An approved reset ends the DEO session and returns a unique temporary password for the Admin to share privately. The DEO must change it at sign-in. Use [supabase_account_onboarding.sql](supabase_account_onboarding.sql) for the combined username, account setup, and password recovery rollout. It supersedes the standalone recovery migration. New accounts receive a generated username and a 48-hour, one-time setup link. The Admin can copy, replace, or revoke the link. The recipient confirms the displayed account before setting a password. Existing users can still sign in with their full name during the transition. Apply [supabase_username_notice.sql](supabase_username_notice.sql) to show existing users their username on next sign-in. Use **Edit account** for role and project access. Apply [supabase_admin_edit_account.sql](supabase_admin_edit_account.sql) to allow display-name corrections while preserving usernames.

**User Management** defaults to Active accounts, with a separate Archived accounts view and filters for name, username, role, and project. Role and project edits need an explicit **Save access**. Password resets, export permissions, archiving, and restoration sit under **Account actions**.

User Management shows Super User accounts only to signed-in Super Users. Apply `supabase_user_list_visibility.sql` to enforce the same visibility in the existing database user list.

In **Manage users**, Arsalan can use **Add user** to create a DEO or QC account with project assignments. New accounts choose a password using their setup link before signing in. He can set an account's role to DEO or QC and assign GIHD, NSMHP, both, or neither. **Remove** disables sign-in and ends the account's sessions while keeping its submitted records and attribution. **Restore** re-enables the account. Saving access changes also ends that user's current sessions so the new permissions apply immediately. The Admin account is protected from editing in this panel.

**Reset password** on a DEO or QC row sets its password back to `gihd`, ends existing sessions, and forces the user to choose a new password at the next login. It also works for a removed account, but that account cannot sign in until restored. Apply [supabase_admin_reset_password.sql](supabase_admin_reset_password.sql) after the Admin account migrations to enable this action. Admin passwords are not reset from the user list.

Every signed-in user can open **Change password** from the project page. The form verifies the current password, accepts a new password of up to 72 bytes, then ends the user's sessions and returns to sign-in. Apply [supabase_change_password.sql](supabase_change_password.sql) after the portal account migrations to enable it. The first-login password change remains required for new accounts.

The Admin panel shows the portal phase. Apply [supabase_live_phase.sql](supabase_live_phase.sql) after the case-file assignment migration. The one-time **Switch portal to Live** action permanently clears GIHD and NSMHP submissions, QC corrections, DEO error records, and all case-file assignments, including archived files. The database clears those tables and records the activation time and account in one transaction. Accounts, sessions, project access, settings, and external Assessment Log and export sheets are preserved. The button disappears after activation.

**Data entry progress** is available to Admin, Super User and QC for their assigned projects. Each project or wave shows the total received, the share paired, a stacked breakdown of paired entries and missing streams, and separate Stream A and B bars. Counts use received entries as the base, grouped by serial for GIHD and by serial, route and wave for NSMHP. Pairing means both streams have submitted an entry. QC review may still be pending.

Admins and Super Users open Overview after sign-in and any required account steps. On Overview, **Submission Activity** shows saved stream entries by submission date in Asia/Karachi, operator, project, wave, school, class and section. Select both inclusive dates in the date-range calendar, or select the same date twice for one day. Custom ranges include weekends, and the **Last 7 working days** shortcut shows weekdays only. Activity uses the existing project access rules and counts each saved stream entry once.

The **DEO Progress** tab is available to Admins and Super Users for their permitted projects. Filter by project, wave and stream. Assigned, Matched and Pending use active case files, while Entered includes all saved submissions in scope. Select Pending to see the case-file dates, locations and counts. An unknown target or overlapping files make the affected assignment totals unavailable.

Admins and Super Users with NSMHP access see new and needs-review serial correction counts on Overview. The link opens pending requests oldest first. Use the Corrected status filter for completed requests.

The **QC Workflow** tab on Overview shows how Stream A/B entry, discrepancy checks, QC correction, and verified export fit together. The tab is available to Admins, Super Users, and QC accounts.

After a successful save, Verification opens the next remaining case in the current queue. **Save case** writes the selected QC corrections and their DEO error records in one database transaction for Usual Imp. and NSMHP. If either write fails, the case save rolls back. If the reviewed values or a saved correction changed, refresh the case before retrying. Apply [supabase_qc_atomic_save.sql](supabase_qc_atomic_save.sql) before publishing the QC pages that use it.

Assignment reporting uses the file’s manual target first, then saved row counts, with an unambiguous Assessment Log count available for legacy rows without a saved count. In NSMHP, `none` and `One Section Only` match a blank assignment section within the same DEO, school, class, wave, and stream. Case Count Verification lists each active case file’s assigned target and matched submissions. Apply the current [supabase_my_progress.sql](supabase_my_progress.sql) before publishing the updated assignment views.

In **My Progress**, select **Remaining** to see the DEO’s active case files, file dates, locations, and assigned, matched, and pending counts. NSMHP links open the assigned entry form. Usual Imp. links select the project and stream so the DEO can choose the appropriate questionnaire.

Deploy [supabase_isolate_test_submissions.sql](supabase_isolate_test_submissions.sql) before publishing the test-entry forms. The designated `test-user` account saves to private test storage. Test Stream B requires a matching test Stream A and test entries cannot appear in production pairing, QC, or exports. Test assignments remain available to that DEO and Admins but are excluded from live assignment reporting.

On NSMHP quality control, **Data Entry Errors** counts affected cases by serial, route and wave and shows how many incorrect answers QC flagged for each named item. Filter the tab by operator or wave, or expand a case for details.

In the NSMHP Data Entry Report, school, class and section options come from all saved submissions for the selected wave. Case status applies only to the Case verification tab.

The QC Data Entry Report separates total saved stream submissions, submissions matched to active files, and pending assigned cases. Expand unmatched submissions to compare their saved locations, wave, and stream with the active assignment details.

The Overview KPIs show validated cases out of received, paired cases with unresolved numeric differences, submitted versus expected from reliably counted active files by stream, and cases missing a stream for more than three days after first submission. Coverage uses a confirmed manual file override first, otherwise an unambiguous Assessment Log count or saved row counts. Files without a reliable target or with overlapping locations are excluded and counted separately. Apply `supabase_overview_qc_kpis.sql` before publishing the KPI cards.

Select a coverage count to open Case Count Verification at the case-file table with the project, wave where applicable, and stream preselected. Select the QC backlog or aging count to open the corresponding review queue for that project and wave. Those queues check both streams for each case. Select Missing Stream A or Missing Stream B to open the corresponding unpaired cases, including recent submissions.

**Case Count Verification** compares the NSMHP Assessment Log (Students Present), saved assignment-row counts, and submitted A/B records by location and wave. A combined class count is shown at class level when the log has no separate section counts. Whole-file manual overrides are shown separately. **Ready for QC** requires both project-specific streams and a consistent location. Pairs with missing or conflicting locations are shown for review separately. Apply `supabase_qc_readiness.sql` before publishing this view. The RPC returns serials, pairing fields, operator IDs for file reconciliation, and location fields only.

**QC Assignment** shows school cards after the Admin selects the NSMHP wave, an eligible QC reviewer by name, and a review date. Assign available pairs by school, section, or serial, and review the batch before saving. The database rechecks submitted pairs and saves a fixed case list. A conflicting case stops the whole batch from saving. Apply `supabase_qc_assignments.sql` after the QC readiness migration. Reapply the updated `supabase_live_phase.sql` to include test QC batches in the eventual Live cleanup.

The **QC Assignment** button on the **Case-file assignments** page opens the ready queue for the selected project.

Case-file assignments start with a project, then the assessment wave for NSMHP, stream, file date, DEO, and school/class rows. **Assigned files** starts with all files in the Admin’s authorized projects and offers project, DEO, school, wave, stream, status, and date filters. Dates can be filtered by assignment creation in Asia/Karachi or by file date. **Case-file schedule** uses the same inclusive date-range calendar and defaults to today. The calendars and the DEO and QC schedules offer Yesterday, Today, and Tomorrow shortcuts.

**My QC Schedule** shows each QC user their own dated batches and reviewed counts. Open batch review to limit the comparison page to that batch, then use Mark reviewed on the schedule. The database verifies batch ownership, project access, the presence of both streams, and that all numeric differences have saved corrections before recording completion. Apply `supabase_qc_schedule.sql` after the QC assignment migration.

**My Progress** is the DEO view. It shows the signed-in operator's saved submissions by project, wave and stream. Assignment counts use active case files and match submissions by school, class and section. A stored manual total takes precedence. For NSMHP, a single unambiguous Students Present value per assigned section can supply the total. If a group has incomplete or overlapping assignments or lacks reliable counts, the personal submission total is still shown. Remaining is calculated for each file before summing, so extra submissions on one file do not reduce the balance on another.

Apply [supabase_my_progress.sql](supabase_my_progress.sql) after the admin-user and case-file migrations, then redeploy the private `des-assignment-counts` Edge Function and publish the My Progress frontend. DEO requests to the Edge Function receive only counts for their own assigned locations, without sheet row references.

## Data export

**Export NSMHP data** is available to Admin by default. Arsalan can use **Allow export** or **Revoke export** on an active QC account. Permissions apply to assigned projects and are also checked by the existing QC export controls.

Select Pre or Post to export one wave. Select both or leave both clear to export both waves. Choose CSV, Excel, SPSS, or any combination, then optionally filter by School, Class and Section. Export Data returns one validated row per serial, route and wave, using Stream A as the base and overlaying saved QC corrections. Both streams must exist and every numeric difference must have a saved resolution. Original submissions and correction records remain in their respective tables. SPSS downloads separate verified files by wave and programme using the supplied zero-case dictionaries. APQ response codes are 1–5, and special template codes are retained. To regenerate the dictionaries, use `python scripts/build_spss_templates.py "path to original SAV files"` with `pyreadstat`. Apply `supabase_nsmhp_verified_export.sql` after the data export and Super User migrations, before publishing the updated export page.

On **Export NSMHP data**, MM&F covers Classes 6 and 7 and offers a boys/girls school filter based on the school code. EASE covers Class 8. The summary shows the verified rows in the selected scope and compares them with Students Present from the Assessment Log. Apply [supabase_nsmhp_school_cards.sql](supabase_nsmhp_school_cards.sql) after the verified-export migration and before publishing the updated export page.

On **NSMHP quality control**, each school card shows Stream A submissions alongside Assessment Log attendance and separates cases waiting for B, cases with unresolved differences, and validated pairs. Class and section buttons set the existing comparison filters, including for locations listed only in the log. **Open for verification** selects the first section in class and section order with unresolved differences, then falls back to waiting cases or a count discrepancy. Every verification card is labeled Pre or Post. Selecting both waves shows separate cards and selecting a card opens cases for that wave. Use Case Count Verification for assigned totals. Scheduled batches show assigned-case counts only. Export cards show locations with exportable rows. Verification cards and filters follow the selected status: Needs verification, Verified, or Waiting for Stream B. Verified cases can be reopened and saved corrections edited. Scheduled QC batches also offer Assigned pairs. Click a Log count on an NSMHP verification card to preview the source rows, including the sheet tab, row number, school, class, section, assessment type and Students Present. A dash indicates that a comparable log count is unavailable.

Apply [supabase_data_export.sql](supabase_data_export.sql) after the portal access and account setup migrations to enable these controls. The browser builds the files locally. XLSX uses the bundled SheetJS Community Edition browser build under its Apache 2.0 license.

## Supabase Setup

For the existing portal, apply [supabase_portal_access.sql](supabase_portal_access.sql) in the Supabase SQL Editor. On a fresh project, first apply [supabase_schema.sql](supabase_schema.sql) and [supabase_nsmhp.sql](supabase_nsmhp.sql), and configure the Supabase URL and anon key in `js/supabase-config.js`.

Apply [supabase_admin_add_user.sql](supabase_admin_add_user.sql) after the portal access migration to enable **Add user**, the mandatory first-login password change, and the Admin/QC data entry progress dashboard.

For an existing deployment, apply [supabase_remove_password_minimum.sql](supabase_remove_password_minimum.sql) after the portal and add-user migrations to remove the old 16-character minimum. Passwords must still fit within 72 bytes.

From the SQL Editor, set Arsalan's unique password. Replace the placeholder with a generated password of up to 72 bytes. Share it with Arsalan privately.

```sql
select des_private.set_admin_password('REPLACE_WITH_A_GENERATED_PASSWORD');
```

Deploy the updated static files together with this database change. The migration replaces the development access policies, and the previous frontend depends on those policies. Verify that an existing DEO can sign in, that changing a project assignment blocks its form and database access, and that Arsalan can make and reverse an account change. Existing non-Admin credentials may still use the legacy shared passwords.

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

This warns about matching participant details entered in the current form session. The database rejects duplicate submissions across sessions and operators using serial and stream for Usual Imp., and serial, programme route, wave, and stream for NSMHP. Both forms preserve typed responses when a duplicate is rejected. Apply [supabase_submission_insert_only.sql](supabase_submission_insert_only.sql) after publishing the insert-only forms to remove direct update access to saved submissions. Use the QC workflow to record verified values separately from the original submissions.

## Configuration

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

- Confirm that committing the Supabase anon key in `js/supabase-config.js` is acceptable for this project. Supabase anon keys are intended for browser use, but the database policies must remain restrictive.
- Decide whether to push directly to `main` or push a feature branch first.

Current publish status:

- Use a disposable account to verify removal and restoration after deployment.
- The supporting SQL migrations have been run in Supabase.

## QC Workflow

The GIHD and NSMHP QC pages share the NSMHP dashboard styling in `qc-dashboard.css`. The School, Class and Section filters scope comparisons, counts, error reports and exports. Both pages show how each count is calculated, the total it is based on, and when the data was last loaded in Pakistan time. A failed refresh keeps the last loaded figures and displays a warning.

QC users sign in on the home page and open the QC dashboard for an assigned project.

The QC dashboard:

- Counts Stream A and Stream B records.
- Matches records by `Serial_No`.
- Compares numeric/select values stored in Supabase.
- Shows differences with Stream A and Stream B values highlighted.
- Allows QC to choose Stream A, choose Stream B, or enter a manual correction.
- Opens one case at a time from the filtered right-side selector and saves its choices with a single button.
- Shows fully corrected cases in a separate discrepancy report tab with item, wrong-stream and DEO summaries.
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
7. Set the deployed Web App URL as the Supabase Edge Function secret `DES_GOOGLE_SHEETS_WEB_APP_URL`.
8. Deploy `des-export-sheet-row` with JWT verification disabled. The function checks `des_export_allowed` using the signed-in portal session.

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
    SpreadsheetApp.flush();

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

- Case File Assignment has an Assignment tab for managing files and a Schedule tab for viewing active assignments across accessible projects by file date.
- DEOs use My Schedule to view their own active assignments by date. Each NSMHP location with a wave and stream has an **Open Data Entry Form** link. It opens the assigned Pre/Post and Stream A/B form, routes Classes 6 and 7 to the school’s MM&F form and Class 8 to EASE, and fills the school, class, and any assigned section. After each successful save, the next student starts with those shared details and blank student responses. Gender carries forward only when the DEO confirms it. Opening another assignment starts with that assignment’s details. Apply `supabase_my_schedule.sql` after the assignment migration to enable the server-side ownership check.

- Case file sections are optional. Each row can save a Cases count and its source. NSMHP rows can fill from an exact, unambiguous Students Present count in the Assessment Log for the selected wave. Total cases sums the rows when all counts are known. A manual file total takes precedence. Older files retain their current manual total or legacy log lookup until edited. Apply `supabase_case_file_assignments.sql`, then reapply `supabase_my_progress.sql` before publishing the updated form.

- Signed-in portal pages share `portal-sidebar.css` and `js/portal-sidebar.js`. Keep primary navigation in the fixed left sidebar; place page-specific tabs inside the page content. The sidebar can be pinned or left as an icon rail that expands on hover.
- Verification offers Case verification and Data Entry Report tabs. Correction choices start empty. Keyboard 1 selects Stream A and advances, 2 selects Stream B and advances, and 0 focuses a manual value box. Save requires a choice for every visible difference; resolved cases can be reopened with Edit verified case.

- Keep field `id` values stable once data collection starts. These IDs become Google Sheets column headers.
- Do not reuse a field ID for a different question.
- Update both form labels and Google Sheets documentation when questionnaire wording changes.
- Keep `School_ID` option values aligned with the field manual/codebook.
- Test both streams after changing the form or Apps Script.
- For QC exports, the Sheets script must return JSON with `ok: true` only after saving the row, or an explicit `ok: false` on failure. The portal treats a missing or unreadable receipt as unconfirmed.

## Known Limitations

- Password hashing is currently done in the browser with SHA-256. For production, move authentication to Supabase Auth, an Edge Function, or a server-side RPC so password hashes are never readable by the browser.
- Strict per-user RLS is limited by the static custom-login approach. `supabase_schema.sql` includes development policies plus a production RLS direction using JWT claims.
- Duplicate detection in the form UI is session-only. Supabase enforces one record per `serial_no + stream`.
- Records are not saved offline if the browser closes before submission.
- The project does not include automated tests.
- Google Sheets availability depends on the deployed Apps Script endpoint and network connectivity.

## Suggestions

DEOs and QCs can open **Make a suggestion** from the portal menu. Admins and Super Users can read submissions in **Suggestions inbox**. The inbox lists sender and subject. Open a row to read the message. The red envelope badge counts unread suggestions separately for each Admin and Super User. Apply `supabase_suggestion_unread.sql` after the initial migration before publishing the inbox update. Apply `supabase_portal_suggestions.sql` before publishing the portal files.
