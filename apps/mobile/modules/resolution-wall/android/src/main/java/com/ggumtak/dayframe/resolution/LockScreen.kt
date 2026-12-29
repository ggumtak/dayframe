package com.ggumtak.dayframe.resolution

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Point
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.util.Log
import android.view.Display
import java.io.File
import java.io.IOException
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject

/** What is known about the lock screen picture. */
internal data class Wall(
  val on: Boolean = false,
  val text: String? = null,
  val photo: Boolean = false,
  /** What the picture put up last was drawn from. */
  val drawn: String? = null,
  /** Android's number for that picture, 0 without one. Another number there means the owner has put up their own since. */
  val id: Int = 0,
  /** The picture Android refused last, how often, and when to try it again. */
  val tried: String? = null,
  val failed: Int = 0,
  val retryAt: Long = 0,
)

/**
 * The 다짐 on the lock screen. JavaScript names the text; from then on the picture is redrawn here once a day, also with
 * the app closed. Only ever the lock screen's own picture (FLAG_LOCK): on a phone where both screens show one, Android
 * gives the lock screen a copy of its own and the home screen keeps what it had.
 *
 * Without the owner asking, a picture is changed or cleared only while it is certainly the one put up here ([ours]).
 */
internal object LockScreen {
  private const val TAG = "DayframeResolution"
  private val kept = Kept("resolution-lock.json", Wall(), { json ->
    Wall(json.optBoolean("on"), json.text("text"), json.optBoolean("photo"), json.text("drawn"), json.optInt("id"),
      json.text("tried"), json.optInt("failed"), json.optLong("retryAt"))
  }, {
    JSONObject().put("on", it.on).put("text", it.text).put("photo", it.photo).put("drawn", it.drawn).put("id", it.id)
      .put("tried", it.tried).put("failed", it.failed).put("retryAt", it.retryAt)
  })
  /** Goes up when an account leaves, so a photo still being copied for it is not kept. */
  private val owners = AtomicInteger()

  /** Off when it cannot be read: nothing is drawn then, and no write goes over it. */
  private fun state(context: Context) = runCatching { kept.read(context) }.getOrDefault(Wall())
  private fun photoFile(context: Context) = File(context.noBackupFilesDir, "resolution-photo.jpg")
  private fun photoCopy(context: Context) = File(context.noBackupFilesDir, "resolution-photo.tmp")
  private fun manager(context: Context) = WallpaperManager.getInstance(context.applicationContext)

  fun supported(context: Context): Boolean =
    runCatching { manager(context).let { it.isWallpaperSupported && it.isSetWallpaperAllowed } }.getOrDefault(false)

  fun isOn(context: Context) = state(context).on
  fun hasPhoto(context: Context) = photoFile(context).exists()
  fun usesPhoto(context: Context) = state(context).photo && hasPhoto(context)

  /** Null: Android did not say. */
  private fun lockId(context: Context): Int? = runCatching { manager(context).getWallpaperId(WallpaperManager.FLAG_LOCK) }.getOrNull()

  /** Whether the picture on the lock screen is certainly the one put up here. */
  fun ours(context: Context) = WallRules.mine(state(context).id, lockId(context))

  /** Switched on, but the owner's own picture is there, or it is unknown whose. It is left alone until they ask again. */
  fun replaced(context: Context) = isOn(context) && !ours(context)

  /** Written on the picture there now, if that is certainly ours. */
  fun shown(context: Context): String? = if (ours(context)) WallRules.sentence(state(context).drawn) else null

  /** Android did not take the last change: the picture before it is still there. */
  fun refused(context: Context): Boolean {
    val state = state(context)
    return ours(context) && WallRules.refused(state, wanted(context, state, System.currentTimeMillis()))
  }

  /**
   * Null: the owner has certainly none any more, and what is written on our picture goes. Also sets the alarms anew.
   * Another text than before starts the tries of a refused picture over.
   */
  @Synchronized
  fun setText(context: Context, text: String?) {
    val before = kept.read(context)
    kept.write(context, if (before.text == text) before else before.copy(text = text, tried = null, failed = 0, retryAt = 0))
    sync(context)
  }

  @Synchronized
  fun turnOn(context: Context): Boolean = sync(context, asked = true)

  /** Stops the changes, or throws. The picture itself stays until the owner picks another or calls [clearPicture]. */
  @Synchronized
  fun turnOff(context: Context) {
    kept.write(context, kept.read(context).copy(on = false))
    DayAlarms.plan(context)
  }

  @Synchronized
  fun usePhoto(context: Context, on: Boolean) {
    kept.write(context, kept.read(context).copy(photo = on && hasPhoto(context)))
    sync(context)
  }

  /**
   * Draws and sets the picture if anything about it changed. `asked`: the owner wants it now, whatever is there, and it
   * is switched on together with the picture's number once it is up. Returns false when the picture was not set.
   */
  @Synchronized
  fun sync(context: Context, asked: Boolean = false): Boolean {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val state = state(app)
    val wanted = wanted(app, state, now)
    val change = if (asked) WallRules.sentence(wanted) != null else ours(app) && WallRules.outdated(state, wanted)
      && !WallRules.gaveUp(state, wanted) && WallRules.heldUntil(state.tried, wanted, state.retryAt, now) == 0L
    if (!change) {
      DayAlarms.plan(app)
      return !asked
    }
    val done = runCatching {
      val size = screen(app)
      val picture = render(app, WallRules.sentence(wanted), background(app, state) != null, day(now), size.x, size.y)
      try { put(app, picture, wanted, asked) } finally { picture.recycle() }
    }.onFailure { Log.w(TAG, "The lock screen picture was not set", it) }.getOrDefault(false)
    // Read anew: [put] may have noted a picture it could not take down.
    val left = state(app)
    if (!done && (left.on || !asked) && left.drawn != wanted) {
      val failed = if (left.tried == wanted && !asked) left.failed + 1 else 1
      val later = left.copy(tried = wanted, failed = failed, retryAt = WallRules.retryAt(failed, now, TimeZone.getDefault()))
      // Not even that could be written: no alarm before the next morning, or it would come back every minute.
      runCatching { kept.write(app, later) }
        .onFailure { kept.hold(later.copy(retryAt = WallRules.next(now, WallRules.NEW_LIGHT_HOUR, TimeZone.getDefault()))) }
    }
    DayAlarms.plan(app)
    return done
  }

  private fun day(now: Long) = WallRules.pictureDay(now, TimeZone.getDefault())

  private fun background(context: Context, state: Wall) =
    WallRules.background(state, if (hasPhoto(context)) photoFile(context).lastModified() else null)

  /** Names the picture that belongs there now. */
  private fun wanted(context: Context, state: Wall, now: Long) = WallRules.name(state.text, background(context, state), day(now))

  private fun put(context: Context, picture: Bitmap, drawn: String, asked: Boolean): Boolean {
    // The owner may have put up a picture of their own while this one was drawn.
    if (!asked && !ours(context)) return true
    // Not in the wallpaper backup: the text is the owner's own.
    val id = manager(context).setBitmap(picture, null, false, WallpaperManager.FLAG_LOCK)
    if (id <= 0) return false
    val before = kept.read(context)
    val state = before.copy(on = asked || before.on, drawn = drawn, id = id, tried = null, failed = 0, retryAt = 0)
    try {
      kept.write(context, state)
    } catch (error: IOException) {
      // Later nobody could tell that it is ours, and it would stay for good: down with it while its number is known.
      if (!takeDown(context, id)) kept.hold(state)
      throw error
    }
    return true
  }

  /** Clears the lock screen if picture `id` is on it. False when it is still there, or that is unknown. */
  private fun takeDown(context: Context, id: Int): Boolean {
    val before = lockId(context) ?: return false
    if (!WallRules.mine(id, before)) return true
    runCatching { manager(context).clear(WallpaperManager.FLAG_LOCK) }.onFailure { Log.w(TAG, "The lock screen picture was not cleared", it) }
    val after = lockId(context)
    return after != null && !WallRules.mine(id, after)
  }

  /** When the picture is to be drawn next with the app closed, or null. */
  fun nextLight(context: Context, now: Long): Long? {
    val state = state(context)
    return if (ours(context)) WallRules.nextDrawing(state, wanted(context, state, now), now, TimeZone.getDefault()) else null
  }

  /**
   * Takes our picture off the lock screen, which then shows what the phone shows without one. False when it is still
   * there, or that is unknown: its number is kept, so a later try still knows it.
   */
  @Synchronized
  fun clearPicture(context: Context): Boolean {
    val app = context.applicationContext
    val state = kept.read(app)
    if (state.id <= 0) return true
    if (!takeDown(app, state.id)) return false
    kept.write(app, state.copy(id = 0, drawn = null))
    return true
  }

  /** Signed out, or another account: nothing of the last one stays on the lock screen or in the app. False: the picture is still there. */
  @Synchronized
  fun forget(context: Context): Boolean {
    owners.incrementAndGet()
    // Off first: whatever fails after this, nothing is drawn again.
    val off = runCatching {
      val none = Wall(id = kept.read(context).id)
      try { kept.write(context, none) } catch (error: IOException) { kept.hold(none); throw error }
    }
    photoFile(context).delete()
    photoCopy(context).delete()
    val cleared = clearPicture(context)
    DayAlarms.plan(context)
    off.getOrThrow()
    return cleared
  }

  fun preview(context: Context, text: String?, photo: Boolean, width: Int): Bitmap {
    val size = screen(context)
    return render(context, text, photo, day(System.currentTimeMillis()), width, width * size.y / size.x)
  }

  private fun render(context: Context, text: String?, photo: Boolean, day: Long, width: Int, height: Int): Bitmap {
    val own = if (photo) read(width, height) { BitmapFactory.decodeFile(photoFile(context).path, it) } else null
    try { return WallPicture.draw(context, text, own, day, width, height) } finally { own?.recycle() }
  }

  fun photoTicket() = owners.get()

  /** Keeps what the screen shows of the photo, no larger than the screen. Replaces the last one only once it is whole. */
  fun savePhoto(context: Context, uri: Uri, ticket: Int) {
    val size = screen(context)
    val copy = photoCopy(context)
    try {
      val photo = onScreen(decode(context, uri, size.x, size.y), size)
      try {
        val whole = copy.outputStream().use { val done = photo.compress(Bitmap.CompressFormat.JPEG, 92, it); it.fd.sync(); done }
        if (!whole) throw IOException("The photo was not written")
      } finally {
        photo.recycle()
      }
      synchronized(this) { if (ticket != owners.get() || !copy.renameTo(photoFile(context))) throw IOException("The photo was not kept") }
    } finally {
      copy.delete()
    }
  }

  private fun decode(context: Context, uri: Uri, width: Int, height: Int): Bitmap {
    if (Build.VERSION.SDK_INT >= 28) {
      return ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSampleSize(WallRules.sample(info.size.width, info.size.height, width, height))
      }
    }
    return read(width, height) { options ->
      (context.contentResolver.openInputStream(uri) ?: throw java.io.FileNotFoundException()).use { BitmapFactory.decodeStream(it, null, options) }
    } ?: throw IOException("Not a picture")
  }

  /** Reads the size first, then no more of the picture than `width` by `height` needs. */
  private fun read(width: Int, height: Int, from: (BitmapFactory.Options) -> Bitmap?): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    from(options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    options.inJustDecodeBounds = false
    options.inSampleSize = WallRules.sample(options.outWidth, options.outHeight, width, height)
    return from(options)
  }

  private fun onScreen(photo: Bitmap, screen: Point): Bitmap {
    val part = WallRules.middle(photo.width, photo.height, screen.x, screen.y)
    try {
      val out = Bitmap.createBitmap(minOf(screen.x, part.width), minOf(screen.y, part.height), Bitmap.Config.ARGB_8888)
      Canvas(out).drawBitmap(photo, Rect(part.x, part.y, part.x + part.width, part.y + part.height), Rect(0, 0, out.width, out.height), Paint(Paint.FILTER_BITMAP_FLAG))
      return out
    } finally {
      photo.recycle()
    }
  }

  /** The display's real size, upright. */
  @Suppress("DEPRECATION")
  private fun screen(context: Context): Point {
    val size = Point()
    context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)?.getRealSize(size)
    if (size.x <= 0 || size.y <= 0) context.resources.displayMetrics.let { size.set(it.widthPixels, it.heightPixels) }
    return if (size.x <= size.y) size else Point(size.y, size.x)
  }
}
