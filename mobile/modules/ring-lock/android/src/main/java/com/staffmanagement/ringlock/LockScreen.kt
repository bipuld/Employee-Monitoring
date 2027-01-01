package com.staffmanagement.ringlock

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.view.WindowManager
import java.lang.ref.WeakReference

/**
 * Lets the app show above the lock screen while a call or an alarm rings, and at no other time.
 * Otherwise anyone who picks up a locked phone could read the app.
 */
object LockScreen {
  private var window = WeakReference<Activity>(null)

  fun locked(context: Context) = context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true

  private fun awake(context: Context) = context.getSystemService(PowerManager::class.java)?.isInteractive != false

  fun show(on: Boolean) {
    window.get()?.let { show(it, on) }
  }

  private fun show(activity: Activity, on: Boolean) {
    if (Build.VERSION.SDK_INT >= 27) {
      activity.setShowWhenLocked(on)
      activity.setTurnScreenOn(on)
      return
    }
    @Suppress("DEPRECATION")
    val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
    if (on) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
  }

  /** Only a ringing notification can open the app on a locked or sleeping phone. */
  fun opened(activity: Activity? = window.get()) {
    if (activity != null && (locked(activity) || !awake(activity))) show(activity, true)
  }

  fun watch(activity: Activity) {
    window = WeakReference(activity)
    opened(activity)
    activity.application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      override fun onActivityResumed(a: Activity) {
        if (a === activity && !locked(a)) show(a, false)
      }

      override fun onActivityStopped(a: Activity) {
        // Left for another app: only a ringing notification brings it back while the phone is locked.
        // Not when the screen was switched off on it, or it would stay above the lock screen.
        if (a === activity && awake(a) && !locked(a)) show(a, true)
      }

      override fun onActivityDestroyed(a: Activity) {
        if (a === activity) a.application.unregisterActivityLifecycleCallbacks(this)
      }

      override fun onActivityCreated(a: Activity, state: Bundle?) = Unit
      override fun onActivityStarted(a: Activity) = Unit
      override fun onActivityPaused(a: Activity) = Unit
      override fun onActivitySaveInstanceState(a: Activity, state: Bundle) = Unit
    })
  }
}
