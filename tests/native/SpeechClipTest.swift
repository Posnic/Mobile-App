import Foundation

@main
struct SpeechClipTest {
  static func feed(_ clip: SpeechClip, rate: Int, seconds: Double, level: Float) -> Bool {
    let block = Array(repeating: level, count: Int(Double(rate) * seconds))
    return block.withUnsafeBufferPointer { clip.append($0) }
  }

  static func main() {
    for rate in [8000, 16000, 44100, 48000] {
      let silence = SpeechClip(inputRate: Double(rate))
      precondition(!feed(silence, rate: rate, seconds: 1, level: 0))
      precondition(silence.pcm().isEmpty)

      let clip = SpeechClip(inputRate: Double(rate))
      precondition(!feed(clip, rate: rate, seconds: 1, level: 0))
      precondition(!feed(clip, rate: rate, seconds: 0.5, level: 0.5))
      precondition(feed(clip, rate: rate, seconds: 1, level: 0))
      let data = clip.pcm()
      precondition(data.count == (3200 + 8000 + 3200) * 2)
      precondition(data[6400] == 0 && data[6401] == 64)

      let long = SpeechClip(inputRate: Double(rate))
      precondition(feed(long, rate: rate, seconds: 21, level: -0.5))
      precondition(long.pcm().count == 640000)
    }
    print("iOS dictation PCM, silence trimming and duration checks passed")
  }
}
