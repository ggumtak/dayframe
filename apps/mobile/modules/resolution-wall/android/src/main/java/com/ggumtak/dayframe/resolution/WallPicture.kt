package com.ggumtak.dayframe.resolution

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.graphics.Typeface
import android.text.TextPaint

/** 창가의 빛: a warm grey wall, the light of a window on it, and the 다짐 in thin 명조. Only the 다짐 is ever written. */
internal object WallPicture {
  private const val TEXT_CENTER = 0.5f
  private val INK = Color.rgb(43, 42, 40)
  private val PAPER = Color.rgb(250, 246, 238)

  fun draw(context: Context, text: String?, photo: Bitmap?, day: Long, width: Int, height: Int): Bitmap {
    val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(picture)
    var ink = INK
    if (photo == null) wall(canvas, WallRules.light(day), width, height)
    else {
      cover(canvas, photo, width, height)
      if (text != null) {
        val dark = behind(photo) < 0.62f
        if (dark) ink = PAPER
        veil(canvas, dark, width, height)
      }
    }
    if (!text.isNullOrBlank()) write(context, canvas, text, ink, photo != null, width, height)
    return picture
  }

  private fun wall(canvas: Canvas, light: Light, width: Int, height: Int) {
    // Soft light has no detail: drawn at a quarter of the size, blurring costs a sixteenth.
    val w = maxOf(1, width / 4)
    val h = maxOf(1, height / 4)
    val small = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val c = Canvas(small)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.shader = LinearGradient(0f, 0f, w * 0.35f, h.toFloat(),
      intArrayOf(Color.rgb(217, 213, 206), Color.rgb(210, 204, 196), Color.rgb(196, 188, 178)), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP)
    c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)

    c.save()
    c.translate(w * (0.53f + light.x), h * (0.47f + light.y))
    c.concat(Matrix().apply { setSkew(-0.16f, 0.10f); postRotate(4f + light.turn) })
    val glow = Color.rgb(248, (240 - 3 * light.warmth).toInt(), (230 - 14 * light.warmth).toInt())
    val halfW = w * 0.33f
    val halfH = h * 0.30f
    // Strongest above the middle and gone at the lower edge, as light through a window falls off.
    paint.shader = LinearGradient(0f, -halfH, 0f, halfH,
      intArrayOf(alpha(glow, 0.72f), alpha(glow, 0.86f), alpha(glow, 0.34f)), floatArrayOf(0f, 0.4f, 1f), Shader.TileMode.CLAMP)
    paint.maskFilter = BlurMaskFilter(w * 0.012f, BlurMaskFilter.Blur.NORMAL)
    val gap = w * 0.022f
    val paneW = (halfW * 2 - gap) / 2
    val paneH = (halfH * 2 - gap * 3) / 4
    val panes = Path()
    for (column in 0..1) for (row in 0..3) {
      val x = -halfW + column * (paneW + gap)
      val y = -halfH + row * (paneH + gap)
      panes.addRect(x, y, x + paneW, y + paneH, Path.Direction.CW)
    }
    c.drawPath(panes, paint)
    c.restore()

    canvas.drawBitmap(small, Matrix().apply { setScale(width / w.toFloat(), height / h.toFloat()) }, Paint(Paint.FILTER_BITMAP_FLAG))
    small.recycle()
  }

  private fun cover(canvas: Canvas, photo: Bitmap, width: Int, height: Int) {
    val scale = maxOf(width / photo.width.toFloat(), height / photo.height.toFloat())
    canvas.drawBitmap(photo, Matrix().apply {
      setScale(scale, scale)
      postTranslate((width - photo.width * scale) / 2, (height - photo.height * scale) / 2)
    }, Paint(Paint.FILTER_BITMAP_FLAG))
  }

  /** How light the photo is where the text goes, 0..1. */
  private fun behind(photo: Bitmap): Float {
    val sample = Bitmap.createScaledBitmap(photo, 9, 21, true)
    var sum = 0f
    for (y in 7..13) for (x in 1..7) {
      val c = sample.getPixel(x, y)
      sum += (0.299f * Color.red(c) + 0.587f * Color.green(c) + 0.114f * Color.blue(c)) / 255f
    }
    if (sample !== photo) sample.recycle()
    return sum / 49
  }

  /** Quiets the photo behind the text, and only there. */
  private fun veil(canvas: Canvas, dark: Boolean, width: Int, height: Int) {
    val color = if (dark) Color.rgb(24, 24, 28) else PAPER
    val paint = Paint()
    paint.shader = LinearGradient(0f, 0f, 0f, height.toFloat(),
      intArrayOf(alpha(color, 0f), alpha(color, 0.42f), alpha(color, 0.42f), alpha(color, 0f)),
      floatArrayOf(0.22f, 0.42f, 0.58f, 0.78f), Shader.TileMode.CLAMP)
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
  }

  private fun write(context: Context, canvas: Canvas, text: String, ink: Int, shadow: Boolean, width: Int, height: Int) {
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    paint.typeface = typeface(context)
    paint.textSize = 100f
    val setting = WallRules.fit(text, height / width.toFloat()) { paint.measureText(it) / 100f }
    paint.textSize = setting.size * width
    paint.color = ink
    paint.textAlign = Paint.Align.CENTER
    if (shadow) paint.setShadowLayer(width * 0.012f, 0f, 0f, if (ink == PAPER) alpha(Color.BLACK, 0.35f) else alpha(PAPER, 0.6f))
    val step = paint.textSize * WallRules.LINE_HEIGHT
    // Centred on the letters themselves: between a syllable's top and the baseline.
    var y = height * TEXT_CENTER - step * (setting.lines.size - 1) / 2 + paint.textSize * 0.36f
    for (line in setting.lines) { canvas.drawText(line, width / 2f, y, paint); y += step }
  }

  /** The font expo-font copies into the APK; a build without it still writes, in the phone's own serif. */
  private fun typeface(context: Context): Typeface =
    runCatching { Typeface.createFromAsset(context.assets, "fonts/DayframeMyeongjo.ttf") }.getOrDefault(Typeface.SERIF)

  private fun alpha(color: Int, share: Float) =
    Color.argb((share * 255).toInt(), Color.red(color), Color.green(color), Color.blue(color))
}
