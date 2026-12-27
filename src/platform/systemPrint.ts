// Expo on iOS rejects a dismissed print sheet even when UIKit reports no error.
// Keep this separate from a printer failure or a successfully submitted job.
export async function submitSystemPrint(
  submit: () => Promise<void>,
): Promise<"submitted" | "dismissed"> {
  try {
    await submit();
    return "submitted";
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ERR_PRINT_INCOMPLETE"
    )
      return "dismissed";
    throw error;
  }
}
