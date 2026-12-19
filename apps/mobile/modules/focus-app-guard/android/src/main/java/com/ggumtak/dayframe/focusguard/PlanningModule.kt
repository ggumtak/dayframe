package com.ggumtak.dayframe.focusguard

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PlanningModule : Module() {
  private val app: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DayframePlanning")
    Function("capability") { 1 }
    AsyncFunction("sync") { snapshot: String -> PlanningController.sync(app, snapshot) }
    AsyncFunction("finish") { owner: String, date: String, outcome: String, at: String ->
      PlanningController.finish(app, owner, date, outcome, at)
    }
    AsyncFunction("acknowledge") { owner: String, entries: String ->
      PlanningController.acknowledge(app, owner, entries)
    }
    AsyncFunction("detach") { owner: String, erase: Boolean -> PlanningController.detach(app, owner, erase) }
  }
}
