import AVFoundation
import ExpoModulesCore
import UIKit

// All session state lives on the main queue. Only SpeechClip receives tap data.
final class AppleSpeechCapture {
  private var id: String?
  private var promise: Promise?
  private var engine: AVAudioEngine?
  private var clip: SpeechClip?
  private var timeout: DispatchWorkItem?
  private var interruption: NSObjectProtocol?
  private var prior: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

  func start(_ id: String, promise: Promise) {
    guard self.id == nil, UIApplication.shared.applicationState == .active else {
      promise.reject("MIC_UNAVAILABLE", "assistMicUnavailable"); return
    }
    self.id = id
    self.promise = promise
    let audio = AVAudioSession.sharedInstance()
    audio.requestRecordPermission { granted in
      DispatchQueue.main.async {
        guard self.id == id else { return }
        guard granted, UIApplication.shared.applicationState != .background else {
          self.finish(id, discard: true, failed: true); return
        }
        do {
          self.prior = (audio.category, audio.mode, audio.categoryOptions)
          try audio.setCategory(.record, mode: .measurement)
          try audio.setActive(true)
          let engine = AVAudioEngine(), input = engine.inputNode
          let format = input.outputFormat(forBus: 0)
          guard format.sampleRate > 0, format.sampleRate.isFinite, format.channelCount > 0,
                format.commonFormat == .pcmFormatFloat32, !format.isInterleaved else {
            self.finish(id, discard: true, failed: true); return
          }
          let clip = SpeechClip(inputRate: format.sampleRate)
          self.clip = clip
          input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            guard let channel = buffer.floatChannelData?[0] else { return }
            if clip.append(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))) {
              DispatchQueue.main.async { self.finish(id, discard: false) }
            }
          }
          self.engine = engine
          self.interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification,
              object: audio, queue: .main) { _ in self.finish(id, discard: true) }
          try engine.start()
          let deadline = DispatchWorkItem { self.finish(id, discard: false) }
          self.timeout = deadline
          DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: deadline)
        } catch { self.finish(id, discard: true, failed: true) }
      }
    }
  }

  func cancel() {
    if let id = id { finish(id, discard: true) }
  }

  func finish(_ id: String, discard: Bool, failed: Bool = false) {
    guard self.id == id else { return }
    self.id = nil
    timeout?.cancel()
    timeout = nil
    if let observer = interruption { NotificationCenter.default.removeObserver(observer) }
    interruption = nil
    engine?.stop()
    engine?.inputNode.removeTap(onBus: 0)
    engine = nil
    if let (category, mode, options) = prior {
      let audio = AVAudioSession.sharedInstance()
      try? audio.setActive(false, options: .notifyOthersOnDeactivation)
      try? audio.setCategory(category, mode: mode, options: options)
    }
    prior = nil
    if failed { promise?.reject("MIC_UNAVAILABLE", "assistMicUnavailable") }
    else { promise?.resolve(discard ? "" : clip?.pcm().base64EncodedString() ?? "") }
    promise = nil
    clip = nil
  }
}
