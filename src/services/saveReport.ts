type Destination = {
  createFile(
    name: string,
    mimeType: string,
  ): {
    write(data: Uint8Array): void;
    bytes(): Promise<Uint8Array>;
    delete(): void;
  };
};

export async function saveReport(
  csv: string,
  pick: () => Promise<Destination>,
  active: () => boolean | Promise<boolean> = () => true,
) {
  let folder: Destination;
  try {
    folder = await pick();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (
      code === "ERR_PICKER_CANCELLED" ||
      code === "ERR_FILE_PICKING_CANCELLED"
    )
      return null;
    throw error;
  }
  if (!(await active())) return null;
  const bytes = new TextEncoder().encode(csv);
  const name =
    "posnic-report-" + new Date().toISOString().replace(/[:.]/g, "-") + ".csv";
  const file = folder.createFile(name, "text/csv");
  try {
    file.write(bytes);
    const saved = await file.bytes();
    if (saved.length !== bytes.length || saved.some((b, i) => b !== bytes[i]))
      throw Error("Incomplete CSV");
    return name;
  } catch (error) {
    // Only the file created by this export is eligible for cleanup.
    try {
      file.delete();
    } catch {}
    throw error;
  }
}
