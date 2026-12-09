import Foundation

/// Downmixing uses the first microphone channel. Carry the fractional frame
/// position across taps so 44.1 kHz input produces 16 kHz PCM without drift.
final class SpeechClip {
  private let lock = NSLock()
  private let inputRate: Double
  private var phase = 0.0, sum = 0.0, energy = 0.0
  private var frames = 0, window = 0, lastVoice = 0
  private var firstVoice: Int?
  private var samples: [Int16] = []
  private var stopped = false

  init(inputRate: Double) {
    precondition(inputRate.isFinite && inputRate > 0)
    self.inputRate = inputRate
    samples.reserveCapacity(320000)
  }

  func append(_ input: UnsafeBufferPointer<Float>) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if stopped { return false }
    for value in input {
      let level = value.isFinite ? Double(max(-1, min(1, value))) : 0
      sum += level
      frames += 1
      phase += 16000
      guard phase >= inputRate else { continue }
      let average = sum / Double(frames)
      sum = 0
      frames = 0
      while phase >= inputRate {
        phase -= inputRate
        samples.append(Int16((average * 32767).rounded()).littleEndian)
        energy += average * average
        window += 1
        if window == 320 { assessWindow() }
        if samples.count == 320000 || (firstVoice != nil && samples.count - lastVoice >= 14400) {
          stopped = true
          return true
        }
      }
    }
    return false
  }

  private func assessWindow() {
    if energy > Double(window) * 0.014 * 0.014 {
      if firstVoice == nil { firstVoice = samples.count - window }
      lastVoice = samples.count
    }
    window = 0
    energy = 0
  }

  func pcm() -> Data {
    lock.lock()
    defer { lock.unlock() }
    stopped = true
    if window > 0 { assessWindow() }
    guard let first = firstVoice else { return Data() }
    let start = max(0, first - 3200), end = min(samples.count, lastVoice + 3200)
    return samples.withUnsafeBytes { Data($0[(start * 2)..<(end * 2)]) }
  }
}
