package com.posnic.recognition

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal class SpeechClip {
  val rate = 16000
  val samples = ShortArray(rate * 20)
  var used = 0
    private set
  private var firstVoice = -1
  private var lastVoice = 0

  fun accept(count: Int): Boolean {
    require(count in 1..(samples.size - used))
    var energy = 0L
    for (i in used until used + count) energy += samples[i].toLong() * samples[i]
    if (energy > count * 459L * 459L) {
      if (firstVoice < 0) firstVoice = used
      lastVoice = used + count
    }
    used += count
    return used == samples.size || (firstVoice >= 0 && used - lastVoice >= rate * 9 / 10)
  }

  fun pcm(): ByteArray {
    if (firstVoice < 0) return byteArrayOf()
    val start = maxOf(0, firstVoice - rate / 5)
    val end = minOf(used, lastVoice + rate / 5)
    val bytes = ByteBuffer.allocate((end - start) * 2).order(ByteOrder.LITTLE_ENDIAN)
    bytes.asShortBuffer().put(samples, start, end - start)
    return bytes.array()
  }
}
