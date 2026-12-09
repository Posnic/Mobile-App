import PDFKit
import UIKit
import Vision

enum LocalPdfReader {
  private enum PdfError: Error { case invalid }

  static func pages(from base64: String) throws -> [String] {
    guard base64.utf8.count <= 8_388_608, let data = Data(base64Encoded: base64),
          data.count <= 6_291_456, let document = PDFDocument(data: data),
          !document.isLocked, (1...12).contains(document.pageCount) else { throw PdfError.invalid }
    var pages: [String] = []
    var count = 0
    for index in 0..<document.pageCount {
      let text: String = try autoreleasepool {
        guard let page = document.page(at: index) else { throw PdfError.invalid }
        if let text = page.string, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          return text
        }
        let bounds = page.bounds(for: .cropBox)
        guard bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0 else {
          throw PdfError.invalid
        }
        let scale = 2000 / max(bounds.width, bounds.height)
        let size = CGSize(width: max(1, bounds.width * scale), height: max(1, bounds.height * scale))
        guard let image = page.thumbnail(of: size, for: .cropBox).cgImage else { throw PdfError.invalid }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.automaticallyDetectsLanguage = true
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
      }
      count += text.utf16.count + 1
      guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, count <= 65_536 else {
        throw PdfError.invalid
      }
      pages.append(text)
    }
    return pages
  }
}
