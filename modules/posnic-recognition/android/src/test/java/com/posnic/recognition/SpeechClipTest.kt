package com.posnic.recognition

import org.junit.Assert.*
import org.junit.Test

class SpeechClipTest {
  @Test fun trimsSilenceAndKeepsLittleEndianSpeech() {
    val clip = SpeechClip()
    assertFalse(clip.accept(8000))
    assertEquals(0, clip.pcm().size)
    clip.samples.fill(0x1234, clip.used, clip.used + 320)
    assertFalse(clip.accept(320))
    assertFalse(clip.accept(14399))
    assertTrue(clip.accept(1))
    val bytes = clip.pcm()
    assertEquals((3200 + 320 + 3200) * 2, bytes.size)
    assertEquals(0x34, bytes[6400].toInt())
    assertEquals(0x12, bytes[6401].toInt())
  }

  @Test fun continuousSpeechStopsAtTwentySeconds() {
    val clip = SpeechClip()
    clip.samples.fill(Short.MIN_VALUE)
    assertFalse(clip.accept(319999))
    assertTrue(clip.accept(1))
    assertEquals(640000, clip.pcm().size)
  }
}
