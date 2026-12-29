package com.ggumtak.dayframe.resolution

import android.app.WallpaperManager
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.util.Log
import android.view.Display
import java.io.File
import java.util.TimeZone

/**
 * The 다짐 on the lock screen. JavaScript names the text; from then on the picture is redrawn here once a day, also with
 * the app closed. Only ever the lock screen's own picture (FLAG_LOCK): on a phone where both screens show one, Android
 * gives the lock screen a copy of its own and the home screen keeps what it had.
 */
internal object LockScreen {
  private const val TAG = "DayframeResolution"
  private const val KEY_ON = "on"
  private const val KEY_TEXT = "text"
  private const val KEY_PHOTO = "photo"
  /** What the picture now on the lock screen was drawn from. */
  private const val KEY_DRAWN = "drawn"
  /** Android's number for our picture. Another number there means the owner has since put up a picture of their own. */
  private const val KEY_ID = "id"

  private fun prefs(context: Context): SharedPreferences = context.getSharedPreferences("resolution-lock", Context.MODE_PRIVATE)
  /** The owner's photo is theirs and large: it stays out of the phone's cloud backup. */
  private fun photoFile(context: Context) = File(context.noBackupFilesDir, "resolution-photo.jpg")
  private fun manager(context: Context) = WallpaperManager.getInstance(context.applicationContext)

  fun supported(context: Context): Boolean =
    runCatching { manager(context).let { it.isWallpaperSupported && it.isSetWallpaperAllowed } }.getOrDefault(false)

  fun isOn(context: Context) = prefs(context).getBoolean(KEY_ON, false)
  fun hasPhoto(context: Context) = photoFile(context).exists()
  fun usesPhoto(context: Context) = prefs(context).getBoolean(KEY_PHOTO, false) && hasPhoto(context)

  /** Whether the picture on the lock screen is the one drawn here. */
  fun ours(context: Context): Boolean {
    val id = prefs(context).getInt(KEY_ID, 0)
    return id > 0 && lockId(context) == id
  }

  /** Drawn once, but the owner has put up another picture since. It is left alone until they ask again. */
  fun replaced(context: Context) = prefs(context).getInt(KEY_ID, 0) > 0 && !ours(context)

  private fun lockId(context: Context) = runCatching { manager(context).getWallpaperId(WallpaperManager.FLAG_LOCK) }.getOrDefault(0)

  /** Null: no 다짐 is chosen, and the picture stays as it is. */
  @Synchronized
  fun setText(context: Context, text: String?) {
    val prefs = prefs(context)
    if (prefs.getString(KEY_TEXT, null) != text) prefs.edit().putString(KEY_TEXT, text).apply()
    sync(context)
  }

  @Synchronized
  fun turnOn(context: Context): Boolean {
    prefs(context).edit().putBoolean(KEY_ON, true).apply()
    val done = sync(context, asked = true)
    if (!done) prefs(context).edit().putBoolean(KEY_ON, false).apply()
    return done
  }

  /** Stops the changes. The picture itself stays until the owner picks another or calls [clearPicture]. */
  @Synchronized
  fun turnOff(context: Context) {
    prefs(context).edit().putBoolean(KEY_ON, false).apply()
    DayAlarms.plan(context)
  }

  @Synchronized
  fun usePhoto(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean(KEY_PHOTO, on && hasPhoto(context)).apply()
    sync(context)
  }

  /**
   * Draws and sets the picture if anything about it changed. `asked`: the owner wants it now, whatever is there.
   * Returns false only when Android refused it.
   */
  @Synchronized
  fun sync(context: Context, asked: Boolean = false): Boolean {
    val app = context.applicationContext
    val prefs = prefs(app)
    val text = prefs.getString(KEY_TEXT, null)
    if (!prefs.getBoolean(KEY_ON, false) || text.isNullOrBlank() || (!asked && replaced(app))) {
      DayAlarms.plan(app)
      return true
    }
    val day = WallRules.pictureDay(System.currentTimeMillis(), TimeZone.getDefault())
    // Our wall has new light every day; the owner's photo stays as they took it.
    val drawn = if (usesPhoto(app)) "photo ${photoFile(app).lastModified()} $text" else "wall $day $text"
    var done = true
    if (asked || prefs.getString(KEY_DRAWN, null) != drawn) {
      done = runCatching {
        val size = screen(app)
        val picture = render(app, text, usesPhoto(app), day, size.x, size.y)
        try { put(app, picture, drawn) } finally { picture.recycle() }
      }.onFailure { Log.w(TAG, "The lock screen picture was not set", it) }.getOrDefault(false)
    }
    DayAlarms.plan(app)
    return done
  }

  private fun put(context: Context, picture: Bitmap, drawn: String): Boolean {
    // Not in the wallpaper backup: the text is the owner's own.
    val set = manager(context).setBitmap(picture, null, false, WallpaperManager.FLAG_LOCK)
    if (set == 0) return false
    prefs(context).edit().putString(KEY_DRAWN, drawn).putInt(KEY_ID, maxOf(0, lockId(context))).apply()
    return true
  }

  /** Whether a day's new light is still to come. */
  fun changesDaily(context: Context) =
    isOn(context) && !usesPhoto(context) && !prefs(context).getString(KEY_TEXT, null).isNullOrBlank() && !replaced(context)

  /** Whether today's picture is not up yet, such as after a night with the phone off. */
  fun due(context: Context): Boolean = changesDaily(context) &&
    prefs(context).getString(KEY_DRAWN, "")?.startsWith("wall ${WallRules.pictureDay(System.currentTimeMillis(), TimeZone.getDefault())} ") == false

  /** Takes our picture off the lock screen, which then shows what the phone shows without one. */
  @Synchronized
  fun clearPicture(context: Context) {
    val app = context.applicationContext
    // A phone that does not number its pictures cannot tell whose it is: then the one drawn here counts as still there.
    val unknown = prefs(app).let { it.contains(KEY_DRAWN) && it.getInt(KEY_ID, 0) == 0 }
    if (ours(app) || unknown) {
      runCatching { manager(app).clear(WallpaperManager.FLAG_LOCK) }
      // A phone that will not clear it gets the wall without a word on it.
      if (ours(app)) runCatching {
        val size = screen(app)
        val wall = render(app, null, false, 0, size.x, size.y)
        try { manager(app).setBitmap(wall, null, false, WallpaperManager.FLAG_LOCK) } finally { wall.recycle() }
      }
    }
    prefs(app).edit().remove(KEY_ID).remove(KEY_DRAWN).apply()
  }

  /** Signed out, or another account: nothing of the last one stays on the lock screen or in the app. */
  @Synchronized
  fun forget(context: Context) {
    prefs(context).edit().putBoolean(KEY_ON, false).remove(KEY_TEXT).remove(KEY_PHOTO).commit()
    photoFile(context).delete()
    clearPicture(context)
    DayAlarms.plan(context)
  }

  fun preview(context: Context, text: String?, photo: Boolean, width: Int): Bitmap {
    val size = screen(context)
    val day = WallRules.pictureDay(System.currentTimeMillis(), TimeZone.getDefault())
    return render(context, text, photo, day, width, width * size.y / size.x)
  }

  private fun render(context: Context, text: String?, photo: Boolean, day: Long, width: Int, height: Int): Bitmap {
    val own = if (photo) BitmapFactory.decodeFile(photoFile(context).path) else null
    try { return WallPicture.draw(context, text, own, day, width, height) } finally { own?.recycle() }
  }

  /** Keeps a copy no larger than the screen needs. Replaces the last one only once it is whole. */
  fun savePhoto(context: Context, uri: Uri) {
    val size = screen(context)
    val copy = File(context.noBackupFilesDir, "resolution-photo.tmp")
    val photo = decode(context, uri, size.x, size.y)
    try { copy.outputStream().use { photo.compress(Bitmap.CompressFormat.JPEG, 92, it) } } finally { photo.recycle() }
    synchronized(this) { if (!copy.renameTo(photoFile(context))) throw java.io.IOException("The photo was not kept") }
  }

  private fun decode(context: Context, uri: Uri, width: Int, height: Int): Bitmap {
    // The smallest scale that still covers the screen.
    fun share(w: Int, h: Int) = minOf(1f, maxOf(width / w.toFloat(), height / h.toFloat()))
    if (Build.VERSION.SDK_INT >= 28) {
      return ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val scale = share(info.size.width, info.size.height)
        decoder.setTargetSize(maxOf(1, (info.size.width * scale).toInt()), maxOf(1, (info.size.height * scale).toInt()))
      }
    }
    fun open() = context.contentResolver.openInputStream(uri) ?: throw java.io.FileNotFoundException()
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open().use { BitmapFactory.decodeStream(it, null, options) }
    options.inJustDecodeBounds = false
    options.inSampleSize = Integer.highestOneBit(maxOf(1, (1 / share(options.outWidth, options.outHeight)).toInt()))
    return open().use { BitmapFactory.decodeStream(it, null, options) } ?: throw java.io.IOException("Not a picture")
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
