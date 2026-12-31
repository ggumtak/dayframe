package com.ggumtak.dayframe.widgetquickadd

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Exposes native availability and syncs the user's accent palette to SharedPreferences so
 * the overlay windows can match the app's appearance without launching MainActivity. Hands over what was written in the
 * 관찰일기 widget's window ([DiaryNotes]).
 */
class WidgetQuickAddModule : Module() {
  private val written: () -> Unit = { sendEvent("onDiaryNote") }

  override fun definition() = ModuleDefinition {
    Name("DayframeWidgetQuickAdd")
    Events("onDiaryNote")

    OnCreate { DiaryNotes.listener = written }
    // A reload makes the next module before it drops this one.
    OnDestroy { if (DiaryNotes.listener === written) DiaryNotes.listener = null }

    Function("isAvailable") {
      true
    }

    Function("setAccentColor") { lightHex: String, darkHex: String ->
      val ctx = appContext.reactContext?.applicationContext ?: return@Function
      val light = lightHex.trim()
      val dark = darkHex.trim()
      ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_ACCENT_LIGHT, light)
        .putString(KEY_ACCENT_DARK, dark)
        .apply()
    }

    AsyncFunction("diaryNotes") { account: String, promise: Promise ->
      file(promise) { app ->
        DiaryNotes.signedIn(app, account).map {
          mapOf("id" to it.id, "text" to it.text, "at" to it.at.toDouble(), "zone" to it.zone, "seen" to it.seen)
        }
      }
    }
    AsyncFunction("tryDiaryNote") { id: String, seen: Int, promise: Promise -> file(promise) { DiaryNotes.tried(it, id, seen) } }
    AsyncFunction("dropDiaryNotes") { ids: List<String>, promise: Promise -> file(promise) { DiaryNotes.drop(it, ids) } }
    AsyncFunction("leaveDiary") { promise: Promise -> file(promise) { DiaryNotes.signedOut(it) } }
  }

  private fun file(promise: Promise, run: (Context) -> Any?) {
    val app = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).applicationContext
    DiaryNotes.filing.execute {
      try {
        val result = run(app)
        promise.resolve(if (result is Unit) null else result)
      } catch (error: Throwable) {
        promise.reject(CodedException("ERR_DIARY_NOTES", error.message ?: "Failed", error))
      }
    }
  }

  internal companion object {
    const val PREFS_NAME = "dayframe_widget_overlay"
    const val KEY_ACCENT_LIGHT = "accent_light"
    const val KEY_ACCENT_DARK = "accent_dark"
  }
}
