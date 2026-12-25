// Keep the original instant. Use the zone recorded at checkout, even after a branch change.
export function receiptTime(
  receipt: { createdAt: string; timeZone?: string },
  locale: string,
  options?: Intl.DateTimeFormatOptions,
) {
  const date = new Date(receipt.createdAt);
  if (receipt.timeZone) {
    try {
      return date.toLocaleString(locale, {
        ...options,
        timeZone: receipt.timeZone,
      });
    } catch (error) {
      // Older runtimes can lack a newer IANA zone. Keep receipts accessible.
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return date.toLocaleString(locale, options);
}
