package com.posnic.recognition

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.util.Base64
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalPdfReaderTest {
  private fun orderPdf(vararg pages: String): String {
    val doc = PdfDocument()
    try {
      for ((index, text) in pages.withIndex()) {
        val page = doc.startPage(PdfDocument.PageInfo.Builder(600, 300, index + 1).create())
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 36f; color = Color.BLACK }
        if (index == 0) page.canvas.drawText(text, 30f, 100f, paint)
        else {
          // The second page contains pixels only, so it exercises offline OCR.
          val bitmap = Bitmap.createBitmap(600, 300, Bitmap.Config.ARGB_8888)
          bitmap.eraseColor(Color.WHITE)
          Canvas(bitmap).drawText(text, 30f, 100f, paint)
          page.canvas.drawBitmap(bitmap, 0f, 0f, null)
          doc.finishPage(page)
          bitmap.recycle()
          continue
        }
        doc.finishPage(page)
      }
      val bytes = ByteArrayOutputStream()
      doc.writeTo(bytes)
      return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
    } finally {
      doc.close()
    }
  }

  @Test fun readsEmbeddedAndScannedPagesInOrderAndReleasesCopies() {
    val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
    val before = cache.list()?.filter { it.startsWith("assist-order-") }?.toSet()
    val encoded = orderPdf("ORDER WEST", "2 x COLA")
    val pages = LocalPdfReader.readPages(encoded, cache)
    assertEquals(2, pages.size)
    assertTrue(pages.first().contains("ORDER WEST"))
    assertTrue(pages.last().contains("COLA"))
    val text = LocalPdfReader.read(encoded, cache)
    assertEquals(pages.joinToString("\n").trimEnd(), text)
    assertTrue(text, text.contains("ORDER WEST"))
    assertTrue(text, text.indexOf("COLA") > text.indexOf("ORDER WEST"))
    assertTrue(runCatching { LocalPdfReader.read("YWJj", cache) }.isFailure)
    assertTrue(runCatching { LocalPdfReader.read(orderPdf(*Array(13) { "Line" }), cache) }.isFailure)
    assertTrue(runCatching { LocalPdfReader.read(orderPdf("2 x Cola", ""), cache) }.isFailure)
    assertEquals(before, cache.list()?.filter { it.startsWith("assist-order-") }?.toSet())
  }
}
