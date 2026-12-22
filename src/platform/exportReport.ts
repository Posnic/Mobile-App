import { Directory } from "expo-file-system";
import { saveReport } from "../services/saveReport";

export function exportReport(
  csv: string,
  active: () => boolean | Promise<boolean>,
) {
  return saveReport(csv, () => Directory.pickDirectoryAsync(), active);
}
