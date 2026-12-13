# Recent meals for Android

Add **ShaniDMS → Recent meals** (פעולות אחרונות) from the home screen after signing in and connecting an HTTPS Nightscout site in the app. The widget is independent of the glucose summary. The default layout uses four by three cells. The adjusted size and Android device language determine the layout.

## Logging food

- **Juice** records a fast entry immediately. The default is 10 g of carbohydrate. Another tap within a minute asks for confirmation.
- Choose **Small**, **Medium** or **Large**, then choose fast, medium or slow absorption. The defaults are 20, 40 and 60 g. Change amounts in the widget settings.
- **Other** opens an in-app editor for the amount, absorption and local time within the past day. Amounts support one decimal place.
- Use the header to undo a new entry for 15 seconds. Tap a report to see its details. Local and queued entries can be edited or removed before submission.

These amounts are configurable examples. The graph shows elapsed and remaining portions of estimated 30, 180 and 300 minute absorption windows. The juice check time is a label, with no additional alarm. The widget does not assess whether a treatment is sufficient.

## History and measurements

The widget journal contains reports recorded from this widget on this device for this account and site. It does not import other Nightscout treatments or automatically create links in the separate app Journal. The details page shows the change between actual sensor readings near the report and the latest point within the window. Missing readings remain missing.

The optional comparison shows median measured changes at 15, 30 and 60 minutes across at least three prior reports with the same food category, grams and absorption setting. Reports with other widget food windows overlapping the first hour are excluded. A usable hour needs at least 48 observed minutes and readings near all four endpoints. Insulin, exercise, unrecorded meals and other factors can affect results. These are historical observations, not predictions.

## Nightscout delivery

Open widget settings, verify the destination, enable **Sync new entries to Nightscout** and save. Use a credential with treatment read and create access. The widget reuses the existing encrypted Android credential. It cannot change the site's permissions.

**Check Nightscout permissions** makes read-only requests for `api:treatments:read`, `api:treatments:create` and the site's API and Careportal status. An inconclusive result on an older site or a credential without status access does not block submission. Checking permissions never creates a treatment.

Only new reports are queued automatically after opt-in. To send a report marked **Local only**, tap the existing report, enable sync in settings if needed, then choose **Send to Nightscout**. The original time and identifier are preserved. Do not recreate the report. The queue waits for network connectivity and the undo period. Disabling sync or disconnecting pauses unsent entries, which become local. Changing the site or account does not transfer entries to the new destination.

The widget checks for a conflicting treatment at that time, sends one carbohydrate record with a stable identifier and reads the record back. A successful status requires a matching record. An ambiguous result enables **Verify** only. Check the site before logging the same food again. Permission errors require a credential with sufficient access. Sent reports are corrected in Nightscout.

After **Synced**, open **Reports → Treatments** in Nightscout, select the date of the entry and look for **ShaniDMS** in **Entered by**. The selected date matters for reports uploaded later.

This creates a Care Portal `Carb Correction` with source `ShaniDMS`, food type, carbohydrate grams, time and absorption duration. The widget sends no insulin or Loop remote command. Connected tools may use the record, so avoid reporting the same carbohydrates twice. See [data handling](NIGHTSCOUT_READ_ONLY_PILOT.md).

## Verification

Use synthetic accounts and an isolated Nightscout instance for any end-to-end testing. Cover denied creation, no network, lost POST response, reconnect, account deletion and source changes. The automated transport suite uses stubbed HTTP responses. The Android integration tests use real local storage with synthetic identities and an injected transport.
