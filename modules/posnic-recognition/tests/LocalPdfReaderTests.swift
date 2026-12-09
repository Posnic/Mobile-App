import PDFKit
import UIKit
import XCTest
@testable import PosnicPdfReader

final class LocalPdfReaderTests: XCTestCase {
  private let bounds = CGRect(x: 0, y: 0, width: 600, height: 220)

  private func order(_ lines: [String], scannedPage: Int? = nil) -> Data {
    let attributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 36), .foregroundColor: UIColor.black
    ]
    return UIGraphicsPDFRenderer(bounds: bounds).pdfData { pdf in
      for (index, line) in lines.enumerated() {
        pdf.beginPage()
        let draw = { (line as NSString).draw(at: CGPoint(x: 36, y: 48), withAttributes: attributes) }
        if index == scannedPage {
          let image = UIGraphicsImageRenderer(bounds: bounds).image { image in
            UIColor.white.setFill()
            image.fill(bounds)
            draw()
          }
          image.draw(in: bounds)
        } else {
          draw()
        }
      }
    }
  }

  func testReadsSearchableAndScannedOrderInPageOrder() throws {
    let data = order(["ORDER WEST", "2 x COLA"], scannedPage: 1)
    let scanned = try XCTUnwrap(PDFDocument(data: data)?.page(at: 1))
    XCTAssertTrue((scanned.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    let pages = try LocalPdfReader.pages(from: data.base64EncodedString())
    XCTAssertEqual(pages.count, 2)
    XCTAssertTrue(pages.first?.contains("ORDER WEST") == true)
    XCTAssertTrue(pages.last?.contains("COLA") == true)
  }

  func testRejectsInvalidOversizedAndPartiallyUnreadableFiles() {
    for input in ["invalid", Data("text".utf8).base64EncodedString(),
                  String(repeating: "A", count: 8_388_609),
                  order(Array(repeating: "COLA", count: 13)).base64EncodedString(),
                  order(["1 x COLA", ""]).base64EncodedString()] {
      XCTAssertThrowsError(try LocalPdfReader.pages(from: input))
    }
  }
}
