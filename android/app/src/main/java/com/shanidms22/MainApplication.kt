package com.shanidms22

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.load
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost
import com.facebook.react.soloader.OpenSourceMergedSoMapping
import com.facebook.soloader.SoLoader
import com.reactcommunity.rndatetimepicker.RNDateTimePickerPackage
import com.shanidms22.e2e.E2EConfigPackage
import com.shanidms22.glucose.GlucoseLivePackage
import com.shanidms22.glucose.WidgetAccountSession
import com.google.firebase.auth.FirebaseAuth
import com.shanidms22.runtime.ShaniDmsRuntimeConfigPackage

class MainApplication : Application(), ReactApplication, WidgetAccountSession {

  override val currentWidgetOwnerId: String?
    get() = FirebaseAuth.getInstance().currentUser?.uid

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              // Packages that cannot be autolinked yet can be added manually here, for example:
              // add(MyReactNativePackage())
              val hasDateTimePicker = any { it.javaClass.name == RNDateTimePickerPackage::class.java.name }
              if (!hasDateTimePicker) {
                add(RNDateTimePickerPackage())
              }
              add(E2EConfigPackage())
              add(GlucoseLivePackage())
              add(ShaniDmsRuntimeConfigPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    SoLoader.init(this, OpenSourceMergedSoMapping)
    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // If you opted-in for the New Architecture, we load the native entry point for this app.
      load()
    }
  }
}
