/** Open an already-mounted modal synchronously from the user action.
 * A disconnected shell, unsupported browser or rejected native open is an
 * explicit error instead of a silent no-op.
 */
export function openSheetNativeDialog(dialog: HTMLDialogElement | null | undefined): void {
  if (!dialog?.isConnected) throw new Error("SHEET_DIALOG_NOT_CONNECTED");
  if (!dialog.open) dialog.showModal();
  if (!dialog.open) throw new Error("SHEET_DIALOG_NOT_OPEN");
}
