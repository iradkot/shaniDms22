package com.shanidms22

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.shanidms22.glucose.GlucoseAlarmPlayer
import com.shanidms22.glucose.GlucoseAlertNotifier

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
    super.onCreate(savedInstanceState)
    stopAlarmIfOpenedFromAlert(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    stopAlarmIfOpenedFromAlert(intent)
  }

  /** Opening a glucose alarm notification acknowledges it, so the ringing stops. */
  private fun stopAlarmIfOpenedFromAlert(intent: Intent?) {
    if (intent?.action == GlucoseAlertNotifier.ACTION_OPEN_FROM_ALERT) {
      GlucoseAlarmPlayer.stop(this)
    }
  }
}
