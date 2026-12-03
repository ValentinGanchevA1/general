package com.g88

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.google.android.gms.maps.MapsInitializer
import com.google.android.gms.maps.MapsInitializer.Renderer
import com.google.android.gms.maps.OnMapsSdkInitializedCallback

class MainApplication : Application(), ReactApplication, OnMapsSdkInitializedCallback {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
    )
  }

  override fun onMapsSdkInitialized(renderer: Renderer) {
    android.util.Log.d("G88:Maps", "Maps SDK ready — renderer: $renderer")
  }

  override fun onCreate() {
    super.onCreate()
    if (BuildConfig.WORLDS_MOCK) {
      loadReactNative(this)
      return
    }
    try {
      MapsInitializer.initialize(applicationContext, Renderer.LATEST, this)
    } catch (e: Exception) {
      // Play Services unavailable (stock emulator, CI, etc.) — maps will degrade gracefully.
      android.util.Log.e("G88:Maps", "MapsInitializer failed: ${e.message}")
    }
    loadReactNative(this)
  }
}
