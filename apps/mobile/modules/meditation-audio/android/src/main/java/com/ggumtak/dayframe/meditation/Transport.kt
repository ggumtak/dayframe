package com.ggumtak.dayframe.meditation

import android.app.*
import android.content.*
import android.media.AudioManager
import android.os.*
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.*

internal object Transport {
  private val serial = Executors.newSingleThreadScheduledExecutor()
  val observers = CopyOnWriteArraySet<() -> Unit>()
  private lateinit var ctx: Context
  private var journal: Journal? = null
  private val j get() = journal!!
  private val live get() = journal?.data?.optJSONObject("live")
  private val boot get() = Settings.Global.getInt(ctx.contentResolver, Settings.Global.BOOT_COUNT,-1)
  private val manager get() = ctx.getSystemService(NotificationManager::class.java)
  private var engine: PcmRenderer? = null
  private var preview: PcmRenderer? = null
  private var service: MeditationAudioService? = null
  private var startId = 0
  private var sequence = 0L
  private var launch: String? = null
  private var foreground: (() -> Boolean)? = null
  private var routeConfirmed = false
  private var promise: Promise? = null
  private var job: ImportJob? = null
  private var pendingWrite: (() -> Unit)? = null
  private val commands = linkedMapOf<String,String>()
  private var lease: String? = null
  private var leaseUntil = 0L

  fun submit(fn: () -> Unit) { serial.execute { runCatching(fn).onFailure { changed() } } }
  private fun changed() { sequence++; observers.forEach { runCatching(it) } }
  private fun validate(owner: String) { check(journal?.owner == owner) }
  private fun release(paused: Boolean = false) {
    service?.let {
      runCatching { it.stopForeground(if (paused) Service.STOP_FOREGROUND_DETACH else Service.STOP_FOREGROUND_REMOVE) }
      runCatching { it.stopSelfResult(startId) }
    }
    service = null
    if (!paused) runCatching { manager.cancel(SLOT) }
  }
  private fun show() { runCatching { manager.notify(SLOT,notification(ctx,live)) } }
  private fun clearPreview() { preview?.close(); preview = null }
  fun stopPreview() = submit { clearPreview() }
  private fun cancel() {
    job?.let { it.cancelled = true; kotlin.concurrent.thread { runCatching { it.input?.close() } } }
  }
  private fun persistTerminal(record: JSONObject?, interrupted: Boolean) {
    val journal = j
    pendingWrite = {
      journal.edit {
        it.remove("live")
        if (interrupted) it.put("interrupted",true)
        if (record != null) {
          val queue = it.getJSONArray("queue")
          if ((0 until queue.length()).none { i -> queue.getJSONObject(i).getString("id") == record.getString("id") })
            queue.put(record)
        }
      }
    }
    retry()
  }
  private fun retry() {
    pendingWrite?.let { it(); pendingWrite = null; changed() }
  }
  private fun finish(outcome: String) {
    val row = live ?: return
    val player = engine
    player?.silence()
    val active = player?.active() ?: row.getLong("active")
    val elapsed = now()
    val end = finishElapsed(player?.anchor,row.getLong("active"),active,elapsed)
    val wall = System.currentTimeMillis() - (elapsed-end)
    val initial = row.optLong("initial",-1)
    val receipt = if (outcome in listOf("natural","save","complete") && active >= 60000)
      JSONObject().put("spec",row.getJSONObject("spec")).put("id",row.getString("id")).put("owner",j.owner)
        .put("outcome",outcome).put("step","terminal").put("active",active).put("total",row.getLong("total"))
        .put("started",row.getLong("started")).put("finished",wall)
        .put("elapsed",end-initial).put("clockChanged",row.optBoolean("clockChanged") ||
          clockChanged(row.getLong("started"),initial,wall,end)) else null
    try { persistTerminal(receipt,outcome == "interrupted") }
    finally {
      engine = null
      player?.close()
      launch = null
      foreground = null
      promise?.reject("E_MEDITATION","Playback unavailable",null)
      promise = null
      release()
      changed()
    }
  }
  private fun detach(erase: Boolean) {
    clearPreview()
    cancel()
    // Leaving the account always silences playback. A receipt that cannot be written now waits for retry().
    runCatching { retry() }
    if (live != null && pendingWrite == null) runCatching { finish(if (erase) "cancel" else "save") }
    if (erase) {
      pendingWrite = null
      if (j.dir.exists()) check(j.dir.deleteRecursively())
    }
    journal = null
    lease = null
    commands.clear()
    changed()
  }
  private fun attach(owner: String) {
    if (journal?.owner == owner) return
    if (journal != null) detach(false)
    retry()
    journal = Journal(ctx,owner)
    j.clean()
    if (live?.getString("phase") != null && live?.getString("phase") != "paused") finish("interrupted")
    changed()
  }
  private fun expire() {
    retry()
    live?.let {
      if (it.getString("phase") == "paused" && !canResume(it.getInt("boot"),boot,it.getLong("expires"),now()))
        // The minutes before an abandoned pause were real. Keep them without completing the linked item.
        finish(if (it.getLong("active") >= 60000) "save" else "interrupted")
    }
  }
  private fun warning(row: JSONObject) = needsWarning(row.optString("reason"),row.optInt("route",-1)) { id ->
    runCatching {
      ctx.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.id == id }
    }.getOrDefault(false)
  }
  private fun snapshot(): String {
    val row = live?.let { JSONObject(it.toString()) }
    if (row != null) {
      val active = engine?.active() ?: row.getLong("active")
      row.put("active",active).put("remaining",row.getLong("total")-active)
      if (row.optString("phase") == "paused" && warning(row)) row.put("reason","route")
    }
    val tracks = JSONObject(j.data.getJSONObject("tracks").toString())
    val selected = j.data.optString("local")
    if (selected.isNotEmpty() && runCatching { j.source(selected) }.isFailure) tracks.remove(selected)
    return JSONObject().put("version",1).put("sequence",sequence).put("owner",j.owner).put("live",row)
      .put("pending",j.data.getJSONArray("queue").length()).put("interrupted",j.data.optBoolean("interrupted"))
      .put("notifications",manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
        manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE))
      .put("tracks",tracks).put("local",selected).toString()
  }
  private fun mutate(fn: (JSONObject) -> Unit) {
    j.edit { fn(it.getJSONObject("live")) }
    changed()
  }

  private fun begin(p: Promise?, resume: Boolean, visible: (() -> Boolean)?, confirmed: Boolean = false) {
    clearPreview()
    val key = UUID.randomUUID().toString()
    launch = key
    foreground = visible
    routeConfirmed = confirmed
    promise = p
    try {
      ContextCompat.startForegroundService(ctx,Intent(ctx,MeditationAudioService::class.java).putExtra("token",key))
      serial.schedule({ if (launch == key) failLaunch(resume) },8,TimeUnit.SECONDS)
    } catch (_: Throwable) { failLaunch(resume) }
  }
  private fun failLaunch(resume: Boolean) {
    engine?.close()
    engine = null
    launch = null
    foreground = null
    val pending = promise
    promise = null
    try {
      if (resume && live?.optString("phase") == "paused") { release(true); show() } else finish("cancel")
    } finally {
      changed()
      pending?.reject("E_PLAY","Playback unavailable",null)
    }
  }
  private fun player(row: JSONObject, previewing: Boolean): PcmRenderer {
    val settings = row.getJSONObject("spec").getJSONObject("settings")
    val source = row.getString("source")
    val local = source !in listOf("amb_rain","amb_waves","amb_drone","bgm_dawn","bell")
    lateinit var result: PcmRenderer
    result = PcmRenderer(ctx,source,if (local) j.source(source) else null,row.getLong("active"),row.getLong("total"),
      if (previewing) 0 else settings.getInt("intervalBellMinutes"),!previewing && settings.getBoolean("endBell"),
      row.getDouble("bed"),row.getDouble("bell")) { reason ->
      submit {
        if (preview == result) clearPreview()
        if (engine == result) {
          // A stalled output or decoder keeps the elapsed minutes, to resume or save.
          if (reason == "natural") finish(reason) else pause(if (reason == "route") reason else "focus")
        }
      }
    }
    return result
  }
  fun ready(s: MeditationAudioService, id: Int, token: String?, promoted: Boolean) {
    if (token == null || token != launch || live == null) {
      if (engine == null && launch == null) { s.stopForeground(Service.STOP_FOREGROUND_REMOVE); s.stopSelfResult(id) }
      else { service = s; startId = id; if (engine != null) show() }
      return
    }
    service = s
    startId = id
    val row = live!!
    val resume = row.getString("phase") == "paused"
    try {
      check(promoted)
      if (resume) {
        check(canResume(row.getInt("boot"),boot,row.getLong("expires"),now()))
        if (!routeConfirmed && warning(row)) throw RouteChanged()
      }
      val output = player(row,false)
      engine = output
      output.start(if (resume && !routeConfirmed) row.getInt("route") else 0) { foreground?.invoke() ?: true }
      val wall = System.currentTimeMillis()-(now()-output.anchor)
      mutate {
        if (!resume) it.put("started",wall).put("initial",output.anchor)
        else if (clockChanged(it.getLong("started"),it.optLong("initial",-1),wall,output.anchor)) it.put("clockChanged",true)
        it.put("phase","playing").put("anchor",output.anchor).remove("reason")
      }
      launch = null
      foreground = null
      show()
      val value = snapshot()
      remember(row.optString("command"),value)
      promise?.resolve(value)
      promise = null
    } catch (e: Throwable) {
      if (resume && e is RouteChanged) runCatching { mutate { it.put("reason","route") } }
      failLaunch(resume)
    }
  }
  fun destroyed(s: MeditationAudioService) {
    if (service === s) { if (engine != null && launch == null) pause("focus") else finish("interrupted") }
  }
  private fun pause(reason: String) {
    val output = checkNotNull(engine)
    output.silence()
    // Interrupted during the closing silence: the whole time was already played.
    if (output.active() >= output.total) { finish("natural"); return }
    engine = null
    output.close()
    try {
      mutate {
        val elapsed = now()
        if (clockChanged(it.getLong("started"),it.optLong("initial",-1),System.currentTimeMillis(),elapsed)) it.put("clockChanged",true)
        it.put("phase","paused").put("active",output.active()).put("expires",elapsed+3600000)
          .put("route",output.route).put("reason",reason).put("generation",it.getLong("generation")+1)
      }
      release(true)
      show()
    } catch (_: Throwable) { finish("interrupted") }
  }
  private fun key(id: String, generation: Long) {
    val row = checkNotNull(live)
    check(launch == null && accepts(row.getString("id"),row.getLong("generation"),id,generation))
  }

  // A single opaque pointer in no-backup storage enables a cold, explicit shade action.
  private fun pointer() = android.util.AtomicFile(java.io.File(ctx.noBackupFilesDir,"meditation-owner"))
  private fun pointer(owner: String) {
    val file = pointer()
    val out = file.startWrite()
    try { out.write(owner.toByteArray()); file.finishWrite(out) }
    catch (e: Throwable) { file.failWrite(out); throw e }
  }
  fun shade(context: Context,id: String,generation: Long,action: String) {
    ctx = context
    if (journal == null) attach(String(pointer().readFully()))
    expire()
    if (live == null) { release(); return }
    key(id,generation)
    when (action) {
      "pause" -> pause("user")
      "save" -> finish("save")
      "resume" -> if (engine == null) resume(null,"",null,false)
    }
  }
  private fun resume(p: Promise?, command: String, visible: (() -> Boolean)?, confirmed: Boolean) {
    val row = checkNotNull(live)
    check(row.getString("phase") == "paused")
    if (!confirmed && warning(row)) {
      mutate { it.put("reason","route") }
      show()
      p?.resolve(snapshot())
      return
    }
    mutate { it.put("generation",it.getLong("generation")+1).put("command",command) }
    begin(p,true,visible,confirmed)
  }
  private fun remember(command: String, value: String) {
    if (command.isBlank()) return
    commands[command] = value
    if (commands.size > 32) commands.remove(commands.keys.first())
  }
  fun call(context: Context, op: String, input: JSONObject, p: Promise, visible: () -> Boolean) = submit {
    try {
      ctx = context
      val owner = input.getString("owner")
      if (op == "attach") { attach(owner); pointer(owner) }
      if (op == "detach") {
        if (journal == null && runCatching { String(pointer().readFully()) }.getOrNull() == owner) attach(owner)
        if (journal?.owner == owner) { pointer().delete(); detach(input.optBoolean("erase")) }
        else if (input.optBoolean("erase")) Journal(ctx,owner).dir.deleteRecursively()
        p.resolve("{}")
        return@submit
      }
      if (op == "reserve" && journal == null) attach(owner)
      if (op == "reserve" && journal?.owner != owner && live == null && launch == null) attach(owner)
      validate(owner)
      expire()
      val command = input.optString("command")
      if (command.isNotBlank()) commands[command]?.let { p.resolve(it); return@submit }
      val id = input.optString("id")
      if (op in listOf("pause","resume","extend","levels","stop","interrupt")) key(id,input.getLong("generation"))
      val data = j.data
      val queue = data.getJSONArray("queue")
      when (op) {
        "snapshot" -> Unit
        "clearNotice" -> j.edit { it.remove("interrupted") }
        "reserve" -> {
          check(live == null && (lease == null || leaseUntil <= now()))
          lease = input.getString("token")
          leaseUntil = now()+30000
        }
        "release" -> if (input.getString("token") == lease) lease = null
        "start","preview" -> {
          check(visible() && live == null && job == null)
          val spec = input.getJSONObject("spec")
          val settings = spec.getJSONObject("settings")
          val minutes = settings.getInt("durationMinutes")
          val sound = input.getString("source")
          val bell = settings.getDouble("bellVolume")
          val bed = if (sound == "bell") bell else settings.getDouble("soundVolume")
          require(minutes in 1..180 && settings.getInt("intervalBellMinutes") in 0..60 && bed > 0 && bed <= 1 && bell in 0.0..1.0)
          val row = JSONObject().put("id",id).put("spec",spec).put("source",sound).put("generation",data.getLong("generation")+1)
            .put("bed",bed).put("bell",bell).put("active",0).put("phase","preparing").put("boot",boot)
            .put("total",minutes*60000L).put("command",command)
          if (op == "preview") {
            clearPreview()
            row.put("total",if (sound=="bell") 2500 else 10000)
            val sample = player(row,true)
            preview = sample
            try { sample.start(visible = visible) } catch (e: Throwable) { clearPreview(); throw e }
          } else {
            require(sound != "bell" && id.matches(Regex("4d4544[0-9a-f]{2}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")))
            check(lease == input.getString("token") && now() < leaseUntil && queue.length() < 100 && j.dir.usableSpace > 8000000)
            check(sound == data.optString("local").ifEmpty { settings.getString("soundId") })
            if (data.has("local")) j.source(sound)
            check((0 until queue.length()).none { queue.getJSONObject(it).getString("id") == id })
            j.edit { it.put("live",row).put("generation",row.getLong("generation")) }
            lease = null
            if (!visible()) { finish("cancel"); error("background") }
            begin(p,false,visible)
            return@submit
          }
        }
        "pause" -> pause("user")
        "resume" -> {
          check(visible())
          resume(p,command,visible,input.optBoolean("confirmed"))
          return@submit
        }
        "extend" -> {
          val row = live!!
          val total = row.getLong("total")
          check(canExtend(total,engine?.active() ?: row.getLong("active"),engine?.queuedMs ?: 350))
          mutate { it.put("total",total+300000) }
          engine?.total = total+300000
          show()
        }
        "levels" -> {
          val a = input.getDouble("bed")
          val b = input.getDouble("bell")
          require(a > 0 && a <= 1 && b in 0.0..1.0)
          mutate { it.put("bed",a).put("bell",b) }
          engine?.timeline?.apply { bedLevel = a; bellLevel = b }
        }
        "stop" -> finish(input.getString("outcome").also { require(it in listOf("cancel","save","complete")) })
        "interrupt" -> finish("interrupted")
        "pending" -> { p.resolve(queue.toString()); return@submit }
        "checkpoint","ack" -> j.edit { root ->
          val q = root.getJSONArray("queue")
          val i = (0 until q.length()).first { q.getJSONObject(it).getString("id")==id }
          val r = q.getJSONObject(i)
          if (op == "ack") {
            check(r.getString("step") in listOf("resolved","review"))
            q.remove(i)
          } else {
            check(r.getString("step")==input.getString("step"))
            val patch = input.getJSONObject("patch")
            for (k in patch.keys()) {
              require(k in listOf("step","row","result","request"))
              r.put(k,patch.get(k))
            }
          }
        }
        "cancelImport" -> cancel()
        "import" -> {
          check(job == null && live == null)
          val task = ImportJob(j)
          job = task
          kotlin.concurrent.thread(name="meditation-import") {
            val result = runCatching { task.copy(context,android.net.Uri.parse(input.getString("uri"))) }
            submit {
              try {
                result.getOrThrow()
                check(journal === task.journal)
                task.publish(input.getString("name"))
                p.resolve(snapshot())
              } catch (_: Throwable) { p.reject("E_IMPORT","Import failed",null) }
              finally { task.cleanup(); job = null; changed() }
            }
          }
          return@submit
        }
        "select","rename","delete" -> {
          check(live == null && job == null)
          clearPreview()
          if (id.isNotEmpty()) require(data.getJSONObject("tracks").has(id))
          j.edit {
            when (op) {
              "select" -> if (id.isEmpty()) it.remove("local") else it.put("local",id)
              "rename" -> it.getJSONObject("tracks").put(id,label(input.getString("name")))
              else -> {
                it.getJSONObject("tracks").remove(id)
                if (it.optString("local")==id) it.remove("local")
              }
            }
          }
          if (op == "delete") j.clean()
        }
        else -> error("command")
      }
      if (op !in listOf("attach","snapshot","reserve","release","checkpoint") ||
        input.optJSONObject("patch")?.optString("step") == "review") changed()
      val value = snapshot()
      remember(command,value)
      p.resolve(value)
    } catch (_: Throwable) { p.reject("E_MEDITATION","Meditation unavailable",null) }
  }
}
