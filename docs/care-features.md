# Care features: review guide

These additions are on branch `shreya`. They extend the existing screening application without changing the `Screening` schema, AI predictions, review lifecycle, patient report response, or authentication contracts. There is no data migration or backfill.

## Where to find the features

| Role | Navigation | URL | What to try |
| --- | --- | --- | --- |
| Doctor | Triage Queue | `/doctor/triage` | Search/filter pending cases, expand an assessment, record quality or priority, then open the existing screening review. |
| Doctor | Scan Comparison | `/doctor/progress` | Select a connected patient, record each scan's eye, inspect the reviewed grade timeline, and compare images at a shared zoom level. |
| Doctor | Care Coordination | `/doctor/care` | Schedule a follow-up, refer an approved screening, and manage incoming referrals and consultations. |
| Patient | Progress | `/patient/progress` | The existing progress chart remains. A scan comparison section is added underneath. |
| Patient | My Care Plan | `/patient/care` | Confirm/cancel appointments, inspect referrals and their history, and read care updates. |
| Both | Care notifications | `/<role>/care?tab=notifications` | Read persistent notifications and enable/disable appointment reminders for the account. |

Approved screening cards in **Results & Reviews** include a **Plan follow-up / referral** shortcut. Triage links open the selected screening in that same existing review page; **Show all screenings** restores the complete list.

## Try the complete journey

1. Use an existing verified doctor and a connected patient. Create two screenings using the existing upload flow and approve their reports.
2. In **Scan Comparison**, select the patient. On each scan, record whether it is the left or right eye. Same-eye approved results can be compared; the doctor timeline keeps the two eyes separate.
3. Create another screening and leave it pending. Open **Triage Queue**, assess its image quality, and mark it high priority. Its ranking and reasons update. Open **Review screening** and use the existing approval/rejection controls.
4. From an approved result, choose **Plan follow-up / referral**, select a future appointment time and location, and save. Times are entered and displayed in the browser's local timezone and stored as UTC.
5. Sign in as the patient. Open **My Care Plan**, confirm the appointment, then inspect the appointment timeline and **Updates** inbox.
6. To try a referral, the patient must first establish accepted connections with two verified doctors using the existing **Find Doctors** flow. The original doctor refers an approved screening to the second doctor. The second doctor accepts, views the attached approved findings, and schedules a consultation using the accepted-referral entry in the screening selector.
7. Complete or cancel the linked consultation before completing its referral. The patient or referring doctor can cancel an open referral; linked active consultations are cancelled with it. All transitions remain in their histories.

## Compatibility and access boundaries

- Existing reports, patient histories and review statuses are retained. No historical record is rewritten.
- Image bytes and clinician assessments are stored separately in `ScanCapture`. Images are captured for new screenings only, after successful inference and persistence. An archive failure is logged without failing the existing screening request.
- Earlier scans without an archive show **Image not archived**. Their classifications and reports remain available. The application cannot reconstruct an image from old filename metadata.
- Images are served through an authenticated endpoint with private, no-store responses. Patients can retrieve only their own approved scans. A specialist needs an accepted connection and an accepted/completed referral to view its attached approved image/findings; referrals do not unlock the original doctor's entire screening history.
- Doctor assessments do not change AI outputs. Grade comparisons require two different approved scans of the same recorded eye. The chart excludes unknown-eye, pending and rejected results.
- The existing patient progress chart is preserved as requested; the added comparison view applies the stricter eye-specific comparison rules.
- New records use separate collections for captures, referrals, appointments, care notifications and account reminder preferences. No email, SMS or external calendar provider is introduced.

## Triage rules

This is transparent prototype workflow prioritization, not a validated clinical urgency algorithm. Every case shows its reasons. Quality is explicitly assessed by a doctor; there is no automatic blur/exposure detector in this change.

The score uses 20 points per model grade, +40 for limited quality, +120 for ungradable images, +35 for confidence below 60%, +200 for doctor-marked high priority, and one point per waiting day capped at 30. Scores of 100+ show **Review first**, 40+ **Prioritized**, and lower scores **Routine**. Ties use oldest screening first. A routine marker does not suppress quality or model signals. No treatment deadline is calculated.

## Reminder delivery

- Persistent **in-app** notifications are delivered to the doctor and patient for appointments, with separate referral/appointment change updates.
- A worker runs at backend startup and every 60 seconds. Opening the inbox also attempts delivery. It catches up after downtime.
- Active visits receive one upcoming reminder in the 24-hour window before the visit and one overdue reminder if still open afterward. Due times are set by the doctor.
- Unique delivery keys prevent duplicates across retries and processes. Confirming attendance does not send another copy. Rescheduling starts a new reminder schedule and requires patient confirmation again.
- Completing/cancelling a visit stops its reminders. Closing a referral cancels its linked active appointments. Optimistic version checks reject conflicting lifecycle updates.
- The **Updates** reminder switch is stored on the account in the database and applies across devices. Existing local notification settings elsewhere remain unchanged; the new switch governs these appointment reminders.
- The backend must be running for scheduled delivery. Messages remain available when a user signs in later. The UI badge refreshes every 30 seconds while visible; the open care workspace refreshes every 60 seconds.

## Verification

From `backend`:

```powershell
npm run build:check
npm run test:care
```

From `frontend`:

```powershell
npm run build
```

The integration suite starts a disposable local MongoDB instance, creates synthetic users, uses mock ML inference, and shuts the instance down afterward. It does **not** read `.env` or access the configured application database. Tests require Node 20.19+ and a first-run MongoDB test-binary download. This verifies application integration, not ML accuracy or clinical validation.

For a separate synthetic UI review:

```powershell
# Terminal 1, backend
npm run test:care -- --serve

# Terminal 2, frontend
$env:API_PROXY_TARGET = 'http://127.0.0.1:5101'
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

The test runner prints synthetic sign-in details. Only the temporary test database is used. Stop both processes after review. Normal startup commands and the default backend proxy at port 5001 are unchanged.
