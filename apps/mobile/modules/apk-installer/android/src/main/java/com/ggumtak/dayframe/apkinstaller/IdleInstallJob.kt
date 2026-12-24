package com.ggumtak.dayframe.apkinstaller

import android.app.job.JobParameters
import android.app.job.JobService
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Tries the waiting update; see [IdleInstall]. */
class IdleInstallJob : JobService() {
  private var stopped = AtomicBoolean()

  override fun onStartJob(params: JobParameters): Boolean {
    val mine = AtomicBoolean()
    stopped = mine
    thread(name = "dayframe-idle-install") {
      val again = runCatching { IdleInstall.run(applicationContext) { mine.get() } }.getOrDefault(false)
      if (!mine.get()) jobFinished(params, again)
    }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    stopped.set(true)
    return true
  }
}
