# Android daily summary widget

The home-screen summary widget shows the current local day, from midnight to the
last summary update. The separate glucose graph widget keeps its selected graph
window.

Tap the glucose graph or the current glucose section to open today's Day Graph.
Time in range and insulin open Daily Overview. At 230 dp wide and 200 dp high
or larger, the ⋯ button next to each section opens its details inside the widget.
Close the detail view to return to the overview. The meal widget opens Meals,
or Settings when disconnected. Meal shortcuts, undo, entry details and comparison
buttons keep their own actions.

Switching the graph between 1h, 2h and 3h zooms the measured trace while
keeping the text readable. The launcher runs the animation locally. Refreshes
and repeated selections do not animate. The cache combines foreground samples
and background readings by timestamp, retaining the last three hours even
across midnight. A short response no longer replaces a longer history. When
the selected range starts before cached data, a bounded request looks for the
older samples. Missing measurements remain gaps.

- **Glucose.** The large number is the latest CGM reading. Two smaller numbers
  show [published Loop forecasts](GLUCOSE_FORECAST.md#android-behavior) at
  +5 and +10 minutes from the reading. Each forecast includes its target time
  in case Android delays a refresh. If the Loop start minute differs from the
  CGM minute, the clock is shown without a relative offset. The pair disappears on refresh if either point has elapsed or the
  source no longer matches the reading.
- **Time in range.** A segmented bar and labeled percentages show low, in-range
  and high glucose. CGM coverage describes the elapsed day. Each reading covers
  at most five minutes. Gaps do not count as time in range.
- **Insulin.** The footer shows bolus and basal amounts with partial basal
  coverage flagged. Details distinguish recorded totals, labeled estimates and
  partial records. The leading value is the daily total. The two columns show
  basal and bolus, with shares only when a valid total is available. A separate
  line shows recorded coverage. A 3% label here means that explicit completed
  basal amounts cover 3% of elapsed time. The schedule and temporary rates can
  still support a full-day estimate through the displayed cutoff.

In insulin details, tap the comparison to switch between yesterday and the
previous seven days, up to the same local time as today's summary. Each widget
remembers its selection. Smaller sizes keep the compact layout without forecasts.

Missing or unusable data shows a placeholder. A prior day's summary is never
relabeled as today. Historical comparisons are withheld when the available data
cannot support them.

## Data refresh

Foreground snapshot loading does not clear the native daily cache. Account
replacement and logout still clear it through the native sync configuration.
Foreground glucose updates and threshold changes request a missing/stale daily
summary, throttled to one attempt per minute for the same source and thresholds.

CGM is published before optional insulin requests. Today's recorded insulin is
published before profile reconstruction and comparison history. Each day uses
the profile effective at midnight and any validated changes through the cutoff.
Repeated uploads of the same profile can use whole-second or millisecond
timestamps. Conflicting uploads leave the estimate unavailable. Past profiles
are cached by source, date and timezone; profile failure does not erase recorded
amounts. Unresolved profile changes keep the estimate unavailable.
Nightscout v1 history uses bounded increasing `count` requests because its list
endpoints do not apply `skip`. A saturated bound stays unknown rather than being
shown as a complete total.

The in-app Daily Overview respects saved card orders and uses the same time
cutoffs. Only explicit delivered basal amounts establish recorded basal.
A rate and duration alone are insufficient. See [data access](DATA_ACCESS.md) and the
[daily data contract](DAILY_SUMMARY_DATA.md) before adding another calculator.

## Verification

From `android`, run the native unit tests:

```powershell
.\gradlew.bat :app:testDebugUnitTest
```

With an Android emulator running, run the native rendering and interaction tests:

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest -PreactNativeArchitectures=x86_64 -PTARGET_ABI=x86_64
```

`WidgetSummaryRenderingTest` renders the actual RemoteViews at several sizes,
including Hebrew, larger text, and missing-data states. It also saves PNGs for
visual inspection.

`WidgetSummaryForecastTest` checks Loop point selection, expiration and source
isolation. `WidgetDailySyncIntegrationTest` exercises native sync, isolated
Android preferences and launcher rendering with synthetic Nightscout responses,
including published forecasts, optional endpoint failures and account replacement.
`WidgetDailyFetchingTest` covers the Nightscout v1 history contract, progressive
publication and independent availability of current and historical insulin.
