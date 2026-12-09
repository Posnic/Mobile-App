package com.posnic.recognition

import android.graphics.BitmapFactory
import android.util.Base64
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PosnicRecognitionModule : Module() {
  private val microphone = AndroidSpeechCapture()
  override fun definition() = ModuleDefinition {
    Name("PosnicRecognition")
    AsyncFunction("captureSpeech") { session: String, promise: Promise ->
      microphone.start(session, promise)
    }
    AsyncFunction("endSpeech") { session: String, discard: Boolean ->
      microphone.end(session, discard)
    }
    OnActivityEntersBackground { microphone.cancel() }
    OnDestroy { microphone.cancel() }
    AsyncFunction("readPdfPages") { encoded: String ->
      LocalPdfReader.readPages(encoded, requireNotNull(appContext.reactContext).cacheDir)
    }
    AsyncFunction("readPdf") { encoded: String ->
      LocalPdfReader.read(encoded, requireNotNull(appContext.reactContext).cacheDir)
    }
    AsyncFunction("readText") { base64: String, promise: Promise ->
      try {
        require(base64.length <= 7000000)
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: error("photoInvalid")
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        recognizer.process(InputImage.fromBitmap(bitmap, 0))
          .addOnSuccessListener { result ->
            promise.resolve(result.textBlocks.flatMap { it.lines }.map { it.text })
          }
          .addOnFailureListener { promise.reject("PHOTO_READ_FAILED", "photoReadFailed", it) }
          .addOnCompleteListener { recognizer.close(); bitmap.recycle() }
      } catch (e: Exception) { promise.reject("PHOTO_INVALID", "photoInvalid", e) }
    }
  }
}
