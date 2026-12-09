import ExpoModulesCore
import Vision
import UIKit

public final class PosnicRecognitionModule: Module {
  private let microphone = AppleSpeechCapture()
  public func definition() -> ModuleDefinition {
    Name("PosnicRecognition")
    AsyncFunction("captureSpeech") { (id: String, promise: Promise) in
      self.microphone.start(id, promise: promise)
    }.runOnQueue(.main)
    AsyncFunction("endSpeech") { (id: String, discard: Bool) in
      self.microphone.finish(id, discard: discard)
    }.runOnQueue(.main)
    OnAppEntersBackground { DispatchQueue.main.async { self.microphone.cancel() } }
    OnDestroy { DispatchQueue.main.async { self.microphone.cancel() } }
    AsyncFunction("readPdf") { (base64: String, promise: Promise) in
      Self.readPdf(base64, separate: false, promise: promise)
    }
    AsyncFunction("readPdfPages") { (base64: String, promise: Promise) in
      Self.readPdf(base64, separate: true, promise: promise)
    }
    AsyncFunction("readText") { (base64: String, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          guard base64.count <= 7_000_000, let bytes = Data(base64Encoded: base64),
                let image = UIImage(data: bytes)?.cgImage else {
            promise.reject("PHOTO_INVALID", "photoInvalid"); return
          }
          let request = VNRecognizeTextRequest()
          request.recognitionLevel = .accurate
          request.usesLanguageCorrection = false
          request.automaticallyDetectsLanguage = true
          try VNImageRequestHandler(cgImage: image).perform([request])
          promise.resolve((request.results ?? []).compactMap { $0.topCandidates(1).first?.string })
        } catch { promise.reject("PHOTO_READ_FAILED", "photoReadFailed") }
      }
    }
  }

  private static func readPdf(_ base64: String, separate: Bool, promise: Promise) {
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let pages = try LocalPdfReader.pages(from: base64)
        if separate { promise.resolve(pages) } else { promise.resolve(pages.joined(separator: "\n")) }
      } catch { promise.reject("PDF_READ_FAILED", "assistPdfInvalid") }
    }
  }
}
