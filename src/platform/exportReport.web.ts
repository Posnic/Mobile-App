export async function exportReport(csv: string): Promise<string | null> {
  const uri = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  try {
    const a = document.createElement("a");
    a.download = "posnic-report.csv";
    a.href = uri;
    a.click();
    // Browsers do not report whether the user actually saved a download.
    return null;
  } finally {
    setTimeout(() => URL.revokeObjectURL(uri), 1000);
  }
}
