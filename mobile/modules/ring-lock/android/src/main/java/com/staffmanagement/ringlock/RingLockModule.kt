package com.staffmanagement.ringlock

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RingLockModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("RingLock")

    Function("locked") { context?.let { LockScreen.locked(it) } ?: false }

    AsyncFunction("allow") { LockScreen.show(true) }.runOnQueue(Queues.MAIN)

    AsyncFunction("end") { LockScreen.show(false) }.runOnQueue(Queues.MAIN)

    // Since Android 14 the phone's owner can take this permission away.
    Function("mayFill") {
      Build.VERSION.SDK_INT < 34 || context?.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() != false
    }

    AsyncFunction("askToFill") {
      val here = context
      if (here != null && Build.VERSION.SDK_INT >= 34) {
        here.startActivity(
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${here.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      }
    }.runOnQueue(Queues.MAIN)
  }
}
