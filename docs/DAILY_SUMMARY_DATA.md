# Daily summary data

The in-app Daily Overview, Personal Home and Android summary widget show total
insulin including basal and bolus. Recorded facts retain their original coverage.
When needed, a separate clearly labeled estimate fills uncovered basal time.
For new consumers, start with [Data access and calculations](DATA_ACCESS.md).

## Entry points

- `src/services/insulin/recordedInsulin.ts`: pure treatment-to-summary calculation.
- `src/services/insulin/estimatedBasal.ts`: pure reconstruction of uncovered basal.
- `src/services/insulin/summarizeInsulinWindow.ts` combines recorded evidence and
  optional estimates for daily summaries, comparisons and chart contexts.
- `functions/src/shared/nightscoutProfileHistory.ts` reads profile history for
  the native app and browser proxy. The caller supplies its own transport.
- `src/services/insulin/recordedInsulinDataSource.ts`: one fresh, account-scoped
  treatment snapshot reused for the selected day and its seven comparison days.
- `src/services/insulin/createRecordedInsulinDataSource.ts`: the same loader with
  injected browser/native/test transport; pure implementation without native imports.
- `src/modules/dailyOverview/domain`: local calendar windows and comparisons.
- `src/product/dailyOverview`: range, insulin, comparison and period components.
- `android/.../glucose/WidgetDailySummary.kt`: independent native background sync.
- `android/.../glucose/GlucoseWidgetInsulinData.kt`: native recorded-dose adapter.
- `android/.../glucose/WidgetBasalEstimate.kt`: native reconstruction with separate estimates.

The widget must refresh when JavaScript is suspended. Its native adapter therefore
implements the same recorded-dose rules, checked against the same JSON fixtures in
`__tests__/fixtures`. It does not start a second foreground JavaScript fetch.

## Meaning of the numbers

Today means local midnight through the displayed cutoff. Yesterday and each of the
previous seven days end at that same local clock time, including across daylight
saving changes. A selected completed day uses its full calendar day.

Basal coverage is the duration supported by completed recorded intervals with an
explicit `deliveredUnits`, or Loop's uploaded `amount`. Rate and duration alone do
not establish delivered units, even for Loop records whose end time has passed.
Generic programmed temporary rates and schedule gaps do not establish delivery.
Intervals are clipped to the requested window; conflicting overlaps are excluded.
Mutable and unfinished events are excluded. Snapshot observation time stays fixed
when a cached result is reused; waiting cannot make an old dose record more final.

Bolus records with a duration are allocated by overlap, including Loop's `normal`
boluses. Interval allocation is proportional to duration, not a measurement of
individual pump pulses. Distinct dose identities remain distinct; duplicate
versions of one identity do not add another dose. Numeric epoch timestamps and
ISO timestamps follow the same rules in the app, Web decoder and native widget.

An available recorded summary requires known bolus and complete basal coverage.
A partial summary preserves known components and coverage. Its basal-plus-bolus
sum is a recorded subtotal, not the full daily amount. Valid explicit estimates
add separate estimated basal and total fields without promoting recorded quality.
Comparisons prefer recorded totals, then total estimates, then bolus only.
Partial recorded basal spans cannot be compared as daily usage: equal coverage
percentages do not establish that the same hours were observed. Mixed
complete/estimated totals are labeled estimates.
The weekly average requires all seven days for the basis being compared.

Personal Home's weekly insulin chart shows the last seven completed local days.
It preserves partial recorded summaries instead of discarding them as missing.
Each day prefers a complete recorded total, then a valid estimated total, then
the known recorded components. Estimated totals and partial recorded amounts
are labeled on their columns. The day count includes days with a displayed
amount, including an explicit zero; missing or failed days remain gaps.
Partial recorded bars are not full daily totals or inputs to a weekly average.

Loop can report adjacent temporary basal events with starts on whole seconds
and durations in fractional minutes. For estimates only, a duration-derived
overlap shorter than one second is aligned to the next start if both events
are completed temp basals with explicit amounts from the same Loop uploader.
Both starts must be whole seconds, both ends must be duration-derived, and
both starts and ends must increase. The estimator preserves both amounts
before splitting at schedule changes. For a historical cutoff, a unique completed
successor in the next second can establish the boundary, without adding any
later delivery. Other conflicts within the window still block the estimate.
Recorded coverage and subtotals always use the original intervals.

Reconstruction overlays completed delivered basal amounts before filling gaps
from the profile, temp rates or suspension. Temp basal replaces scheduled basal,
so the same interval is never counted twice. Unfinished/mutable doses contribute
only programmed rates to the estimate, never recorded delivery. Schedules require
a midnight entry, unique times and matching textual/numeric times. Schedule
integration uses the profile timezone and actual elapsed time across DST.
Effective profile history supplies the carry-in schedule and every update through
the cutoff. Re-uploading a profile during the day no longer removes the estimate.
Actual schedule changes split the integration at their effective timestamps;
a later schedule is never applied backwards. Native and browser history reads
require an unsaturated response. Historical cached histories can extend through
the full day, but reconstruction uses only the requested matched-time cutoff.
Latest and carry-in probes retain equal-timestamp duplicates. Bounded complete
reads of that timestamp expose conflicting schedules, which disable the estimate;
identical duplicates remain usable. The browser feeds normalized schedules directly
to the shared typed history builder rather than reconstructing raw Nightscout JSON.
Invalid or ambiguous controls and unresolved Profile Switch treatments disable the estimate.
Profile failures leave the recorded subtotal available.

The Android widget displays a reconstructed amount with an approximation
sign and keeps the recorded evidence separate. An unavailable bolus can
prevent a total without hiding a valid basal estimate. When reconstruction
also fails, partial basal and recorded subtotals remain visible. Only a known
total supports a basal/bolus split. The legacy Home row, Day Graph and Therapy Context also use the
canonical raw recorded-dose amount and revision rules; interrupted boluses use
delivered units, not the programmed amount. IOB stays a separate current value.
Comparison amounts remain visible when the widget is too short for comparison
charts. Coverage just below 100% is displayed as `<100%`, never rounded to complete.
With a valid total estimate, basal/bolus amounts and ratios use that same estimate
basis; smaller recorded amounts and their coverage remain visible separately.

Old native cached insulin without recorded evidence is discarded. Glucose can
remain available independently when insulin history fails.
Native cache schema 3 keeps recorded and estimated fields separate. Older schema 2
today facts remain usable, while historical comparisons are rebuilt.
Profile-history cache version 4 discards earlier snapshots that could hide
same-effective-time conflicts. Cached historical treatments retain their original
observation time per record; a winning fresh revision receives the new observation.
A dose cannot become finalized solely because the clock advances between refreshes.

## Glucose interval contract

Daily Overview and the summary widget both weight readings by observed time.
Each valid reading (20–600 mg/dL) covers time until the next valid reading, the
sample cadence limit (normally five minutes), or the displayed cutoff, whichever
comes first. A carry-in reading may cover midnight. Gaps are never filled.

Time in range divides in-range milliseconds by observed milliseconds. CGM coverage
divides observed milliseconds by the elapsed window. Daily descriptive mean/CV
and general Trends statistics remain sample-based. Display rounding can differ
(integer percentages in the widget), but the underlying interval rules match.

## Source evidence for the delivery rules

Verified against these pinned upstream sources:

- [Loop's Nightscout dose conversion](https://github.com/LoopKit/NightscoutService/blob/2cef4896f0704fb112575ab34b596ee7de78e48d/NightscoutServiceKit/Extensions/DoseEntry.swift)
  exports duration even for boluses labeled `normal`, omits scheduled basal doses,
  and keeps temporary basal's delivered amount separate from its programmed rate.
- [Loop's dose uploader](https://github.com/LoopKit/Loop/blob/2df7179c966e5ee5feb05cc9104853d42308dbdb/Loop/Managers/RemoteDataServicesManager.swift)
  reads from [InsulinDeliveryStore](https://github.com/LoopKit/LoopKit/blob/f3eecc265273e9f2f5209b605fb4c84b64598b1a/LoopKit/InsulinKit/InsulinDeliveryStore.swift).
  A rate-only exported record cannot establish a finalized delivered amount.

These are parser contracts, not a claim that a particular user's pump and
Nightscout histories have been reconciled. See the accuracy limits in the data guide.

## Regression checks

`WidgetDailyHttpTransportTest` exercises the production HTTP transport against a
local server reproducing legacy Nightscout object-sort rejection. Latest glucose
still loads in that failure mode, while daily range/treatment requests fail.
Bounded range requests omit unnecessary sort parameters and sort data locally.

Shared recorded-dose fixtures cover delivery amounts, clipping, gaps, overlaps,
deduplication and invalid events. Loader tests check request reuse, stale data and
account changes. Android instrumentation applies actual launcher RemoteViews in
English and Hebrew at several sizes, including incomplete insulin data.
`__tests__/fixtures/estimated-basal.json` is also consumed by TypeScript and Kotlin
for reconstruction and schedule-validation parity.

`__tests__/fixtures/daily-glucose-intervals.json` is also consumed by both platforms.
It covers irregular cadence, gaps, carry-in, duplicate timestamps and short windows.

## Missing basal estimate regression

A recorded subtotal with incomplete basal coverage cannot establish a full daily
amount or be compared directly with another application's complete total.
Standard Loop does not export scheduled basal or its screen's daily total in
device status.

The native host uses the default daily and previous-day adapters. An earlier
host override silently disabled profile reads for every in-app daily card.
`nativeProductHostActivation.test.tsx` now exercises the mounted host, including
the comparison windows. The shared basal fixtures cover the same 6.51% case
in TypeScript and Kotlin. Run both when changing reconstruction.

Synthetic production-transport regressions reproduce an additional cause of a
missing estimate: selecting only the latest intraday profile then rejecting its
effective date because it is after midnight. Tests now replay carry-in profiles,
unchanged re-uploads and genuine rate changes on native, browser and the widget.
Synthetic regressions verify these rules; reconciling an individual day's total
still requires the complete source history and the same observation cutoff.
