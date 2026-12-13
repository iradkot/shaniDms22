# Pilot release safety

The default release exposes measured Nightscout data, journals, charts and retrospective analysis. It does not expose AI advice for now or an impending meal, or any experimental future glucose curves. Retrospective AI is still not clinically validated and must not be used to make treatment or dosing decisions.

The day graph also displays a current prediction already published by Loop through Nightscout, labeled as a Loop forecast. It shows up to 30 minutes ahead, including across midnight. This display does not generate a new prediction or mix predicted values into measured glucose statistics.

In pilot and production, the full-size [Android summary widget](android-summary-widget.md) and the glucose graph widget display the same two published Loop values beside the measured reading. Android Preview additionally supports device-local alerts based on published Loop values. Production keeps the displays with forecast alerts disabled.

## Build declaration

`SHANI_RELEASE_CHANNEL` accepts `pilot`, `production` or `development`. The build tooling substitutes the immutable `__SHANI_RELEASE_CHANNEL__` constant in JavaScript. Android uses `BuildConfig.SHANI_EXPERIMENTAL_FEATURES_ENABLED` for experiments and `BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED` for published Loop alerts. Omission at build time defaults to `pilot`. Unknown settings are rejected by the build tooling. An absent or unknown JavaScript constant keeps both capabilities off.

Only an explicitly configured `development` build enables the retained experimental implementations. Downloaded runtime configuration, preferences, account data and navigation parameters cannot enable them. Development builds are for internal testing. They must not be distributed to pilot participants.

Web builds stamp the same compiled channel into `.shani-release.json`. The deployment script requires a valid pilot or production artifact manifest before authentication, network requests or writes. Changing the publishing shell's environment cannot make a prebuilt development artifact publishable. The hidden manifest is omitted from upload and offline precaching.

## Enforced boundaries

- The shared recommendation runtime rejects current and meal requests before reading evidence or transmitting to an AI provider. Deep links, legacy missions, retries, resumed sessions and feedback revisions use that boundary.
- The recommendation orchestrator independently rejects those requests. Allowed weekly, monthly and focused analyses use retrospective-only instructions, including for follow-up messages, and retain the existing treatment/dose output check.
- Saved current/meal transcripts and legacy transcripts without explicit retrospective request metadata are hidden. Retained legacy engine messages and meal-image actions are hidden too. The older Home current recommendation path cannot generate, save or show its previous answers.
- The experimental forecast loader rejects direct calls before Nightscout reads, cache returns and publication. History warming and in-flight completion recheck the policy. The day graph uses a separate recent-data loader for published Loop predictions in restricted builds. Chart and card renderers filter out experimental sources, including retained props. Fresh glucose, upload, Loop and prediction timestamps are required; stale forecasts and responses from a previous source are discarded.
- Legacy Loop prediction headers and Android projection payloads omit future values. Measured glucose, trends, IOB/COB and recorded history remain available.
- Experimental Android forecast generation, writes and reads enforce the native build flag. Reading or writing widget state in a restricted build removes retained experimental forecast/projection preferences, including after an upgrade before foreground JavaScript starts. The graph widget hides experimental curves, their summary and the multi-source legend.
- In restricted builds, both widgets accept only a [fresh published Loop pair](GLUCOSE_FORECAST.md#android-behavior) tied to the current source and CGM reading. The pair uses separate storage and cannot come from experimental snapshots or legacy projections.
- The alert editor and Android alert engine use the separate published Loop alert capability in Preview and development. The engine checks fresh, source-matched Loop points against the user's threshold and lead time.

## Validation

Unit tests cover default/invalid declarations, current and meal provider bypasses, saved routes/history, late evidence and forecasts, retained widget projections, bilingual pilot controls and both native and browser adapters. Existing experimental feature tests explicitly opt into the development declaration.

Run the focused suites:

```powershell
npx jest __tests__/modules/releaseSafety/policy.test.ts __tests__/aiRecommendations/recommendationOrchestrator.test.ts __tests__/modules/glucoseForecast/loader.test.ts __tests__/product/ai/recommendationRuntime.test.tsx __tests__/product/ai/AiAnalystModuleView.test.tsx __tests__/product/ai/legacyAiRuntimeAdapter.test.tsx __tests__/platform/web/useBrowserAiAnalystRuntime.test.tsx __tests__/product/dayGraph/GlucoseForecast.test.tsx __tests__/androidGlucoseLiveSurface.test.ts __tests__/aiHomeRecommendationStore.workspaceIsolation.test.ts --runInBand --silent
```

These checks cover application behavior and do not establish clinical validity. Physical-device installation, upgrade, offline, reboot and screen-off alert verification are separate release checks. For the widget upgrade case, install a development build, create a forecast snapshot, then upgrade to the pilot build without clearing storage. Before opening the app, verify that measured graph history remains and experimental forecasts are absent. Both widgets may show only a valid published Loop pair.
