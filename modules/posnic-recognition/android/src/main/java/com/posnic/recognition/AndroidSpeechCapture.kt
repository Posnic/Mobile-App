package com.posnic.recognition

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import android.util.Base64
import expo.modules.kotlin.Promise

internal class AndroidSpeechCapture {
  private class Session(val id: String) {
    @Volatile var finished = false
    @Volatile var discard = false
  }
  private var active: Session? = null

  @Synchronized fun end(id: String, discard: Boolean) {
    active?.takeIf { it.id == id }?.let {
      if (discard) it.discard = true
      it.finished = true
    }
  }

  @Synchronized fun cancel() { active?.let { end(it.id, true) } }

  @Synchronized fun start(id: String, promise: Promise) {
    if (active != null) {
      promise.reject("MIC_BUSY", "assistMicUnavailable", null)
      return
    }
    val session = Session(id)
    active = session
    kotlin.concurrent.thread(name = "Posnic dictation") {
      try {
        val clip = record(session)
        synchronized(this) {
          active = null
          promise.resolve(if (session.discard) "" else clip)
        }
      } catch (error: Exception) {
        synchronized(this) {
          active = null
          if (session.discard) promise.resolve("")
          else promise.reject("MIC_UNAVAILABLE", "assistMicUnavailable", error)
        }
      }
    }
  }

  private fun record(session: Session): String {
    val clip = SpeechClip()
    val rate = clip.rate
    val mono = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val minBytes = AudioRecord.getMinBufferSize(rate, mono, encoding)
    require(minBytes > 0)
    val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, rate, mono, encoding, maxOf(minBytes, 4096))
    try {
      check(recorder.state == AudioRecord.STATE_INITIALIZED)
      if (session.finished) return ""
      recorder.startRecording()
      check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
      val deadline = SystemClock.elapsedRealtime() + 20000
      while (!session.finished && SystemClock.elapsedRealtime() < deadline) {
        val count = recorder.read(clip.samples, clip.used, minOf(320, clip.samples.size - clip.used), AudioRecord.READ_NON_BLOCKING)
        check(count >= 0)
        if (count == 0) { Thread.sleep(10); continue }
        if (clip.accept(count)) break
      }
    } finally {
      try { if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) recorder.stop() }
      finally { recorder.release() }
    }
    return if (session.discard) "" else Base64.encodeToString(clip.pcm(), Base64.NO_WRAP)
  }
}
