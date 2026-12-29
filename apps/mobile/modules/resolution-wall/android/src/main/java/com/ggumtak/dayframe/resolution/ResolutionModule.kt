package com.ggumtak.dayframe.resolution

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor

/** The parts of the 다짐 outside the app: the lock screen picture ([LockScreen]), the widget's clock ([DayAlarms]) and text shared to it ([Shared]). */
class ResolutionModule : Module() {
  private val context: Context
    get() = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).applicationContext
  private var picking: Promise? = null
  private val shared: () -> Unit = { sendEvent("onShared") }

  override fun definition() = ModuleDefinition {
    Name("DayframeResolution")
    Events("onShared")

    OnCreate { Shared.listener = shared }
    // A reload makes the next module before it drops this one.
    OnDestroy { if (Shared.listener === shared) Shared.listener = null }

    Function("lockScreen") {
      mapOf(
        "supported" to LockScreen.supported(context),
        "on" to LockScreen.isOn(context),
        "photo" to LockScreen.usesPhoto(context),
        "hasPhoto" to LockScreen.hasPhoto(context),
        "ours" to LockScreen.ours(context),
        "replaced" to LockScreen.replaced(context),
        "refused" to LockScreen.refused(context),
        "shown" to LockScreen.shown(context),
      )
    }
    AsyncFunction("show") { text: String?, day: Int, evening: Int, promise: Promise ->
      work(promise) {
        DayAlarms.setTurns(it, day, evening)
        LockScreen.setText(it, text)
      }
    }
    AsyncFunction("setTurns") { day: Int, evening: Int, promise: Promise ->
      work(promise) {
        DayAlarms.setTurns(it, day, evening)
        DayAlarms.plan(it)
        Unit
      }
    }
    AsyncFunction("turnOn") { promise: Promise -> work(promise) { LockScreen.turnOn(it) } }
    AsyncFunction("turnOff") { promise: Promise -> work(promise) { LockScreen.turnOff(it) } }
    AsyncFunction("usePhoto") { on: Boolean, promise: Promise -> work(promise) { LockScreen.usePhoto(it, on) } }
    AsyncFunction("clearPicture") { promise: Promise -> work(promise) { LockScreen.clearPicture(it) } }
    AsyncFunction("forget") { promise: Promise ->
      work(promise) {
        val left = runCatching { Shared.signedOut(it) }
        val cleared = LockScreen.forget(it)
        left.getOrThrow()
        cleared
      }
    }
    AsyncFunction("preview") { text: String?, photo: Boolean, width: Int, promise: Promise ->
      work(promise) {
        val picture = LockScreen.preview(it, text, photo, width.coerceIn(120, 1080))
        try {
          val bytes = ByteArrayOutputStream()
          picture.compress(Bitmap.CompressFormat.JPEG, 90, bytes)
          "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        } finally {
          picture.recycle()
        }
      }
    }

    // Android's own photo picker shows the app only the one photo picked, so it needs no permission.
    AsyncFunction("pickPhoto") { promise: Promise ->
      picking?.resolve(false)
      picking = promise
      try {
        val intent = if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
          else Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
        appContext.throwingActivity.startActivityForResult(intent, PICK)
      } catch (error: Exception) {
        picking = null
        promise.reject(failure(error))
      }
    }
    OnActivityResult { _, result ->
      if (result.requestCode != PICK) return@OnActivityResult
      val promise = picking ?: return@OnActivityResult
      picking = null
      val uri = result.data?.data
      if (result.resultCode != Activity.RESULT_OK || uri == null) promise.resolve(false)
      else {
        val ticket = LockScreen.photoTicket()
        work(promise, importing) { LockScreen.savePhoto(it, uri, ticket); true }
      }
    }

    // Where the phone's own lock screen pictures are chosen.
    Function("openWallpapers") {
      appContext.throwingActivity.startActivity(Intent.createChooser(Intent(Intent.ACTION_SET_WALLPAPER), null))
    }

    AsyncFunction("waitingShared") { account: String, promise: Promise ->
      work(promise, Shared.filing) { app -> Shared.signedIn(app, account).map { mapOf("id" to it.id, "text" to it.text) } }
    }
    AsyncFunction("dropShared") { ids: List<String>, promise: Promise -> work(promise, Shared.filing) { Shared.drop(it, ids) } }
  }

  private fun work(promise: Promise, on: Executor = drawing, run: (Context) -> Any?) {
    val app = context
    on.execute {
      try {
        val result = run(app)
        promise.resolve(if (result is Unit) null else result)
      } catch (error: Throwable) {
        promise.reject(failure(error))
      }
    }
  }

  private fun failure(error: Throwable) = CodedException("ERR_RESOLUTION", error.message ?: "Failed", error)

  private companion object {
    const val PICK = 42310
  }
}
