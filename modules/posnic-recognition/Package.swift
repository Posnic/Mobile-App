// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "PosnicPdfReader",
  platforms: [.iOS("16.4")],
  products: [.library(name: "PosnicPdfReader", targets: ["PosnicPdfReader"])],
  targets: [
    .target(name: "PosnicPdfReader", path: "apple",
            exclude: ["AppleSpeechCapture.swift", "PosnicRecognitionModule.swift",
                      "PosnicRecognition.podspec", "SpeechClip.swift"],
            sources: ["LocalPdfReader.swift"]),
    .testTarget(name: "PosnicPdfReaderTests", dependencies: ["PosnicPdfReader"], path: "tests")
  ]
)
