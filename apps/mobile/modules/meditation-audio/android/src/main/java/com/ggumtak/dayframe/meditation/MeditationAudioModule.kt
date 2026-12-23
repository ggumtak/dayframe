package com.ggumtak.dayframe.meditation

import android.app.Activity
import android.content.Intent
import android.provider.OpenableColumns
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class MeditationAudioModule : Module() {
  private var picking: Promise? = null
  private val invalidate: () -> Unit = { sendEvent("change") }
  override fun definition() = ModuleDefinition {
    Name("DayframeMeditationAudio")
    Events("change")
    OnStartObserving("change") { Transport.observers.add(invalidate) }
    OnStopObserving("change") { Transport.observers.remove(invalidate) }
    OnDestroy {
      Transport.observers.remove(invalidate)
      Transport.stopPreview()
      picking?.reject("E_PICK","Cancelled",null)
      picking = null
    }
    OnActivityEntersBackground { Transport.stopPreview() }
    AsyncFunction("call") { op: String, payload: String, p: Promise ->
      Transport.call(appContext.reactContext!!.applicationContext,op,JSONObject(payload),p) {
        // A React Modal owns window focus while its host activity remains resumed.
        val activity = appContext.currentActivity
        activity is LifecycleOwner && !activity.isFinishing && !activity.isDestroyed &&
          activity.lifecycle.currentState == Lifecycle.State.RESUMED
      }
    }
    AsyncFunction("stopPreview") { Transport.stopPreview() }
    AsyncFunction("pick") { p: Promise ->
      // A result lost with a recreated activity must not disable the picker until the next restart.
      picking?.reject("E_PICK","Cancelled",null)
      picking = null
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*").addCategory(Intent.CATEGORY_OPENABLE)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      appContext.throwingActivity.startActivityForResult(intent,42371)
      picking = p
    }
    OnActivityResult { _, result ->
      if (result.requestCode == 42371) {
        val p = picking
        picking = null
        val uri = result.data?.data
        if (uri == null || result.resultCode != Activity.RESULT_OK) p?.resolve(null)
        else {
          val resolver = appContext.reactContext?.contentResolver
          kotlin.concurrent.thread {
            val name = runCatching {
              resolver?.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
              }
            }.getOrNull()
            p?.resolve(mapOf("name" to (name ?: "♪"),"uri" to uri.toString()))
          }
        }
      }
    }
  }
}
