package com.ggumtak.dayframe.hardwarekeys

import android.content.Context
import android.view.KeyEvent
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference

/**
 * `<HardwareKeyScope>` in JS: wraps the app and each sheet's Modal window so that text-editing chords are handled
 * before the IME (see [WordDeleteKeys]). A focused field's key events pass through every ancestor's
 * dispatchKeyEventPreIme, so one scope at the top of a window covers every field in it.
 */
class KeyScopeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override fun dispatchKeyEventPreIme(event: KeyEvent): Boolean =
    WordDeleteKeys.onPreIme(this, event) || super.dispatchKeyEventPreIme(event)

  // React Native places the children; the LinearLayout underneath must not move them (as ReactViewGroup does).
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    synchronized(attached) {
      attached.removeAll { it.get().let { view -> view == null || view === this } }
      attached.add(WeakReference(this))
    }
  }

  override fun onDetachedFromWindow() {
    synchronized(attached) {
      attached.removeAll { it.get().let { view -> view == null || view === this } }
    }
    super.onDetachedFromWindow()
  }

  internal companion object {
    private val attached = ArrayList<WeakReference<KeyScopeView>>()

    /** The scopes on screen, for the self-check. */
    fun onScreen(): List<KeyScopeView> = synchronized(attached) { attached.mapNotNull { it.get() } }
  }
}
