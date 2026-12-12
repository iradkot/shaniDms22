# Android background glucose alerts

Glucose alert rules fire on Android even while the app is closed. The rules are
checked by native code, not by JavaScript, because Android stops an app's
JavaScript soon after the app leaves the screen.

## How it works

1. **Rules go to native.** `useAndroidBackgroundGlucoseAlerts` sends the active
   Workspace's rules, delivery mode, locale and Nightscout source identity to
   `GlucoseLiveModule.configureGlucoseAlerts` whenever any of them change, and
   again with each new reading. Native keeps a copy in `GlucoseAlertStore`.
2. **Native checks every new reading.** Each native glucose refresh calls
   `GlucoseAlertEngine.onGlucoseSample`: the foreground service loop (every
   minute while awake), the exact alarm (every 2 minutes, also in deep sleep),
   WorkManager, and readings pushed by the open app. Each reading is checked
   once. Rules only apply to readings from the same Nightscout source.
3. **The decision matches JavaScript.** `GlucoseAlertRules.kt` ports
   `evaluateAlertRule` (strict limits, overnight windows, trend, 20-minute
   cooldown). `GlucoseAlertRulesTest` holds the parity cases. Change both
   together.
4. **History reaches the app later.** Alerts that fire natively wait in a small
   queue. When the app runs, the hook copies them into the Update Center (using
   the occurrence ID as the idempotency key) and then removes them from the
   queue.
5. **Only one checker at a time.** `getGlucoseAlertingStatus` tells the app
   whether native is checking this Workspace's rules. When it is not (for
   example, background sync is off because the Nightscout site has no token or
   API secret), `useGlucoseRuleNotifications` checks them while the app is
   open, as before. Native rules are cleared when their Workspace stops being
   active, on sign-out and on account deletion.

## Glucose forecast alerts

In Android Preview and development builds, choose a 5-, 10-, or 15-minute
forecast under When should I alert? Then set a limit or range using the usual
condition choices.
The device-local rule checks future points in the selected window from the
published Loop forecast. It uses its own active hours, snooze, and cooldown.
The same native evaluator checks status read by background sync and status
received by the open app. A forecast can update between CGM readings, and the
Update Center records the rule name and predicted glucose.

Existing predicted-low rules keep their limits, lead times, and notification
history. Earlier Android builds can still read below-70 rules with a 5- or
10-minute horizon. Other forecast rules are kept on the device for the next
update. An enabled preference from the earlier single-setting design becomes a
separate all-day below-70 alert. On an upgrade, background jobs can
keep using the previous configuration until the app first opens and saves the
migrated rules.

## Alarm mode

The `alarm` delivery mode rings like an alarm clock. `GlucoseAlarmPlayer`
plays the chosen sound on the alarm stream, so the ringer's silent and vibrate
modes do not mute it. If the alarm volume is zero it is raised to half while
ringing, then restored. It loops with vibration for up to 5 minutes, or until
Stop, Snooze, swiping the notification away, or opening the app. The sound
comes from the system ringtone picker (`pickAlarmSound`); without a choice it
uses the phone's default alarm sound.

Total-silence Do Not Disturb can still block it. iOS has no alarm mode: it
cannot ring through silent mode without Apple's Critical Alerts entitlement.

## Staying alive

- The monitoring foreground service uses the `specialUse` type. `dataSync` is
  limited to six hours a day on Android 15 and cannot start after a reboot.
  It runs whenever live mode is on or any alert rule is enabled.
- With alert rules enabled, the refresh alarm is an exact
  `setExactAndAllowWhileIdle` alarm every 2 minutes (`USE_EXACT_ALARM` on
  Android 13+). Each alarm restarts the service if Android stopped it. If the
  download fails (often the network is not back yet), WorkManager retries it
  once the network returns.
- The Glucose alerts screen shows whether notifications, battery limits and
  exact alarms allow background alerts, with a button to fix each one.
  Some phone makers add their own battery limits; the screen mentions them.

`USE_EXACT_ALARM` and `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` need a policy
declaration before any Google Play release.
