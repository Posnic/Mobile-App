package com.posnic.recognition

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import kotlin.math.roundToInt

internal object LocalPdfReader {
  fun read(encoded: String, cache: File): String = readPages(encoded, cache).joinToString("\n").trimEnd()

  fun readPages(encoded: String, cache: File): List<String> {
    require(encoded.length in 1..8_388_608)
    val source = Base64.decode(encoded, Base64.DEFAULT)
    require(source.size in 1..6_291_456)
    val temp = File.createTempFile("assist-order-", ".pdf", cache)
    try {
      temp.writeBytes(source)
      ParcelFileDescriptor.open(temp, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
        // PdfRenderer requires a seekable descriptor. Unlink its private copy as soon as it is open.
        temp.delete()
        PdfRenderer(descriptor).use { renderer ->
          require(renderer.pageCount in 1..12)
          val pages = mutableListOf<String>()
          var length = 0
          for (index in 0 until renderer.pageCount) {
            renderer.openPage(index).use { page ->
              val embedded = if (Build.VERSION.SDK_INT >= 35)
                page.textContents.joinToString("\n") { it.text } else ""
              val value = embedded.ifBlank { recognize(page) }
              require(value.isNotBlank() && length + value.length + 1 <= 65_536)
              length += value.length + 1
              pages.add(value)
            }
          }
          return pages
        }
      }
    } finally {
      if (temp.exists()) temp.delete()
    }
  }

  private fun recognize(page: PdfRenderer.Page): String {
    require(page.width > 0 && page.height > 0)
    val scale = 2000.0 / maxOf(page.width, page.height)
    val bitmap = Bitmap.createBitmap(maxOf(1, (page.width * scale).roundToInt()),
      maxOf(1, (page.height * scale).roundToInt()), Bitmap.Config.ARGB_8888)
    try {
      bitmap.eraseColor(Color.WHITE)
      page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
      TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).use { reader ->
        return Tasks.await(reader.process(InputImage.fromBitmap(bitmap, 0))).text
      }
    } finally {
      bitmap.recycle()
    }
  }
}
