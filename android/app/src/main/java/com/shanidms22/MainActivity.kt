package com.shanidms22

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.shanidms22.glucose.GlucoseAlarmPlayer
import com.shanidms22.glucose.GlucoseAlertNotifier
import com.shanidms22.glucose.WidgetDestination

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "shaniDms22"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    val fromWidget = WidgetDestination.capture(intent, restored = savedInstanceState != null)
    super.onCreate(savedInstanceState)
    // A recreated activity (rotation, restore from Recents) still holds its old launch intent.
    val fromHistory = (intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (savedInstanceState == null && !fromHistory) stopAlarmIfOpenedFromAlert(intent)
    consumeAlertIntent()
    if (fromWidget) notifyWidgetDestination()
  }

  override fun onNewIntent(intent: Intent) {
    val fromWidget = WidgetDestination.capture(intent)
    super.onNewIntent(intent)
    stopAlarmIfOpenedFromAlert(intent)
    consumeAlertIntent()
    if (fromWidget) notifyWidgetDestination()
  }

  private fun notifyWidgetDestination() {
    // A mounted navigator needs a wakeup. A cold navigator consumes the launch on mount.
    val context = reactDelegate?.currentReactContext ?: return
    if (context.hasActiveReactInstance()) context.emitDeviceEvent("widgetDestinationChanged")
  }

  /**
   * Opening the app acknowledges a ringing glucose alarm. This also covers phones where
   * notifications are blocked, so there is no Stop button to press.
   */
  override fun onResume() {
    super.onResume()
    GlucoseAlarmPlayer.stop(this)
  }

  private fun stopAlarmIfOpenedFromAlert(intent: Intent?) {
    if (intent?.action == GlucoseAlertNotifier.ACTION_OPEN_FROM_ALERT) {
      GlucoseAlarmPlayer.stop(this)
    }
  }

  private fun consumeAlertIntent() {
    val current = intent ?: return
    if (current.action == GlucoseAlertNotifier.ACTION_OPEN_FROM_ALERT) {
      setIntent(Intent(current).setAction(Intent.ACTION_MAIN))
    }
  }
}
